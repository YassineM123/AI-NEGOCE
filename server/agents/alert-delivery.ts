/** Optional outbound sandbox relay. Never send evidence, financial amounts or customer identifiers. */
export const ALERT_CHANNELS=["email","whatsapp"] as const
export type AlertChannel=typeof ALERT_CHANNELS[number]
export type DeliveryStatus="queued"|"sending"|"accepted"|"failed"|"unknown"|"unconfigured"|"cancelled"
export type AlertDelivery={id:string;signalId:string;agency:string;channel:AlertChannel;status:DeliveryStatus;
  createdAt:string;updatedAt:string;leaseUntil?:string;code?:string}
type Env=Record<string,string|undefined>
const MESSAGE="Une nouvelle alerte est disponible dans AI-NÉGOCE. Connectez-vous au Centre d’actions pour la consulter."
function route(env:Env,org:string,agency:string,channel:AlertChannel):{url:string;secret:string;recipient:string}|null {
  if(env.NODE_ENV==="production"||env.AGENTIC_ALERT_EXTERNAL_SANDBOX!=="1"||
    org!==(env.ERP_SANDBOX_ORGANIZATION||"demo-fictive"))return null
  try{
    const prefix=channel==="email"?"AGENTIC_ALERT_EMAIL":"AGENTIC_ALERT_WHATSAPP"
    const url=new URL(env[prefix+"_WEBHOOK"]||"")
    if(url.protocol!=="https:"||url.username||url.password||url.hash)return null
    const secret=env[prefix+"_TOKEN"]
    if(!secret||secret.length<16)return null
    const routes:unknown=JSON.parse(env.AGENTIC_ALERT_ROUTES_JSON||"{}")
    if(!routes||typeof routes!=="object"||Array.isArray(routes)||!Object.prototype.hasOwnProperty.call(routes,org))return null
    const tenant=(routes as Record<string,unknown>)[org]
    if(!tenant||typeof tenant!=="object"||Array.isArray(tenant)||!Object.prototype.hasOwnProperty.call(tenant,agency))return null
    const branch=(tenant as Record<string,unknown>)[agency]
    if(!branch||typeof branch!=="object"||Array.isArray(branch)||!Object.prototype.hasOwnProperty.call(branch,channel))return null
    const recipient=(branch as Record<string,unknown>)[channel]
    if(typeof recipient!=="string"||recipient.length>254||
      !(channel==="email"?/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient):/^\+[1-9]\d{7,14}$/.test(recipient)))return null
    return {url:url.toString(),secret,recipient}
  }catch{return null}
}
export function configuredAlertChannels(env:Env,org:string,agencies:string[]){
  return agencies.map(agency=>({agency,email:!!route(env,org,agency,"email"),whatsapp:!!route(env,org,agency,"whatsapp")}))
}
export async function dispatchAlertDelivery(org:string,item:AlertDelivery,env:Env=process.env,send:typeof fetch=fetch):
  Promise<{status:Exclude<DeliveryStatus,"queued"|"sending"|"cancelled">;code:string}>{
  const cfg=route(env,org,item.agency,item.channel)
  if(!cfg)return {status:"unconfigured",code:"RELAY_NOT_CONFIGURED"}
  try{
    const response=await send(cfg.url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(8000),
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+cfg.secret,"Idempotency-Key":item.id},
      body:JSON.stringify({channel:item.channel,recipient:cfg.recipient,message:MESSAGE,notificationId:item.id})})
    if(response.ok)return {status:"accepted",code:"RELAY_ACCEPTED_NOT_DELIVERY_CONFIRMED"}
    if(response.status>=500||response.status===408)return {status:"unknown",code:"RELAY_RESULT_UNCERTAIN"}
    return {status:"failed",code:"RELAY_REJECTED"}
  }catch{return {status:"unknown",code:"RELAY_RESULT_UNCERTAIN"}}
}
