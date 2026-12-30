// Shared PostgreSQL snapshot -> V6 model rows. V6 never calls the API itself: inside the
// Command Center it asks the portal through the same postMessage bridge as BI 360, and the
// portal (which alone holds the token) applies tenant, agency and permission checks.

// V6 stores money as integer thousandths (millimes); the API returns TND decimals.
const milli = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) : null);
const ALL = 'Tous';
// The shared aging buckets, renamed to the tranche labels V6's formulas already understand.
const AGING = { not_due: 'Non echu', late_1_30: '01-30', late_31_60: '31-60', late_61_90: '61-90', late_91_plus: '91+' };

/** Metrics the shared snapshot cannot provide: shown N/D, never 0. */
export const SHARED_UNAVAILABLE = new Set([
  'ttc', 'stamp', 'gap', 'series', // the snapshot carries HT only, without series or stamp duty
  'clientTtc', 'clientCount', 'clientAvg', 'concentration', // only the top customers of the range are published
  'artCount', 'artQty', 'artTtc', 'artLinks', 'artAvg', // family totals carry revenue only
  'positive', 'zero', 'negative', 'unknown', 'zeroPct', 'pmp', 'pmpPct', 'rotation',
  'debtRows', 'dso',
  'depotCount',
  'receiptRate', 'pendingOrders', 'lateOrders', 'averageLateDays',
  'supplierReceiptRate', 'supplierOtif', 'supplierLateOrders', 'supplierAvgDelay',
]);

/** Wording for metrics whose shared source differs from the CSV export they were written for. */
export const SHARED_METRIC_TEXT = {
  customers: { formula: 'Clients distincts du mois (agrégat PostgreSQL) ; N/D sur plusieurs mois' },
  clientHt: { formula: 'Somme du CA HT des 10 premiers clients de la plage chargée' },
  clientDocs: { formula: 'Documents des 10 premiers clients de la plage chargée' },
  clientBasket: { formula: 'CA HT / documents des 10 premiers clients' },
  artHt: { formula: 'CA HT par famille (module marge PostgreSQL)' },
  positions: { formula: 'Positions dépôt × article du snapshot courant' },
  stockValue: { formula: 'Somme quantité × coût unitaire du snapshot courant' },
  balance: { formula: 'Encours client du portefeuille de créances courant' },
  debtClients: { formula: 'Clients avec encours dans le snapshot courant' },
  marginHt: { formula: 'CA HT mensuel (module marge PostgreSQL)' },
  cost: { formula: 'CA HT − marge brute' },
  cashAmount: { formula: 'Somme des encaissements du mois' },
  payments: { formula: 'Nombre d’encaissements du mois' },
  purchaseAmount: { title: 'Montant facturé fournisseurs HT', formula: 'Somme des factures fournisseurs du mois' },
  purchaseOrders: { title: 'Factures fournisseurs', formula: 'Nombre de factures fournisseurs du mois' },
  supplierAmount: { title: 'Montant facturé HT', formula: 'Factures des 50 premiers fournisseurs de la plage chargée' },
  supplierOrders: { title: 'Factures fournisseurs', formula: 'Nombre de factures du fournisseur sur la plage chargée' },
};

const PG = 'Snapshot PostgreSQL partagé';
export const SHARED_LABELS = {
  sales: PG + ' — ventes mensuelles TND', clients: PG + ' — 10 premiers clients', articles: PG + ' — CA par famille',
  stock: PG + ' — stock courant', debts: PG + ' — portefeuille de créances', margin: PG + ' — marge mensuelle',
  cash: PG + ' — encaissements mensuels', purchases: PG + ' — factures fournisseurs', suppliers: PG + ' — 50 premiers fournisseurs',
};
export const SHARED_NOTES = {
  sales: 'Montants HT en TND agrégés par mois. TTC, timbre et séries non publiés par le snapshot : N/D. Le dernier mois peut être partiel.',
  clients: 'Classement des 10 premiers clients sur la plage chargée ; les totaux ne couvrent pas tous les clients.',
  articles: 'CA HT par famille ; quantités et documents par famille non publiés. Le top 15 articles est sur la plage chargée.',
  stock: 'Snapshot courant agrégé (positions et valeur) ; ventilation dépôt × famille non publiée.',
  debts: 'Portefeuille courant à la date d’arrêté du snapshot, indépendant de la période.',
  margin: 'Marge mensuelle toutes agences ; ventilation par dépôt non publiée.',
  cash: 'Encaissements mensuels ; type et état non ventilés.',
  purchases: 'Factures fournisseurs mensuelles. Réceptions, retards et quantités non publiés : N/D.',
  suppliers: 'Classement des 50 premiers fournisseurs sur la plage chargée. OTIF et réceptions non publiés : N/D.',
};
export const SHARED_PAGE_DESCRIPTIONS = {
  overview: 'Synthèse direction · snapshot PostgreSQL partagé', debts: 'Portefeuille de créances · arrêté du snapshot',
  margin: 'Marge mensuelle · snapshot partagé', cash: 'Encaissements mensuels · snapshot partagé',
};

