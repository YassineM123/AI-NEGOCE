import type {AnalyticsOverview, SharedFilters} from "../../api"
import type {BiView} from "../navigation"
import {MARGIN_GLOSSARY} from "../labels.ts"

export type Scope = SharedFilters
export type Unit = "TND" | "%" | "nb" | "j" | "u"
type RecordValue = Record<string, unknown>
/** Label, formula and absence reason as the server publishes them for one response. */
export type Described = {label:string;formula:string;reason:string|null}
export type Metric = {id:string;label:string;unit:Unit;formula:string;read:(x:AnalyticsOverview)=>number|null;
  /** Name of the governed indicator of `insights.kpis` this metric reads, when it is one. */
  kpi?:KpiName;
  /** Server wording for this response; null when the payload carries none (the static label is then used). */
  describe?:(x:AnalyticsOverview)=>Described|null}
export type KpiName = keyof NonNullable<NonNullable<AnalyticsOverview["insights"]>["kpis"]>
type Row = {key:string;label:string;value:number|null}
type Dimension = {id:string;label:string;measures:readonly {id:string;label:string;unit:Unit;read:(x:AnalyticsOverview)=>Row[]}[];monthly?:boolean;note?:string}
export type AnalysisConfig = {label:string;metrics:readonly string[];dimensions:readonly Dimension[];note?:string}
export const numberOrNull = (value:unknown):number|null => typeof value==="number" && Number.isFinite(value) ? value : null
export function ratio(a:number|null,b:number|null):number|null {
  return a===null || b===null || b===0 ? null : a/b*100
}
export function delta(a:number|null,b:number|null,unit:Unit) {
  if(a===null||b===null)return {absolute:null,percent:null,points:unit==="%"};
  return {absolute:a-b,percent:b===0?null:(a-b)/Math.abs(b)*100,points:unit==="%"};
}
function record(value:unknown):RecordValue|null {return value && typeof value==="object" && !Array.isArray(value) ? value as RecordValue:null}
export function moduleData(x:AnalyticsOverview,key:string):RecordValue|null {
  const modules=record(x.insights?.modules),m=record(modules?.[key])
  return m && (m.status==="observed"||m.status==="observed_current_snapshot") ? m:null
}
const field=(key:string,name:string)=>(x:AnalyticsOverview)=>numberOrNull(moduleData(x,key)?.[name])
const sumKnown=(x:AnalyticsOverview,key:string,array:string,column:string,where?:(r:RecordValue)=>boolean) => {
  const rows=moduleData(x,key)?.[array];if(!Array.isArray(rows))return null;
  const filtered=rows.map(record).filter((r):r is RecordValue=>r!==null && (!where||where(r)))
  const values=filtered.map(r=>numberOrNull(r[column]));return values.some(v=>v===null)?null:values.reduce<number>((sum,v)=>sum+(v??0),0)
}
const defined=(id:string,label:string,unit:Unit,formula:string,read:Metric["read"]):Metric=>({id,label,unit,formula,read})
const unavailable=(id:string,label:string,unit:Unit,reason:string)=>defined(id,label,unit,"N/D — "+reason,()=>null)
/**
 * A governed indicator (audit BI-26): the value, its label, its formula and the reason of its
 * absence are read from `insights.kpis`. Nothing is recomputed here: a server that does not
 * publish the indicator yields no value, and the static label only names the tile until then.
 */
const governed=(id:string,kpi:KpiName,label:string,unit:Unit):Metric=>({id,label,unit,kpi,
  formula:"Indicateur calculé par le serveur ; formule publiée avec la réponse.",
  read:x=>x.insights?.kpis?.[kpi]?.value??null,
  describe:x=>{const k=x.insights?.kpis?.[kpi]
    return k?{label:k.label,formula:k.formula,reason:k.value===null?k.reason:null}:{label,formula:"Indicateur non publié par le serveur.",reason:"kpi_not_published"}}})
type ReceivableBlock="receivablesPortfolioAsOf"|"receivablesBornInPeriod"
/** A receivable amount with the label the server wrote for it (portfolio at the cut-off, or cohort of the period). */
const receivable=(id:string,block:ReceivableBlock,part:"amount"|"overdue",label:string,formula:string,fallback:Metric["read"]):Metric=>({id,label,unit:"TND",formula,
  read:x=>{const r=x.bi.data[block];return r?r[part]:fallback(x)},
  describe:x=>{const r=x.bi.data[block];return r?{label:part==="amount"?r.label:r.overdueLabel,formula,reason:r[part]===null?r.reason:null}:null}})
