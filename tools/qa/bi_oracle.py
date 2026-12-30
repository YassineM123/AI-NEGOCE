"""Independent BI oracle: computes expected KPIs from the raw canonical CSV dataset
with Decimal arithmetic. It shares no code with server/services.ts.

KPI definitions (QA assumptions v1 — to be validated by the business):
  revenue        = sum(total_ht posted invoices) - sum(total_ht posted credit notes), by document date
  cost           = sum(line_cost invoices) - sum(line_cost credit notes); cancelled documents excluded
  grossMargin    = revenue - cost ; grossMarginPercent = margin / revenue * 100, null when revenue = 0
  receivables    = sum(outstanding TTC) of posted invoices dated in the period (as of dataset as-of date)
  overdue        = part of receivables whose due_date < as-of
  inventoryValue = sum(current_quantity * unit_cost) for the agency scope (not date filtered)
  lowStock       = inventory rows with current_quantity <= reorder_point
  dormantStock   = LEGACY key kept for the Copilot benchmark: rows with current_quantity > 0 and no sale
                   movement in the 180 days before as-of (never-sold rows included). The governed
                   definition is expected["governed"]["stock"]["dormant"] below.
  recordCount    = number of posted documents (invoices + credit notes) in the period

Governed contract (GET /api/v1/analytics/overview), audit 2026-12-30 — expected["governed"]:
  invoiceCount / creditNoteCount = posted documents of each type dated in the period (BI-16)
  invoicedRevenue  = sum(total_ht) of the posted invoices ; creditNoteAmount = sum(total_ht) of the credit notes
  averageBasket    = invoicedRevenue / invoiceCount (credit notes excluded from both terms), null without invoice
  cohort           = open balances (outstanding > 0) of the invoices dated in the period, aged at as-of:
                     not_due (due_date >= as-of), 1-30, 31-60, 61-90, 91+ days late ; overdue = sum of the late buckets
  portfolio        = every open balance at as-of, same buckets, with
                     weightedOverdueDays = sum(amount * days late) / sum(overdue amount)
  dsoDays          = exhaustion (count-back): walk back from as-of, one day at a time, subtracting the net
                     TTC invoiced that day (invoices - credit notes) from the open portfolio; the last day is
                     prorated; a day without invoicing counts for one day
  settlementDays   = sum(payment * (payment_date - invoice_date)) / sum(payment) over the payments dated in
                     the period that belong to an invoice with no open balance at as-of
  stock            = stockOutCount (current_quantity <= 0) and the dormant buckets over the rows holding stock:
                     age = as-of - max(last sale, last receipt or transfer_in, opening_date)
                     active (age < 90) / dormant (age >= 90, sold at least once) / neverSold (age >= 90, never
                     sold) / undated (no date at all). 90 = DS_POLICY.stock.salesRateWindowDays.
  Position metrics (portfolio, dsoDays, stock) are null when the period does not contain the as-of date.
  Unrounded ratios are written with 6 decimals: the API rounds, the test allows half a unit of its last digit.

Usage: python tools/qa/bi_oracle.py [dataset_dir] [out.json]
"""
import csv
import json
import sys
from collections import defaultdict
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

# `python -I` ignores PYTHONIOENCODING: force UTF-8 so that French labels print on any console.
sys.stdout.reconfigure(encoding="utf-8")

ds = Path(sys.argv[1] if len(sys.argv) > 1 else "datasets/synthetic/v1")
out = Path(sys.argv[2] if len(sys.argv) > 2 else "reports/evidence/bi_expected.json")
T = {p.stem: list(csv.DictReader(p.open(encoding="utf-8"))) for p in (ds / "csv").glob("*.csv")}
AS_OF = "2026-06-30"
agency_name = {a["id"]: a["name"] for a in T["agencies"]}
customer_name = {c["id"]: c["name"] for c in T["customers"]}
product_name = {p["id"]: p["name"] for p in T["products"]}
D = Decimal
lines_by_doc = defaultdict(list)
for l in T["sales_invoice_lines"]:
    lines_by_doc[l["sales_invoice_id"]].append(l)
