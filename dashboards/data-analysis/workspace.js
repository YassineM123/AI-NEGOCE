/* Read-only workspace controls for the BI Standard UI. */
(function(global){
  "use strict";
  const $=s=>document.querySelector(s);
  const textValue=node=>node?.textContent?.trim()??"";
  let returnFocus=null;
  function openDrawer(){
    const drawer=$("#drawer");
    if(!drawer.classList.contains("open"))returnFocus=document.activeElement;
    drawer.inert=false;drawer.setAttribute("aria-hidden","false");drawer.classList.add("open");
    $("#closeDrawer").focus();
  }
  function closeDrawer(){
    const drawer=$("#drawer");
    if(!drawer.classList.contains("open"))return;
    drawer.classList.remove("open");drawer.setAttribute("aria-hidden","true");drawer.inert=true;
    if(returnFocus?.isConnected)returnFocus.focus();
    returnFocus=null;
  }
  function detail(title,pairs){
    $("#drawerTitle").textContent=title;
    const list=document.createElement("dl");
    for(const [label,value] of pairs){
      const dt=document.createElement("dt"),dd=document.createElement("dd");
      dt.textContent=label;dd.textContent=value;list.append(dt,dd);
    }
    const note=document.createElement("p");
    note.textContent="Détail des données affichées ; aucune écriture ERP.";
    $("#drawerBody").replaceChildren(list,note);openDrawer();
  }
  const normalize=s=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("fr");
  function csvCell(v){
    const raw=String(v??"");
    // Prevent spreadsheet formulas while preserving legitimate numeric values.
    const numeric=/^[+-]?\d[\d\s\u202f\u00a0]*(?:[,.]\d+)?$/.test(raw.trim());
    const safe=!numeric&&/^[\s]*[=+\-@]|^[\t\r]/.test(raw)?"'"+raw:raw;
    return '"'+safe.replace(/"/g,'""')+'"';
  }
  function exportTable(name,headers,rows){
    const contents="\uFEFF"+[headers,...rows].map(r=>r.map(csvCell).join(";")).join("\r\n");
    const url=URL.createObjectURL(new Blob([contents],{type:"text/csv;charset=utf-8"}));
    const a=document.createElement("a");a.href=url;a.download=name+".csv";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const parseNumber=s=>{
    const clean=s.replace(/[\s\u202f\u00a0]/g,"").replace(/−/g,"-").replace(/(?:TND|DT|%|pts|j)$/i,"").replace(",",".");
    return clean!==""&&/^[+-]?\d+(?:\.\d+)?$/.test(clean)?Number(clean):null;
  };
  function compareCells(a,b,dir=1){
    const x=parseNumber(a),y=parseNumber(b);
    if(x!==null&&y!==null)return (x-y)*dir;
    if(a==="N/D"||a==="—")return b==="N/D"||b==="—"?0:1;
    if(b==="N/D"||b==="—")return -1;
    return a.localeCompare(b,"fr",{numeric:true,sensitivity:"base"})*dir;
  }
  function button(label,action){
    const b=document.createElement("button");b.type="button";b.textContent=label;b.addEventListener("click",action);return b;
  }
  function enhanceTable(table,page,index){
    if(table.dataset.biEnhanced||!table.tHead||!table.tBodies[0])return;
    table.dataset.biEnhanced="true";
    const header=[...table.tHead.rows[0].cells],headers=header.map(textValue),body=table.tBodies[0],rows=[...body.rows];
    if(!rows.length)return;
    const wrap=table.closest(".table-wrap")||table,tools=document.createElement("div");tools.className="bi-table-tools";
    const search=document.createElement("input");search.type="search";search.placeholder="Rechercher dans le tableau";search.setAttribute("aria-label","Rechercher dans le tableau");
    const count=document.createElement("span");count.className="bi-table-count";count.setAttribute("role","status");
    const visible=()=>[...body.rows].filter(r=>!r.hidden);
    function filter(){
      const q=normalize(search.value.trim());
      rows.forEach(r=>r.hidden=!!q&&!normalize(textValue(r)).includes(q));
      count.textContent=visible().length+" / "+rows.length+" lignes affichées";
    }
    search.addEventListener("input",filter);
    tools.append(search,count,button("Effacer",()=>{search.value="";filter();search.focus()}),button("CSV du tableau",()=>exportTable("bi-"+page+"-"+(index+1),headers,visible().map(r=>[...r.cells].map(textValue)))));
    wrap.before(tools);filter();
    let sorted=-1,dir=1;
    header.forEach((cell,i)=>{
      const b=button(headers[i],()=>{
        dir=sorted===i?-dir:1;sorted=i;
        header.forEach(h=>h.removeAttribute("aria-sort"));
        cell.setAttribute("aria-sort",dir===1?"ascending":"descending");
        [...body.rows].sort((a,b)=>compareCells(textValue(a.cells[i]),textValue(b.cells[i]),dir)).forEach(r=>body.append(r));
      });
      b.className="bi-sort";cell.replaceChildren(b);cell.scope="col";
    });
    // Detail buttons on the first cell: do not change existing values or invent an ERP record.
    rows.forEach(row=>{
      const values=[...row.cells].map(textValue),first=row.cells[0];
      if(!first)return;
      const b=button(values[0]||"Détail",()=>detail(values[0]||"Détail de la ligne",headers.map((h,i)=>[h,values[i]])));
      b.className="bi-row-detail";first.replaceChildren(b);
    });
  }
  function enhance(root,page){
    if(!root)return;
    root.querySelectorAll("table").forEach((table,index)=>enhanceTable(table,page,index));
    root.querySelectorAll(".bar-group,.chart circle.point").forEach(group=>{
      if(group.dataset.biEnhanced)return;group.dataset.biEnhanced="true";
      const title=textValue(group.querySelector("title"))||group.dataset.key||"Valeur";
      group.setAttribute("tabindex","0");group.setAttribute("role","button");group.setAttribute("aria-label","Détail : "+title);
      const activate=()=>{group.closest("svg")?.querySelectorAll(".bar").forEach(b=>b.classList.remove("selected"));group.querySelector(".bar")?.classList.add("selected");detail("Détail du graphique",[["Valeur source",title]])};
      group.addEventListener("click",activate);group.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();activate()}});
    });
  }
  global.AINegoceBIWorkspace=Object.freeze({enhance,openDrawer,closeDrawer});
})(window);