const metrics=[
  defined("revenue","Chiffre d’affaires HT","TND","Ventes postées nettes HT.",x=>x.bi.data.revenue),
  defined("documents","Factures distinctes","nb","Identifiants de pièces de vente distincts.",x=>x.insights?.summary.documentCount??null),
  defined("salesRows","Lignes de vente","nb","Lignes de ventes du périmètre.",x=>x.insights?.summary.salesRows??null),
  defined("customers","Clients distincts","nb","Identifiants clients uniques.",x=>x.insights?.summary.customerCount??null),
  governed("invoices","invoiceCount","Nombre de factures","nb"),
  governed("creditNotes","creditNoteCount","Nombre d'avoirs","nb"),
  governed("creditNoteAmount","creditNoteAmount","Montant des avoirs HT","TND"),
  governed("invoicedRevenue","invoicedRevenue","CA facturé HT avant avoirs","TND"),
  governed("creditNoteRate","creditNoteRatePercent","Part des avoirs dans le CA facturé","%"),
  governed("discount","discountAmount","Remises accordées","TND"),
  governed("discountRate","discountRatePercent","Taux de remise","%"),
  governed("basket","averageBasket","Panier moyen HT","TND"),
  governed("avgCustomer","averageRevenuePerCustomer","CA moyen par client","TND"),
  defined("top5","Concentration Top 5","%","CA des cinq premiers clients / CA total.",x=>x.insights?.summary.topFiveSharePercent??null),
  defined("monthChange","Évolution mensuelle","%","Deux derniers mois consécutifs clôturés.",x=>x.insights?.summary.monthlyChangePercent??null),
  defined("firstCustomer","Part du premier client","%","Part de CA du premier client retourné.",x=>x.insights?.topCustomers[0]?.sharePercent??null),
  defined("months","Mois documentés","nb","Nombre de mois retournés (historique possiblement tronqué).",x=>x.insights?x.insights.months.length:null),
  unavailable("ttc","CA TTC","TND","TTC non fourni dans ce contrat analytique."),
  unavailable("stamp","Timbres","TND","Détail fiscal par pièce absent."),
  unavailable("ttcGap","Écart TTC − HT","TND","Montants TTC non fournis."),
  unavailable("series","Séries actives","nb","Séries de documents non fournies."),
  defined("margin","Marge brute sur coûts connus","TND","CA HT des lignes à coût connu − coût des mêmes lignes.",x=>x.bi.data.marginCoverage==="none"?null:x.bi.data.grossMargin),
  defined("marginRate",MARGIN_GLOSSARY.markRate.label+" sur coûts connus","%",MARGIN_GLOSSARY.markRate.formula+", sur les lignes dont le coût est connu.",x=>x.bi.data.marginCoverage==="none"?null:x.bi.data.grossMarginPercent),
  defined("cost","Coûts renseignés","TND","Somme des coûts connus.",x=>x.bi.data.marginCoverage==="none"?null:x.bi.data.cost),
  governed("markup","markupOnCostPercent",MARGIN_GLOSSARY.markupRate.label+" sur coûts connus","%"),
  governed("negativeMarginLines","negativeMarginLineCount","Lignes vendues à marge négative","nb"),
  governed("negativeMarginLoss","negativeMarginLoss","Perte sur lignes à marge négative","TND"),
  defined("knownCost","Lignes avec coût","nb","Nombre de lignes dont le coût est renseigné.",x=>x.insights?.coverage.costKnownRows??null),
  defined("missingCost","Lignes sans coût","nb","Nombre de lignes à coût manquant.",x=>x.insights?.coverage.costMissingRows??null),
  governed("costCoverage","costCoveragePercent","Couverture des coûts","%"),
  defined("families","Familles analysées","nb","Nombre de familles présentes dans le calcul des marges.",x=>{const a=moduleData(x,"margin")?.byFamily;return Array.isArray(a)?a.length:null}),
  defined("products","Références vendues","nb","Identifiants articles distincts.",field("articles","productCount")),
  governed("avgProduct","averageRevenuePerProduct","CA moyen par référence","TND"),
  unavailable("quantity","Quantité totale vendue","u","Les quantités ne sont disponibles que par article couvert dans le classement."),
  unavailable("articleLinks","Occurrences document–article","nb","Le classement top articles ne représente pas la totalité des lignes."),
  unavailable("quotes","Devis","nb","Source devis non exposée par le snapshot partagé."),
  unavailable("orders","Commandes clients","nb","Source commandes clients absente."),
  unavailable("conversion","Conversion devis → commande","%","Lien devis/commande nécessaire."),
  unavailable("quotesOpen","Devis à relancer","nb","Statut des devis absent."),
  unavailable("toDeliver","Commandes à livrer","nb","Historique des livraisons clients absent."),
  receivable("debt","receivablesPortfolioAsOf","amount","Encours au jour d’arrêté","Portefeuille ouvert au jour d’arrêté de la source, période incluant cette date.",field("debtPortfolio","outstanding")),
  receivable("debtLate","receivablesPortfolioAsOf","overdue","Solde échu","Portefeuille échu au jour d’arrêté.",field("debtPortfolio","overdue")),
  defined("debtRate","Part échue","%","Solde échu / encours ouvert.",field("debtPortfolio","overduePercent")),
  defined("debtNotDue","Solde non échu","TND","Tranche non échue du portefeuille.",x=>sumKnown(x,"debtPortfolio","buckets","amount",r=>r.key==="not_due")),
  defined("debtOld","Solde > 90 jours","TND","Tranche 91+ du portefeuille.",x=>sumKnown(x,"debtPortfolio","buckets","amount",r=>r.key==="late_91_plus")),
  governed("debtOldRate","receivablesOver90SharePercent","Part de l'encours échu depuis plus de 90 jours","%"),
  defined("debtClients","Clients débiteurs","nb","Clients porteurs de créances ouvertes.",field("debtPortfolio","customerCount")),
  defined("debtDocs","Pièces de créance","nb","Pièces ouvertes documentées.",field("debtPortfolio","documents")),
  defined("debtDelay","Retard moyen pondéré","j","Jours de retard pondérés par les montants échus.",field("debtPortfolio","weightedOverdueDays")),
  receivable("cohortDebt","receivablesBornInPeriod","amount","Créances de la cohorte de factures","Factures émises pendant la période, solde au jour d’arrêté (pas un solde historique).",field("receivables","outstanding")),
  receivable("cohortLate","receivablesBornInPeriod","overdue","Échu de la cohorte","Créances échues des factures émises pendant la période.",field("receivables","overdue")),
  governed("dso","dsoDays","DSO (méthode par épuisement)","j"),
  governed("settlementDays","averageSettlementDays","Délai réel moyen de règlement","j"),
  defined("cash","Encaissements enregistrés","TND","Règlements enregistrés, sans rapprochement bancaire.",field("cash","total")),
  defined("cashDocs","Règlements documentés","nb","Nombre de règlements.",field("cash","count")),
  governed("cashAvg","averageCollection","Encaissement moyen","TND"),
  unavailable("collectionRate","Taux de recouvrement","%","Rapprochement règlement/facture nécessaire."),
  defined("purchase","Achats fournisseurs HT","TND","Montants de factures fournisseurs liées.",field("purchases","invoiceAmount")),
  defined("purchaseDocs","Factures fournisseurs","nb","Pièces fournisseurs distinctes.",field("purchases","invoiceCount")),
  defined("suppliers","Fournisseurs actifs","nb","Fournisseurs distincts documentés.",field("purchases","supplierCount")),
  defined("purchaseOrders","Commandes documentées","nb","Identifiants de commandes fournisseurs distincts.",field("purchases","orderCount")),
  defined("purchaseAvg","Montant moyen facturé","TND","Montant moyen par facture fournisseur.",field("purchases","averageInvoice")),
  defined("purchaseLag","Délai commande → facture","j","Délai documentaire moyen, pas délai de livraison physique.",field("purchases","averageOrderToInvoiceDays")),
  unavailable("otif","OTIF réel","%","Dates et quantités de réceptions physiques absentes."),
  unavailable("receiptRate","Taux de réception physique","%","Quantités physiques réceptionnées non fournies."),
  unavailable("lateDeliveries","Livraisons fournisseurs en retard","nb","Réceptions physiques absentes."),
  // The value is the one of the observed stock module; a null served in `bi.data.inventoryValue` is never
  // replaced by it, and the server says why the value is absent.
  {...defined("inventory","Valeur du stock","TND","Photo de stock valorisée au jour d’arrêté.",x=>x.bi.data.inventoryValue===null?null:field("stock","totalValue")(x)),
    describe:(x:AnalyticsOverview)=>x.bi.data.inventoryValue===null&&x.bi.data.inventoryValueReason?{label:"Valeur du stock",formula:"Photo de stock valorisée au jour d’arrêté.",reason:x.bi.data.inventoryValueReason}:null},
  defined("positions","Positions de stock","nb","Positions article × agence au jour d’arrêté.",field("stock","positions")),
  defined("belowReorder","Sous seuil de réassort","nb","Positions dont la quantité est sous le seuil.",field("stock","belowReorder")),
  governed("zeroStock","stockOutCount","Ruptures (stock nul ou négatif)","nb"),
  governed("dormantStock","dormantStockValue","Stock dormant","TND"),
  governed("dormantStockShare","dormantStockSharePercent","Part du stock dormant","%"),
  governed("neverSoldStock","neverSoldStockValue","Stock jamais vendu","TND"),
  unavailable("negativeStock","Positions stock négatif","nb","Comptage total non exposé."),
  unavailable("stockQty","Quantité totale disponible","u","Classement partiel; ne pas en déduire le total."),
  unavailable("pmpCoverage","Couverture PMP","%","Couverture PMP détaillée absente."),
  unavailable("rotation","Rotation du stock","nb","Coût des sorties et stock moyen historique absents."),
  defined("movements","Mouvements documentés","nb","Mouvements reliés dans les preuves synthétiques ERP.",x=>x.dataScience.analysis?.linkedEvidence?.stock.movementRows??null),
  defined("inflows","Entrées stock documentées","u","Quantités entrantes des mouvements liés.",x=>x.dataScience.analysis?.linkedEvidence?.stock.inflowUnits??null),
  defined("outflows","Sorties stock documentées","u","Quantités sortantes des mouvements liés.",x=>x.dataScience.analysis?.linkedEvidence?.stock.outflowUnits??null),
  defined("reconciled","Positions réconciliées","nb","Positions réconciliées dans le jeu lié, non certifié.",x=>x.dataScience.analysis?.linkedEvidence?.stock.reconciledPositions??null),
  defined("linkedOrders","Commandes liées","nb","Commandes avec lignes reliées au jeu documentaire.",x=>x.dataScience.analysis?.linkedEvidence?.procurement.orders??null),
  defined("linkedInvoices","Factures fournisseurs liées","nb","Factures liées à des commandes, pas à des réceptions physiques.",x=>x.dataScience.analysis?.linkedEvidence?.procurement.invoiceDocuments??null),
  defined("incompleteLines","Lignes commandes incomplètes","nb","Lignes avec chaîne documentaire incomplète.",x=>x.dataScience.analysis?.linkedEvidence?.procurement.incompleteLines??null),
  defined("overInvoiced","Lignes surfacturées en quantité","nb","Lignes dont quantité facturée dépasse quantité commandée.",x=>x.dataScience.analysis?.linkedEvidence?.procurement.overInvoicedLines??null),
  defined("warnings","Alertes de qualité","nb","Nombre de réserves de l’analyse BI.",x=>x.insights?x.insights.warnings.length:null),
  defined("recency","Clients sans achat ≥ 90 j","nb","Récence observée du portefeuille; pas un score de churn.",x=>x.dataScience.analysis?.portfolio.inactive90??null),
] as const
export const METRICS:Readonly<Record<string,Metric>>=Object.fromEntries(metrics.map(m=>[m.id,m]))
/** Wording of a metric for one response: the server's when it publishes one, the static one otherwise. */
export function describeMetric(m:Metric,x:AnalyticsOverview|null):Described {
  return (x&&m.describe?m.describe(x):null)??{label:m.label,formula:m.formula,reason:null}
}
/**
 * True when an indicator is absent because its source is not in the dataset at all (discounts,
 * for instance): it is then listed on a "Non disponible" line instead of an empty tile. An
 * absence that depends on the chosen period keeps its tile, with "N/D" and the reason.
 */
