import type { AgencyScope } from "../auth.js"
import { proposeTransferCandidates } from "./decision-support.js"
import {replenishmentReviewPlan} from "./specialist-action-plans.js"
import type { Dataset } from "../services.js"
import {
  amount, ensureLimit, finding, inventoryInScope, snapshot, sumMoney, periodContainsSnapshot,
  type AgentReport, type Evidence, type ReportPeriod,
} from "./common.js"

/**
 * SCA — position-level reorder review.
 * Reorder point is an input from the dataset, NOT an ML forecast.
 */
export function analyzeSupplyChain(input: {
  scope: AgencyScope; dataset: Dataset; limit?: number; period?:ReportPeriod
}): AgentReport {
  const limit = input.limit ?? 20
  ensureLimit(limit)
  const snap = snapshot(input.dataset, input.scope,input.period)
  const rows = inventoryInScope(input.dataset,input.scope,input.period)
  const snapshotApplicable=periodContainsSnapshot(input.dataset.metadata.asOf,input.period)
  const validThreshold = rows.filter((r) =>
    Number.isFinite(r.quantity) && Number.isFinite(r.reorderPoint) && r.reorderPoint > 0
  )
  const lowStock = validThreshold.filter((r) => r.quantity < r.reorderPoint)
    .sort((a,b) => {
      const aRisk = a.quantity <= 0 ? 2 : a.quantity <= a.reorderPoint / 2 ? 1 : 0
      const bRisk = b.quantity <= 0 ? 2 : b.quantity <= b.reorderPoint / 2 ? 1 : 0
      return bRisk-aRisk || a.agency.localeCompare(b.agency) || a.reference.localeCompare(b.reference)
    })
  const availableInventory = rows.filter((r) => Number.isFinite(r.quantity) && r.quantity >= 0 && Number.isFinite(r.unitCost) && r.unitCost >= 0)
  const missingCost = lowStock.filter((r) => !Number.isFinite(r.unitCost) || r.unitCost < 0)
  const scenarios = [
    {
      id:"RESTORE_MINIMUM",
      label:"Coût indicatif : revenir au seuil de commande",
      assumption:"Simple écart au point de réapprovisionnement, sans lead time, MOQ, disponibilité fournisseur, TVA ni transport.",
      valueTnd:rows.length>0 && lowStock.every((r)=>Number.isFinite(r.unitCost)&&r.unitCost>=0)
        ? sumMoney(lowStock.map((r)=> Math.ceil(r.reorderPoint-r.quantity)*r.unitCost))
        : null,
    },
  ]
  const transferOptions=proposeTransferCandidates(input.dataset,input.scope,input.period)
  const findings = lowStock.slice(0,limit).map((row,index) => {
    const missingQty=Math.max(0,Math.ceil(row.reorderPoint-row.quantity))
    const priority = row.quantity <= 0 ? "high" : row.quantity <= row.reorderPoint/2 ? "high" : "medium"
    const evidence:Evidence[]=[{type:"stock_position",id:row.reference,agency:row.agency}]
    return finding(
      "SCA-"+(index+1).toString().padStart(3,"0"),
      "Réapprovisionnement à étudier : "+row.product+" ("+row.agency+")",
      priority,
      "Disponible source : "+row.quantity+" ; seuil : "+row.reorderPoint+
      " ; écart minimal : "+missingQty+". Contrôler les mouvements, les réservations et les commandes en cours avant achat.",
      "prepare_purchase_request",evidence,
      // Gap to the ERP threshold valued at the documented unit cost; null when the cost is unknown.
      Number.isFinite(row.unitCost)&&row.unitCost>=0
        ?{amountTnd:missingQty*row.unitCost,basis:"gap_to_erp_threshold_at_unit_cost"}
        :{amountTnd:null,basis:"unit_cost_missing"}
    )
  })
  for(const opt of transferOptions.candidates.slice(0,Math.max(0,limit-findings.length))){
    findings.push(finding("SCA-TR-"+(findings.length+1),"Transfert candidat à vérifier : "+opt.sku+
      " ("+opt.fromAgency+" → "+opt.toAgency+")","medium",
      "Quantité indicative "+opt.proposedUnits+" unités. Vérifier réservations, transit, prix et temps de transfert.",
      "review_transfer_option",opt.evidence.map(e=>({
        type:"stock_position" as const,id:e.reference,agency:e.agency,
      })),{amountTnd:null,basis:"transfer_value_not_costed"}))
  }
  return {
    agent:"supply_chain_intelligence",
    status:rows.length?"ok":"no_data",
    executionMode:"read_only",
    snapshot:snap,
    metrics:{
      stockPositions:snapshotApplicable?rows.length:null,
      lowStockPositions:snapshotApplicable?lowStock.length:null,
      emptyStockPositions:snapshotApplicable?validThreshold.filter((r)=>r.quantity<=0).length:null,
      positionsWithMissingThreshold:snapshotApplicable?rows.length-validThreshold.length:null,
      indicativeStockValueTnd:availableInventory.length
        ? sumMoney(availableInventory.map((r)=>r.quantity*r.unitCost))
        : null,
      indicativeReorderCostTnd:scenarios[0].valueTnd,
    },
    findings,
    scenarios,
    decisionSupport:{transferCandidates:transferOptions,
      replenishment:replenishmentReviewPlan(input.dataset,input.scope,input.period,limit)},
    warnings:[
      ...(!rows.length && (input.period?.from||input.period?.to) ? ["Stock historique non disponible : le snapshot au "+snap.asOf+" est hors de la période demandée."] : []),
      "Réapprovisionnement calculé sur seuil existant ; pas de prévision de demande, de délai fournisseur ou de disponibilité réservée.",
      "Aucun bon de commande ERP n'est créé : chaque proposition reste un brouillon.",
      ...(rows.length-validThreshold.length > 0 ? ["Certaines positions sans seuil valide sont exclues du classement."] : []),
      ...(missingCost.length > 0 ? ["Coût des achats incomplet : valeur de réapprovisionnement indisponible."] : []),
      ...(rows.length===0 ? ["Aucune position stock disponible : ne pas conclure à l'absence de rupture."] : []),
    ],
  }
}
