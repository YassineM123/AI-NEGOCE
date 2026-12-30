import type { AgencyScope } from "../auth.js"
import type { DashboardPeriod, Period } from "../erp-db.js"

export type BiUniversalPeriod = "month" | "quarter" | "year" | "custom" | "all"

export interface BiUniversalFilters {
  period?: BiUniversalPeriod
  from?: string // YYYY-MM-DD
  to?: string // YYYY-MM-DD
  agency?: string // "all" or specific agency name
  customerId?: string
  supplierId?: string
  categoryId?: string
  productId?: string
  repId?: string
}

export interface MetricDefinition {
  id: string
  name: string
  shortLabel: string
  description: string
  formula: string
  unit: "DT" | "%" | "pts" | "u" | "j"
  currency?: string
  sourceTables: string[]
  drillDownLevels: ("company" | "agency" | "rep" | "customer" | "product" | "invoice" | "supplier" | "category")[]
}

/**
 * Machine-readable motive attached to every indicator returned as `null`.
 * Rule of the BI 360 engine: a missing datum is never replaced by a plausible default number.
 */
export type UnavailableReason =
  | "no_target_table" // no sales-objective table exists in the model
  | "supplier_payments_missing" // no supplier-payment table: payables / BFR cannot be derived
  | "no_revenue" // ratio whose denominator (net revenue HT) is zero
  | "no_cost_of_sales" // ratio whose denominator (cost of sales) is zero or unknown
  | "no_sales_in_window" // no posted sales in the reference window
  | "no_invoices" // no invoice (credit notes excluded) in the period
  | "no_stock" // no valued stock in scope
  | "no_open_receivables" // nothing outstanding
  | "no_overdue_receivables" // nothing overdue: an average delay does not exist
  | "due_dates_missing" // open receivables exist but none carries a due date
  | "reorder_point_missing" // neither the stock position nor the article has a reorder point
  | "insufficient_history" // not enough complete months to compute the indicator
  | "insufficient_history_for_holdout" // projection possible, out-of-sample error not measurable
  | "no_sales_history" // no sales at all in the look-back window
  | "not_recorded" // master datum absent from the source record

/** Coverage of the cost of goods on sales lines (DAT-05): lines without cost are excluded from every margin. */
export interface CostCoverage {
  /** Sales lines with a known, strictly positive cost: the only lines entering margins. */
  costedLines: number
  /** Sales lines whose cost is NULL or 0 (0 = "unknown" after ingestion, never "free"). */
  missingCostLines: number
  /** Net revenue HT carried by those lines; counted in revenue, excluded from margin and margin rates. */
  uncostedRevenueHt: number
}

export type AlertSeverity = "critical" | "warning" | "info"

export interface BusinessAlert {
  id: string
  severity: AlertSeverity
  category: "margin" | "receivables" | "stock" | "purchases" | "customer"
  title: string
  subject: string
  detail: string
  threshold: string
  detectedAt: string
  entityType?: "customer" | "product" | "category" | "supplier" | "agency"
  entityId?: string
  acknowledged?: boolean
  linkAction?: {
    tab: string
    filterKey?: string
    filterValue?: string
  }
}

export interface CockpitKpiCard {
  id: string
  label: string
  /** `null` when the indicator cannot be computed from the model; see `unavailableReason`. */
  value: number | null
  unavailableReason?: UnavailableReason | null
  previousValue: number | null
  deltaPct: number | null
  deltaPts?: number | null
  unit: "DT" | "%" | "u" | "j"
  subtitle: string
  tone?: "blue" | "green" | "amber" | "red" | "purple"
  tooltip: string
  formula: string
}