export const sourceMissing=(reason:string|null):boolean=>reason!==null&&/(_not_in_dataset|_not_provided|_incomplete)$|^source_not_|^kpi_not_published$/.test(reason)

export type ReferenceComparison={key:"previousPeriod"|"previousYear";label:string;shortLabel:string;from:string|null;to:string|null;
  revenue:number|null;changePercent:number|null;reason:string|null}
/**
 * The two reference comparisons the server computes for the displayed period (previous period of
 * equal length, same dates one year earlier), with its own labels. A comparison the server
 * declines keeps a line with its reason; a payload without the block yields no line.
 */
export function referenceComparisons(x:AnalyticsOverview|null):ReferenceComparison[] {
  const c=x?.insights?.comparison
  if(!c)return []
  const line=(key:ReferenceComparison["key"],fallbackLabel:string,fallbackShort:string,fallbackReason:string|null):ReferenceComparison=>{
    const p=c[key]
    return p?{key,label:p.label,shortLabel:p.shortLabel,from:p.from,to:p.to,revenue:p.revenue,changePercent:p.revenueChangePercent,reason:p.revenueReason}
      :{key,label:fallbackLabel,shortLabel:fallbackShort,from:null,to:null,revenue:null,changePercent:null,reason:fallbackReason}
  }
  return [line("previousPeriod","Période précédente de même durée","vs période précédente",c.reason),line("previousYear","N-1, mêmes dates un an plus tôt","vs N-1",c.previousYearReason??c.reason)]
}
/**
 * The previous period as the server defines it for the response of scope `s`; null when the
 * payload does not carry it for exactly that scope (the browser rule is then the fallback).
 */