rec_by_inv = {r["sales_invoice_id"]: r for r in T["receivables"]}
last_sale = {}
for m in T["stock_movements"]:
    if m["type"] == "sale":
        k = (m["product_id"], m["agency_id"])
        last_sale[k] = max(last_sale.get(k, ""), m["date"])
dormant_cutoff = (date.fromisoformat(AS_OF) - timedelta(days=180)).isoformat()
DORMANT_DAYS = 90  # must equal DS_POLICY.stock.salesRateWindowDays (server/ds-policy.ts)
as_of_day = date.fromisoformat(AS_OF)
doc_by_id = {d["id"]: d for d in T["sales_invoices"]}
last_receipt = {}
for m in T["stock_movements"]:
    if m["type"] in ("receipt", "transfer_in") and m["date"] <= AS_OF:
        k = (m["product_id"], m["agency_id"])
        last_receipt[k] = max(last_receipt.get(k, ""), m["date"])
BUCKETS = ["not_due", "late_1_30", "late_31_60", "late_61_90", "late_91_plus"]


def q3(x):
    return f"{x.quantize(Decimal('0.001'), rounding=ROUND_HALF_UP):.3f}"


def q6(x):
    return f"{x.quantize(Decimal('0.000001'), rounding=ROUND_HALF_UP):.6f}"


def aging(rows):
    """Aged balance of open receivable rows at as-of; returns buckets, overdue and the weighted delay."""
    b = {k: {"amount": D(0), "documents": 0} for k in BUCKETS}
    weighted = D(0)
    for r in rows:
        late = max(0, (as_of_day - date.fromisoformat(r["due_date"])).days)
        k = BUCKETS[0 if late == 0 else 1 if late <= 30 else 2 if late <= 60 else 3 if late <= 90 else 4]
        b[k]["amount"] += D(r["outstanding"])
        b[k]["documents"] += 1
        weighted += D(r["outstanding"]) * late
    overdue = sum((b[k]["amount"] for k in BUCKETS[1:]), D(0))
    return {
        "outstanding": s(sum((v["amount"] for v in b.values()), D(0))), "overdue": s(overdue), "documents": len(rows),
        "buckets": {k: {"amount": s(v["amount"]), "documents": v["documents"]} for k, v in b.items()},
        "weightedOverdueDays": None if overdue == 0 else q6(weighted / overdue),
    }


