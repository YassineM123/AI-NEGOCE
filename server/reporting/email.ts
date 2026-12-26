import type { SavedReport } from "./model.js"
import { reportPdf } from "./exports.js"
import type { DeliveryStatus } from "../agents/alert-delivery.js"
type Env=Record<string,string|undefined>
function configuration(org:string,agency:string,env:Env){
  if(env.NODE_ENV==="production"||env.AGENTIC_REPORT_EMAIL_SANDBOX!=="1"||org!==(env.ERP_SANDBOX_ORGANIZATION||"demo-fictive")||agency==="all")return null
  try{
    const url=new URL(env.AGENTIC_REPORT_EMAIL_WEBHOOK??"")
    const token=env.AGENTIC_REPORT_EMAIL_TOKEN
    if(url.protocol!=="https:"||url.username||url.password||url.hash||!token||token.length<16)return null
    const route=JSON.parse(env.AGENTIC_ALERT_ROUTES_JSON??"{}")
    const own=(o:unknown,k:string):unknown=>o&&typeof o==="object"&&Object.prototype.hasOwnProperty.call(o,k)?(o as Record<string,unknown>)[k]:null
    const recipient=own(own(own(route,org),agency),"email")
    if(typeof recipient!=="string"||recipient.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(recipient))return null
    return {url:url.toString(),token,recipient}
  }catch{return null}
}
export const reportEmailConfigured=(org:string,agency:string,env:Env=process.env)=>!!configuration(org,agency,env)
export async function dispatchReportEmail(org:string,r:SavedReport,env:Env=process.env,send:typeof fetch=fetch):Promise<{status:Exclude<DeliveryStatus,"queued"|"sending"|"cancelled">;code:string}>{
  const config=configuration(org,r.agency,env)
  if(!config||!r.synthetic||r.source.includes("Database/extractions")||r.scope==="*"||r.scope.length!==1||r.scope[0]!==r.agency||r.email?.status!=="sending")return {status:"unconfigured",code:"SANDBOX_RELAY_NOT_CONFIGURED"}
  try{
    const response=await send(config.url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+config.token,"Idempotency-Key":r.email.id},
      body:JSON.stringify({channel:"email",recipient:config.recipient,subject:"AI-NÉGOCE — Rapport de démonstration",
        message:"Rapport analytique sandbox en pièce jointe. Aucune exécution ERP.",
        attachment:{filename:"AI-NEGOCE-"+r.id+".pdf",mimeType:"application/pdf",base64:reportPdf(r).toString("base64")},notificationId:r.email.id})})
    return response.ok?{status:"accepted",code:"RELAY_ACCEPTED_NOT_DELIVERY_CONFIRMED"}:
      response.status>=500||response.status===408?{status:"unknown",code:"RELAY_RESULT_UNCERTAIN"}:{status:"failed",code:"RELAY_REJECTED"}
  }catch{return {status:"unknown",code:"RELAY_RESULT_UNCERTAIN"}}
}