/** Throws when the snapshot lacks a module V6 needs, rather than showing a partial page as complete. */
function observed(modules, key) {
  const m = modules?.[key];
  if (!m || !String(m.status).startsWith('observed')) throw new Error('Module partagé indisponible : ' + key + (m?.reason ? ' (' + m.reason + ')' : ''));
  return m;
}

/** Converts one shared analytics overview into the row shape createModel() consumes. */
export function fromSharedOverview(overview) {
  const ins = overview?.insights;
  if (!ins || !Array.isArray(ins.months) || !ins.modules) throw new Error('Snapshot partagé incomplet.');
  const mod = ins.modules;
  const margin = observed(mod, 'margin'), articles = observed(mod, 'articles'), stock = observed(mod, 'stock');
  const debts = observed(mod, 'debtPortfolio'), cash = observed(mod, 'cash'), purchases = observed(mod, 'purchases');
  return {
    sales: ins.months.map((m) => ({ month: m.month, currency: 'TND', series: ALL, n: m.documents, ht: milli(m.revenue), ttc: null, stamp: null, clientCount: m.customers })),
    clients: ins.topCustomers.map((c) => ({ client: c.name, n: c.documents, ht: milli(c.revenue), ttc: null, stamp: null, currency: 'TND' })),
    articles: margin.byFamily.map((f) => ({ family: f.family, n: null, qty: null, ht: milli(f.revenue), ttc: null, links: null })),
    articleTop: articles.topProducts.map((p) => ({ article: p.label, family: p.family, qty: milli(p.quantity), ht: milli(p.revenue), ttc: null, links: p.documents, n: 1 })),
    stock: [{ depot: ALL, family: ALL, n: stock.positions, positive: null, zero: null, negative: null, pmp: null, qty: null, reserve: null, available: null, value: milli(stock.totalValue) }],
    debts: debts.buckets.map((b) => ({ aging: AGING[b.key] ?? b.label, n: b.documents, links: b.documents, balance: milli(b.amount), clients: null })),
    debtTop: debts.topDebtors.map((d) => ({ client: d.name, links: d.documents, balance: milli(d.outstanding), overdue: milli(d.overdue) })),
    debtClients: debts.customerCount,
    margin: margin.months.map((m) => ({ month: m.month, depot: ALL, ht: milli(m.revenue), cost: milli(m.revenue - m.margin), margin: milli(m.margin), n: 1 })),
    cash: cash.months.map((m) => ({ month: m.month, method: ALL, state: ALL, n: m.count, amount: milli(m.amount) })),
    purchases: purchases.months.map((m) => ({ month: m.month, supplier: ALL, status: ALL, depot: ALL, amount: milli(m.amount), n: m.documents })),
    suppliers: purchases.topSuppliers.map((s) => ({ supplier: s.label, depot: ALL, status: ALL, amount: milli(s.amount), n: s.documents })),
    months: ins.months.map((m) => m.month),
    meta: {
      snapshotId: overview.snapshotId, revision: overview.snapshot?.revision ?? null, asOf: overview.snapshot?.asOf ?? null,
      source: overview.snapshot?.source ?? 'N/D', storage: overview.snapshot?.storage ?? 'N/D', isSynthetic: overview.snapshot?.isSynthetic === true,
      scope: overview.scope, documents: ins.summary?.documentCount ?? null, customers: ins.summary?.customerCount ?? null,
      modules: Object.entries(mod).map(([k, v]) => [k, v.status, v.reason ?? '']),
      warnings: [...(overview.warnings ?? []), ...(ins.warnings ?? [])],
    },
  };
}

/** Range loaded from the portal: the year before the portal period through its end, so V6 can compare A/B months. */
export function sharedRange(filters) {
  const year = Number(filters.to.slice(0, 4));
  return { agency: filters.agency, from: (year - 1) + '-01-01', to: filters.to };
}