export interface ExecutiveCockpitResponse {
  asOf: string
  period: BiUniversalPeriod
  range: { from: string; to: string }
  previousRange: { from: string; to: string } | null
  filters: BiUniversalFilters
  kpis: {
    revenueHt: CockpitKpiCard
    grossMargin: CockpitKpiCard
    /** French "taux de marque" = marge / CA HT (the field name is historical). */
    markupRate: CockpitKpiCard
    /** French "taux de marge" = marge / coût d'achat (the field name is historical). */
    marginRate: CockpitKpiCard
    purchasesHt: CockpitKpiCard
    receivablesTotal: CockpitKpiCard
    receivablesOverdue: CockpitKpiCard
    /** Always `null`: the model holds no supplier payments, so an outstanding payable cannot be derived. */
    supplierPayables: CockpitKpiCard
    /** What the former "payables" figure really was: cumulative supplier invoices TTC, all periods. */
    supplierInvoicedTtc: CockpitKpiCard
    inventoryValuation: CockpitKpiCard
    dormantInventory: CockpitKpiCard
    cashInflow: CockpitKpiCard
    openOrdersCount: CockpitKpiCard
    /** Always `null` until a sales-objective table exists (reason `no_target_table`). */
    salesTarget: CockpitKpiCard
    targetAchievementRate: CockpitKpiCard
  }
  costCoverage: CostCoverage
  monthlyTrend: {
    month: string
    revenue: number
    margin: number
    purchases: number
  }[]
  agenciesPerformance: {
    agency: string
    revenue: number
    margin: number
    markupRate: number | null
    sharePct: number
    growthPct: number | null
  }[]
  inventoryAgingSummary: {
    active: number
    watch: number
    dormant: number
  }
  recentAnomalies: BusinessAlert[]
}

export interface SalesIntelligenceResponse {
  asOf: string
  range: { from: string; to: string }
  previousRange: { from: string; to: string } | null
  kpis: {
    /** Net revenue HT = invoicedHt - creditNotesHt. */
    totalSalesHt: number
    salesGrowthPct: number | null
    /** Documents of type `invoice` only; credit notes are counted in `totalCreditNotes`. */
    totalInvoices: number
    totalCreditNotes: number
    /** HT amount of invoices, before credit notes. */
    invoicedHt: number
    /** HT amount of credit notes, as a positive number. */
    creditNotesHt: number
    /** invoicedHt / totalInvoices; `null` when the period has no invoice. */
    averageOrderValue: number | null
    averageOrderValueReason: UnavailableReason | null
    activeCustomersCount: number
    newCustomersCount: number
    totalDiscountsGranted: number
    averageDiscountPct: number
  }
  monthlyTrend: {
    month: string
    revenue: number
    /** Invoices only (credit notes excluded). */
    ordersCount: number
    creditNotesCount: number
    /** HT of invoices / number of invoices; `null` for a month without invoice. */
    averageBasket: number | null
  }[]
  topCustomers: {
    id: string
    name: string
    agency: string
    segment: string
    revenue: number
    sharePct: number
    invoicesCount: number
    marginPct: number | null
  }[]
  paretoCustomers: {
    rank: number
    name: string
    revenue: number
    cumulativeSharePct: number
    segment: "A" | "B" | "C"
  }[]
  topProducts: {
    id: string
    sku: string
    name: string
    category: string
    quantitySold: number
    revenue: number
    marginPct: number | null
  }[]
  salesByRep: {
    id: string
    name: string
    agency: string
    revenue: number
    invoicesCount: number
    marginPct: number | null
  }[]
  salesByCategory: {
    categoryId: string
    name: string
    revenue: number
    sharePct: number
    marginPct: number | null
  }[]
  customerSegments: {
    segment: string
    customersCount: number
    revenue: number
    sharePct: number
  }[]
}

export interface ProfitabilityResponse {
  asOf: string
  range: { from: string; to: string }
  previousRange: { from: string; to: string } | null
  kpis: {
    grossMargin: number
    marginGrowthPts: number | null
    markupRate: number | null
    marginRate: number | null
    /** Aggregated over every loss-making line of the period, not over the displayed list. */
    negativeMarginLoss: number
    negativeMarginCount: number
  }
  costCoverage: CostCoverage
  /** `negativeMarginSales` is truncated to this many lines; the KPIs above are not. */
  negativeMarginListLimit: number
  waterfallBridge: {
    previousMargin: number
    currentMargin: number
    gap: number
    factors: {
      id: "volume_mix" | "price" | "cost" | "discount"
      label: string
      impact: number
      description: string
    }[]
  }
  marginByCategory: {
    id: string
    name: string
    revenue: number
    cost: number
    margin: number
    markupRate: number | null
    previousMarkupRate: number | null
    deltaPts: number | null
  }[]
  marginByCustomer: {
    id: string
    name: string
    revenue: number
    cost: number
    margin: number
    markupRate: number | null
  }[]
  negativeMarginSales: {
    invoiceNumber: string
    date: string
    customer: string
    product: string
    quantity: number
    unitPrice: number
    unitCost: number
    lossAmount: number
  }[]
}