def governed(docs, agencies, frm, to):
    in_scope = lambda agency_id: agencies is None or agency_name[agency_id] in agencies
    invoices = [d for d in docs if d["doc_type"] == "invoice"]
    credits = [d for d in docs if d["doc_type"] == "credit_note"]
    invoiced = sum((D(d["total_ht"]) for d in invoices), D(0))
    credited = sum((D(d["total_ht"]) for d in credits), D(0))
    open_rows = [r for r in T["receivables"] if D(r["outstanding"]) > 0 and in_scope(r["agency_id"]) and doc_by_id[r["sales_invoice_id"]]["status"] == "posted"]
    cohort = [r for r in open_rows if (frm is None or r["invoice_date"] >= frm) and (to is None or r["invoice_date"] <= to)]
    at_as_of = (frm is None or frm <= AS_OF) and (to is None or to >= AS_OF)
    # Real settlement delay: payments of the period on invoices without any open balance at as-of.
    open_ids = {r["sales_invoice_id"] for r in T["receivables"] if D(r["outstanding"]) > 0}
    end = AS_OF if to is None or to > AS_OF else to
    weighted = paid = D(0)
    payments = 0
    for p in T["payments"]:
        d = doc_by_id[p["sales_invoice_id"]]
        if d["status"] != "posted" or d["doc_type"] != "invoice" or not in_scope(d["agency_id"]):
            continue
        if (frm is not None and p["payment_date"] < frm) or p["payment_date"] > end:
            continue
        delay = (date.fromisoformat(p["payment_date"]) - date.fromisoformat(d["invoice_date"])).days
        if p["sales_invoice_id"] in open_ids or delay < 0:
            continue
        weighted += D(p["amount"]) * delay
        paid += D(p["amount"])
        payments += 1
    # DSO by exhaustion over the net TTC invoiced per day.
    dso = None
    if at_as_of:
        by_day = defaultdict(lambda: D(0))
        for d in T["sales_invoices"]:
            if d["status"] == "posted" and in_scope(d["agency_id"]) and d["invoice_date"] <= AS_OF:
                by_day[d["invoice_date"]] += (-1 if d["doc_type"] == "credit_note" else 1) * D(d["total_ttc"])
        balance = sum((D(r["outstanding"]) for r in open_rows), D(0))
        if balance > 0 and by_day:
            day, first, days = as_of_day, date.fromisoformat(min(by_day)), D(0)
            while day >= first:
                invoiced_day = by_day.get(day.isoformat(), D(0))
                if invoiced_day > 0 and invoiced_day >= balance:
                    dso = q6(days + balance / invoiced_day)
                    break
                balance -= invoiced_day
                days += 1
                day -= timedelta(days=1)
    stock = None
    if at_as_of:
        rows = [i for i in T["inventory"] if in_scope(i["agency_id"])]
        buckets = {k: {"positions": 0, "value": D(0)} for k in ("active", "dormant", "neverSold", "undated")}
        for i in rows:
            if int(i["current_quantity"]) <= 0:
                continue
            k = (i["product_id"], i["agency_id"])
            sale = last_sale.get(k)
            opening = i["opening_date"] if i["opening_date"] and i["opening_date"] <= AS_OF else None
            dates = [x for x in (sale, last_receipt.get(k), opening) if x]
            if not dates:
                name = "undated"
            elif (as_of_day - date.fromisoformat(max(dates))).days < DORMANT_DAYS:
                name = "active"
            else:
                name = "dormant" if sale else "neverSold"
            buckets[name]["positions"] += 1
            buckets[name]["value"] += int(i["current_quantity"]) * D(i["unit_cost"])
        stock = {
            "positions": len(rows),
            "stockOutCount": sum(1 for i in rows if int(i["current_quantity"]) <= 0),
            "dormant": {k: {"positions": v["positions"], "value": s(v["value"])} for k, v in buckets.items()},
        }
    return {
        "invoiceCount": len(invoices), "creditNoteCount": len(credits),
        "invoicedRevenue": s(invoiced), "creditNoteAmount": s(credited),
        "averageBasket": q3(invoiced / len(invoices)) if invoices else None,
        "cohort": aging(cohort) if cohort else None,
        "portfolio": aging(open_rows) if at_as_of and open_rows else None,
        "dsoDays": dso,
        "settlementDays": q6(weighted / paid) if paid > 0 else None, "settledPayments": payments,
        "stock": stock,
    }


def s(x):
    return None if x is None else f"{x:.3f}"