export function serverPreviousScope(x:AnalyticsOverview|null,s:Scope):Scope|null {
  const c=x?.insights?.comparison
  if(!c?.current||!c.previousPeriod||c.current.from!==s.from)return null
  return {...s,from:c.previousPeriod.from,to:c.previousPeriod.to}
}
export type RepresentativeTable={status:"observed";label:string;formula:string;representativeCount:number;unassignedRevenue:number;
  rows:{representative:string;revenue:number;invoices:number;sharePercent:number|null}[]}|{status:"not_available";reason:string;reasonCode:string|null}
/** Sales by representative as served; null when the payload does not carry the block at all. */
export function salesByRepresentative(x:AnalyticsOverview|null):RepresentativeTable|null {
  const s=x?.insights?.salesByRepresentative
  if(!s)return null
  return s.status==="observed"?{status:"observed",label:s.label,formula:s.formula,representativeCount:s.representativeCount,unassignedRevenue:s.unassignedRevenue,rows:s.rows}
    :{status:"not_available",reason:s.reason,reasonCode:s.reasonCode??null}
}

function rows(value:unknown,key:string,label:string,measure:string):Row[] {
  if(!Array.isArray(value))return []
  return value.flatMap(v=>{const r=record(v);if(!r||typeof r[key]!=="string"||typeof r[label]!=="string")return []
    return [{key:r[key] as string,label:r[label] as string,value:numberOrNull(r[measure])}]})
}
const measure=(id:string,label:string,unit:Unit,read:(x:AnalyticsOverview)=>Row[])=>({id,label,unit,read})
const moduleMeasure=(mod:string,array:string,key:string,labelKey:string,id:string,label:string,unit:Unit,fieldName:string)=>measure(id,label,unit,x=>rows(moduleData(x,mod)?.[array],key,labelKey,fieldName))
const topNote="Classements source non exhaustifs : une ligne absente en A ou B reste N/D, jamais zéro."
const months:Dimension={id:"month",label:"Mois (rang dans la période)",monthly:true,measures:[
  measure("revenue","CA HT","TND",x=>rows(x.insights?.months,"month","month","revenue")),
  measure("docs","Documents","nb",x=>rows(x.insights?.months,"month","month","documents")),
  measure("clients","Clients","nb",x=>rows(x.insights?.months,"month","month","customers")),
]}
const customers:Dimension={id:"clients",label:"Clients (Top 10)",note:topNote,measures:[
  measure("revenue","CA HT","TND",x=>rows(x.insights?.topCustomers,"id","name","revenue")),
  measure("docs","Documents","nb",x=>rows(x.insights?.topCustomers,"id","name","documents")),
  measure("share","Part du CA","%",x=>rows(x.insights?.topCustomers,"id","name","sharePercent")),
  measure("recency","Récence","j",x=>rows(x.insights?.topCustomers,"id","name","daysSinceLastPurchase")),
]}
const products:Dimension={id:"products",label:"Articles (Top 15)",note:topNote,measures:[
  moduleMeasure("articles","topProducts","id","label","revenue","CA HT","TND","revenue"),
  moduleMeasure("articles","topProducts","id","label","qty","Quantité","u","quantity"),
  moduleMeasure("articles","topProducts","id","label","margin",MARGIN_GLOSSARY.markRate.label,"%","marginPercent"),
  moduleMeasure("articles","topProducts","id","label","docs","Documents","nb","documents"),
]}
const representativeRows=(x:AnalyticsOverview)=>{const s=x.insights?.salesByRepresentative;return s&&s.status==="observed"?s.rows:undefined}
const representatives:Dimension={id:"representatives",label:"Commerciaux",measures:[
  measure("revenue","CA HT","TND",x=>rows(representativeRows(x),"representative","representative","revenue")),
  measure("invoices","Factures","nb",x=>rows(representativeRows(x),"representative","representative","invoices")),
  measure("share","Part du CA","%",x=>rows(representativeRows(x),"representative","representative","sharePercent")),
]}
const family:Dimension={id:"family",label:"Familles",measures:[
  moduleMeasure("margin","byFamily","family","family","margin","Marge brute","TND","margin"),
  moduleMeasure("margin","byFamily","family","family","revenue","CA HT","TND","revenue"),
  moduleMeasure("margin","byFamily","family","family","rate",MARGIN_GLOSSARY.markRate.label,"%","marginPercent"),
  moduleMeasure("margin","byFamily","family","family","missing","Lignes sans coût","nb","missingCostRows"),
]}
const marginMonths:Dimension={id:"marginMonths",label:"Mois (rang dans la période)",monthly:true,measures:[
  moduleMeasure("margin","months","month","month","margin","Marge brute","TND","margin"),
  moduleMeasure("margin","months","month","month","rate",MARGIN_GLOSSARY.markRate.label,"%","marginPercent"),
]}
const debtAging:Dimension={id:"aging",label:"Tranches de retard",measures:[
  moduleMeasure("debtPortfolio","buckets","key","label","amount","Encours","TND","amount"),
  moduleMeasure("debtPortfolio","buckets","key","label","docs","Pièces","nb","documents"),
]}
const debtors:Dimension={id:"debtors",label:"Débiteurs (Top 50)",note:topNote+" Clé = agence + client.",measures:[
  measure("outstanding","Encours","TND",x=>{const a=moduleData(x,"debtPortfolio")?.topDebtors;return Array.isArray(a)?a.flatMap(v=>{const r=record(v);return r&&typeof r.id==="string"&&typeof r.agency==="string"&&typeof r.name==="string"?[{key:JSON.stringify([r.agency,r.id]),label:r.name+" · "+r.agency,value:numberOrNull(r.outstanding)}]:[]}):[]}),
  measure("overdue","Échu","TND",x=>{const a=moduleData(x,"debtPortfolio")?.topDebtors;return Array.isArray(a)?a.flatMap(v=>{const r=record(v);return r&&typeof r.id==="string"&&typeof r.agency==="string"&&typeof r.name==="string"?[{key:JSON.stringify([r.agency,r.id]),label:r.name+" · "+r.agency,value:numberOrNull(r.overdue)}]:[]}):[]}),
]}
const cashMonths:Dimension={id:"cashMonths",label:"Mois (rang dans la période)",monthly:true,measures:[
  moduleMeasure("cash","months","month","month","cash","Encaissements","TND","amount"),
  moduleMeasure("cash","months","month","month","count","Règlements","nb","count"),
]}
const purchaseMonths:Dimension={id:"purchaseMonths",label:"Mois (rang dans la période)",monthly:true,measures:[
  moduleMeasure("purchases","months","month","month","amount","Achats HT","TND","amount"),
  moduleMeasure("purchases","months","month","month","documents","Factures","nb","documents"),
]}
const suppliers:Dimension={id:"suppliers",label:"Fournisseurs (Top 50)",note:topNote,measures:[
  moduleMeasure("purchases","topSuppliers","id","label","amount","Achats HT","TND","amount"),
  moduleMeasure("purchases","topSuppliers","id","label","documents","Factures","nb","documents"),
  moduleMeasure("purchases","topSuppliers","id","label","share","Part des achats","%","sharePercent"),
  moduleMeasure("purchases","topSuppliers","id","label","lag","Délai documentaire","j","averageOrderToInvoiceDays"),
]}
const stock:Dimension={id:"stock",label:"Positions (Top 15)",note:topNote+" Photographie à l’arrêté; pas d’historique inventé.",measures:[
  measure("value","Valeur","TND",x=>{const a=moduleData(x,"stock")?.topByValue;return Array.isArray(a)?a.flatMap(v=>{const r=record(v);return r&&typeof r.reference==="string"&&typeof r.agency==="string"?[{key:JSON.stringify([r.agency,r.reference]),label:String(r.product??r.reference)+" · "+r.agency,value:numberOrNull(r.value)}]:[]}):[]}),
  measure("quantity","Disponible","u",x=>{const a=moduleData(x,"stock")?.topByValue;return Array.isArray(a)?a.flatMap(v=>{const r=record(v);return r&&typeof r.reference==="string"&&typeof r.agency==="string"?[{key:JSON.stringify([r.agency,r.reference]),label:String(r.product??r.reference)+" · "+r.agency,value:numberOrNull(r.quantity)}]:[]}):[]}),
]}
export const ANALYSES:Record<BiView,AnalysisConfig>={
 summary:{label:"Synthèse générale",metrics:["revenue","margin","debt","inventory","cash","purchase","customers","documents","marginRate","basket","debtLate","belowReorder"],dimensions:[months,customers,family,suppliers]},
 sales:{label:"Ventes & CA",metrics:["revenue","invoices","basket","creditNoteRate","creditNotes","creditNoteAmount","invoicedRevenue","discount","discountRate","documents","customers","ttc","stamp","ttcGap","series","monthChange","months","salesRows"],dimensions:[months,customers,products,representatives]},
 clients:{label:"Clients",metrics:["revenue","customers","avgCustomer","top5","firstCustomer","basket","documents","recency"],dimensions:[customers,months]},
 articles:{label:"Articles & familles",metrics:["products","revenue","avgProduct","families","quantity","articleLinks","margin"],dimensions:[products,family]},
 margin:{label:"Rentabilité",metrics:["margin","marginRate","cost","costCoverage","markup","negativeMarginLines","negativeMarginLoss","knownCost","missingCost","families"],dimensions:[family,marginMonths],note:"Marge calculée uniquement sur les lignes à coûts connus. Les couvertures A/B sont affichées séparément."},
 orders:{label:"Commandes & devis",metrics:["quotes","orders","conversion","quotesOpen","toDeliver"],dimensions:[],note:"La source commune ne fournit pas encore les commandes et devis clients. Les KPI restent N/D."},
 receivables:{label:"Créances",metrics:["debt","debtLate","debtRate","debtOld","dso","settlementDays","debtOldRate","debtNotDue","debtClients","debtDocs","debtDelay","cohortDebt","cohortLate"],dimensions:[debtAging,debtors],note:"Encours = portefeuille à l’arrêté. Les créances de cohorte ne sont pas des soldes historiques. Une période sans arrêté reste N/D."},
 cash:{label:"Encaissements",metrics:["cash","cashDocs","cashAvg","collectionRate"],dimensions:[cashMonths]},
 stock:{label:"Stocks & dépôts",metrics:["inventory","positions","belowReorder","zeroStock","dormantStock","dormantStockShare","neverSoldStock","negativeStock","stockQty","pmpCoverage","rotation","reconciled"],dimensions:[stock],note:"Position actuelle seulement. Pour comparer deux agences, utilisez deux périodes contenant l’arrêté. Pas de valorisation historique inventée."},
 purchases:{label:"Achats",metrics:["purchase","purchaseDocs","purchaseOrders","purchaseAvg","suppliers","purchaseLag","receiptRate","lateDeliveries"],dimensions:[purchaseMonths,suppliers]},
 suppliers:{label:"Fournisseurs",metrics:["purchase","suppliers","purchaseLag","purchaseDocs","purchaseOrders","otif","receiptRate","lateDeliveries"],dimensions:[suppliers,purchaseMonths],note:"Le délai documenté commande → facture ne mesure pas le délai de livraison."},
 receipts:{label:"Réceptions & mouvements",metrics:["movements","inflows","outflows","reconciled","linkedOrders","linkedInvoices","incompleteLines","overInvoiced","receiptRate","otif"],dimensions:[],note:"Preuves documentaires liées lorsqu’elles existent; réceptions physiques non prouvées."},
 quality:{label:"Qualité & couverture",metrics:["costCoverage","missingCost","knownCost","warnings","salesRows","documents","pmpCoverage"],dimensions:[family,months]},
}
export function sameRevision(a:AnalyticsOverview,b:AnalyticsOverview):boolean {
  const x=a.snapshot,y=b.snapshot
  return x.source===y.source && x.sourceKind===y.sourceKind && x.isSynthetic===y.isSynthetic &&
    x.asOf===y.asOf && x.storage===y.storage &&
    (x.storage!=="postgres" || (typeof x.revision==="number" && x.revision===y.revision))
}
export function validScope(s:Scope):boolean {
  const dateValid=(v:string)=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v+"T00:00:00Z").toISOString().slice(0,10)===v
  return dateValid(s.from)&&dateValid(s.to)&&s.from<=s.to&&!!s.agency
}
export function previousScope(s:Scope):Scope {
  const from=Date.parse(s.from+"T00:00:00Z"),to=Date.parse(s.to+"T00:00:00Z"),day=86400000;
  if(!Number.isFinite(from)||!Number.isFinite(to)||to<from)return {...s};
  return {...s,from:new Date(from-(to-from+day)).toISOString().slice(0,10),to:new Date(from-day).toISOString().slice(0,10)}
}
const DAY=86400000
const dayNumber=(iso:string)=>Date.parse(iso+"T00:00:00Z")/DAY
/**
 * Length of a scope in days and how many of them fall on or before the data
 * cut-off. A scope that runs past the cut-off is only partly observed, so its
 * totals cannot be compared with those of a fully observed scope.
 */
