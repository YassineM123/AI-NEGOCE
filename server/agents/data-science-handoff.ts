/** Server-authoritative handoff of an individual Data Science finding.
 * A selector never contains client-supplied money, text, agent or action data.
 */
import crypto from 'node:crypto'
import {buildDecisionIntelligence} from '../decision-intelligence.js'
import {buildDecisionForecasts} from '../decision-forecasts.js'
import type {Dataset,Filters} from '../services.js'
import type {AgentKey,MissionToolFact} from './workspace.js'
export const HANDOFF_KINDS=['stock','cash','customer','affinity','profit','supplier','purchase_price','forecast'] as const
export type HandoffKind=typeof HANDOFF_KINDS[number]
export type HandoffSelector={kind:HandoffKind;agency:string;keys:string[]}
export type DataScienceOrigin={version:'ds-handoff-v1';snapshotId:string;source:string;asOf:string;fingerprint:string;selection:HandoffSelector;recommendationId:string;fact:MissionToolFact}
export type HandoffCandidate={agent:Exclude<AgentKey,'director'>;title:string;fact:MissionToolFact}
const money=(n:number|null)=>n===null?'N/D':n.toFixed(3)+' TND'
const pct=(n:number|null)=>n===null?'N/D':n.toFixed(1)+' %'
const short=(s:string,n=160)=>s.slice(0,n)
const equal=(a:string[],b:string[])=>a.length===b.length&&a.every((x,i)=>x===b[i])
function candidate(agent:HandoffCandidate['agent'],title:string,explanation:string,actionType:string,evidence:string[]):HandoffCandidate{
 const t=short(title,150)
 return {agent,title:t,fact:{title:t,explanation:short(explanation,850),actionType,evidence:evidence.map(x=>short(x,240)).slice(0,10)}}
}
/** Use only rows actually returned by the backend bounded decision tables. */
export function resolveDataScienceHandoff(data:Dataset,filters:Filters,selector:HandoffSelector):HandoffCandidate|null{
 const {agency,kind,keys}=selector
 if(agency==='all'||(filters.agencies&&filters.agencies!=='*'&&!filters.agencies.includes(agency)))return null
 if(kind==='forecast'){
  const result=buildDecisionForecasts(data,filters)
  for(const r of result.rows){if(r.agency!==agency||r.status!=='backtested_pilot')continue
   const p=r.predictions.find(p=>equal(keys,[r.kind,r.dimension,r.label,p.month]));if(!p)continue
   return candidate(r.kind==='collections'?'financial_strategy':'revenue_growth','Examiner prévision '+r.label+' · '+p.month,
    `Prévision pilote ${r.kind==='collections'?'d’encaissements documentaires':'de ventes HT'} : ${money(p.amountTnd)} (${money(p.lowerTnd)} à ${money(p.upperTnd)}, bande empirique 5–95 % des erreurs observées, non calibrée). Modèle ${r.model}, WAPE ${pct(r.wape===null?null:r.wape*100)} contre ${pct(r.baselineWape===null?null:r.baselineWape*100)} pour la référence naïve ${r.admission.referenceName??'N/D'} ; vérifier historique et contexte. Aucun engagement financier ni objectif approuvé.`,
    'review_forecast',[`forecast:${r.kind}:${agency}:${r.dimension}:${r.label}:${p.month}`])
  }
  return null
 }
 const d=buildDecisionIntelligence(data,filters)
 if(kind==='stock'){
  const r=d.stock.rows.find(r=>r.agency===agency&&equal(keys,[r.reference]));if(!r||!(r.shortage>0||r.surplus>0||r.dormantCandidate||r.stockStatus==='never_sold'))return null
  // Deliberately do not persist other agencies' stock or transfer quantities in a one-agency dossier.
  // DS-05: a dormant or never-sold article is reviewed as such, never as a replenishment.
  if(r.stockStatus==='dormant'||r.stockStatus==='never_sold')return candidate('supply_chain_intelligence','Examiner stock '+r.reference,
   `Article ${r.product} ; ${r.stockStatusLabel} ; stock ${r.quantity}, seuil ERP ${r.threshold}, dernière vente ${r.lastSale??'aucune sur l’historique disponible'}. Aucun réapprovisionnement proposé : vérifier le référencement, le seuil et l’écoulement du stock avant décision. Aucun achat ou transfert créé.`,
   'review_dormant_stock',[`stock:${agency}:${r.reference}`])
  return candidate('supply_chain_intelligence','Examiner stock '+r.reference,
   `Article ${r.product} ; stock ${r.quantity}, seuil ERP ${r.threshold}, écart au seuil ERP ${r.shortage}, surplus local indicatif ${r.surplus}. Vérifier réservations, unités, disponibilités et éventuel transfert avec les deux agences avant décision. Aucun achat ou transfert créé.`,
   'review_stock_replenishment',[`stock:${agency}:${r.reference}`])
 }
 if(kind==='cash'){
  const r=d.cash.rows.find(r=>r.agency===agency&&equal(keys,[r.invoiceId]));if(!r)return null
  return candidate('financial_strategy','Examiner échéance '+r.invoiceId,
   `Client ${r.customer} ; facture ${r.invoiceId} ; échéance ${r.dueDate} ; encours ${money(r.outstandingTnd)} ; retard ${r.daysOverdue} j. Vérifier paiements déjà reçus, litiges et consentement avant éventuelle relance manuelle.`,
   'review_receivable',[`invoice:${agency}:${r.invoiceId}`])
 }
 if(kind==='customer'){
  const r=d.customers.rows.find(r=>r.agency===agency&&equal(keys,[r.customerId]));if(!r)return null
  return candidate('revenue_growth','Examiner client '+r.customer,
   `RFM : dernière vente ${r.lastPurchase}, récence ${r.recencyDays} j, ${r.frequency} facture(s), CA net ${money(r.netRevenueTnd)}, segment ${r.segment}. ${r.action} ; segment descriptif, pas probabilité de churn.`,
   'review_customer',[`customer:${agency}:${r.customerId}`])
 }
 if(kind==='affinity'){
  const r=d.affinity.rows.find(r=>r.agency===agency&&equal(keys,[r.a,r.b]));if(!r)return null
  return candidate('revenue_growth','Examiner ventes croisées '+r.nameA+' / '+r.nameB,
   `Association de panier : ${r.count} co-occurrences sur ${r.baskets} paniers (${r.expectedCooccurrences} attendues sous indépendance), support ${pct(r.support*100)}, confiance A→B ${pct(r.confidenceAB*100)}, lift ${r.lift}, test exact avec contrôle des fausses découvertes (q = ${r.qValue}). Vérifier marge et stock ; association descriptive non causale.`,
   'review_cross_sell',[`product:${agency}:${r.a}`,`product:${agency}:${r.b}`])
 }
 if(kind==='profit'){
  const r=[...d.profitability.clients,...d.profitability.products].find(r=>r.agency===agency&&equal(keys,[r.dimension,r.id]));if(!r||r.grossMarginTnd===null||r.coveragePercent!==100)return null
  return candidate('business_strategy','Examiner rentabilité '+r.label,
   `CA net ${money(r.revenueTnd)}, marge brute ${money(r.grossMarginTnd)}, taux ${pct(r.marginPercent)}. Les coûts exposés sont complets pour ce groupe. Vérifier remises, conditions et coûts ; aucun changement tarifaire automatique.`,
   'review_profitability',[`${r.dimension}:${agency}:${r.id}`])
 }
 if(kind==='supplier'){
  const r=d.suppliers.rows.find(r=>r.agency===agency&&equal(keys,[r.supplierId]));if(!r)return null
  return candidate('supply_chain_intelligence','Examiner fournisseur '+r.supplier,
   `${r.documentCount} facture(s) fournisseur, montant ${money(r.amountTnd)}, délai documentaire moyen ${r.meanDocumentLagDays} j. Ce délai ne mesure pas la livraison ; vérifier les conditions et réceptions physiques.`,
   'review_supplier',[`supplier:${agency}:${r.supplierId}`])
 }
 if(kind==='purchase_price'){
  const r=d.suppliers.prices.find(r=>r.agency===agency&&equal(keys,[r.productId,r.sku]));if(!r)return null
  return candidate('supply_chain_intelligence','Examiner prix achat '+r.sku,
   `Prix documentaires de ${money(r.lowestObservedTnd)} à ${money(r.highestObservedTnd)} auprès de ${r.suppliers} fournisseur(s). Écart ${money(r.spreadTnd)}. Vérifier unités, dates, conditions et disponibilité avant arbitrage.`,
   'review_supplier_price',[`product:${agency}:${r.productId}`,`sku:${agency}:${r.sku}`])
 }
 return null
}
export function makeDataScienceOrigin(selection:HandoffSelector,snapshotId:string,source:string,asOf:string,fingerprint:string,fact:MissionToolFact):DataScienceOrigin{
 const recommendationId=crypto.createHash('sha256').update(JSON.stringify({selection,fingerprint,fact})).digest('hex')
 return {version:'ds-handoff-v1',snapshotId,source,asOf,fingerprint,selection,recommendationId,fact}
}
export const sameDataScienceFact=(a:MissionToolFact,b:MissionToolFact)=>JSON.stringify(a)===JSON.stringify(b)
export const DS_HANDOFF_TOOL='data_science.recommendation_review'