def kpis(agencies=None, frm=None, to=None):
    docs = [d for d in T["sales_invoices"] if d["status"] == "posted" and (agencies is None or agency_name[d["agency_id"]] in agencies) and (frm is None or d["invoice_date"] >= frm) and (to is None or d["invoice_date"] <= to)]
    revenue = cost = receivables = overdue = D(0)
    by_agency = defaultdict(lambda: {"revenue": D(0), "cost": D(0)})
    by_customer = defaultdict(lambda: {"revenue": D(0), "cost": D(0)})
    by_product = defaultdict(lambda: {"revenue": D(0), "cost": D(0)})
    for d in docs:
        sign = -1 if d["doc_type"] == "credit_note" else 1
        revenue += sign * D(d["total_ht"])
        cost += sign * D(d["total_cost"])
        a = agency_name[d["agency_id"]]
        by_agency[a]["revenue"] += sign * D(d["total_ht"])
        by_agency[a]["cost"] += sign * D(d["total_cost"])
        by_customer[d["customer_id"]]["revenue"] += sign * D(d["total_ht"])
        by_customer[d["customer_id"]]["cost"] += sign * D(d["total_cost"])
        for l in lines_by_doc[d["id"]]:
            by_product[l["product_id"]]["revenue"] += sign * D(l["line_ht"])
            by_product[l["product_id"]]["cost"] += sign * D(l["line_cost"])
        if d["doc_type"] == "invoice":
            r = rec_by_inv[d["id"]]
            receivables += D(r["outstanding"])
            if r["due_date"] < AS_OF:
                overdue += D(r["outstanding"])
    inv = [i for i in T["inventory"] if agencies is None or agency_name[i["agency_id"]] in agencies]
    margin = revenue - cost
    top = lambda g: max(g.items(), key=lambda kv: (kv[1]["revenue"], kv[0]))[0] if g else None
    return {
        "revenue": s(revenue), "cost": s(cost), "grossMargin": s(margin),
        "grossMarginPercent": None if revenue == 0 else f"{(margin / revenue * 100):.4f}",
        "receivables": s(receivables), "overdue": s(overdue),
        "inventoryValue": s(sum((int(i["current_quantity"]) * D(i["unit_cost"]) for i in inv), D(0))),
        "lowStockCount": sum(1 for i in inv if int(i["current_quantity"]) <= int(i["reorder_point"])),
        "dormantStockCount": sum(1 for i in inv if int(i["current_quantity"]) > 0 and last_sale.get((i["product_id"], i["agency_id"]), "") < dormant_cutoff),
        "recordCount": len(docs),
        "invoiceCount": sum(1 for d in docs if d["doc_type"] == "invoice"),
        "creditNoteCount": sum(1 for d in docs if d["doc_type"] == "credit_note"),
        "byAgency": {k: {"revenue": s(v["revenue"]), "margin": s(v["revenue"] - v["cost"])} for k, v in sorted(by_agency.items())},
        # grouped by customer/product ID (names are not unique); reported as display name
        "topCustomer": customer_name[top(by_customer)] if by_customer else None,
        "topCustomerRevenue": s(by_customer[top(by_customer)]["revenue"]) if by_customer else None,
        "topProduct": product_name[top(by_product)] if by_product else None,
        "governed": governed(docs, agencies, frm, to),
    }


AG = sorted(agency_name.values())
scenarios = [{"id": "all", "agencies": None}]
scenarios += [{"id": f"agency:{a}", "agencies": [a]} for a in AG]
scenarios += [
    {"id": "year:2025", "from": "2025-01-01", "to": "2025-12-31"},
    {"id": "h1:2026", "from": "2026-01-01", "to": "2026-06-30"},
    {"id": "month:2025-02", "from": "2025-02-01", "to": "2025-02-28"},
    {"id": "day:2025-03-15", "from": "2025-03-15", "to": "2025-03-15"},
    {"id": "empty:2024", "from": "2024-01-01", "to": "2024-12-31"},
    {"id": "Sfax:q4-2025", "agencies": ["Sfax"], "from": "2025-10-01", "to": "2025-12-31"},
    {"id": "Tunis Centre:2026-03", "agencies": ["Tunis Centre"], "from": "2026-03-01", "to": "2026-03-31"},
    {"id": "scope:Tunis Centre+Sfax", "agencies": ["Tunis Centre", "Sfax"]},
]
result = {"asOf": AS_OF, "dataset": str(ds.as_posix()), "scenarios": []}
for sc in scenarios:
    result["scenarios"].append({**sc, "expected": kpis(sc.get("agencies"), sc.get("from"), sc.get("to"))})
# property: agency totals reconcile with company total
total = D(result["scenarios"][0]["expected"]["revenue"])
agency_sum = sum(D(x["expected"]["revenue"]) for x in result["scenarios"][1:6])
result["properties"] = {"agencyRevenueSumEqualsCompany": agency_sum == total, "agencyRevenueSum": s(agency_sum), "companyRevenue": s(total)}
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
print(json.dumps({k: v for k, v in result["scenarios"][0]["expected"].items() if k not in ("byAgency", "governed")}, ensure_ascii=False))
print("governed:", json.dumps({k: v for k, v in result["scenarios"][0]["expected"]["governed"].items() if k not in ("cohort", "portfolio")}, ensure_ascii=False))
print("properties:", result["properties"])