export function scopeCoverage(s:Scope,asOf:string):{days:number;observed:number;partial:boolean}|null {
  if(!validScope(s)||!validScope({...s,from:asOf,to:asOf}))return null
  const days=dayNumber(s.to)-dayNumber(s.from)+1
  const observed=Math.max(0,Math.min(dayNumber(s.to),dayNumber(asOf))-dayNumber(s.from)+1)
  return {days,observed,partial:observed<days}
}
/** A cut at the data cut-off, B the period of equal length just before it. Null when A holds no observed day. */
export function alignedToCutoff(s:Scope,asOf:string):{A:Scope;B:Scope}|null {
  const coverage=scopeCoverage(s,asOf)
  if(!coverage||coverage.observed<1)return null
  const A=coverage.partial?{...s,to:asOf}:{...s}
  return {A,B:previousScope(A)}
}
/**
 * First month with sales in a response when it is later than the month the scope starts in:
 * the beginning of the scope is not documented, so its totals cover fewer months than asked.
 * Null when the scope is documented from its first month, or when this cannot be told (no
 * monthly list, or a list long enough to have been truncated by the server).
 */
export function undocumentedStart(x:AnalyticsOverview,s:Scope):string|null {
  const list=x.insights?.months
  if(!list||list.length===0||list.length>=36||!validScope(s))return null
  const first=list.map(m=>m.month).sort()[0]
  return /^\d{4}-\d\d$/.test(first)&&first>s.from.slice(0,7)?first:null
}
function monthOffset(month:string,from:string):number|null {
  if(!/^\d{4}-\d\d$/.test(month))return null;
  const [y,m]=month.split("-").map(Number),[sy,sm]=from.split("-").map(Number);
  return (y-sy)*12+m-sm
}
export function joinRows(a:Row[],b:Row[],scopeA:Scope,scopeB:Scope,monthly=false) {
  const map=new Map<string,{key:string;labelA:string|null;labelB:string|null;a:number|null;b:number|null}>()
  for(const [side,items,scope] of [["A",a,scopeA],["B",b,scopeB]] as const)for(const item of items){
    const offset=monthly?monthOffset(item.key,scope.from):null
    if(monthly&&(offset===null||offset<0||item.key>scope.to.slice(0,7)))continue
    const key=monthly?String(offset):item.key
    const r=map.get(key)??{key,labelA:null,labelB:null,a:null,b:null}
    if(side==="A"){r.labelA=item.label;r.a=item.value}else{r.labelB=item.label;r.b=item.value}
    map.set(key,r)
  }
  const result=[...map.values()].map(r=>({...r,label:monthly?[r.labelA??"—",r.labelB??"—"].join(" / "):r.labelA??r.labelB??r.key}))
  return monthly?result.sort((a,b)=>Number(a.key)-Number(b.key)):result.sort((a,b)=>(b.a??-Infinity)-(a.a??-Infinity)||a.label.localeCompare(b.label,"fr"))
}