export interface PurchasesResponse {
  asOf: string
  range: { from: string; to: string }
  previousRange: { from: string; to: string } | null
  kpis: {
    totalPurchasesHt: number
    purchasesGrowthPct: number | null
    activeSuppliersCount: number
    supplierConcentrationTop3Pct: number
    /** Purchase orders neither invoiced nor cancelled (see `isOpenPurchaseOrderStatus`). */
    openOrdersCount: number
    openOrdersValue: number
  }
  monthlyPurchases: {
    month: string
    purchasesHt: number
    ordersCount: number
  }[]
  topSuppliers: {
    id: string
    name: string
    city: string | null
    totalPurchasesHt: number
    sharePct: number
    invoicesCount: number
    paymentTermsDays: number | null
  }[]
  supplierConcentrationPareto: {
    rank: number
    name: string
    purchasesHt: number
    cumulativeSharePct: number
  }[]
  priceEvolutionAlerts: {
    productId: string
    sku: string
    productName: string
    supplierName: string
    initialUnitCost: number
    latestUnitCost: number
    inflationPct: number
    impactDt: number
  }[]
  recentPurchaseOrders: {
    id: string
    date: string
    supplier: string
    agency: string
    status: string
    totalHt: number
  }[]
}

export interface InventoryResponse {
  asOf: string
  kpis: {
    totalValuation: number
    dormantValuation: number
    dormantPct: number
    /** Every position in stock-out or at/below its reorder point, counted before any truncation. */
    reorderAlertCount: number
    /** Positions with quantity <= 0, included in `reorderAlertCount`. */
    stockoutCount: number
    /** Positions in stock with no reorder point at all: they cannot be evaluated and are not alerts. */
    reorderPointMissingCount: number
    averageTurnoverRatio: number | null
    averageTurnoverRatioReason: UnavailableReason | null
    estimatedCoverageDays: number | null
    estimatedCoverageDaysReason: UnavailableReason | null
  }
  valuationByAgency: {
    agency: string
    valuation: number
    itemsCount: number
    sharePct: number
  }[]
  valuationByCategory: {
    category: string
    valuation: number
    sharePct: number
  }[]
  abcClassification: {
    class: "A" | "B" | "C"
    label: string
    itemsCount: number
    valuation: number
    sharePct: number
    description: string
  }[]
  /** `null` when the sales-movement history is too short; see `xyzDemandAnalysisReason`. */
  xyzDemandAnalysis:
    | {
        variability: "X" | "Y" | "Z"
        label: string
        itemsCount: number
        description: string
      }[]
    | null
  xyzDemandAnalysisReason: UnavailableReason | null
  /** How the XYZ classes were computed; `null` together with `xyzDemandAnalysis`. */
  xyzMethod: {
    /** Complete months of sales movements used (partial current month excluded). */
    windowMonths: number
    from: string
    to: string
    /** Coefficient of variation = standard deviation / mean of monthly quantities sold. */
    xMaxCv: number
    yMaxCv: number
    classifiedCount: number
    /** Positions in stock without any sale in the window: coefficient undefined, not classified. */
    noDemandCount: number
  } | null
  /** Most urgent positions only (`reorderRecommendationsLimit`); the total is `kpis.reorderAlertCount`. */
  reorderRecommendations: {
    productId: string
    sku: string
    productName: string
    agency: string
    currentQuantity: number
    reorderPoint: number | null
    /** Indicative rule 2 x reorder point - stock; `null` without a positive reorder point. */
    suggestedReorderQuantity: number | null
    unitCost: number
    stockoutRisk: "stockout" | "high" | "medium"
  }[]
  reorderRecommendationsLimit: number
  dormantItems: {
    productId: string
    sku: string
    productName: string
    agency: string
    quantity: number
    unitCost: number
    valuation: number
    daysSinceLastSale: number | null
  }[]
}

