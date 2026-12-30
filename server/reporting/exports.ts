import { SECTION_LABELS, reportFingerprint, type SavedReport, type Metric } from "./model.js"

const fmt=(m:Metric)=>m.value===null?"N/D":typeof m.value==="number"?
  new Intl.NumberFormat("fr-TN",{minimumFractionDigits:m.unit==="TND"?3:0,maximumFractionDigits:m.unit==="TND"?3:2}).format(m.value)+(m.unit?" "+m.unit:""):
  m.value
/** Stored fingerprint, or the same hash recomputed for a report saved before it existed (REP-01). */
export const fingerprintOf=(r:SavedReport)=>r.fingerprint??reportFingerprint(r)
// REP-04 — the PDF uses the standard Helvetica font (WinAnsi / Latin-1): no Unicode font is
// embedded and none is shipped with the repository. A character outside Latin-1 is therefore
// transliterated when an exact Latin equivalent exists, otherwise replaced by the visible
// marker "[?]" and counted, so the page says that something is missing instead of dropping it.
const PDF_EQUIVALENT:Record<string,string>={"’":"'","‘":"'","‚":",","“":'"',"”":'"',"„":'"',"–":"-","—":"-","−":"-","‑":"-","→":" > ","←":" < ","…":"...","œ":"oe","Œ":"OE","Ł":"L","ł":"l","ı":"i","Đ":"D","đ":"d","≥":">=","≤":"<=","≠":"!=","•":"-","€":"EUR","\u202f":" ","\u2009":" ","\u200a":" ","\t":" "}
export const PDF_LOST_MARK="[?]"
export function pdfSafeText(s:string):{text:string;lost:number}{
  let text="",lost=0,marked=false
  for(const ch of s){
    let out=PDF_EQUIVALENT[ch]??ch
    if(/[^\x20-\x7e\xa0-\xff]/.test(out)){
      // Latin letter carrying a diacritic unknown to Latin-1 (ş, ł, ő…): keep the base letter.
      const base=out.normalize("NFKD").replace(/\p{M}/gu,"")
      out=base&&!/[^\x20-\x7e\xa0-\xff]/.test(base)?base:""
    }
    if(out){text+=out;marked=false}
    else{lost++;if(!marked){text+=PDF_LOST_MARK;marked=true}}
  }
  return {text,lost}
}
function wrap(s:string,max:number){
  const lines:string[]=[]
  let line=""
  for(const word of s.split(/\s+/)){
    if(line&&line.length+word.length+1>max){lines.push(line);line=""}
    if(word.length>max){while(line.length+word.length>max&&line){lines.push(line);line=""}
      for(let i=0;i<word.length;i+=max){const part=word.slice(i,i+max);if(part.length===max)lines.push(part);else line=part}
    }else line+=(line?" ":"")+word
  }
  if(line)lines.push(line)
  return lines
}
/** Native text PDF, A4, paginated, selectable text, no provider or remote fonts. */
export function reportPdf(r:SavedReport):Buffer{
  const pages:string[][]=[],fingerprint=fingerprintOf(r)
  let page:string[]=[],y=740,lost=0
  const text=(s:string,x:number,at:number,size=10,bold=false,color="0.13 0.19 0.28")=>{
    const safe=pdfSafeText(s);lost+=safe.lost
    page.push(`BT /${bold?"F2":"F1"} ${size} Tf ${color} rg 1 0 0 1 ${x} ${at} Tm <${Buffer.from(safe.text,"latin1").toString("hex")}> Tj ET`)
  }
  const rect=(x:number,y:number,w:number,h:number,color:string)=>page.push(`${color} rg ${x} ${y} ${w} ${h} re f`)
  function begin(){
    page=[];pages.push(page);y=740
    rect(0,770,595,72,"0.055 0.13 0.24")
    text("AI-NÉGOCE  |  INTELLIGENCE SUITE",40,806,13,true,"1 1 1")
    text(r.synthetic?"SANDBOX - LECTURE SEULE":"RAPPORT ANALYTIQUE - LECTURE SEULE",40,784,10,false,"0.74 0.85 0.98")
    rect(40,39,515,1,"0.82 0.87 0.92")
    text("Snapshot "+r.snapshotId,40,26,8)
    text("Page "+pages.length,500,26,8)
    text("Empreinte SHA-256 "+fingerprint,40,14,7)
  }
  function ensure(h:number){if(y-h<62)begin()}
  function paragraph(s:string,size=10,bold=false,max=Math.floor(515/(size*.96))){for(const l of wrap(s,max)){ensure(size+6);text(l,40,y,size,bold);y-=size+6}}
  begin()
  paragraph(r.title,20,true,25)
  paragraph("Périmètre : "+(r.scope==="*"?"Toutes les agences":r.scope.join(", ")))
  paragraph("Période demandée : "+r.from+" au "+r.to+" | Données jusqu'au "+r.effectiveTo)
  paragraph("Source : "+r.source+" | Arrêté : "+r.asOf)
  paragraph("Généré : "+r.createdAt+" | ID : "+r.id,9,false,58)
  paragraph("Révision du jeu de données : "+(r.datasetRevision??"N/D")+" | Empreinte du contenu (SHA-256) :",9,false,90)
  paragraph(fingerprint,9,false,90)
  y-=12
  for(const section of r.sections){
    ensure(62);rect(40,y-7,515,25,"0.90 0.94 0.98");text(section.title,50,y,12,true);y-=33
    for(const m of section.metrics){
      const lines=wrap(m.label,27),values=wrap(fmt(m),24),notes=m.note?wrap(m.note,62):[]
      const h=Math.max(lines.length,values.length)*14+notes.length*11+8
      ensure(h);const top=y
      lines.forEach((s,i)=>text(s,50,top-i*14,10))
      values.forEach((s,i)=>text(s,320,top-i*14,10,true))
      y-=Math.max(lines.length,values.length)*14
      notes.forEach(s=>{text(s,50,y,8,false,"0.38 0.44 0.51");y-=11})
      rect(40,y,515,0.4,"0.88 0.90 0.93");y-=8
    }y-=14
  }
  ensure(42);paragraph("Limites et qualité des données",12,true)
  r.warnings.forEach(w=>paragraph("- "+w,9,false,58))
  if(lost>0)paragraph("- "+lost+" caractère(s) hors Latin-1 (alphabet arabe, par exemple) ne peuvent pas être imprimés par ce PDF et sont remplacés par "+PDF_LOST_MARK+". Le texte exact figure dans l'export XLSX et dans le rapport JSON.",9,false,58)
  const objects:Buffer[]=[]
  const push=(s:string)=>objects.push(Buffer.from(s,"ascii"))
  push("<< /Type /Catalog /Pages 2 0 R >>")
  push("<< /Type /Pages /Count "+pages.length+" /Kids ["+pages.map((_,i)=>(5+i*2)+" 0 R").join(" ")+"] >>")
  push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
  push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
  pages.forEach((p,i)=>{
    const stream=p.join("\n")+"\n"
    push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents "+(6+i*2)+" 0 R >>")
    push("<< /Length "+Buffer.byteLength(stream)+" >>\nstream\n"+stream+"endstream")
  })
  const out:Buffer[]=[Buffer.from("%PDF-1.4\n","ascii")];const offsets=[0];let length=out[0].length
  objects.forEach((o,i)=>{offsets.push(length);const b=Buffer.concat([Buffer.from((i+1)+" 0 obj\n"),o,Buffer.from("\nendobj\n")]);out.push(b);length+=b.length})
  out.push(Buffer.from("xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+length+"\n%%EOF\n"))
  return Buffer.concat(out)
}

const xml=(s:string)=>s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")
const head='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
const ns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
const rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const pkg="http://schemas.openxmlformats.org/package/2006/relationships"
type Cell={value:string|number|null;style?:number}
const cell=(value:Cell["value"],style?:number):Cell=>({value,style})
const worksheet=(rows:Cell[][])=>head+`<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="47" customWidth="1"/><col min="2" max="2" width="32" customWidth="1"/><col min="3" max="3" width="16" customWidth="1"/><col min="4" max="4" width="65" customWidth="1"/></cols><sheetData>`+
  rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((c,j)=>{
    const addr=String.fromCharCode(65+j)+(i+1),s=c.style?' s="'+c.style+'"':""
    // Explicit inline strings (even if they begin with "="): no formulas.
    return typeof c.value==="number"?'<c r="'+addr+'"'+s+'><v>'+c.value+'</v></c>':'<c r="'+addr+'"'+s+' t="inlineStr"><is><t xml:space="preserve">'+xml(c.value??"N/D")+'</t></is></c>'
  }).join("")+"</row>").join("")+"</sheetData></worksheet>"
const CRC=Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0})
function zip(files:Record<string,string>){
  const blocks:Buffer[]=[],central:Buffer[]=[];let offset=0
  for(const [name,source] of Object.entries(files)){
    const n=Buffer.from(name),b=Buffer.from(source);let c=0xffffffff
    for(const v of b)c=CRC[(c^v)&255]^(c>>>8)
    c=(c^0xffffffff)>>>0
    const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(33,12);local.writeUInt32LE(c,14);local.writeUInt32LE(b.length,18);local.writeUInt32LE(b.length,22);local.writeUInt16LE(n.length,26)
    const h=Buffer.alloc(46);h.writeUInt32LE(0x02014b50,0);h.writeUInt16LE(20,4);h.writeUInt16LE(20,6);h.writeUInt16LE(33,14);h.writeUInt32LE(c,16);h.writeUInt32LE(b.length,20);h.writeUInt32LE(b.length,24);h.writeUInt16LE(n.length,28);h.writeUInt32LE(offset,42)
    blocks.push(local,n,b);central.push(h,n);offset+=local.length+n.length+b.length
  }
  const centralSize=central.reduce((n,b)=>n+b.length,0),count=Object.keys(files).length
  const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(count,8);e.writeUInt16LE(count,10);e.writeUInt32LE(centralSize,12);e.writeUInt32LE(offset,16)
  return Buffer.concat([...blocks,...central,e])
}
/** Excel tab name: 31 characters at most, none of []:*?/\ . */
const sheetName=(s:string)=>s.replace(/[\[\]:*?/\\]/g," ").slice(0,31)
// REP-04 — cell styles: 1 header · 2 amount (3 decimals) · 3 rate or duration (2 decimals) · 4 count.
const round=(n:number,d:number)=>{const f=10**d;return Math.round(n*f)/f}
function metricCell(m:Metric):Cell{
  if(typeof m.value!=="number")return cell(m.value)
  if(m.unit==="TND")return cell(round(m.value,3),2)
  if(m.unit===undefined&&Number.isInteger(m.value)||m.unit==="tokens")return cell(m.value,4)
  return cell(round(m.value,2),3)
}
/** Native OOXML workbook; numeric cells stay numeric (TND: 3 decimals, rates: 2 decimals). */
export function reportXlsx(r:SavedReport){
  const fingerprint=fingerprintOf(r)
  const meta:Cell[][]=[[cell("AI-NÉGOCE — Rapport",1),cell(r.title,1)],
    ...[["Mode",r.synthetic?"Sandbox":"Lecture seule"],["Périmètre",r.scope==="*"?"Toutes":r.scope.join(", ")],["Début",r.from],["Fin demandée",r.to],
       ["Fin effective",r.effectiveTo],["Arrêté",r.asOf],["Source",r.source],["Révision du jeu de données",r.datasetRevision==null?"N/D":String(r.datasetRevision)],["Snapshot",r.snapshotId],["Empreinte SHA-256",fingerprint],["Généré à",r.createdAt],["ID rapport",r.id],...r.warnings.map((w,i)=>["Limite "+(i+1),w])].map(a=>a.map(v=>cell(v)))]
  const sheets=[{name:"Provenance",rows:meta},...r.sections.map(s=>({name:sheetName(SECTION_LABELS[s.key]??s.title),rows:[[cell("Indicateur",1),cell("Valeur",1),cell("Unité",1),cell("Note",1)],...s.metrics.map(m=>[cell(m.label),metricCell(m),cell(m.unit??""),cell(m.note??"")]),
    [cell("Empreinte SHA-256 du rapport"),cell(fingerprint),cell(""),cell("Section : "+s.title)]]}))]
  const files:Record<string,string>={
    "[Content_Types].xml":head+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join("")+"</Types>",
    "_rels/.rels":head+`<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml":head+`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>`+sheets.map((s,i)=>`<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join("")+"</sheets></workbook>",
    "xl/_rels/workbook.xml.rels":head+`<Relationships xmlns="${pkg}">`+sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join("")+`<Relationship Id="rIdStyles" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml":head+`<styleSheet xmlns="${ns}"><numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.000"/><numFmt numFmtId="165" formatCode="#,##0.00"/><numFmt numFmtId="166" formatCode="#,##0"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF16365C"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  }
  sheets.forEach((s,i)=>{files["xl/worksheets/sheet"+(i+1)+".xml"]=worksheet(s.rows)})
  return zip(files)
}