export interface FinanceResponse {
  asOf: string
  range: { from: string; to: string }
  kpis: {
    totalReceivables: number
    overdueReceivables: number
    overduePct: number
    dsoDays: number | null
    dsoDaysReason: UnavailableReason | null
    /** Always `null`: no supplier-payment table exists (reason `supplier_payments_missing`). */
    totalSupplierPayables: number | null
    totalSupplierPayablesReason: UnavailableReason | null
    /** Cumulative supplier invoices TTC (all periods, not cancelled): purchases invoiced, not a debt. */
    supplierInvoicedTtc: number
    totalCollectedPeriod: number
    /** Mean number of days late of the receivables still open and overdue. */
    averagePaymentDelayDays: number | null
    averagePaymentDelayDaysReason: UnavailableReason | null
  }
  /** Sum of the buckets flagged `overdue` = kpis.overdueReceivables; sum of all = kpis.totalReceivables. */
  agingBuckets: {
    bucket: ReceivableAgingBucketId
    label: string
    amount: number
    invoicesCount: number
    sharePct: number
    overdue: boolean
    tone: "success" | "info" | "warning" | "danger"
  }[]
  topDebtorCustomers: {
    customerId: string
    name: string
    agency: string
    outstandingAmount: number
    overdueAmount: number
    oldestDueDays: number
    creditLimit: number | null
    isOverLimit: boolean
  }[]
  collectionByMethod: {
    method: string
    amount: number
    paymentsCount: number
    sharePct: number
  }[]
  monthlyCollectionTrend: {
    month: string
    invoicedTtc: number
    collectedTtc: number
  }[]
  /**
   * Open receivables split by contractual due date. Not a collection forecast:
   * overdue + sum(buckets) = outstanding. `null` when there is nothing to schedule.
   */
  receivablesDueSchedule: {
    outstanding: number
    overdue: { amount: number; invoicesCount: number }
    buckets: {
      bucket: ReceivableDueBucketId
      label: string
      amount: number
      invoicesCount: number
    }[]
  } | null
  receivablesDueScheduleReason: UnavailableReason | null
  /** Always `null`: supplier due dates exist but supplier payments do not, so what remains payable is unknown. */
  supplierPayablesSchedule: null
  supplierPayablesScheduleReason: UnavailableReason
}

export type ReceivableAgingBucketId = "not_due" | "1-30" | "31-60" | "61-90" | "91-120" | "120+" | "no_due_date"
export type ReceivableDueBucketId = "due_0_15" | "due_16_30" | "due_31_60" | "due_over_60" | "no_due_date"

export interface DiagnosticsResponse {
  asOf: string
  range: { from: string; to: string }
  previousRange: { from: string; to: string }
  diagnostics: {
    id: string
    question: string
    executiveSummary: string
    initialValue: number
    finalValue: number
    variation: number
    variationPct: number | null
    contributors: {
      dimension: string
      name: string
      contribution: number
      pctOfTotalVariation: number
      explanation: string
    }[]
    methodology: string
    confidence: "deterministic" | "high" | "moderate"
  }[]
}

export interface ForecastingResponse {
  asOf: string
  /** First and last month of the observed history (`null` when there is no sale at all). */
  historicalMonthsRange: { from: string; to: string } | null
  forecastHorizonMonths: number
  /** Naive, unvalidated projection: every future month repeats the mean of the last complete months. */
  projection: {
    method: "naive_mean_last_complete_months"
    methodLabel: string
    /** Number of complete months averaged. */
    windowMonths: number
    completeMonthsCount: number
    /** Current month when it is not finished at `asOf`: shown in history, never used for the projection. */
    partialMonthExcluded: string | null
    /** Projected monthly net revenue HT; `null` when history is insufficient. */
    monthlyValue: number | null
    reason: UnavailableReason | null
  }
  /** Out-of-sample error: the hold-out months are removed, the projection is rebuilt without them, then compared. */
  accuracyMetrics: {
    method: string
    sample: "out_of_sample_holdout"
    holdoutMonths: number
    /** Mean absolute percentage error on the hold-out; `null` when not measurable. */
    mape: number | null
    /** Root mean squared error on the hold-out, in DT; `null` when not measurable. */
    rmse: number | null
    backtestWindow: string | null
    reason: UnavailableReason | null
  }
  salesForecast: {
    month: string
    historicalActual: number | null
    /** True for the unfinished current month. */
    isPartialMonth: boolean
    forecastValue: number | null
  }[]
  /** Arithmetic what-if on the last 12 months, volumes unchanged; `null` baseline when there is no sale. */
  simulations: {
    baseline: {
      from: string
      to: string
      revenue: number
      /** Revenue of the lines with a known cost: the only base on which margins are simulated. */
      costedRevenue: number
      cost: number
      grossMargin: number
      missingCostLines: number
    } | null
    reason: UnavailableReason | null
    priceSensitivity: {
      priceAdjustmentPct: number
      simulatedRevenue: number
      simulatedGrossMargin: number
      deltaMarginDt: number
    }[]
    costInflationSensitivity: {
      costAdjustmentPct: number
      simulatedGrossMargin: number
      deltaMarginDt: number
      /** Taux de marque (marge / CA HT) after the simulated cost change. */
      markupRatePct: number | null
    }[]
  }
}
