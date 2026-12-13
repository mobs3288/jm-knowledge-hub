(function(){
"use strict";
const EMBEDDED = window.KNOWLEDGE_DATA;
const DATA_KEY="jmhub.data.v1", PROG_KEY="jmhub.progress.v1", RECENT_KEY="jmhub.recent.v1", THEME_KEY="jmhub.theme", SAVED_KEY="jmhub.savedAt", POS_KEY="jmhub.pos.v1", EDIT_KEY="jmhub.editMode";
const CONTRIB_REPO="mobs3288/jm-knowledge-hub", CONTRIB_CACHE="jmhub.contributors.v2";
const AI_LOGIN_RE=/(^|[-_])(claude|claude-ai|gemini|opencode|open-code|openai|chatgpt|copilot|github-copilot|codex|cursor|windsurf|devin|aider|continue|sourcery|dependabot|renovate|github-actions|gitlab-bot)([-_]|$)/i;
const CONTRIB_FALLBACK={
  source:"snapshot", updatedAt:"2026-12-09T00:00:00Z",
  contributors:[
    {login:"mobs3288", avatar_url:"https://avatars.githubusercontent.com/u/49852465?v=4", html_url:"https://github.com/mobs3288", contributions:47, commits:41, additions:37851, deletions:3076, weeks:[]},
    {login:"karuqii9704", avatar_url:"https://avatars.githubusercontent.com/u/85748410?v=4", html_url:"https://github.com/karuqii9704", contributions:14, commits:13, additions:3751, deletions:1580, weeks:[]},
    {login:"Salmananb", avatar_url:"https://avatars.githubusercontent.com/u/100526318?v=4", html_url:"https://github.com/Salmananb", contributions:2, commits:2, additions:1816, deletions:114, weeks:[]},
    {login:"rafikamil7", avatar_url:"https://avatars.githubusercontent.com/u/145270656?v=4", html_url:"https://github.com/rafikamil7", contributions:2, commits:2, additions:197, deletions:84, weeks:[]},
  ]
};
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const clone=o=>JSON.parse(JSON.stringify(o));
const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid=p=>p+"-"+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const fmtDate=iso=>{try{return new Date(iso).toLocaleDateString("id-ID",{day:"2-digit",month:"short",year:"numeric"})}catch(e){return ""}};
const fmtTime=iso=>{try{return new Date(iso).toLocaleTimeString("id-ID",{hour:"2-digit",minute:"2-digit"})}catch(e){return ""}};
const words=s=>String(s||"").trim().split(/\s+/).filter(Boolean).length;

let storageOK=true;
try{localStorage.setItem("__t","1");localStorage.removeItem("__t")}catch(e){storageOK=false}
function getStore(k,fb){if(!storageOK)return fb;try{const v=localStorage.getItem(k);return v?JSON.parse(v):fb}catch(e){return fb}}
function setStore(k,v){if(!storageOK)return;try{localStorage.setItem(k,typeof v==="string"?v:JSON.stringify(v))}catch(e){storageOK=false}}

function validData(d){
  if(!d||typeof d!=="object"||!d.meta||!Array.isArray(d.sessions)||!d.sessions.length)return "Struktur utama tidak valid (meta/sessions).";
  for(const s of d.sessions){
    if(!s.id||!s.title||!Array.isArray(s.topics))return "Ada sesi tanpa id/title/topics.";
    for(const t of s.topics){if(!t.id||!t.title||!Array.isArray(t.blocks))return "Ada topik tanpa id/title/blocks.";}
  }
  return null;
}
// Content is no longer cached as plaintext. It is fetched after login and kept
// in memory for the open tab only. Clear any cache written by older versions.
try{localStorage.removeItem(DATA_KEY)}catch(e){}
const state={
  data:clone(EMBEDDED),
  progress:getStore(PROG_KEY,{}),
  recent:getStore(RECENT_KEY,[]),
  pos:getStore(POS_KEY,{}),
  editMode:getStore(EDIT_KEY,false)===true,
  rendered:null, resume:null,
  theme:storageOK?(localStorage.getItem(THEME_KEY)||"light"):"light",
  route:null, lastSessionRoute:null,
  search:{q:"",cat:"",sid:""},
  map:{expanded:{},zoom:1,px:20,py:20,fitted:false},
  draft:null, modal:null, dirty:false, savedAt:getStore(SAVED_KEY,null),
  indexPath:null,
  quiz:null,
  quizRecords:null,
  quizEditor:null,
  certList:null,
  certLookup:null,
  certVerify:null,
  contributors:null,
  contribLoading:false,
  contribSort:getStore("jmhub.contribSort","lines"),
  users:null,
  userLoading:false,
  flags:null,
  annLoaded:false,
  annLoading:false,
  annError:"",
  annFilter:"inbox",
  appChosen:false,
  relock:false,
  recovery:false,
  remote:{cfg:getStore("jmhub.remote",{url:"",key:""}),token:"",email:"",status:"off",rev:null,timer:null},
  auth:getStore("jmhub.auth",null),
  tracked:false
};
if(!state.auth)state.data=clone(EMBEDDED);
function mergeOrgImages(d){
  const imgs=(d&&d.meta&&Array.isArray(d.meta.orgImages)&&d.meta.orgImages)||(EMBEDDED&&EMBEDDED.meta&&EMBEDDED.meta.orgImages)||[];
  if(!d||!Array.isArray(d.sessions)||!imgs.length)return false;
  let changed=false;
  imgs.forEach(({sid,tkey,block})=>{
    const s=d.sessions.find(x=>x.id===sid);if(!s||!Array.isArray(s.topics))return;
    const t=s.topics.find(x=>(x.title||"").toLowerCase().startsWith((tkey||"").toLowerCase()));if(!t)return;
    t.blocks=t.blocks||[];
    if(!t.blocks.some(b=>b.type==="image"&&b.src===block.src)){t.blocks.unshift(clone(block));changed=true}
  });
  return changed;
}
mergeOrgImages(state.data);
const sessions=()=>state.data.sessions;
const sessionById=id=>sessions().find(s=>s.id===id);
const categories=()=>state.data.categories||[...new Set(sessions().map(s=>s.category))];
// Jumlah dari data bersama masuk ke HTML: `length` milik non-array bisa berisi markup.
const len=a=>Array.isArray(a)?a.length:0;
const allTopics=s=>s.topics.reduce((n,t)=>n+1+len(t.children),0);
const shortTitle=s=>s.title.replace(/^Sesi \d+ Day \d+ - /,"");
const dayLabel=s=>{const d=typeof s==="number"?s:s.day,n=typeof s==="number"?null:s.number;return d===6?`Pelatihan${n?" · Sesi "+n:""}`:`Day ${d}${n?" · Sesi "+n:""}`};
const dayShort=d=>d===6?"PEL":"D"+d;
// Data bawaan memakai `takeaways`; editor menyimpan ke `keyTakeaways` lalu membuang `takeaways`.
// Jadi `keyTakeaways` kosong yang masih punya `takeaways` berasal dari data lama, bukan dihapus pengguna.
const takeawaysOf=s=>[s.keyTakeaways,s.takeaways].find(a=>Array.isArray(a)&&a.length)||[];

/* ---------- learning order & progress ---------- */
const pathById=id=>(state.data.paths||[]).find(p=>p.id===id);
const pathFor=(sid,pathId)=>{const p=pathById(pathId);return p&&p.sessions.includes(sid)?p:null};
// Urutan path bila ada; selain itu day lalu nomor sesi.
function learningOrder(path){
  if(path)return path.sessions.filter(sessionById);
  return [...sessions()].sort((a,b)=>a.day-b.day||(a.number||0)-(b.number||0)).map(s=>s.id);
}
// Sesi belum selesai berikutnya setelah currentId (memutar ke awal), atau null.
function nextUnfinished(order,currentId){
  const i=order.indexOf(currentId);
  return [...order.slice(i+1),...order.slice(0,i+1)].find(id=>id!==currentId&&!state.progress[id])||null;
}
// Sesi untuk tombol "Lanjutkan": yang sedang dibaca, atau berikutnya yang belum selesai.
function continueTarget(){
  const last=state.recent.find(r=>sessionById(r.sid));
  const path=last?pathFor(last.sid,last.path):null;
  if(last&&!state.progress[last.sid])return{id:last.sid,path};
  const inPath=path&&nextUnfinished(learningOrder(path),last.sid);
  if(inPath)return{id:inPath,path};
  const id=nextUnfinished(learningOrder(),last&&last.sid);
  return id?{id,path:null}:null;
}
const sessionHref=(sid,path,tid)=>esc("#/session/"+sid+(tid?"/"+tid:"")+(path?"?path="+encodeURIComponent(path.id):""));
const STATUS={belum:"Belum",dibaca:"Dibaca",selesai:"Selesai"};
const statusOf=sid=>state.progress[sid]?"selesai":(sid in state.pos||state.recent.some(r=>r.sid===sid))?"dibaca":"belum";
function setPos(sid,tid){if(state.pos[sid]===tid)return;state.pos[sid]=tid;setStore(POS_KEY,state.pos)}

/* ---------- glossary term linking ---------- */
let TERM_RE=null, TERM_MAP={};
function initTerms(){
  const g=state.data.glossary||[];
  TERM_MAP={};g.forEach(x=>TERM_MAP[x.term.toLowerCase()]=x.definition);
  const terms=g.map(x=>x.term).sort((a,b)=>b.length-a.length).map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
  if(!terms.length){TERM_RE=null;return}
  TERM_RE=new RegExp("(?<![A-Za-z0-9])("+terms.join("|")+")(?![A-Za-z0-9])","gi");
}
function linkTerms(txt){
  if(!TERM_RE)return txt;
  return txt.replace(TERM_RE,m=>{
    const d=TERM_MAP[m.toLowerCase()]||"";
    return `<span class="term" tabindex="0" title="${esc(d)}" data-def="${esc(d)}">${m}</span>`;
  });
}

/* ---------- blocks ---------- */
function blocksToText(bs){
  return (bs||[]).map(b=>{
    if(b.type==="p"||b.type==="quote"||b.type==="callout")return b.text||"";
    if(b.type==="ul"||b.type==="ol")return (b.items||[]).join(" ");
    if(b.type==="flow")return (b.steps||[]).join(" -> ");
    if(b.type==="chart")return [b.title||"",b.unit||"",(b.labels||[]).join(" "),(b.values||[]).join(" "),(b.groups||[]).map(g=>g.label+" "+(g.values||[]).join(" ")).join(" ")].join(" ");
    if(b.type==="code")return b.text||"";
    if(b.type==="table")return [(b.headers||[]).join(" "),(b.rows||[]).map(r=>r.join(" ")).join(" ")].join(" ");
    if(b.type==="org")return (b.nodes||[]).map(n=>n.label+" "+(n.sub||"")).join(" ");
    if(b.type==="image")return [b.label||"",b.caption||""].join(" ");
    return "";
  }).join("\n");
}
// Daftar bernomor yang tersimpan sebagai blok terpisah (mis. latihan modul) tetap bernomor 1, 2, 3.
function joinLists(bs){
  const joined=[];
  (bs||[]).forEach(b=>{
    const last=joined[joined.length-1];
    if(b&&b.type==="ol"&&last&&last.type==="ol")joined[joined.length-1]={type:"ol",items:[...(last.items||[]),...(b.items||[])]};
    else if(b)joined.push(b);
  });
  return joined;
}

/* ---------- ekspor sesi (.md / .txt) ---------- */
const txt=v=>v==null?"":String(v);
const oneLine=v=>txt(v).replace(/\s*\n\s*/g," ").trim();
const ymd=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const prefixLines=(text,pre)=>txt(text).split("\n").map(l=>pre+l).join("\n");
// Nama file aman: huruf kecil, ASCII, dipisah "-".
const fileSlug=(v,max=80)=>txt(v).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/&/g," ").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,max).replace(/-+$/,"")||"sesi";
const sessionFileName=(s,fmt)=>fileSlug(dayLabel(s)+" "+shortTitle(s))+"."+fmt;
function exportTable(headers,rows,md){
  const n=Math.max(headers.length,...rows.map(len),0);
  if(!n)return "";
  const cell=c=>md?oneLine(c).replace(/\\/g,"\\\\").replace(/\|/g,"\\|"):oneLine(c);
  const line=r=>{const cs=Array.from({length:n},(_,i)=>cell(r[i]));return md?`| ${cs.join(" | ")} |`:cs.join(" | ")};
  const out=[];
  if(md)out.push(line(headers),`|${" --- |".repeat(n)}`);
  else if(headers.length)out.push(line(headers),"-".repeat(Math.max(3,line(headers).length)));
  rows.forEach(r=>out.push(line(r||[])));
  return out.join("\n");
}
function exportOrg(b,md){
  const nodes=(b.nodes||[]).filter(Boolean);
  if(!nodes.length)return "";
  const byParent={};nodes.forEach(n=>(byParent[n.parent||"root"]=byParent[n.parent||"root"]||[]).push(n));
  const seen=new Set(),out=[];
  const walk=(n,d)=>{
    if(seen.has(n))return;seen.add(n);
    const label=md?`**${oneLine(n.label)}**`:oneLine(n.label);
    out.push(`${"  ".repeat(d)}- ${label}${n.sub?(md?" — ":" (")+oneLine(n.sub)+(md?"":")"):""}`);
    (byParent[n.id]||[]).forEach(c=>walk(c,d+1));
  };
  (byParent.root||[nodes[0]]).forEach(n=>walk(n,0));
  const title=b.label?(md?`**${oneLine(b.label)}**`:oneLine(b.label)):"";
  return [title,out.join("\n")].filter(Boolean).join("\n\n");
}
function exportChart(b,md){
  const kind=b.kind||"bar",unit=b.unit?` (${oneLine(b.unit)})`:"";
  let table;
  if(kind==="grouped-bar")table=exportTable(["Grup",...(b.series||[])],(b.groups||[]).map(g=>[g.label,...(g.values||[])]),md);
  else if(kind==="heatmap")table=exportTable(["",...(b.xLabels||[])],(b.rows||[]).map((r,i)=>[(b.yLabels||[])[i],...(r||[])]),md);
  else table=exportTable(["Label","Nilai"+unit],(b.values||[]).map((v,i)=>[(b.labels||[])[i],v]),md);
  const title=oneLine(b.title||"Grafik")+(kind==="grouped-bar"||kind==="heatmap"?unit:"");
  const markers=(b.markers||[]).map(m=>`- ${oneLine(m.label)}: ${oneLine(m.value)}`).join("\n");
  return [md?`**Grafik: ${title}**`:`Grafik: ${title}`,table,markers,b.note?(md?`*${oneLine(b.note)}*`:oneLine(b.note)):""].filter(Boolean).join("\n\n");
}
function exportBlock(b,md){
  const t=b.type;
  if(t==="p")return txt(b.text);
  if(t==="ul")return (b.items||[]).map(i=>"- "+oneLine(i)).join("\n");
  if(t==="ol")return (b.items||[]).map((i,k)=>`${k+1}. ${oneLine(i)}`).join("\n");
  if(t==="quote")return prefixLines(b.text,"> ");
  if(t==="callout")return md?prefixLines("**Catatan:** "+txt(b.text),"> "):"Catatan: "+txt(b.text);
  if(t==="code"){
    if(!md)return prefixLines(b.text,"    ");
    const ticks=Math.max(3,...(txt(b.text).match(/`+/g)||[]).map(x=>x.length+1));
    const fence="`".repeat(ticks);
    return `${fence}${oneLine(b.lang)}\n${txt(b.text)}\n${fence}`;
  }
  if(t==="flow")return (b.steps||[]).map(oneLine).join(md?" → ":" -> ");
  if(t==="table")return exportTable(b.headers||[],b.rows||[],md);
  if(t==="org")return exportOrg(b,md);
  if(t==="chart")return exportChart(b,md);
  if(t==="image"){
    const label=oneLine(b.label),cap=oneLine(b.caption);
    if(md)return [`![${label.replace(/[\[\]]/g,"\\$&")||"Gambar"}](${txt(b.src).replace(/[()\s]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase().padStart(2,"0"))})`,cap?`*${cap}*`:""].filter(Boolean).join("\n");
    return [`[Gambar${label?": "+label:""}] ${txt(b.src)}`.trim(),cap].filter(Boolean).join("\n");
  }
  return "";
}
const exportBlocks=(bs,md)=>joinLists(bs).map(b=>exportBlock(b,md).replace(/[ \t]+$/gm,"")).filter(x=>x.trim()).join("\n\n");
// Isi satu sesi sebagai Markdown ("md") atau teks biasa ("txt").
function sessionExport(s,fmt,now=new Date()){
  const md=fmt==="md";
  const head=(text,level)=>{
    const t=oneLine(text);
    if(md)return "#".repeat(level)+" "+t;
    const ch=level===1?"=":level===2?"-":"~";
    return t+"\n"+ch.repeat(Math.max(3,[...t].length));
  };
  const field=(k,v)=>v?(md?`- **${k}:** ${oneLine(v)}`:`${k}: ${oneLine(v)}`):"";
  const parts=[head(s.title,1),[
    field("Sesi",dayLabel(s)),field("Kategori",s.category),
    field("Narasumber",[s.speaker,s.role].filter(Boolean).join(" · ")),field("Tanggal",s.date)
  ].filter(Boolean).join("\n")];
  if(len(s.objectives))parts.push(head("Tujuan pembelajaran",2),s.objectives.map(o=>"- "+oneLine(o)).join("\n"));
  const overview=len(s.overviewBlocks)?exportBlocks(s.overviewBlocks,md):txt(s.overview).trim();
  if(overview)parts.push(head("Ringkasan",2),overview);
  parts.push(head("Materi",2));
  (s.topics||[]).forEach((t,i)=>{
    parts.push(head(`${i+1}. ${t.title}`,3),exportBlocks(t.blocks,md));
    (t.children||[]).forEach((c,j)=>parts.push(head(`${i+1}.${j+1} ${c.title}`,4),exportBlocks(c.blocks,md)));
  });
  const take=takeawaysOf(s);
  if(take.length)parts.push(head("Key takeaways",2),take.map(x=>"- "+oneLine(x)).join("\n"));
  parts.push(md?"---":"-".repeat(40),[
    `Sumber: ${oneLine(s.sourceFile||s.sourceLabel||"-")}${s.date?" · "+oneLine(s.date):""}`,
    `Diekspor dari Jetro Knowledge Hub pada ${ymd(now)}`
  ].join(md?"\n\n":"\n"));
  return parts.filter(x=>x&&x.trim()).join("\n\n").replace(/[ \t]+$/gm,"").replace(/\n{3,}/g,"\n\n")+"\n";
}
function allSessionsExport(fmt,now=new Date()){
  const md=fmt==="md";
  const list=learningOrder().map(sessionById).filter(Boolean);
  const title=md?`# Jetro Knowledge Hub: semua sesi\n\n${list.length} sesi · diekspor ${ymd(now)}`:`JETRO KNOWLEDGE HUB: SEMUA SESI\n${list.length} sesi · diekspor ${ymd(now)}`;
  const sep=md?"\n---\n\n":"\n"+"=".repeat(60)+"\n\n";
  return [title+"\n",...list.map(s=>sessionExport(s,fmt,now))].join(sep);
}
function copyBtn(text){
  return `<button class="mini-btn copy-btn" data-copy="${esc(text)}" title="Salin">Copy</button>`;
}
function formulaHtml(text){
  const s=String(text||"").trim();
  if(s.length>1&&s.startsWith("=")){
    return `<span class="formula-cell"><code>${esc(text)}</code>${copyBtn(text)}</span>`;
  }
  return linkTerms(esc(text));
}
function renderCodeBlock(b){
  return `<div class="code-block"><div class="code-head"><span class="code-lang">${esc(b.lang||"code")}</span>${copyBtn(b.text||"")}</div><pre><code>${esc(b.text||"")}</code></pre></div>`;
}
function renderBlocks(bs){
  if(!bs||!bs.length)return `<p class="muted">Belum ada konten.</p>`;
  return joinLists(bs).map(b=>{
    if(b.type==="p")return `<p class="${b.pre?"pre":""}">${linkTerms(esc(b.text))}</p>`;
    if(b.type==="ul")return `<ul>${(b.items||[]).map(i=>`<li>${linkTerms(esc(i))}</li>`).join("")}</ul>`;
    if(b.type==="ol")return `<ol>${(b.items||[]).map(i=>`<li>${linkTerms(esc(i))}</li>`).join("")}</ol>`;
    if(b.type==="quote")return `<blockquote>${linkTerms(esc(b.text))}</blockquote>`;
    if(b.type==="callout")return `<div class="callout">${linkTerms(esc(b.text))}</div>`;
    if(b.type==="code")return renderCodeBlock(b);
    if(b.type==="flow"){
      const st=(b.steps||[]);
      return `<div class="flow">${st.map((s,i)=>`${i?`<span class="flow-arrow">→</span>`:""}<div class="flow-step"><span>${i+1}</span>${esc(s)}</div>`).join("")}</div>`;
    }
    if(b.type==="table"){
      const hs=b.headers||[],rs=b.rows||[];
      return `<div class="table-wrap"><table>${hs.length?`<thead><tr>${hs.map(h=>`<th>${esc(h)}</th>`).join("")}</tr></thead>`:""}<tbody>${rs.map(r=>`<tr>${r.map(c=>`<td>${formulaHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    }
    if(b.type==="org")return renderOrg(b);
    if(b.type==="chart")return renderChart(b);
    if(b.type==="image")return `<figure class="img-block">${b.label?`<figcaption class="img-title">${esc(b.label)}</figcaption>`:""}<a href="${esc(b.src)}" target="_blank" rel="noopener" title="Buka gambar ukuran penuh"><img src="${esc(b.src)}" alt="${esc(b.label||"Gambar")}" loading="lazy"></a>${b.caption?`<div class="img-cap">${esc(b.caption)}</div>`:""}</figure>`;
    return "";
  }).join("");
}
function renderOrg(b){
  const nodes=b.nodes||[];
  if(!nodes.length)return "";
  const byParent={};nodes.forEach(n=>(byParent[n.parent||"root"]=byParent[n.parent||"root"]||[]).push(n));
  const roots=byParent.root||[nodes[0]];
  const branch=n=>`<li><div class="org-card"><b>${esc(n.label)}</b>${n.sub?`<span>${esc(n.sub)}</span>`:""}</div>${(byParent[n.id]||[]).length?`<ul>${byParent[n.id].map(branch).join("")}</ul>`:""}</li>`;
  return `<div class="org-wrap">${b.label?`<div class="org-title">${esc(b.label)}</div>`:""}<ul class="org-tree">${roots.map(branch).join("")}</ul></div>`;
}

/* ---------- charts ---------- */
const CHART_COLORS=["#0f766e","#d97706","#ca8a04","#2f6f4e","#2f5f9e","#7c3aed"];
function chartFmt(v){
  const n=Number(v);
  if(!isFinite(n))return esc(v);
  return n.toLocaleString("id-ID",{maximumFractionDigits:2});
}
// Warna dari data bersama masuk ke atribut HTML.
function chartColor(b,i){return esc((b.colors&&b.colors[i])||CHART_COLORS[i%CHART_COLORS.length])}
function chartNiceMax(v){
  if(!isFinite(v)||v<=0)return 1;
  if(v<=1)return 1;
  const pow=Math.pow(10,Math.floor(Math.log10(v)));
  const n=v/pow;
  const steps=[1,1.2,1.5,2,2.5,3,4,5,6,8,10];
  return (steps.find(x=>n<=x)||10)*pow;
}
function chartAxes(vals,W,H,L,R,T,B){
  const top=chartNiceMax(Math.max(1,...vals));
  const pw=W-L-R,ph=H-T-B;
  const y=v=>T+ph-(Number(v)/top)*ph;
  let grid="";
  for(let i=0;i<=4;i++){
    const val=top*i/4,yy=y(val);
    grid+=`<line x1="${L}" y1="${yy}" x2="${W-R}" y2="${yy}" stroke="var(--line)" stroke-width="1"/>`+
      `<text x="${L-8}" y="${yy+4}" text-anchor="end" font-size="11" fill="var(--muted)">${chartFmt(val)}</text>`;
  }
  grid+=`<line x1="${L}" y1="${T+ph}" x2="${W-R}" y2="${T+ph}" stroke="var(--line-2)" stroke-width="1"/>`;
  return {top,pw,ph,y,grid};
}
function chartBar(b){
  const labels=b.labels||[],vals=(b.values||[]).map(Number);
  const W=720,H=360,L=58,R=20,T=28,B=74;
  const a=chartAxes(vals,W,H,L,R,T,B);
  const step=a.pw/Math.max(1,vals.length),bw=Math.min(88,step*0.56);
  const colors=vals.map((_,i)=>chartColor(b,i));
  const bars=vals.map((v,i)=>{
    const x=L+step*i+(step-bw)/2,yy=a.y(v),h=T+a.ph-yy;
    return `<rect x="${x}" y="${yy}" width="${bw}" height="${Math.max(0,h)}" rx="5" fill="${colors[i]}"><title>${esc(labels[i]||"")}: ${chartFmt(v)}</title></rect>`+
      `<text x="${x+bw/2}" y="${yy-7}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--text)">${chartFmt(v)}</text>`+
      `<text x="${x+bw/2}" y="${T+a.ph+20}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(labels[i]||"")}</text>`;
  }).join("");
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(b.title||"Grafik")}">${a.grid}${bars}</svg>`;
}
function chartLine(b){
  const labels=b.labels||[],vals=(b.values||[]).map(Number);
  const W=720,H=360,L=58,R=20,T=28,B=74;
  const a=chartAxes(vals,W,H,L,R,T,B);
  const step=a.pw/Math.max(1,vals.length-1||1);
  const pts=vals.map((v,i)=>({x:L+step*i,y:a.y(v),v,i}));
  const line=pts.map(p=>`${p.x},${p.y}`).join(" ");
  const dots=pts.map(p=>`<circle cx="${p.x}" cy="${p.y}" r="5" fill="${CHART_COLORS[0]}"><title>${esc(labels[p.i]||"")}: ${chartFmt(p.v)}</title></circle>`+
    `<text x="${p.x}" y="${p.y-12}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${chartFmt(p.v)}</text>`+
    `<text x="${p.x}" y="${T+a.ph+20}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(labels[p.i]||"")}</text>`).join("");
  const area=`<polygon points="${L},${T+a.ph} ${line} ${W-R},${T+a.ph}" fill="${CHART_COLORS[0]}" opacity=".08"/>`;
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(b.title||"Grafik")}">${a.grid}${area}<polyline points="${line}" fill="none" stroke="${CHART_COLORS[0]}" stroke-width="3" stroke-linejoin="round"/>${dots}</svg>`;
}
function chartGrouped(b){
  const groups=b.groups||[],series=b.series||[];
  const vals=groups.flatMap(g=>(g.values||[]).map(Number));
  const W=720,H=370,L=58,R=20,T=28,B=84;
  const a=chartAxes(vals,W,H,L,R,T,B);
  const step=a.pw/Math.max(1,groups.length);
  const groupW=step*0.68,barW=Math.min(34,groupW/Math.max(1,series.length));
  const colors=series.map((_,i)=>chartColor(b,i));
  const bars=groups.map((g,gi)=>{
    const start=L+step*gi+(step-groupW)/2;
    const items=(g.values||[]).map((v,si)=>{
      const x=start+barW*si+(barW*0.15),yy=a.y(v),h=T+a.ph-yy;
      return `<rect x="${x}" y="${yy}" width="${barW*0.7}" height="${Math.max(0,h)}" rx="4" fill="${colors[si]||CHART_COLORS[0]}"><title>${esc(g.label||"")} · ${esc(series[si]||"")}: ${chartFmt(v)}</title></rect>`+
        `<text x="${x+barW*0.35}" y="${yy-6}" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--text)">${chartFmt(v)}</text>`;
    }).join("");
    return items+`<text x="${start+groupW/2}" y="${T+a.ph+20}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(g.label||"")}</text>`;
  }).join("");
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(b.title||"Grafik")}">${a.grid}${bars}</svg>`;
}
function chartDonut(b){
  const labels=b.labels||[],vals=(b.values||[]).map(Number),total=vals.reduce((n,v)=>n+v,0)||1;
  const W=640,H=320,cx=170,cy=160,r=100,sw=42,C=2*Math.PI*r;
  let offset=0;
  const colors=vals.map((_,i)=>chartColor(b,i));
  const arcs=vals.map((v,i)=>{
    const dash=(v/total)*C;
    const seg=`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${colors[i]}" stroke-width="${sw}" stroke-dasharray="${dash} ${C-dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(labels[i]||"")}: ${chartFmt(v)}</title></circle>`;
    offset+=dash;
    return seg;
  }).join("");
  const legend=labels.map((l,i)=>`<g><rect x="320" y="${72+i*34}" width="14" height="14" rx="3" fill="${colors[i]}"/><text x="344" y="${84+i*34}" font-size="12" fill="var(--text)">${esc(l)} — ${chartFmt(vals[i])}</text></g>`).join("");
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(b.title||"Grafik")}">${arcs}<text x="${cx}" y="${cy-2}" text-anchor="middle" font-size="22" font-weight="700" fill="var(--text)">${esc(b.center||"")}</text><text x="${cx}" y="${cy+20}" text-anchor="middle" font-size="11" fill="var(--muted)">total ${chartFmt(total)}</text>${legend}</svg>`;
}
function chartHeatmap(b){
  const xs=b.xLabels||["1","2","3","4","5"],ys=b.yLabels||["5","4","3","2","1"],rows=b.rows||[];
  const W=620,H=470,L=86,T=28,cell=78;
  let cells="";
  rows.forEach((row,ri)=>(row||[]).forEach((v,ci)=>{
    const x=L+ci*cell,y=T+ri*cell;
    const hue=Math.max(0,120-((Number(v)-1)/24)*120);
    cells+=`<rect x="${x}" y="${y}" width="${cell}" height="${cell}" fill="hsl(${hue},62%,82%)" stroke="var(--panel)" stroke-width="2"><title>Dampak ${esc(xs[ci]||"")} × Likelihood ${esc(ys[ri]||"")}: ${chartFmt(v)}</title></rect>`+
      `<text x="${x+cell/2}" y="${y+cell/2+5}" text-anchor="middle" font-size="15" font-weight="600" fill="#172033">${chartFmt(v)}</text>`;
  }));
  const xl=xs.map((l,i)=>`<text x="${L+i*cell+cell/2}" y="${T+ys.length*cell+22}" text-anchor="middle" font-size="12" fill="var(--muted)">${esc(l)}</text>`).join("");
  const yl=ys.map((l,i)=>`<text x="${L-12}" y="${T+i*cell+cell/2+4}" text-anchor="end" font-size="12" fill="var(--muted)">${esc(l)}</text>`).join("");
  const markers=(b.markers||[]).map((m,i)=>{
    const ci=xs.indexOf(String(m.x)),ri=ys.indexOf(String(m.y));
    if(ci<0||ri<0)return "";
    const x=L+ci*cell+cell/2,y=T+ri*cell+cell/2;
    return `<circle cx="${x}" cy="${y}" r="25" fill="none" stroke="${i?"#0f766e":"#b91c1c"}" stroke-width="3"><title>${esc(m.label||"")}: ${chartFmt(m.value)}</title></circle>`;
  }).join("");
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(b.title||"Peta risiko")}">${cells}${markers}${xl}${yl}
    <text x="${L+xs.length*cell/2}" y="${H-8}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--muted)">${esc(b.xLabel||"Dampak →")}</text>
    <text x="18" y="${T+ys.length*cell/2}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--muted)" transform="rotate(-90 18 ${T+ys.length*cell/2})">${esc(b.yLabel||"Likelihood")}</text>
  </svg>`;
}
function renderChart(b){
  const kind=b.kind||"bar";
  let body="";
  if(kind==="donut")body=chartDonut(b);
  else if(kind==="line")body=chartLine(b);
  else if(kind==="grouped-bar")body=chartGrouped(b);
  else if(kind==="heatmap")body=chartHeatmap(b);
  else body=chartBar(b);
  const legend=b.series&&b.series.length?`<div class="chart-legend">${b.series.map((s,i)=>`<span><i style="background:${chartColor(b,i)}"></i>${esc(s)}</span>`).join("")}</div>`:"";
  const markers=b.kind==="heatmap"&&b.markers&&b.markers.length?`<div class="chart-legend">${b.markers.map((m,i)=>`<span><i style="background:${i?"#0f766e":"#b91c1c"}"></i>${esc(m.label||"")}: ${chartFmt(m.value)}</span>`).join("")}</div>`:"";
  return `<figure class="chart-block"><figcaption class="chart-title">${esc(b.title||"Grafik")}</figcaption>${b.unit?`<div class="chart-unit">${esc(b.unit)}</div>`:""}${body}${legend}${markers}${b.note?`<div class="chart-note">${esc(b.note)}</div>`:""}</figure>`;
}

/* ---------- save ---------- */
let saveTimer=null;
function scheduleSave(){
  state.dirty=true;updateSavePill();
  clearTimeout(saveTimer);
  saveTimer=setTimeout(saveNow,450);
}
function saveNow(){
  state.dirty=false;state.savedAt=new Date().toISOString();
  if(storageOK)setStore(SAVED_KEY,state.savedAt);
  state.indexPath=null;initTerms();updateSavePill();
  if(state.remote.cfg.url&&state.remote.cfg.key&&!state.remote.suspendPush)setTimeout(()=>sbPush(true),1000);
}
function updateSyncPill(){
  const el=$("#syncPill");if(!el)return;
  const cfg=state.remote.cfg||{};const foot=$("#footSync");
  el.className="sync-pill";
  if(!cfg.url||!cfg.key){el.innerHTML='<span class="dot"></span> Lokal';el.title="Tidak terhubung ke Supabase. Data hanya di browser ini.";if(foot)foot.textContent="Data tersimpan lokal di browser";return}
  if(String(state.remote.status).startsWith("Gagal")){el.classList.add("err");el.innerHTML='<span class="dot"></span> Supabase · error';el.title=state.remote.status;if(foot)foot.textContent="Supabase error — data lokal";return}
  if(!state.auth){el.classList.add("on");el.innerHTML='<span class="dot"></span> Terkunci';el.title="Masuk untuk membuka data.";if(foot)foot.textContent="Terkunci";return}
  if(state.auth.status!=="approved"){el.classList.add("err");el.innerHTML='<span class="dot"></span> Menunggu approval';el.title="Akun belum disetujui admin.";if(foot)foot.textContent="Menunggu persetujuan admin";return}
  el.classList.add("on");el.innerHTML='<span class="dot"></span> '+(authRole()==="owner"?"Owner":authRole()==="admin"?"Admin":authRole()==="maintainer"?"Maintainer":"Viewer");el.title=(authEmail()||"")+" · "+(authRole()||"viewer");if(foot)foot.textContent="Tersinkron sebagai "+authEmail()
}
function updateSavePill(){
  const el=$("#savePill");if(!el)return;
  el.classList.toggle("dirty",state.dirty);
  el.innerHTML=state.dirty?`<span class="dot"></span> Menyimpan…`:`<span class="dot"></span> ${storageOK?"Tersimpan di browser ini":"Hanya sesi ini"}`;
  el.title=state.savedAt?("Terakhir disimpan "+new Date(state.savedAt).toLocaleString("id-ID")):"Belum ada perubahan";
}
function commit(){state.indexPath=null;saveNow();}

/* ---------- router ---------- */
function parseRoute(){
  const raw=location.hash.replace(/^#/,"")||"/dashboard";
  const [path,qs]=raw.split("?");
  const parts=path.split("/").filter(Boolean);
  return {parts,q:new URLSearchParams(qs||"")};
}
function go(h){location.hash=h}
function route(){
  const r=parseRoute();state.route=r;
  const p=r.parts;
  const quizRun=p[0]==="quiz"&&p[1]==="run";
  // Ujian yang belum dikirim dibuang saat ditinggalkan; latihan dan hasil bertahan agar bisa kembali dari materi.
  if(state.quiz&&!quizRun&&state.quiz.mode==="ujian"&&!state.quiz.results){state.quiz.password="";state.quiz=null}
  if(!(p[0]==="quiz"&&p[1]==="records"))state.quizRecords=null;
  if(!(p[0]==="quiz"&&p[1]==="editor"))state.quizEditor=null;
  let view="dashboard";
  if(p[0]==="sessions")view="sessions";
  else if(p[0]==="session")view="session";
  else if(p[0]==="map")view="map";
  else if(p[0]==="visuals")view="visuals";
  else if(p[0]==="topics")view="topics";
  else if(p[0]==="search")view="search";
  else if(p[0]==="paths")view="paths";
  else if(p[0]==="path")view="path";
  else if(p[0]==="cheatsheet")view="cheatsheet";
  else if(p[0]==="quiz")view="quiz";
  else if(p[0]==="resources")view="resources";
  else if(p[0]==="contributors")view="contributors";
  else if(p[0]==="certificates")view="certificates";
  else if(p[0]==="certificate")view="certificate";
  else if(p[0]==="verify")view="verify";
  else if(p[0]==="data")view="data";
  else if(p[0]==="users")view="users";
  else if(p[0]==="announcements")view="announcements";
  render(view,p,r.q);
}
function setSidebar(open){$("#sidebar").classList.toggle("open",open);$("#menuBtn").setAttribute("aria-expanded",String(open))}
function setNav(view){
  $$("#nav button").forEach(b=>b.classList.toggle("active",b.dataset.nav===view));
  setSidebar(false);
}

/* ---------- render root ---------- */
function render(view,parts,q){
  const navCount=$('#nav button[data-nav="sessions"] .count');if(navCount)navCount.textContent=sessions().length;
  const sideCount=$("#sideCount");if(sideCount)sideCount.textContent=sessions().length;
  setNav(view==="session"?"sessions":view==="path"?"paths":view==="certificate"?"certificates":view==="quiz"&&parts[1]==="editor"?"quiz-editor":view);
  const c=$("#content"),toc=$("#toc");
  const publicView=view==="certificate"||view==="verify";
  document.body.classList.toggle("verify-only",publicView);
  document.body.classList.toggle("certificate-view",view==="certificate");
  if(publicView)document.body.classList.remove("locked");
  else if(!hubOK())document.body.classList.add("locked");
  if(!hubOK()&&!publicView){c.innerHTML="";toc.innerHTML="";return}
  // Render ulang halaman yang sama (tandai selesai, simpan edit, sinkron) tidak menggeser posisi baca.
  const same=state.rendered===location.hash, y=same?window.scrollY:0;
  const openIds=same?$$("#content details[open]").map(d=>d.id):[];
  state.rendered=location.hash;
  if(spy)spy.disconnect();
  toc.classList.remove("show");toc.innerHTML="";
  const s=view==="session"?sessionById(parts[1]):null;
  const path=s?pathFor(s.id,q.get("path")):null;
  if(s&&!same)state.resume=parts[2]?null:(state.pos[s.id]||null);
  if(view==="dashboard")c.innerHTML=viewDashboard();
  else if(view==="sessions"){c.innerHTML=viewSessions(q);mountShelf(q)}
  else if(view==="session")c.innerHTML=s?viewSession(s,path):emptyView("Sesi tidak ditemukan","Kembali ke daftar sesi",`#/sessions`);
  else if(view==="map")c.innerHTML=viewMap();
  else if(view==="visuals")c.innerHTML=viewVisuals();
  else if(view==="topics")c.innerHTML=viewTopics();
  else if(view==="search")c.innerHTML=viewSearch(q);
  else if(view==="paths")c.innerHTML=viewPaths();
  else if(view==="path")c.innerHTML=viewPath(parts[1]);
  else if(view==="cheatsheet")c.innerHTML=parts[1]?viewCheatsheet(parts[1]):viewCheatsheets();
  else if(view==="quiz")c.innerHTML=viewQuiz(parts,q);
  else if(view==="resources")c.innerHTML=viewResources();
  else if(view==="contributors"){c.innerHTML=viewContributors();if(!state.contributors)loadContributors(false);}
  else if(view==="certificates")c.innerHTML=viewCertificates();
  else if(view==="certificate")c.innerHTML=viewCertificate(parts[1]||"");
  else if(view==="verify")c.innerHTML=viewVerify(parts[1]||"");
  else if(view==="data")c.innerHTML=viewData();
  else if(view==="users"){c.innerHTML=viewUsers();if(!state.users&&!state.userLoading)loadUsers();}
  else if(view==="announcements"){c.innerHTML=viewAnnouncements();if(!state.annLoaded&&!state.annLoading)loadAnnouncements(true);}
  openIds.forEach(id=>{const d=document.getElementById(id);if(d)d.open=true});
  if(view==="certificate")drawCertificateQr();
  if(view==="certificate"){
    const data=state.certLookup||(state.certVerify&&state.certVerify.data)||(state.quiz&&state.quiz.certificate)||null;
    if(data||$(".cert-id b"))setCertificateDocumentTitle(data||{});
  }else if(view==="verify"){
    document.title="Verifikasi Sertifikat - Jetro Knowledge Hub";
  }else if(document.title!=="Jetro Knowledge Hub"){
    document.title="Jetro Knowledge Hub";
  }
  window.scrollTo({top:y});
  if(s){
    renderTOC(s,path);recordRecent(s.id,parts[2],path);
    if(!(s.id in state.pos))setPos(s.id,"");
    const target=!same&&parts[2]?document.getElementById("topic-"+parts[2]):null;
    if(target)setTimeout(()=>target.scrollIntoView({block:"start"}),40);
    setupSpy(s.id);
  }
  updateReadBar();
  if(view==="map")afterMap(true);
  if(view==="data")loadAnalytics();
  if(view==="search")setupSearchView(q);
  if(view==="resources")setupGlossaryFilter();
  if(view==="cheatsheet")setupCheatFilter();
}

/* ---------- quiz ---------- */
// Bank soal memakai id sesi bawaan; sesi buatan pengguna tidak punya soal.
const hasQuiz=s=>/^d[1-6]-\d+$/.test(s.id);
const quizSessions=()=>learningOrder().map(id=>sessionById(id)).filter(s=>s&&hasQuiz(s));
const quizMode=value=>value==="ujian"?"ujian":"latihan";
const quizHref=(sessionId,mode)=>"#/quiz/run?mode="+mode+(sessionId?"&session="+encodeURIComponent(sessionId):"");
const onQuizRun=()=>{const p=parseRoute().parts;return p[0]==="quiz"&&p[1]==="run"};
const sameAnswer=(a,b)=>String(a||"").trim().toLowerCase()===String(b||"").trim().toLowerCase();
const quizScopeName=quiz=>quiz.sessionId?shortTitle(sessionById(quiz.sessionId)||{title:quiz.questions[0].session_title}):"Semua sesi";
function startQuiz(sessionId,mode,jetNumber,password,identity){
  const quiz=state.quiz={mode,sessionId,jetNumber:jetNumber||"",password:password||"",identity:identity||null,questions:[],answers:{},checked:{},checking:"",results:null,saved:null,finished:false,index:0,loading:true,submitting:false,error:"",checkError:"",submitError:"",certificate:null,certificateError:"",failMeme:null,token:uid("quiz")};
  if(!sbBase()||!state.remote.cfg.key){quiz.loading=false;quiz.error="Supabase belum dikonfigurasi. Isi URL dan publishable key pada Data & pengaturan terlebih dahulu."}
  else loadQuizQuestions(sessionId,quiz.token);
}
function openQuizRun(sessionId,mode){const href=quizHref(sessionId,mode);if(location.hash===href)route();else go(href)}
// Tautan ke materi asal soal: subtopik modul atau Office bila bisa dipetakan, selain itu halaman sesinya.
function quizStudyHref(question){
  const s=sessionById(question.session_id);if(!s)return"";
  const ref=question.source_ref||"",modul=ref.match(/BAB (\d+) §([A-Z])/),office=ref.match(/§(\d+)\.(\d+)/);
  let tid="";
  if(modul){const t=s.topics.find(x=>x.id.endsWith("-modul"+modul[1].padStart(2,"0")));if(t){const sub=t.id+"-"+modul[2].toLowerCase();tid=findTopic(s,sub)?sub:t.id}}
  else if(office&&s.id==="d6-1"){const id=s.id+"-t"+office[1]+"-"+office[2];if(findTopic(s,id))tid=id}
  return sessionHref(s.id,null,tid);
}
const quizStudyLink=question=>{const href=quizStudyHref(question);return href?`<a class="quiz-study" href="${href}">Pelajari lagi →</a>`:""};
function quizCtaHtml(s){
  if(!hasQuiz(s))return"";
  return `<div class="quiz-cta card"><div><b>Uji dengan quiz</b><span class="muted">10 soal acak dengan pembahasan tiap soal, tidak disimpan.</span></div>
    <button class="btn primary" data-act="quiz-practice" data-sid="${esc(s.id)}">Latihan quiz sesi ini</button>
    <a class="btn" href="#/quiz?mode=ujian&amp;session=${esc(encodeURIComponent(s.id))}">Ikut ujian</a></div>`;
}
function viewQuizStart(selected,mode){
  const list=quizSessions(),picked=list.some(s=>s.id===selected)?selected:"";
  const identity=getStore("jmhub.cert.identity",{});
  const pick=(value,title,chip)=>`<label class="quiz-pick"><input type="radio" name="quiz-session" value="${esc(value)}" ${value===picked?"checked":""}><span>${esc(title)}</span>${chip}</label>`;
  const modeCard=(value,title,text)=>`<label class="quiz-mode"><input type="radio" name="quiz-mode" value="${value}" data-act="quiz-mode" ${mode===value?"checked":""}><span><b>${title}</b>${text}</span></label>`;
  return `
    <div class="breadcrumb">Knowledge Hub / Quiz</div>
    <section class="hero quiz-hero">
      <div class="eyebrow">Uji pemahaman</div>
      <h1>Quiz Kejasamargaan</h1>
      <p>Latihan untuk belajar dengan pembahasan langsung, Ujian untuk menyimpan skor ke riwayat JET Anda.</p>
      <div class="hero-actions"><a class="btn" href="#/quiz/records">Lihat riwayat</a><a class="btn ghost" href="#/quiz/editor">Edit bank soal</a></div>
    </section>
    <section class="quiz-start card" id="quizStart" data-mode="${mode}">
      <h2>Pilih mode</h2>
      <div class="quiz-modes" role="radiogroup" aria-label="Mode quiz">
        ${modeCard("latihan","Latihan","Tanpa Nomor JET. Jawaban dan pembahasan muncul tiap soal. Tidak disimpan.")}
        ${modeCard("ujian","Ujian","Dinilai setelah dikirim dan tersimpan ke riwayat.")}
      </div>
      <h2>Pilih cakupan</h2>
      <fieldset class="quiz-picker"><legend class="sr-only">Cakupan quiz</legend>
        ${pick("","Semua sesi Day 1–5",`<span class="chip">25 soal</span>`)}
        ${[...new Set(list.map(s=>s.day))].map(day=>`<div class="quiz-picker-day">${esc(dayLabel(day))}</div>${list.filter(s=>s.day===day).map(s=>{const st=statusOf(s.id);return pick(s.id,shortTitle(s),`<span class="chip ${st==="selesai"?"ok":st==="dibaca"?"warn":""}">${STATUS[st]}</span>`)}).join("")}`).join("")}
      </fieldset>
      <p class="small muted">Semua sesi: 25 soal, satu dari tiap sesi Day 1–5. Satu sesi: 10 soal.</p>
      <div class="quiz-exam-only">
        <div class="quiz-credentials">
          <div><label for="quizJetNumber">Nomor JET</label><input id="quizJetNumber" type="text" maxlength="32" autocomplete="off" placeholder="Contoh: JET-12345"></div>
          <div><label for="quizPassword">Password riwayat</label><input id="quizPassword" type="password" maxlength="72" autocomplete="new-password" placeholder="10–72 karakter"></div>
        </div>
        <div class="quiz-cert-identity">
          <div><label for="quizFullName">Nama lengkap (sertifikat)</label><input id="quizFullName" type="text" maxlength="120" autocomplete="name" value="${esc(identity.fullName||"")}" placeholder="Nama sesuai sertifikat"></div>
          <div><label for="quizEmployeeNumber">NK (Nomor Karyawan)</label><input id="quizEmployeeNumber" type="text" maxlength="32" autocomplete="off" value="${esc(identity.employeeNumber||"")}" placeholder="Contoh: NK-2026-001"></div>
          <div><label for="quizBidang">Bidang</label><input id="quizBidang" type="text" maxlength="100" autocomplete="organization-title" value="${esc(identity.bidang||"")}" placeholder="Contoh: Bidang Operasi"></div>
        </div>
        <p class="small muted">Nomor JET dan password dipakai untuk menyimpan hasil dan membuka sertifikat. Nama, NK, dan Bidang akan tercetak di sertifikat.</p>
      </div>
      <div class="quiz-actions"><button class="btn primary" data-act="quiz-start"><span class="quiz-practice-only">Mulai latihan →</span><span class="quiz-exam-only">Mulai ujian →</span></button></div>
      ${!sbBase()||!state.remote.cfg.key?`<div class="banner info"><span>ℹ️</span><span>Quiz memerlukan Supabase. Isi URL dan publishable key pada <a href="#/data">Data & pengaturan</a>, lalu jalankan <code>migration/9_quiz.sql</code> dan <code>migration/10_quiz_upgrade.sql</code>.</span></div>`:""}
    </section>`;
}
function viewQuiz(parts,q){
  if(parts[1]==="records")return viewQuizRecords();
  if(parts[1]==="editor")return canEdit()?viewQuizEditor():emptyView("Akses terbatas","Kembali ke quiz","#/quiz");
  if(parts[1]!=="run")return viewQuizStart(q.get("session")||"",quizMode(q.get("mode")));

  const sessionId=q.get("session")||"",mode=quizMode(q.get("mode"));
  if(!state.quiz||state.quiz.sessionId!==sessionId||state.quiz.mode!==mode){
    // Ujian butuh identitas: setelah muat ulang, kembali ke formulir.
    if(mode==="ujian")return viewQuizStart(sessionId,mode);
    startQuiz(sessionId,mode);
  }
  const quiz=state.quiz,practice=quiz.mode==="latihan",label=practice?"Latihan":"Ujian";
  const back=`<button class="btn" data-act="quiz-back">← Pilihan quiz</button>`;
  if(quiz.error)return `<div class="breadcrumb"><a href="#/quiz">Quiz</a> / ${label}</div><h1>Quiz Kejasamargaan</h1><div class="banner"><span>⚠️</span><span>${esc(quiz.error)}${quiz.error.indexOf("Supabase")!==-1?` <a href="#/data">Buka Data & pengaturan</a> dan periksa URL, publishable key, serta SQL setup.`:""}</span></div><div class="quiz-actions">${back}<button class="btn primary" data-act="quiz-retry">Coba lagi</button></div>`;
  if(quiz.loading)return `<div class="breadcrumb"><a href="#/quiz">Quiz</a> / ${label}</div><h1>Menyiapkan quiz…</h1><p class="muted">Mengambil soal secara acak dari database Supabase.</p><div class="quiz-loading" role="status">Memuat soal…</div>`;
  if(quiz.results||quiz.finished)return viewQuizResults(quiz);
  if(!quiz.questions.length)return `<div class="breadcrumb"><a href="#/quiz">Quiz</a> / ${label}</div><h1>Quiz Kejasamargaan</h1><div class="banner"><span>ℹ️</span><span>Belum ada soal aktif untuk pilihan ini. Periksa isi database quiz di Supabase.</span></div>${back}`;

  const total=quiz.questions.length,question=quiz.questions[quiz.index],id=question.question_id;
  const answer=quiz.answers[id]||"",checked=quiz.checked[id],busy=quiz.checking===id,last=quiz.index===total-1;
  const done=quiz.questions.filter(x=>practice?quiz.checked[x.question_id]:quiz.answers[x.question_id]).length;
  const progress=Math.round(done/total*100);
  const nav=quiz.questions.map((x,i)=>{
    const result=quiz.checked[x.question_id],filled=quiz.answers[x.question_id];
    const status=result?(result.is_correct?"benar":"salah"):filled?"terisi":"belum dijawab";
    const cls=result?(result.is_correct?"is-correct":"is-incorrect"):filled?"answered":"";
    return `<button type="button" class="quiz-num ${cls}" data-act="quiz-jump" data-i="${i}" aria-label="Soal ${i+1}, ${status}" ${i===quiz.index?'aria-current="step"':""}>${i+1}</button>`;
  }).join("");
  const options=question.options.map((option,i)=>{
    const right=checked&&sameAnswer(option,checked.correct_answer),wrong=checked&&!right&&answer===option;
    return `<label class="quiz-option ${answer===option?"selected":""} ${right?"is-correct":wrong?"is-incorrect":""}"><input type="radio" name="quiz-answer" value="${esc(option)}" data-act="quiz-answer" data-qid="${esc(id)}" ${answer===option?"checked":""} ${checked||quiz.checking||quiz.submitting?"disabled":""}><span class="quiz-option-letter">${String.fromCharCode(65+i)}</span><span class="quiz-option-text">${esc(option)}</span>${right?`<span class="quiz-mark">✓ Benar</span>`:wrong?`<span class="quiz-mark">✗ Pilihan Anda</span>`:""}</label>`;
  }).join("");
  const primary=(act,text,disabled)=>`<button class="btn primary" data-act="${act}" data-quiz-primary ${disabled?"disabled":""}>${text}</button>`;
  const action=practice
    ?(!checked?primary("quiz-check",busy?"Memeriksa…":"Periksa jawaban",!answer||!!quiz.checking):last||done===total?primary("quiz-finish","Lihat ringkasan"):primary("quiz-next","Berikutnya →"))
    :(!last?primary("quiz-next","Berikutnya →"):primary("quiz-submit",quiz.submitting?"Menyimpan…":"Kirim jawaban",quiz.submitting));
  return `<div class="quiz-runner"><div class="breadcrumb"><a href="#/quiz">Quiz</a> / ${label} / ${esc(quizScopeName(quiz))}</div>
    <div class="quiz-heading"><div><div class="eyebrow">${label}</div><h1>${esc(quizScopeName(quiz))}</h1></div><span class="chip">Soal ${quiz.index+1} / ${total} · ${done} ${practice?"diperiksa":"terjawab"}</span></div>
    <div class="progress quiz-progress" role="progressbar" aria-label="Progres quiz" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100"><i style="width:${progress}%"></i></div>
    <nav class="quiz-nav" aria-label="Navigasi soal">${nav}</nav>
    <section class="quiz-question card" aria-labelledby="quizQuestionTitle">
      <div class="quiz-question-meta">${esc(question.session_title)}</div>
      <h2 id="quizQuestionTitle" tabindex="-1">${esc(question.question)}</h2>
      <fieldset class="quiz-options"><legend class="sr-only">Pilih satu jawaban</legend>${options}</fieldset>
      ${checked?`<div class="quiz-feedback ${checked.is_correct?"is-correct":"is-incorrect"}" tabindex="-1">
        <b>${checked.is_correct?"Benar":"Belum tepat"}</b>
        ${checked.is_correct?"":`<p>Jawaban benar: ${esc(checked.correct_answer)}</p>`}
        <p>${esc(checked.explanation)}</p>
        <div class="small muted">Sumber: ${esc(question.source_ref||"Materi sesi")}</div>
        ${quizStudyLink(question)}
      </div>`:""}
    </section>
    ${quiz.checkError?`<div class="banner warn"><span>⚠️</span><span>${esc(quiz.checkError)}</span></div>`:""}
    ${quiz.submitError?`<div class="banner warn"><span>⚠️</span><span>${esc(quiz.submitError)}</span></div>`:""}
    <div class="quiz-actions">${back}<span class="quiz-spacer"></span><button class="btn" data-act="quiz-prev" ${quiz.index===0?"disabled":""}>← Sebelumnya</button>${action}</div>
    <p class="small muted quiz-keys">Keyboard: 1–4 memilih jawaban, Enter ${practice?"memeriksa lalu lanjut":"lanjut atau kirim"}.</p></div>`;
}
async function quizRpc(name,payload,signal){
  if(!sbBase()||!state.remote.cfg.key)throw new Error("Supabase belum dikonfigurasi.");
  const response=await fetch(sbBase()+"/rest/v1/rpc/"+name,{method:"POST",headers:sbHeaders(false),body:JSON.stringify(payload),signal});
  if(!response.ok)throw Object.assign(new Error(await response.text()||"Supabase RPC "+name+" gagal ("+response.status+")."),{status:response.status});
  return response.json();
}
async function loadQuizQuestions(sessionId,token){
  const quiz=state.quiz;
  try{
    const rows=await quizRpc("get_quiz_questions",{p_session_id:sessionId||null});
    if(!Array.isArray(rows))throw new Error("Respons database quiz tidak valid.");
    if(!rows.length)throw new Error("Belum ada soal aktif untuk pilihan ini. Periksa isi database quiz di Supabase.");
    for(const row of rows){
      if(!row.question_id||!row.session_id||!row.session_title||!row.question||!Array.isArray(row.options)||row.options.length!==4||row.options.some(option=>typeof option!=="string"))throw new Error("Format soal dari database tidak valid.");
    }
    if(state.quiz!==quiz||quiz.token!==token)return;
    quiz.questions=rows;quiz.loading=false;
  }catch(error){
    if(state.quiz!==quiz||quiz.token!==token)return;
    quiz.loading=false;quiz.error=error.message||"Gagal memuat soal quiz.";
  }
  if(onQuizRun()&&(parseRoute().q.get("session")||"")===sessionId)route();
}
async function checkQuizAnswer(){
  const quiz=state.quiz;
  if(!quiz||quiz.mode!=="latihan"||quiz.checking||quiz.finished)return;
  const id=quiz.questions[quiz.index].question_id,answer=quiz.answers[id];
  if(!answer||quiz.checked[id])return;
  quiz.checking=id;quiz.checkError="";route();
  try{
    const result=await quizRpc("check_quiz_answer",{p_question_id:id,p_answer:answer},AbortSignal.timeout?.(15000));
    if(!result||result.question_id!==id||typeof result.is_correct!=="boolean"||typeof result.correct_answer!=="string"||typeof result.explanation!=="string")throw new Error("Respons penilaian tidak valid.");
    quiz.checked[id]=result;
  }catch(error){
    if(quiz.questions[quiz.index].question_id===id)quiz.checkError=error.status===404?"Mode Latihan belum tersedia karena database quiz belum diperbarui. Pakai mode Ujian.":"Gagal memeriksa jawaban: "+(error.message||"kesalahan tidak diketahui");
  }
  quiz.checking="";
  if(state.quiz!==quiz||!onQuizRun())return;
  route();$(".quiz-feedback")?.focus();
}
function showQuizQuestion(index){
  const quiz=state.quiz;if(!quiz||!quiz.questions.length)return;
  quiz.index=Math.max(0,Math.min(quiz.questions.length-1,index));quiz.checkError="";
  route();$("#quizQuestionTitle")?.focus();
}
const FAIL_MEME_TOP=[
  "KETIKA NILAI UJIAN 74",
  "AKU, UJIAN, DAN KKM 75",
  "SERTIFIKAT? ENGGAK, MEME",
  "NILAI 74: PLOT TWIST",
  "COBA LAGI, JANGAN BEGITU",
  "UJIAN: KAMU HAMPIR LULUS",
];
const FAIL_MEME_BOTTOM=[
  "KKM 75 — COBA LAGI",
  "JANGAN BEGITU, BRO",
  "SERTIFIKAT DITOLAK, MARTABAT DIREVISI",
  "MEME GRATIS, SERTIFIKAT PAKE BELAJAR",
  "SKOR 74: DEKAT, TAPI TETAP GAGAL",
  "NILAI BOLEH 74, SEMANGAT JANGAN 0",
];
function randomFailMeme(){
  return {
    top:FAIL_MEME_TOP[Math.floor(Math.random()*FAIL_MEME_TOP.length)],
    bottom:FAIL_MEME_BOTTOM[Math.floor(Math.random()*FAIL_MEME_BOTTOM.length)],
  };
}
function quizCertificatePanel(quiz,pct){
  if(pct<75){
    const meme=quiz.failMeme||(quiz.failMeme=randomFailMeme());
    return `<section class="fail-meme card">
      <div class="fail-meme-img"><div class="meme-frame"><img src="assets/meme-fail.svg" alt="Meme absurd: nilai di bawah KKM, sertifikat ditolak"><div class="meme-caption top">${esc(meme.top)}</div><div class="meme-caption bottom">${esc(meme.bottom)}</div></div></div>
      <div class="fail-meme-copy"><div class="eyebrow">Sertifikat ditolak</div><h2>Nilai ${pct} — belum mencapai KKM 75.</h2><p>Sertifikat tidak diterbitkan. Sebagai gantinya, kamu mendapatkan meme ini secara cuma-cuma. Silakan tatap sampai termotivasi, lalu coba lagi.</p><button class="btn primary" data-act="quiz-back">Coba lagi</button></div>
    </section>`;
  }
  if(quiz.certificate){
    return `<section class="cert-success card"><div><div class="eyebrow">Sertifikat terbit</div><h2>Selamat, kamu lulus.</h2><p>Nomor sertifikat <b>${esc(quiz.certificate.certificate_no)}</b> · nilai ${pct} · ${esc(quiz.certificate.predicate)}.</p></div><a class="btn primary" href="#/certificate/${encodeURIComponent(certCode(quiz.certificate.verify_code))}">Lihat &amp; cetak sertifikat</a></section>`;
  }
  if(quiz.certificateError){
    return `<div class="banner"><span>⚠️</span><span>Nilai sudah lulus, tetapi sertifikat gagal diterbitkan: ${esc(quiz.certificateError)} Hubungi admin dengan nomor JET kamu.</span></div>`;
  }
  return `<div class="banner info"><span>ℹ️</span><span>Nilai sudah lulus. Sertifikat akan muncul setelah data nama, NK, dan bidang lengkap.</span></div>`;
}
function viewQuizResults(quiz){
  const exam=quiz.mode==="ujian";
  const resultById=new Map(exam?quiz.results.map(result=>[result.question_id,result]):Object.entries(quiz.checked));
  const total=quiz.questions.length;
  const correct=exam?quiz.saved.correct_count:quiz.questions.filter(x=>resultById.get(x.question_id)?.is_correct).length;
  const pct=Math.round(correct/total*100);
  const groups=new Map();
  quiz.questions.forEach(question=>{
    const group=groups.get(question.session_id)||{question,total:0,correct:0};
    group.total++;if(resultById.get(question.question_id)?.is_correct)group.correct++;
    groups.set(question.session_id,group);
  });
  const order=learningOrder();
  const scores=[...groups.values()].sort((a,b)=>(a.correct===a.total)-(b.correct===b.total)||order.indexOf(a.question.session_id)-order.indexOf(b.question.session_id));
  const repeat=scores.filter(g=>g.correct<g.total).length;
  const row=g=>{
    const sid=g.question.session_id,s=sessionById(sid),ok=g.correct===g.total;
    return `<li class="quiz-score"><span class="quiz-score-name">${esc(g.question.session_title)}</span><span class="chip ${ok?"ok":"warn"}">${g.correct} / ${g.total}</span>${ok||!s?"":`<a class="btn sm" href="${sessionHref(sid)}">Pelajari lagi</a><button class="btn sm" data-act="quiz-practice" data-sid="${esc(sid)}">Latihan sesi ini</button>`}</li>`;
  };
  return `<div class="breadcrumb"><a href="#/quiz">Quiz</a> / Hasil</div>
    <section class="quiz-result-hero">
      <div class="eyebrow">${exam?"Ujian selesai":"Latihan selesai"}</div><h1>${correct} dari ${total} benar</h1>
      <p>${pct}% · ${esc(quizScopeName(quiz))}</p>
      <div class="banner info"><span>${exam?"✓":"ℹ️"}</span><span>${exam?`Hasil tersimpan untuk JET ${esc("••••"+quiz.jetNumber.slice(-4))}.`:"Hasil latihan tidak disimpan."}</span></div>
      <div class="hero-actions">${exam?`<a class="btn primary" href="#/quiz/records">Lihat semua hasil</a>`:`<button class="btn primary" data-act="quiz-practice" data-sid="${esc(quiz.sessionId)}">Latihan lagi</button>`}<button class="btn ghost" data-act="quiz-back">Quiz baru</button></div>
    </section>
    ${exam?quizCertificatePanel(quiz,pct):""}
    <h2 class="quiz-review-title">${repeat?`${repeat} sesi perlu diulang`:"Semua sesi dijawab benar"}</h2>
    <ul class="quiz-scores card">${scores.map(row).join("")}</ul>
    <h2 class="quiz-review-title">Pembahasan</h2>
    <div class="quiz-review">${quiz.questions.map((question,index)=>{
      const result=resultById.get(question.question_id);
      if(!result&&exam)throw new Error("Hasil penilaian tidak lengkap untuk soal "+question.question_id);
      return `<article class="quiz-review-card card ${result&&result.is_correct?"is-correct":"is-incorrect"}">
        <div class="quiz-question-meta">${esc(question.session_title)} · Soal ${index+1} <span class="chip ${result&&result.is_correct?"ok":"warn"}">${!result?"Belum dikerjakan":result.is_correct?"Benar":"Perlu diulas"}</span></div>
        <h3>${esc(question.question)}</h3>
        ${result?`<p><b>Jawaban Anda:</b> ${esc(quiz.answers[question.question_id]||"—")}</p>
        ${!result.is_correct?`<p><b>Jawaban benar:</b> ${esc(result.correct_answer)}</p>`:""}
        <p class="muted">${esc(result.explanation)}</p>`:""}<div class="small muted">Sumber: ${esc(question.source_ref||"Materi sesi")}</div>
        ${quizStudyLink(question)}
      </article>`;
    }).join("")}</div>`;
}
async function submitQuiz(){
  const quiz=state.quiz;
  if(!quiz||quiz.mode!=="ujian"||quiz.loading||quiz.submitting||quiz.results)return;
  const blank=quiz.questions.filter(question=>!quiz.answers[question.question_id]).length;
  if(blank&&!confirm(blank+" soal belum dijawab dan akan dinilai salah. Kirim sekarang?"))return;
  quiz.submitting=true;quiz.submitError="";route();
  try{
    const answers=quiz.questions.map(question=>({question_id:question.question_id,selected_answer:quiz.answers[question.question_id]||""}));
    const saved=await quizRpc("save_quiz_attempt",{p_jet_number:quiz.jetNumber,p_password:quiz.password,p_session_id:quiz.sessionId||null,p_answers:answers});
    const results=saved&&saved.details;
    const expectedIds=new Set(quiz.questions.map(question=>question.question_id));
    if(!saved||typeof saved.attempt_id!=="string"||typeof saved.correct_count!=="number"||saved.correct_count<0||saved.correct_count>quiz.questions.length||!Array.isArray(results)||results.length!==quiz.questions.length||new Set(results.map(result=>result.question_id)).size!==quiz.questions.length||results.some(result=>!expectedIds.has(result.question_id)||typeof result.is_correct!=="boolean"||typeof result.question!=="string"||typeof result.selected_answer!=="string"||typeof result.correct_answer!=="string"||typeof result.explanation!=="string"))throw new Error("Respons penyimpanan hasil quiz tidak lengkap atau tidak valid.");
    if(state.quiz!==quiz)return;
    const pct=Math.round(saved.correct_count*100/saved.total_count);
    quiz.certificate=null;quiz.certificateError="";
    if(quiz.mode==="ujian"&&pct>=75){
      const identity=quiz.identity||getStore("jmhub.cert.identity",null);
      if(identity&&identity.fullName&&identity.employeeNumber&&identity.bidang){
        try{
          const cert=await quizRpc("issue_quiz_certificate",{
            p_jet_number:quiz.jetNumber,p_password:quiz.password,p_session_id:quiz.sessionId||null,
            p_full_name:identity.fullName,p_employee_number:identity.employeeNumber,p_bidang:identity.bidang,
            p_exam_name:null,
          });
          if(!cert||typeof cert.verify_code!=="string"||typeof cert.certificate_no!=="string")throw new Error("Respons sertifikat tidak lengkap.");
          quiz.certificate=cert;
        }catch(e){quiz.certificateError=e.message||"Sertifikat gagal diterbitkan"}
      }else{
        quiz.certificateError="Data nama, NK, dan bidang belum lengkap.";
      }
    }
    if(state.quiz!==quiz)return;
    quiz.results=results;quiz.saved=saved;quiz.submitting=false;quiz.password="";route();window.scrollTo({top:0});
  }catch(error){
    if(state.quiz!==quiz)return;
    quiz.submitting=false;quiz.submitError="Gagal menyimpan hasil quiz: "+(error.message||"kesalahan tidak diketahui");route();
  }
}
function viewQuizRecords(){
  const records=state.quizRecords;
  if(records&&records.loading)return `<div class="breadcrumb"><a href="#/quiz">Quiz</a> / Riwayat</div><h1>Riwayat quiz</h1><div class="quiz-loading" role="status">Memeriksa identitas JET…</div>`;
  const rows=records&&records.rows;
  return `<div class="breadcrumb"><a href="#/quiz">Quiz</a> / Riwayat hasil</div><h1>Riwayat quiz</h1>
    <section class="card quiz-start">
      <p>Masukkan nomor JET dan password yang digunakan saat mengerjakan quiz. Semua percobaan dengan identitas ini akan ditampilkan.</p>
      <div class="quiz-credentials">
        <div><label for="quizRecordJet">Nomor JET</label><input id="quizRecordJet" type="text" maxlength="32" autocomplete="off" value="${esc(records?records.jetNumber:"")}" placeholder="Contoh: JET-12345"></div>
        <div><label for="quizRecordPassword">Password riwayat</label><input id="quizRecordPassword" type="password" maxlength="72" autocomplete="current-password" placeholder="Password yang dibuat saat quiz"></div>
      </div>
      ${records&&records.error?`<div class="banner warn"><span>⚠️</span><span>${esc(records.error)}</span></div>`:""}
      <div class="quiz-actions"><button class="btn primary" data-act="quiz-records-load">Tampilkan riwayat</button><a class="btn" href="#/quiz">← Kembali ke quiz</a></div>
    </section>
    ${Array.isArray(rows)?rows.length?`<h2 class="quiz-review-title">${rows.length} percobaan tersimpan</h2><div class="quiz-record-list">${rows.map((row,index)=>renderQuizRecord(row,index)).join("")}</div>`:`<div class="banner info"><span>ℹ️</span><span>Belum ada hasil quiz untuk nomor JET ini.</span></div>`:""}`;
}
function renderQuizRecord(row,index){
  if(!row||!Array.isArray(row.details)||row.details.some(item=>!item||typeof item.question!=="string"||typeof item.selected_answer!=="string"||typeof item.correct_answer!=="string"||typeof item.is_correct!=="boolean"||typeof item.explanation!=="string"))return `<article class="card quiz-record-card">Data hasil ke-${index+1} tidak valid.</article>`;
  const pct=Number(row.score_percent)||0;
  return `<details class="card quiz-record-card"><summary><div><b>${esc(row.session_title||"Quiz")}</b><span>${esc(new Date(row.created_at).toLocaleString("id-ID"))}</span></div><span class="chip ${pct>=70?"ok":"warn"}">${esc(row.correct_count)} / ${esc(row.total_count)} · ${pct}%</span></summary>
    <div class="quiz-record-details">${row.details.map((item,i)=>`<article class="quiz-record-question ${item.is_correct?"is-correct":"is-incorrect"}">
      <div class="quiz-question-meta">Soal ${i+1} · ${item.is_correct?"Benar":"Perlu diulas"}</div><h3>${esc(item.question)}</h3>
      <p><b>Jawaban Anda:</b> ${esc(item.selected_answer||"—")}</p>${!item.is_correct?`<p><b>Jawaban benar:</b> ${esc(item.correct_answer||"")}</p>`:""}<p class="muted">${esc(item.explanation||"")}</p>
    </article>`).join("")}</div>
  </details>`;
}
function certCode(code){return String(code||"").trim().toUpperCase()}
function certFilename(c){
  const no=String(c&&c.certificate_no||"Sertifikat").replace(/[\\/:*?"<>|]+/g,"-").replace(/\s+/g," ").trim();
  const name=String(c&&c.participant_name||"").replace(/[\\/:*?"<>|]+/g,"-").replace(/\s+/g," ").trim();
  return "Sertifikat "+no+(name?" - "+name:"");
}
function setCertificateDocumentTitle(c){
  document.title=certFilename(c||{certificate_no:document.querySelector(".cert-id b")?.textContent,participant_name:document.querySelector(".cert-name")?.textContent});
}
function printCertificate(){
  const data=state.certLookup||(state.certVerify&&state.certVerify.data)||(state.quiz&&state.quiz.certificate)||null;
  setCertificateDocumentTitle(data||{});
  window.print();
}
window.addEventListener("afterprint",()=>{document.title="Jetro Knowledge Hub"});
function certVerifyUrl(code){return location.origin+location.pathname+"#/verify/"+encodeURIComponent(certCode(code))}
function drawCertificateQr(){
  const el=$("#certQr");if(!el||el.dataset.done)return;
  const code=el.dataset.code||"";
  const QR=window.qrcode||(typeof qrcode!=="undefined"?qrcode:null);
  if(!code||typeof QR!=="function"){el.innerHTML=`<div class="small muted">QR tidak tersedia</div>`;return}
  try{
    const qr=QR(0,"M");qr.addData(certVerifyUrl(code));qr.make();
    el.innerHTML=qr.createSvgTag(4,0);
    el.dataset.done="1";
  }catch(e){el.innerHTML=`<div class="small muted">QR gagal dibuat</div>`}
}
function certificateSheet(c){
  const code=certCode(c.verify_code);
  const name=esc(c.participant_name||"Nama Peserta");
  const nk=esc(c.employee_number||c.employee_number_masked||"-");
  const bidang=esc(c.bidang||"-");
  const exam=esc(c.exam_name||"Ujian");
  const score=Number(c.score_percent)||0;
  const predicate=esc(c.predicate||"");
  const no=esc(c.certificate_no||"-");
  const issued=fmtDate(c.issued_at);
  return `<div class="certificate-sheet ${c.status==="revoked"?"is-revoked":""}" id="certificateSheet">
    <img class="cert-watermark" src="assets/logo.png" alt="">
    ${c.status==="revoked"?`<div class="cert-revoked">DICABUT</div>`:""}
    <div class="cert-top">
      <div class="cert-brand"><img src="assets/logo.png" alt="Jetro"><div><b>JETRO</b><span>KNOWLEDGE HUB / LEARNING PLATFORM</span></div></div>
      <div class="cert-id"><div>SERTIFIKAT NOMOR</div><b>${no}</b><div>Diterbitkan ${esc(issued)}</div></div>
    </div>
    <div class="cert-hero"><h1>SERTIFIKAT</h1><h2>Kelulusan Ujian</h2><div class="cert-rule"></div><div class="cert-to">Diberikan dengan bangga kepada</div></div>
    <div class="cert-name">${name}</div>
    <div class="cert-name-line"></div>
    <div class="cert-details">
      <div><span>NK</span><b>${nk}</b></div>
      <div><span>Bidang</span><b>${bidang}</b></div>
      <div class="wide"><span>Nama Ujian</span><b>${exam}</b></div>
    </div>
    <div class="cert-body">Telah dinyatakan <b>LULUS</b> dan berhasil menyelesaikan ujian tersebut di atas.</div>
    <div class="cert-meta-row">
      <div class="cert-meta"><span>Predikat</span><strong>${predicate}</strong></div>
      <div class="cert-meta"><span>Nilai akhir</span><strong>${score}</strong><span>/ 100</span></div>
    </div>
    <div class="cert-bottom">
      <div class="cert-seal" aria-label="Official Jetro Knowledge Hub seal">
        <svg viewBox="0 0 160 160" role="img" aria-hidden="true">
          <defs>
            <path id="sealTopArc" d="M 18 80 A 62 62 0 0 1 142 80"/>
            <path id="sealBottomArc" d="M 18 80 A 62 62 0 0 0 142 80"/>
            <path id="sealInnerArc" d="M 30 80 A 50 50 0 0 0 130 80"/>
          </defs>
          <circle cx="80" cy="80" r="76" fill="#fff9e7" stroke="#c8a24a" stroke-width="2"/>
          <circle cx="80" cy="80" r="68" fill="none" stroke="#d9c48b" stroke-width="1"/>
          <text fill="#0b2a5b" font-family="Arial,sans-serif" font-size="12" font-weight="700" letter-spacing="1"><textPath href="#sealTopArc" startOffset="50%" text-anchor="middle">JETRO</textPath></text>
          <text fill="#0b2a5b" font-family="Arial,sans-serif" font-size="10.5" font-weight="700" letter-spacing="1"><textPath href="#sealBottomArc" startOffset="50%" text-anchor="middle">KNOWLEDGE HUB</textPath></text>
          <text fill="#0b2a5b" font-family="Arial,sans-serif" font-size="8.5" font-weight="700" letter-spacing=".8"><textPath href="#sealInnerArc" startOffset="50%" text-anchor="middle">OFFICIAL CERTIFICATE</textPath></text>
          <text x="80" y="89" text-anchor="middle" font-size="26" fill="#0b2a5b">★</text>
        </svg>
      </div>
      <div class="cert-qr"><div id="certQr" data-code="${esc(code)}"></div><div>Pindai untuk verifikasi</div><b>${esc(certVerifyUrl(code))}</b></div>
    </div>
    <div class="cert-footer">Diterbitkan secara elektronik oleh Jetro Knowledge Hub - Jetro 2026 Batch 2. Keaslian dapat diverifikasi melalui nomor sertifikat dan QR code. Sertifikat ini merupakan bukti kelulusan ujian internal, bukan pengganti dokumen resmi perusahaan.</div>
  </div>`;
}
function certificatePage(c,opts){
  return `<div class="certificate-page"><div class="breadcrumb">Knowledge Hub / Sertifikat</div>
  <div class="certificate-actions"><a class="btn" href="#/certificates">← Kembali</a><button class="btn primary" data-act="cert-print">Cetak / simpan PDF</button><a class="btn" target="_blank" rel="noopener" href="#/verify/${encodeURIComponent(certCode(c.verify_code))}">Verifikasi publik</a></div>
  ${c.status==="revoked"?`<div class="banner"><span>⚠️</span><span>Sertifikat ini berstatus <b>DICABUT</b> dan tidak berlaku.</span></div>`:""}
  ${certificateSheet(c)}
  <p class="small muted" style="text-align:center;margin-top:10px">${opts&&opts.masked?"NK ditampilkan dalam bentuk disamarkan pada halaman publik. Buka dari menu Sertifikat setelah login untuk data lengkap.":"Status: "+(c.status==="revoked"?"dicabut":"valid")+"."}</p></div>`;
}
async function loadCertificateVerify(code){
  const c=certCode(code);
  if(!c)return;
  if(state.certVerify&&state.certVerify.code===c&&(state.certVerify.loading||state.certVerify.data))return;
  state.certVerify={code:c,loading:true,data:null,error:""};
  try{
    const data=await quizRpc("verify_quiz_certificate",{p_code:c});
    if(state.certVerify&&state.certVerify.code===c)state.certVerify.data=data||{valid:false,status:"not_found"};
  }catch(e){
    if(state.certVerify&&state.certVerify.code===c)state.certVerify.error=e.message||"Gagal memeriksa sertifikat";
  }finally{
    if(state.certVerify&&state.certVerify.code===c)state.certVerify.loading=false;
    route();
  }
}
function viewCertificate(code){
  const c=certCode(code);
  if(!c)return `<div class="breadcrumb">Knowledge Hub / Sertifikat</div><div class="empty"><b>Kode sertifikat kosong</b><div>Buka sertifikat dari menu Sertifikat atau scan QR pada dokumen.</div></div>`;
  const local=(state.certLookup&&state.certLookup.verify_code===c?state.certLookup:null)||
              (state.quiz&&state.quiz.certificate&&state.quiz.certificate.verify_code===c?state.quiz.certificate:null);
  if(local)return certificatePage(local,{masked:false});
  if(!state.certVerify||state.certVerify.code!==c){loadCertificateVerify(c);return `<div class="breadcrumb">Knowledge Hub / Sertifikat</div><h1>Memeriksa sertifikat…</h1><div class="quiz-loading">Menghubungi server verifikasi.</div>`}
  if(state.certVerify.loading)return `<div class="breadcrumb">Knowledge Hub / Sertifikat</div><h1>Memeriksa sertifikat…</h1><div class="quiz-loading">Menghubungi server verifikasi.</div>`;
  const d=state.certVerify.data;
  if(state.certVerify.error)return `<div class="breadcrumb">Knowledge Hub / Sertifikat</div><div class="banner"><span>⚠️</span><span>${esc(state.certVerify.error)}</span></div>`;
  if(!d||!d.valid)return `<div class="breadcrumb">Knowledge Hub / Sertifikat</div><h1>Sertifikat tidak valid</h1><div class="verify-card invalid"><div class="verify-icon">✕</div><b>${d&&d.status==="revoked"?"Sertifikat dicabut":"Sertifikat tidak ditemukan"}</b><p>Kode <code>${esc(c)}</code> tidak dapat diverifikasi. Periksa kembali atau hubungi penyelenggara.</p><a class="btn" href="#/verify/${encodeURIComponent(c)}">Halaman verifikasi</a></div>`;
  return certificatePage({...d,verify_code:c,employee_number:d.employee_number_masked||"****",masked:true},{masked:true});
}
function viewVerify(code){
  const c=certCode(code);
  if(!c)return `<div class="breadcrumb">Knowledge Hub / Verifikasi</div><div class="verify-wrap"><div class="verify-card"><div class="verify-icon">⌕</div><h1>Verifikasi sertifikat</h1><p>Masukkan kode verifikasi yang tertera di bawah QR sertifikat.</p><div class="field"><label for="verifyCode">Kode sertifikat</label><input id="verifyCode" placeholder="Contoh: 50E6173E81C045E8" autocomplete="off"></div><button class="btn primary" data-act="verify-open">Cek sertifikat</button></div></div>`;
  if(!state.certVerify||state.certVerify.code!==c){loadCertificateVerify(c);return `<div class="breadcrumb">Knowledge Hub / Verifikasi</div><div class="quiz-loading">Memeriksa sertifikat…</div>`}
  if(state.certVerify.loading)return `<div class="breadcrumb">Knowledge Hub / Verifikasi</div><div class="quiz-loading">Memeriksa sertifikat…</div>`;
  if(state.certVerify.error)return `<div class="breadcrumb">Knowledge Hub / Verifikasi</div><div class="banner"><span>⚠️</span><span>${esc(state.certVerify.error)}</span></div>`;
  const d=state.certVerify.data;
  if(!d||!d.valid)return `<div class="breadcrumb">Knowledge Hub / Verifikasi</div><div class="verify-wrap"><div class="verify-card invalid"><div class="verify-icon">✕</div><h1>${d&&d.status==="revoked"?"Sertifikat dicabut":"Tidak valid"}</h1><p>Kode <code>${esc(c)}</code> tidak ditemukan atau sudah tidak berlaku.</p><a class="btn" href="#/verify">Coba kode lain</a></div></div>`;
  return `<div class="breadcrumb">Knowledge Hub / Verifikasi</div><div class="verify-wrap"><div class="verify-card valid"><div class="verify-icon">✓</div><div class="eyebrow">Sertifikat terverifikasi</div><h1>Valid</h1><p>Sertifikat ini tercatat di Jetro Knowledge Hub.</p><div class="verify-details"><div><span>Nama</span><b>${esc(d.participant_name)}</b></div><div><span>NK</span><b>${esc(d.employee_number_masked||"****")}</b></div><div><span>Bidang</span><b>${esc(d.bidang||"-")}</b></div><div><span>Ujian</span><b>${esc(d.exam_name)}</b></div><div><span>Nilai</span><b>${esc(d.score_percent)} / 100 · ${esc(d.predicate)}</b></div><div><span>Terbit</span><b>${esc(fmtDate(d.issued_at))}</b></div><div class="wide"><span>Nomor</span><b>${esc(d.certificate_no)}</b></div></div><a class="btn primary" href="#/certificate/${encodeURIComponent(c)}">Lihat sertifikat</a></div></div>`;
}
function certBest(rows){
  const map=new Map();
  (Array.isArray(rows)?rows:[]).forEach(r=>{
    const key=String(r.exam_name||r.session_id||r.certificate_no||"").trim().toLowerCase();
    const old=map.get(key);
    if(!old||Number(r.score_percent||0)>Number(old.score_percent||0))map.set(key,r);
  });
  return [...map.values()];
}
function viewCertificates(){
  const st=state.certList;
  const rows=certBest(st&&st.rows),cands=certBest(st&&st.candidates);
  const ident=(st&&st.identity&&st.identity.fullName)?st.identity:getStore("jmhub.cert.identity",{});
  return `<div class="breadcrumb">Knowledge Hub / Sertifikat</div><h1>Sertifikat</h1>
  <section class="card quiz-start cert-lookup"><p>Masukkan nomor JET dan password riwayat. Sertifikat hanya diterbitkan untuk <b>mode Ujian</b> dengan nilai minimal <b>75</b>.</p>
    <div class="quiz-credentials"><div><label for="certJet">Nomor JET</label><input id="certJet" type="text" maxlength="32" value="${esc(st?st.jetNumber:"")}" placeholder="Contoh: JET-12345" autocomplete="off"></div><div><label for="certPassword">Password riwayat</label><input id="certPassword" type="password" maxlength="72" placeholder="Password saat ujian" autocomplete="current-password"></div></div>
    ${Array.isArray(cands)&&cands.length?`<div class="cert-identity-block"><p class="small muted">Ujianmu sudah lulus KKM 75 tetapi belum punya sertifikat. Lengkapi data berikut untuk menerbitkannya.</p><div class="quiz-cert-identity">
      <div><label for="certName">Nama lengkap</label><input id="certName" type="text" maxlength="120" value="${esc(ident.fullName||"")}" placeholder="Nama sesuai sertifikat"></div>
      <div><label for="certNK">NK (Nomor Karyawan)</label><input id="certNK" type="text" maxlength="32" value="${esc(ident.employeeNumber||"")}" placeholder="Contoh: NK-2026-001"></div>
      <div><label for="certBidang">Bidang</label><input id="certBidang" type="text" maxlength="100" value="${esc(ident.bidang||"")}" placeholder="Contoh: Bidang Operasi"></div>
    </div></div>`:""}
    ${st&&st.error?`<div class="banner"><span>⚠️</span><span>${esc(st.error)}</span></div>`:""}
    <div class="quiz-actions"><button class="btn primary" data-act="cert-load">Tampilkan sertifikat</button><a class="btn" href="#/quiz/records">Riwayat ujian</a></div>
  </section>
  ${st&&st.loading?`<div class="quiz-loading">Memuat sertifikat…</div>`:""}
  ${Array.isArray(rows)&&rows.length?`<h2 class="quiz-review-title">${rows.length} sertifikat</h2><div class="cert-list">${rows.map(r=>`<article class="card cert-list-item"><div><b>${esc(r.exam_name)}</b><div class="small muted">${esc(r.certificate_no)} · ${esc(fmtDate(r.issued_at))}</div></div><div class="cert-list-actions"><span class="chip ${r.status==="valid"?"ok":"warn"}">${esc(r.score_percent)}% · ${esc(r.predicate)}</span><button class="btn sm primary" data-act="open-cert" data-code="${esc(r.verify_code)}">Buka / cetak</button></div></article>`).join("")}</div>`:""}
  ${Array.isArray(cands)&&cands.length?`<h2 class="quiz-review-title">Ujian siap diterbitkan</h2><p class="muted">Ujian berikut sudah lulus KKM 75 tetapi belum memiliki sertifikat. Lengkapi nama, NK, dan bidang di atas, lalu terbitkan.</p><div class="cert-list">${cands.map(c=>`<article class="card cert-list-item"><div><b>${esc(c.exam_name)}</b><div class="small muted">Nilai ${esc(c.score_percent)}% · ${esc(c.predicate)}</div></div><button class="btn sm primary" data-act="cert-issue" data-sid="${esc(c.session_id||"")}">Terbitkan sertifikat</button></article>`).join("")}</div>`:""}
  ${Array.isArray(rows)&&Array.isArray(cands)&&!rows.length&&!cands.length?`<div class="banner info"><span>ℹ️</span><span>Belum ada sertifikat. Sertifikat hanya terbit setelah <b>ujian</b> lulus KKM 75.</span></div>`:""}`;
}
async function loadCertificates(jetNumber,password,identity){
  const token=uid("cert");
  state.certList={jetNumber,password,identity:identity||null,rows:null,candidates:null,loading:true,error:"",token};
  try{
    const [rows,cands]=await Promise.all([
      quizRpc("get_quiz_certificates",{p_jet_number:jetNumber,p_password:password}),
      quizRpc("get_quiz_certificate_candidates",{p_jet_number:jetNumber,p_password:password}),
    ]);
    if(!state.certList||state.certList.token!==token)return;
    state.certList.rows=certBest(rows);
    state.certList.candidates=certBest(cands);
  }catch(e){
    if(state.certList&&state.certList.token===token)state.certList.error=e.message||"Gagal memuat sertifikat";
  }finally{
    if(state.certList&&state.certList.token===token)state.certList.loading=false;
    route();
  }
}
async function issueCertificateFromList(sessionId){
  const st=state.certList;if(!st||!st.jetNumber||!st.password){toast("Muat sertifikat terlebih dahulu");return}
  const fullName=$("#certName")?.value.trim()||"",employeeNumber=$("#certNK")?.value.trim()||"",bidang=$("#certBidang")?.value.trim()||"";
  if(fullName.length<2){toast("Isi nama lengkap");return}
  if(employeeNumber.length<2){toast("Isi NK (Nomor Karyawan)");return}
  if(bidang.length<2){toast("Isi Bidang");return}
  setStore("jmhub.cert.identity",{fullName,employeeNumber,bidang});
  st.error="";st.loading=true;route();
  try{
    const cert=await quizRpc("issue_quiz_certificate",{
      p_jet_number:st.jetNumber,p_password:st.password,p_session_id:sessionId||null,
      p_full_name:fullName,p_employee_number:employeeNumber,p_bidang:bidang,p_exam_name:null,
    });
    if(!cert||typeof cert.verify_code!=="string"||typeof cert.certificate_no!=="string")throw new Error("Respons sertifikat tidak lengkap.");
    state.certLookup=cert;
    st.rows=certBest([cert,...(st.rows||[])]);
    st.candidates=certBest((st.candidates||[]).filter(c=>(c.session_id||null)!==(sessionId||null)));
    st.loading=false;st.identity={fullName,employeeNumber,bidang};
    go("#/certificate/"+encodeURIComponent(cert.verify_code));
  }catch(e){
    st.loading=false;st.error=e.message||"Sertifikat gagal diterbitkan";route();toast("Gagal menerbitkan sertifikat");
  }
}
function quizSessionOptions(selected){
  return quizSessions().map(s=>`<option value="${esc(s.id)}" ${s.id===selected?"selected":""}>${esc(dayLabel(s))} · ${esc(shortTitle(s))}</option>`).join("");
}
function viewQuizEditor(){
  if(!canEdit())return emptyView("Akses terbatas","Kembali ke quiz","#/quiz");
  const editor=state.quizEditor;
  if(!editor){
    const first=quizSessions()[0];
    state.quizEditor={sessionId:first?first.id:"",rows:[],loading:true,error:"",token:uid("quiz-editor")};
    loadQuizEditorQuestions(state.quizEditor.sessionId,state.quizEditor.token);
    return `<div class="breadcrumb"><a href="#/quiz">Quiz</a> / Edit bank soal</div><h1>Edit bank soal</h1><div class="quiz-loading" role="status">Memuat bank soal…</div>`;
  }
  if(editor.loading)return `<div class="breadcrumb"><a href="#/quiz">Quiz</a> / Edit bank soal</div><h1>Edit bank soal</h1><div class="quiz-loading" role="status">Memuat bank soal…</div>`;
  return `<div class="breadcrumb"><a href="#/quiz">Quiz</a> / Edit bank soal</div><div class="quiz-heading"><div><div class="eyebrow">Editor publik</div><h1>Edit bank soal</h1></div><button class="btn primary" data-act="quiz-question-new">＋ Tambah soal</button></div>
    <div class="banner warn"><span>⚠️</span><span>Editor ini terbuka untuk semua pengunjung dan menampilkan jawaban benar. Perubahan langsung memengaruhi bank soal bersama. Setiap sesi harus memiliki sedikitnya 10 soal aktif dan 4 jawaban benar yang berbeda.</span></div>
    <section class="card quiz-editor-filter"><label for="quizEditorSession">Pilih sesi</label><select id="quizEditorSession">${quizSessionOptions(editor.sessionId)}</select><button class="btn" data-act="quiz-editor-filter">Tampilkan</button></section>
    ${editor.error?`<div class="banner warn"><span>⚠️</span><span>${esc(editor.error)}</span></div>`:""}
    <div class="quiz-editor-list">${editor.rows.map(row=>`<article class="card quiz-editor-row">
      <div><div class="quiz-question-meta">${esc(row.id)} · <span class="chip ${row.active?"ok":"warn"}">${row.active?"Aktif":"Nonaktif"}</span></div><h3>${esc(row.question)}</h3><p class="small"><b>Jawaban benar:</b> ${esc(row.correct_answer)}</p>${editor.distractors?`<p class="small muted"><b>Pengecoh:</b> ${esc((editor.distractors.get(row.id)||[]).join(" · ")||"belum ada (memakai jawaban soal lain)")}</p>`:""}</div>
      <div class="quiz-editor-actions"><button class="btn sm" data-act="quiz-question-edit" data-id="${esc(row.id)}">Edit</button><button class="btn sm danger" data-act="quiz-question-delete" data-id="${esc(row.id)}">Hapus</button></div>
    </article>`).join("")||`<div class="banner info"><span>ℹ️</span><span>Belum ada soal untuk sesi ini.</span></div>`}</div>`;
}
async function loadQuizEditorQuestions(sessionId,token){
  const editor=state.quizEditor;
  try{
    const rows=await quizRpc("list_quiz_editor_questions",{p_session_id:sessionId});
    if(!Array.isArray(rows)||rows.some(row=>!row.id||!row.session_id||typeof row.question!=="string"||typeof row.correct_answer!=="string"||typeof row.explanation!=="string"||typeof row.source_ref!=="string"||typeof row.active!=="boolean"))throw new Error("Format bank soal tidak valid.");
    if(state.quizEditor!==editor||editor.token!==token)return;
    // Tanpa migrasi 10 RPC ini belum ada: editor tetap jalan tanpa kolom pengecoh.
    let distractors=null,warning="";
    try{const list=await quizRpc("list_quiz_distractors",{p_session_id:sessionId});if(Array.isArray(list))distractors=new Map(list.map(item=>[item.id,Array.isArray(item.distractors)?item.distractors.filter(text=>typeof text==="string"):[]]))}
    catch(error){if(error.status!==404)warning="Pengecoh gagal dimuat. Muat ulang sebelum menyunting soal; mengubah jawaban benar sekarang akan mengosongkan pengecohnya."}
    if(state.quizEditor!==editor||editor.token!==token)return;
    editor.rows=rows;editor.distractors=distractors;editor.loading=false;editor.error=warning;
  }catch(error){
    if(state.quizEditor!==editor||editor.token!==token)return;
    editor.loading=false;editor.error="Gagal memuat bank soal: "+(error.message||"kesalahan tidak diketahui");
  }
  if(parseRoute().parts.join("/")==="quiz/editor")route();
}
function openQuizQuestionEditor(id){
  const row=state.quizEditor&&state.quizEditor.rows.find(item=>item.id===id);
  if(id&&!row){toast("Soal tidak ditemukan");return}
  const value=(key)=>esc(row?row[key]:"");
  const html=`<div class="form-grid">
    <div class="field"><label for="quizQuestionSession">Sesi</label><select id="quizQuestionSession">${quizSessionOptions(row?row.session_id:state.quizEditor.sessionId)}</select></div>
    <div class="field"><label for="quizQuestionText">Pertanyaan</label><textarea id="quizQuestionText" maxlength="600" rows="3">${value("question")}</textarea></div>
    <div class="field"><label for="quizQuestionAnswer">Jawaban benar</label><input id="quizQuestionAnswer" maxlength="500" value="${value("correct_answer")}"></div>
    ${state.quizEditor.distractors?`<div class="field"><label for="quizQuestionDistractors">Pengecoh (jawaban salah), satu per baris</label><textarea id="quizQuestionDistractors" rows="4" placeholder="Isi 3–6 baris, atau kosongkan">${esc((row&&state.quizEditor.distractors.get(row.id)||[]).join("\n"))}</textarea></div>`:""}
    <div class="field"><label for="quizQuestionExplanation">Penjelasan</label><textarea id="quizQuestionExplanation" maxlength="2000" rows="3">${value("explanation")}</textarea></div>
    <div class="field"><label for="quizQuestionSource">Referensi sumber</label><input id="quizQuestionSource" maxlength="300" value="${value("source_ref")}"></div>
    <label class="quiz-active-toggle"><input id="quizQuestionActive" type="checkbox" ${!row||row.active?"checked":""}> Aktif untuk quiz</label>
  </div><div id="quizQuestionError" class="lock-error"></div>`;
  openModal(html,{title:row?"Edit soal":"Tambah soal",foot:`<button class="btn" data-close>Batal</button><button class="btn primary" data-act="quiz-question-save" data-id="${esc(row?row.id:"")}">Simpan soal</button>`});
}
async function saveQuizQuestion(id){
  const field=(selector)=>$(selector)?.value.trim()||"";
  const payload={p_id:id||null,p_session_id:field("#quizQuestionSession"),p_question:field("#quizQuestionText"),p_correct_answer:field("#quizQuestionAnswer"),p_explanation:field("#quizQuestionExplanation"),p_source_ref:field("#quizQuestionSource"),p_active:$("#quizQuestionActive")?.checked===true};
  if(!payload.p_session_id||payload.p_question.length<10||!payload.p_correct_answer||!payload.p_explanation||!payload.p_source_ref){$("#quizQuestionError").textContent="Isi semua kolom; pertanyaan minimal 10 karakter.";return}
  // Hanya dikirim bila pengecoh berhasil dimuat; tanpa p_distractors yang tersimpan tidak berubah.
  const area=$("#quizQuestionDistractors");
  if(area&&state.quizEditor?.distractors){
    const list=area.value.split("\n").map(text=>text.trim()).filter(Boolean);
    const unique=new Set(list.map(text=>text.toLowerCase()));
    if(list.length&&(list.length<3||list.length>6||unique.size!==list.length||unique.has(payload.p_correct_answer.toLowerCase())||list.some(text=>text.length>500))){$("#quizQuestionError").textContent="Isi 3–6 pengecoh yang berbeda satu sama lain dan dari jawaban benar, atau kosongkan semua.";return}
    payload.p_distractors=list.length?list:null;
  }
  try{
    await quizRpc("save_quiz_question",payload);
    const editor=state.quizEditor,sessionId=payload.p_session_id;
    if(editor){editor.sessionId=sessionId;editor.loading=true;editor.token=uid("quiz-editor")}
    closeModal();toast("Soal berhasil disimpan");
    if(editor)loadQuizEditorQuestions(sessionId,editor.token);
    route();
  }catch(error){
    const status=$("#quizQuestionError"),message="Gagal menyimpan: "+(error.message||"kesalahan tidak diketahui");
    if(status)status.textContent=message;else toast(message);
  }
}
async function deleteQuizQuestion(id){
  const row=state.quizEditor&&state.quizEditor.rows.find(item=>item.id===id);
  if(!row||!confirm("Hapus soal ini dari bank soal bersama?"))return;
  try{
    await quizRpc("delete_quiz_question",{p_id:id});
    const editor=state.quizEditor;
    if(editor){editor.loading=true;editor.token=uid("quiz-editor");loadQuizEditorQuestions(editor.sessionId,editor.token)}
    toast("Soal dihapus");route();
  }catch(error){toast("Gagal menghapus soal: "+(error.message||"kesalahan tidak diketahui"))}
}
async function loadQuizRecords(jetNumber,password){
  const records={jetNumber,rows:null,loading:true,error:"",token:uid("quiz-records")};
  state.quizRecords=records;route();
  try{
    const rows=await quizRpc("get_quiz_results",{p_jet_number:jetNumber,p_password:password});
    if(!Array.isArray(rows)||rows.some(row=>!row.id||typeof row.session_title!=="string"||typeof row.correct_count!=="number"||typeof row.total_count!=="number"||typeof row.score_percent!=="number"||!Array.isArray(row.details)||row.details.some(item=>!item||typeof item.question!=="string"||typeof item.selected_answer!=="string"||typeof item.correct_answer!=="string"||typeof item.is_correct!=="boolean"||typeof item.explanation!=="string")))throw new Error("Format riwayat quiz tidak valid.");
    if(state.quizRecords!==records)return;
    records.rows=rows;records.loading=false;
  }catch(error){
    if(state.quizRecords!==records)return;
    records.loading=false;records.error="Gagal membuka riwayat: "+(error.message||"periksa nomor JET dan password.");
  }
  if(parseRoute().parts.join("/")==="quiz/records")route();
}

/* ---------- announcements ---------- */
let annClient=null,annClientUid="";
function annCore(){return typeof window!=="undefined"?window.JetroAnnouncements||null:null}
function annSdk(){
  const core=annCore();
  if(!core||!hubOK()||!state.auth||!state.auth.uid)return null;
  if(!annClient||annClientUid!==state.auth.uid){
    annClientUid=state.auth.uid;
    annClient=core.createClient({
      userId:state.auth.uid,
      api:(path,opts={})=>fetch(sbBase()+path,{...opts,headers:{...sbHeaders(true),...(opts.headers||{})}})
    });
  }
  return annClient;
}
function annSnapshot(){
  const core=annCore();
  const sdk=annSdk();
  if(!core)return {all:[],inbox:[],history:[],unread:0,counts:{inbox:0,history:0,unread:0,pinned:0}};
  return sdk?sdk.snapshot():core.snapshot([],[],Date.now());
}
function resetAnnouncements(){
  annClient=null;annClientUid="";
  state.annLoaded=false;state.annLoading=false;state.annError="";state.annFilter="inbox";
  updateAnnouncementNav();
}
function updateAnnouncementNav(){
  const el=$("#annCount");if(!el)return;
  if(!hubOK()||lockedSession()){el.hidden=true;return}
  const count=annSnapshot().unread;
  el.textContent=count>99?"99+":String(count);
  el.hidden=count===0;
}
function annLevelChip(level){
  const core=annCore();const l=core?core.levelOf({level}):"info";
  const cls=l==="urgent"?"danger":l==="important"?"warn":"";
  return `<span class="chip ${cls}">${core?core.levelLabel(l):"Informasi"}</span>`;
}
function annStamp(iso){
  const date=fmtDate(iso),time=fmtTime(iso);
  return date+(time?" · "+time:"");
}
function announcementCard(a,history){
  const unread=!a.read;
  const level=a.level==="urgent"?"is-urgent":a.level==="important"?"is-important":"";
  return `<article class="ann-card ${level} ${unread?"is-unread":""}">
    <div class="ann-card-top">
      <div class="ann-card-badges">
        ${annLevelChip(a.level)}
        ${a.pinned?'<span class="chip ok">Disematkan</span>':""}
        ${unread?'<span class="ann-unread-dot" title="Belum dibaca" aria-label="Belum dibaca"></span>':""}
        ${history&&a.expired?'<span class="chip">Kedaluwarsa</span>':""}
        ${history&&a.dismissed?'<span class="chip">Dihapus dari kotak masuk</span>':""}
      </div>
      <div class="ann-card-meta">${a.author_name?`<span>${esc(a.author_name)}</span>`:""}<span>${esc(annStamp(a.created_at))}</span></div>
    </div>
    <h3 class="ann-card-title">${esc(a.title)}</h3>
    <p class="ann-card-body">${esc(a.body)}</p>
    <div class="ann-card-foot">
      <div class="ann-card-meta">${a.expires_at?`<span>Berlaku hingga ${esc(annStamp(a.expires_at))}</span>`:""}</div>
      <div class="ann-card-actions">
        <button class="btn sm" type="button" data-act="${a.read?"ann-unread":"ann-read"}" data-id="${esc(a.id)}">${a.read?"Tandai belum dibaca":"Tandai dibaca"}</button>
        ${a.dismissed?`<button class="btn sm" type="button" data-act="ann-restore" data-id="${esc(a.id)}">Pulihkan</button>`:(history&&a.expired?"":`<button class="btn sm danger" type="button" data-act="ann-dismiss" data-id="${esc(a.id)}">Hapus</button>`)}
      </div>
    </div>
  </article>`;
}
function announcementStrip(){
  const snap=annSnapshot();
  if(!snap.inbox.length)return "";
  const shown=snap.inbox.slice(0,3);
  return `<section class="ann-strip" aria-label="Pengumuman terbaru">
    <div class="ann-strip-head">
      <div>
        <div class="eyebrow">Informasi resmi</div>
        <h2>Pengumuman ${snap.unread?`<span class="chip warn">${snap.unread} baru</span>`:`<span class="chip ok">${snap.inbox.length}</span>`}</h2>
      </div>
      <div class="ann-strip-actions">
        <a class="btn sm primary" href="#/announcements">Lihat semua${snap.unread?` (${snap.unread} baru)`:""}</a>
        ${isAdmin()?'<a class="btn sm" href="admin.html#announcements">Kelola</a>':""}
      </div>
    </div>
    <div class="ann-list">${shown.map(a=>announcementCard(a,false)).join("")}</div>
  </section>`;
}
function viewAnnouncements(){
  const snap=annSnapshot();
  const filter=state.annFilter==="history"?"history":"inbox";
  const items=filter==="history"?snap.history:snap.inbox;
  const loading=state.annLoading&&!state.annLoaded;
  return `<div class="breadcrumb">Knowledge Hub / Pengumuman</div>
  <div class="ann-page-head">
    <div>
      <div class="eyebrow">Informasi resmi</div>
      <h1>Pengumuman ${snap.unread?`<span class="chip warn">${snap.unread} baru</span>`:""}</h1>
      <p class="muted">Kabar resmi dari owner dan admin. Baca, tandai, atau hapus dari kotak masuk kapan saja.</p>
    </div>
    <div class="ann-page-actions">
      <button class="btn sm" type="button" data-act="ann-refresh">Refresh</button>
      <button class="btn sm primary" type="button" data-act="ann-read-all" ${snap.unread?"":"disabled"}>Tandai semua dibaca</button>
      <button class="btn sm danger" type="button" data-act="ann-dismiss-all" ${snap.inbox.length?"":"disabled"}>Hapus semua</button>
      ${isAdmin()?'<a class="btn sm" href="admin.html#announcements">Kelola di Admin</a>':""}
    </div>
  </div>
  <div class="ann-toolbar">
    <div class="ann-tabs" role="tablist" aria-label="Filter pengumuman">
      <button class="${filter==="inbox"?"active":""}" type="button" role="tab" aria-selected="${filter==="inbox"}" data-act="ann-filter" data-filter="inbox">Kotak masuk <span>${snap.counts.inbox}</span></button>
      <button class="${filter==="history"?"active":""}" type="button" role="tab" aria-selected="${filter==="history"}" data-act="ann-filter" data-filter="history">Riwayat <span>${snap.counts.history}</span></button>
    </div>
    <span class="small muted">${snap.counts.unread?`${snap.counts.unread} belum dibaca dari ${snap.counts.inbox} di kotak masuk`:"Semua pengumuman di kotak masuk sudah dibaca"}</span>
  </div>
  ${state.annError?`<div class="banner" role="alert"><span>⚠️</span><span>${esc(state.annError)}</span></div>`:""}
  ${loading?`<div class="quiz-loading" role="status">Memuat pengumuman…</div>`:""}
  ${!loading&&items.length?`<div class="ann-list">${items.map(a=>announcementCard(a,filter==="history")).join("")}</div>`:""}
  ${!loading&&!items.length?(filter==="inbox"
    ?emptyView("Kotak masuk bersih","Semua pengumuman sudah dibaca atau dihapus. Riwayat tetap tersimpan di tab Riwayat.")
    :emptyView("Belum ada riwayat","Pengumuman yang pernah diterbitkan akan muncul di sini.")):""}
  ${filter==="history"&&items.length?'<p class="small muted" style="margin-top:14px">Riwayat menyimpan semua pengumuman yang pernah diterbitkan, termasuk yang sudah kedaluwarsa atau dihapus dari kotak masuk.</p>':""}`;
}
async function loadAnnouncements(silent){
  if(state.annLoading||!hubOK()||lockedSession()||!appAllowed("knowledge_hub"))return;
  const sdk=annSdk();if(!sdk)return;
  state.annLoading=true;
  try{
    await sdk.load();
    state.annLoaded=true;state.annError="";
    updateAnnouncementNav();
    const cur=parseRoute().parts[0]||"dashboard";
    if(cur==="dashboard"||cur==="announcements")route();
    if(!silent)toast("Pengumuman diperbarui");
  }catch(e){
    state.annError=e.message||"Gagal memuat pengumuman.";
    if(!silent)toast(state.annError);
  }finally{state.annLoading=false}
}
function annRun(work){
  const sdk=annSdk();if(!sdk)return;
  work(sdk).then(()=>{updateAnnouncementNav();route()}).catch(e=>toast("Gagal: "+e.message));
}

/* ---------- dashboard ---------- */
function viewDashboard(){
  const ss=sessions();const topics=ss.reduce((n,s)=>n+s.topics.length,0);
  const subtopics=ss.reduce((n,s)=>n+s.topics.reduce((m,t)=>m+len(t.children),0),0);
  const wordCount=ss.reduce((n,s)=>n+s.topics.reduce((m,t)=>m+words(blocksToText(t.blocks))+(t.children.reduce((k,c)=>k+words(blocksToText(c.blocks)),0)),0),0);
  const done=ss.filter(s=>state.progress[s.id]).length;
  const pct=ss.length?Math.round(done/ss.length*100):0;
  const recent=[...ss].sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0,5);
  const target=continueTarget(), ts=target&&sessionById(target.id);
  const started=done>0||state.recent.some(r=>sessionById(r.sid));
  const catCount={};ss.forEach(s=>catCount[s.category]=(catCount[s.category]||0)+1);
  const banner=`<div class="banner ${storageOK?"info":""}">
    <span>${storageOK?"ℹ️":"⚠️"}</span>
    <span>Data dimuat dari <b>Supabase</b> setelah login dan hanya bisa dibuka oleh akun yang disetujui. Perubahan disinkronkan ke server; ekspor JSON bila ingin menyimpan salinan lokal.</span>
  </div>`;
  return `
  <section class="hero">
    <div class="eyebrow">Jetro Knowledge Hub</div>
    <h1>${ts?(started?"Lanjutkan belajar":"Mulai belajar"):"Semua sesi selesai"}</h1>
    <p>${ts?`${esc(dayLabel(ts))}${target.path?" · "+esc(target.path.title):""}<br><b>${esc(shortTitle(ts))}</b>`:`Anda sudah menandai ${ss.length} sesi selesai. Pilih sesi mana pun untuk mengulas.`}</p>
    <div class="hero-progress"><div class="progress" role="progressbar" aria-label="Progres belajar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div><span>${done}/${ss.length} sesi selesai · ${pct}%</span></div>
    <div class="hero-actions">
      ${ts?`<a class="btn primary" href="${sessionHref(ts.id,target.path)}">${started?"Lanjutkan":"Mulai belajar"} →</a>`:`<a class="btn primary" href="#/sessions">Ulas sesi</a>`}
      <a class="btn ghost" href="#/paths">Learning path</a>
      <a class="btn ghost" href="#/certificates">Sertifikat</a>
      <a class="btn ghost" href="#/sessions">Semua sesi</a>
      <a class="btn ghost" href="#/map">Mind map</a>
      <a class="btn ghost" href="#/visuals">Grafik &amp; diagram</a>
      <a class="btn ghost" href="#/contributors">Kontributor</a>
    </div>
  </section>
  ${announcementStrip()}
  ${storageOK?"":banner}
  <h2>Learning path</h2>
  <div class="path-grid">${state.data.paths.map(p=>pathCard(p)).join("")}</div>
  <div class="grid-2">
    <div class="card">
      <h3>Terakhir dijelajahi</h3>
      ${state.recent.length?`<div class="list">${state.recent.slice(0,5).map(r=>{const s=sessionById(r.sid);if(!s)return"";const t=r.tid?findTopic(s,r.tid):null;return `<a href="${sessionHref(s.id,pathFor(s.id,r.path),r.tid)}"><span>${esc(short(shortTitle(s),48))}<div class="mini">${t?esc(t.title)+" · ":""}${STATUS[statusOf(s.id)]} · ${fmtDate(r.ts)}</div></span></a>`}).join("")}</div>`:`<p class="muted small">Belum ada. Buka salah satu sesi untuk mulai.</p>`}
    </div>
    <div class="card">
      <h3>Baru diperbarui</h3>
      <div class="list">${recent.map(s=>`<a href="${sessionHref(s.id)}"><span class="mini">${esc(dayShort(s.day))}</span><span>${esc(short(shortTitle(s),52))}<div class="mini">${esc(s.category)} · ${fmtDate(s.updatedAt)}</div></span></a>`).join("")}</div>
    </div>
  </div>
  <div class="card" style="margin-top:18px">
    <h3>Kategori</h3>
    <div class="chips">${Object.entries(catCount).sort().map(([c,n])=>`<a class="chip cat" href="#/topics?cat=${encodeURIComponent(c)}">${esc(c)} <b>${n}</b></a>`).join("")}</div>
    <p class="small muted" style="margin:14px 0 0">${ss.length} sesi · ${topics} topik · ${subtopics} subtopik · ${len(state.data.glossary)} istilah · ${len(state.data.sources)} sumber · ${wordCount.toLocaleString("id-ID")} kata</p>
  </div>
  ${storageOK?banner:""}`;
}
function pathCard(p){
  const order=learningOrder(p);
  const done=order.filter(id=>state.progress[id]).length;
  const pct=order.length?Math.round(done/order.length*100):0;
  return `<a class="path-card" href="#/path/${esc(p.id)}"><div class="icon">${esc(p.icon||"•")}</div><h3>${esc(p.title)}</h3><div class="small muted">${esc(p.description)}</div><div class="progress"><i style="width:${pct}%"></i></div><div class="steps">${done}/${order.length} sesi selesai${order.length&&done===order.length?` <span class="chip ok">✓ Path selesai</span>`:""}</div></a>`;
}
function short(s,n){s=String(s||"");return s.length>n?s.slice(0,n-1)+"…":s}
function emptyView(title,sub,href){return `<div class="empty"><b>${esc(title)}</b><div>${esc(sub||"")}</div>${href?`<p style="margin-top:12px"><a class="btn" href="${href}">Kembali</a></p>`:""}</div>`}

/* ---------- sessions list: rak kaset ---------- */
// Peta organisasi untuk warna rak. Koreksi struktur cukup di tiga konstanta ini.
// Sesi direksi: {dir}. Group di bawah direksi: {dir,group}. Anak perusahaan: {anak}. Pihak luar: {ext:true}.
const ORG_DIREKSI={
  dirut:{label:"Direktur Utama",short:"DIRUT",color:"#12306B"},
  bisnis:{label:"Bisnis dan Layanan",short:"BISLAY",color:"#8A6A0E"},
  ops:{label:"Operasi",short:"OPS",color:"#B5531B"},
  teknik:{label:"Teknik",short:"TEK",color:"#3E5568"},
  keu:{label:"Keuangan & Manajemen Risiko",short:"KEU",color:"#1F6F4A"},
  sdm:{label:"SDM dan Transformasi",short:"SDM",color:"#6E2A63"}
};
const ORG_ANAK={
  jtt:{label:"PT Jasamarga Transjawa Tol",short:"JTT",color:"#8CC3D1"},
  jmrb:{label:"PT Jasamarga Related Business",short:"JMRB",color:"#EDB297"},
  jmto:{label:"PT Jasamarga Tollroad Operator",short:"JMTO",color:"#EDD27A"},
  jmtm:{label:"PT Jasamarga Tollroad Maintenance",short:"JMTM",color:"#B4D195"}
};
// Sumber: JM Macro Organization Structure pasca RUPSLB 25 Nov 2026 (transisi).
const SESSION_ORG={
  "d1-2":{dir:"dirut"},"d1-1":{dir:"dirut",group:"STO"},"d1-3":{dir:"dirut",group:"CCO"},"d5-4":{dir:"dirut",group:"LEGAL"},"d5-3":{dir:"dirut",group:"PFA"},
  "d2-1":{dir:"bisnis",group:"CBP"},"d4-4":{dir:"bisnis",group:"CX"},
  "d3-2":{dir:"ops"},"d3-4":{dir:"ops",group:"OMM"},"d2-6":{dir:"ops",group:"IT"},
  "d2-3":{dir:"teknik",group:"TPD"},"d2-5":{dir:"teknik",group:"NCB"},
  "d4-1":{dir:"keu"},"d4-5":{dir:"keu",group:"CFI"},"d1-4":{dir:"keu",group:"CPP"},"d3-3":{dir:"keu",group:"ATA"},"d4-2":{dir:"keu",group:"RQHSE"},
  "d4-3":{dir:"sdm"},"d5-1":{dir:"sdm",group:"HCD"},"d5-2":{dir:"sdm",group:"HCS"},"d3-1":{dir:"sdm",group:"JMLI"},
  "d2-2":{anak:"jtt"},"d2-4":{anak:"jmrb"},"d3-5":{anak:"jmto"},"d3-6":{anak:"jmtm"},
  "d6-1":{ext:true}
};
const ORG_EXT={label:"Pelatihan eksternal",short:"EXT",color:"#D8C9A8"};
const ORG_OTHER={label:"Lainnya",short:"LAIN",color:"#6B7280"};
const PAPER="#EFE9DC";
const hexRgb=h=>{h=String(h).replace("#","");return[0,2,4].map(i=>parseInt(h.slice(i,i+2),16)||0)};
const rgbHex=a=>"#"+a.map(v=>Math.round(Math.max(0,Math.min(255,v))).toString(16).padStart(2,"0")).join("");
const mixHex=(a,b,t)=>{const x=hexRgb(a),y=hexRgb(b);return rgbHex(x.map((v,i)=>v+(y[i]-v)*t))};
const lumHex=h=>{const c=hexRgb(h).map(v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)});return .2126*c[0]+.7152*c[1]+.0722*c[2]};
const contrastHex=(a,b)=>{const x=lumHex(a),y=lumHex(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
// Gelapkan warna sampai teksnya terbaca (≥4.5:1) di atas latar.
function deepen(c,bg){let t=0,out=c;while(contrastHex(out,bg)<4.5&&t<1){t+=.08;out=mixHex(c,"#141414",t)}return out}
const PAINT={};
function orgPaint(sid){
  if(PAINT[sid])return PAINT[sid];
  const m=Object.prototype.hasOwnProperty.call(SESSION_ORG,sid)?SESSION_ORG[sid]:null;
  let p;
  if(m&&m.dir&&ORG_DIREKSI[m.dir]){
    const d=ORG_DIREKSI[m.dir];
    p={key:m.dir,label:d.label,short:d.short,color:d.color,bg:d.color,side:d.color,ink:"#fff",code:m.group||"DIR",kind:m.group?"group":"dir",group:m.group||""};
    if(m.group){
      // Group: gradasi dari warna direksi ke varian yang lebih terang (atau lebih gelap bila teks putih jadi tidak terbaca).
      const gs=[...new Set(Object.values(SESSION_ORG).filter(x=>x.dir===m.dir&&x.group).map(x=>x.group))];
      const i=gs.indexOf(m.group),off=gs.length>1?.12+i*(.28/(gs.length-1)):.26;
      let v=mixHex(d.color,"#ffffff",off);
      if(Math.min(contrastHex("#ffffff",d.color),contrastHex("#ffffff",v))<4.5)v=mixHex(d.color,"#000000",off*.8);
      p.bg=`linear-gradient(180deg,${d.color},${v})`;p.side=v;
    }
  }else if(m&&m.anak&&ORG_ANAK[m.anak]){
    const a=ORG_ANAK[m.anak];
    p={key:m.anak,label:a.label,short:a.short,color:a.color,bg:a.color,side:a.color,ink:"#141414",code:a.short,kind:"anak",group:""};
  }else if(m&&m.ext){
    p={key:"ext",label:ORG_EXT.label,short:ORG_EXT.short,color:ORG_EXT.color,bg:ORG_EXT.color,side:ORG_EXT.color,ink:"#141414",code:"EXT",kind:"ext",group:""};
  }else{
    p={key:"other",label:ORG_OTHER.label,short:ORG_OTHER.short,color:ORG_OTHER.color,bg:ORG_OTHER.color,side:ORG_OTHER.color,ink:"#fff",code:"—",kind:"other",group:""};
  }
  p.cink=deepen(p.color,PAPER);p.tint=mixHex(p.color,PAPER,.55);
  return PAINT[sid]=p;
}
const orgLine=p=>p.label+(p.group?" · "+p.group:"");
const spineTitle=s=>shortTitle(s).replace(/\s*\([^()]*\)\s*$/,"")||shortTitle(s);
const sessCode=s=>`${s.day===6?"PEL":"D"+(s.day??"")}${s.number?"·S"+s.number:""}`;
function seedOf(id){let h=2166136261;for(const ch of String(id)){h^=ch.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0}
// Ilustrasi sampul duotone, deterministik per sesi (tanpa gambar eksternal).
function coverArt(s,p){
  const h=seedOf(s.id),k=h%3,sx=30+(h>>3)%40,ink=esc(p.cink),tint=esc(p.tint),paper=PAPER;
  const hatch=Array.from({length:9},(_,i)=>`<line x1="0" y1="${4+i*4.6}" x2="100" y2="${4+i*4.6+((h>>(i%8))&3)-1.5}" stroke="${ink}" stroke-width=".35" opacity=".35"/>`).join("");
  let body="";
  if(k===0){
    body=`<circle cx="${sx}" cy="34" r="17" fill="${tint}" stroke="${ink}" stroke-width=".8"/>
    <rect x="0" y="44" width="100" height="36" fill="${paper}"/><line x1="0" y1="44" x2="100" y2="44" stroke="${ink}" stroke-width="1"/>
    <polygon points="45,44 55,44 92,80 8,80" fill="${ink}"/>
    ${[0,1,2,3].map(i=>`<line x1="50" y1="${48+i*8}" x2="50" y2="${52+i*8.6}" stroke="${paper}" stroke-width="${1+i*.5}"/>`).join("")}
    <rect x="16" y="30" width="68" height="3" fill="${ink}"/><rect x="18" y="33" width="2.4" height="11" fill="${ink}"/><rect x="79.6" y="33" width="2.4" height="11" fill="${ink}"/>`;
  }else if(k===1){
    body=`<circle cx="${sx}" cy="40" r="24" fill="${tint}"/>
    ${[30,22,14].map(r=>`<circle cx="${sx}" cy="40" r="${r}" fill="none" stroke="${ink}" stroke-width=".9"/>`).join("")}
    <rect x="0" y="37" width="100" height="6" fill="${ink}"/><rect x="${sx-3}" y="0" width="6" height="80" fill="${ink}"/>
    <line x1="0" y1="40" x2="100" y2="40" stroke="${paper}" stroke-width=".7" stroke-dasharray="3 3"/>`;
  }else{
    body=`<circle cx="${sx}" cy="26" r="13" fill="${tint}" stroke="${ink}" stroke-width=".8"/>
    <rect x="0" y="44" width="100" height="4" fill="${ink}"/>
    ${[0,1,2,3].map(i=>`<path d="M${4+i*24} 80 V58 Q${16+i*24} 46 ${28+i*24} 58 V80" fill="none" stroke="${ink}" stroke-width="2.4"/>`).join("")}
    ${[62,68,74].map(y=>`<line x1="0" y1="${y}" x2="100" y2="${y}" stroke="${ink}" stroke-width=".45" stroke-dasharray="6 4" opacity=".7"/>`).join("")}`;
  }
  return `<svg class="cv-art" viewBox="0 0 100 80" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><rect width="100" height="80" fill="${paper}"/>${hatch}${body}</svg>`;
}
// Ukuran judul sampul menurut kata terpanjang, agar kata tidak terpotong di tengah.
const coverFit=t=>{const w=Math.max(0,...String(t).split(/\s+/).map(x=>x.length));return w<=10&&t.length<=34?"l":w<=13&&t.length<=52?"m":"s"};
function tapeHTML(s,v,copy){
  const p=orgPaint(s.id),st=statusOf(s.id),t=spineTitle(s),len2=t.length;
  const fit=len2<=14?"l":len2<=22?"m":"s";
  const hid=copy!==1;
  return `<button type="button" class="tape" data-v="${v}" data-sid="${esc(s.id)}" tabindex="-1"${hid?' aria-hidden="true"':""} aria-label="${esc(`Sesi ${s.number||"-"} ${s.day===6?"Pelatihan":"Day "+s.day}: ${shortTitle(s)}`)}" style="--bg:${esc(p.bg)};--side:${esc(p.side)};--ink:${esc(p.ink)};--cink:${esc(p.cink)};--tint:${esc(p.tint)}">
  <span class="sp"><span class="sp-em ${esc(p.kind)}">${esc(p.code)}</span><span class="sp-tt ${fit}">${esc(t)}</span><span class="sp-dy">${esc(sessCode(s))}</span><span class="sp-bd">${esc(p.short)}</span>${st==="selesai"?`<span class="sp-ck" title="Selesai">✓</span>`:""}</span>
  <span class="sd"></span>
  <span class="cv"><span class="cv-top"><b>${esc(s.day===6?"PELATIHAN":`SESI ${s.number||"-"} · DAY ${s.day}`)}</b><span>${esc(orgLine(p))}</span></span>
    <span class="cv-tt ${coverFit(shortTitle(s))}">${esc(shortTitle(s))}</span><span class="cv-sp">${esc(s.speaker||"Narasumber tidak dicatat")}</span>
    ${coverArt(s,p)}
    <span class="cv-ft"><span>${allTopics(s)} topik · ${esc(STATUS[st])}<br><i>${esc(s.category||"")}</i></span><span class="cv-bd">${esc(p.short)}</span></span></span>
</button>`;
}
const DAY_TABS=[[1,"Day 1"],[2,"Day 2"],[3,"Day 3"],[4,"Day 4"],[5,"Day 5"],[6,"Pelatihan"]];
function shelfIndexHTML(list){
  const groups=[];
  Object.entries(ORG_DIREKSI).forEach(([k,d])=>groups.push({title:d.label,color:d.color,items:list.filter(s=>orgPaint(s.id).kind!=="anak"&&orgPaint(s.id).key===k)}));
  groups.push({title:"Anak perusahaan",color:ORG_ANAK.jtt.color,items:list.filter(s=>orgPaint(s.id).kind==="anak")});
  groups.push({title:"Eksternal",color:ORG_EXT.color,items:list.filter(s=>orgPaint(s.id).kind==="ext")});
  groups.push({title:"Lainnya",color:ORG_OTHER.color,items:list.filter(s=>orgPaint(s.id).kind==="other")});
  const legend=[...Object.values(ORG_DIREKSI).map(d=>[d.color,d.short,d.label]),...Object.values(ORG_ANAK).map(a=>[a.color,a.short,a.label]),[ORG_EXT.color,ORG_EXT.short,ORG_EXT.label]];
  return `<section class="shelf-index" aria-labelledby="shelfIndexTitle">
  <div class="si-head"><h2 id="shelfIndexTitle">Indeks sesi</h2><input type="search" id="shelfFind" placeholder="Cari judul, narasumber, group, direksi…" aria-label="Cari di indeks sesi" autocomplete="off"></div>
  <ul class="si-legend" aria-label="Legenda warna">${legend.map(([c,sh,l])=>`<li title="${esc(l)}"><i style="background:${esc(c)}"></i>${esc(sh)}</li>`).join("")}<li title="Group di bawah direksi"><i class="grad"></i>Group</li></ul>
  <div class="si-groups">${groups.filter(g=>g.items.length).map(g=>`<div class="si-group"><h3><i style="background:${esc(g.color)}"></i>${esc(g.title)} <span>${g.items.length}</span></h3><ul>${g.items.map(s=>{const p=orgPaint(s.id),st=statusOf(s.id);
    return `<li data-q="${esc([shortTitle(s),s.speaker,p.label,p.group,p.short,s.category,sessCode(s)].join(" ").toLowerCase())}"><button type="button" class="si-go" data-shelf-go="${esc(s.id)}"><i style="background:${esc(p.bg)}"></i><span class="si-code">${esc(sessCode(s))}</span><span class="si-tt">${esc(shortTitle(s))}</span><span class="si-sp">${esc(s.speaker||"")}${p.group?" · "+esc(p.group):""}</span>${st==="selesai"?`<span class="si-ck" aria-label="Selesai">✓</span>`:""}</button><a class="si-open" href="${sessionHref(s.id)}">Buka</a></li>`}).join("")}</ul></div>`).join("")}</div>
  <p class="si-empty muted" hidden>Tidak ada sesi yang cocok.</p>
</section>`;
}
// Menu unduh: <details> native, tampil untuk semua akun yang bisa membaca.
function dlMenu(act,attrs,label){
  return `<details class="dl-menu"><summary class="btn">⤓ ${label}</summary><div class="dl-pop"><button type="button" class="dl-item" data-act="${act}" ${attrs} data-fmt="md">Markdown (.md)</button><button type="button" class="dl-item" data-act="${act}" ${attrs} data-fmt="txt">Teks (.txt)</button></div></details>`;
}
function viewSessions(q){
  const filter=Object.prototype.hasOwnProperty.call(STATUS,q.get("status"))?q.get("status"):"";
  const count=k=>sessions().filter(s=>statusOf(s.id)===k).length;
  const shown=learningOrder().map(sessionById).filter(s=>s&&(!filter||statusOf(s.id)===filter));
  const tab=(k,label,n)=>`<a class="chip ${filter===k?"cat":""}" ${filter===k?'aria-current="true"':""} href="#/sessions${k?"?status="+k:""}">${label} <b>${n}</b></a>`;
  const days=new Set(shown.map(s=>s.day));
  const copies=shown.length>=8?3:1;
  let tapes="";for(let c=0;c<copies;c++)shown.forEach((s,i)=>{tapes+=tapeHTML(s,c*shown.length+i,copies===1?1:c)});
  return `<div class="breadcrumb">Knowledge Hub / Semua sesi</div><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h1 style="margin:0">Semua sesi</h1><button class="btn primary" data-act="new-session">+ Sesi baru</button>${sessions().length?dlMenu("dl-all","","Download semua sesi"):""}</div>
  <p class="muted">${sessions().length} sesi dari Day 1 sampai Day 5 plus Pelatihan Microsoft Office, diperkaya pendalaman Modul JET Roadster 2026. Geser rak atau pakai indeks di bawah, lalu buka sampul untuk materi lengkap.</p>
  <nav class="chips filters" aria-label="Filter status">${tab("","Semua",sessions().length)}${Object.entries(STATUS).map(([k,l])=>tab(k,l,count(k))).join("")}</nav>
  ${shown.length?`<div class="shelf" id="shelf" data-n="${shown.length}" data-copies="${copies}">
    <nav class="rak-days" aria-label="Pilih day"><span class="rak-ind" aria-hidden="true"></span>${DAY_TABS.map(([d,l])=>`<button type="button" data-day="${d}"${days.has(d)?"":" disabled"}>${l}</button>`).join("")}</nav>
    <section class="rak" aria-label="Rak sesi" aria-roledescription="carousel" tabindex="0" aria-describedby="rakHelp">
      <span class="rak-probe" aria-hidden="true"></span>
      <div class="rak-rail">${tapes}</div>
      <button type="button" class="rak-arrow prev" aria-label="Sesi sebelumnya">←</button>
      <button type="button" class="rak-arrow next" aria-label="Sesi berikutnya">→</button>
      <button type="button" class="rak-play" aria-label="Buka sesi" tabindex="-1"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 5l8 5-8 5z"/></svg></button>
      <span class="rak-cursor" aria-hidden="true"><b>BUKA</b></span>
    </section>
    <span id="rakHelp" hidden>Panah kiri dan kanan untuk berpindah sesi, Enter untuk membuka.</span>
    <div class="rak-cap" aria-live="polite"><span class="cap-l t"></span><span class="cap-l m"></span><span class="cap-l d"></span></div>
  </div>
  ${shelfIndexHTML(shown)}`:`<div class="empty"><b>Tidak ada sesi berstatus ${STATUS[filter]}</b><div><a href="#/sessions">Tampilkan semua sesi</a></div></div>`}`;
}
// Posisi rak bertahan selama tab terbuka, jadi kembali dari halaman sesi tidak mengulang dari awal.
const shelfMem={id:null};
let shelfLive=null;
function mountShelf(q){
  if(shelfLive){shelfLive.destroy();shelfLive=null}
  const root=document.getElementById("shelf");
  if(!root||!root.querySelector)return;
  const rak=root.querySelector(".rak"),rail=root.querySelector(".rak-rail"),probe=root.querySelector(".rak-probe");
  const cap=root.querySelector(".rak-cap"),tabsNav=root.querySelector(".rak-days"),ind=root.querySelector(".rak-ind");
  const play=root.querySelector(".rak-play"),cursor=root.querySelector(".rak-cursor");
  const els=[...rail.querySelectorAll(".tape")];
  const N=Number(root.dataset.n)||0,copies=Number(root.dataset.copies)||1,M=N*copies,wrap=copies>1;
  const list=els.slice(0,N).map(e=>sessionById(e.dataset.sid));
  const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine=matchMedia("(pointer: fine)").matches;
  let H=0,ws=0,d=0,gap=0,W=0;
  function measure(){
    H=probe.getBoundingClientRect().height||300;ws=H*142/840;d=H*474/900;gap=H*.03;W=rak.clientWidth;
    rak.style.setProperty("--H",H+"px");rak.style.setProperty("--ws",ws+"px");rak.style.setProperty("--d",d+"px");
    els.forEach(e=>{e._t=null});
  }
  measure();
  const want=q.get("s")||shelfMem.id||(continueTarget()||{}).id;
  let start=list.findIndex(s=>s.id===want);if(start<0)start=0;
  const base=wrap?N:0;
  let T=base+start,s=T,last=0,raf=0,active=-1,day=null,dragging=null,suppress=false,wheelTimer=0,opening=false;
  let hover=null,ptr=null,cx=0,cy=0,cxs=0,cys=0,overCover=false,rest=false;
  const tapes=els.map((e,v)=>({e,v,sp:e.querySelector(".sp"),cv:e.querySelector(".cv"),lift:0,tx:0,ty:0,_vis:true}));
  const idxOf=x=>((Math.round(x)%N)+N)%N;
  const rOf=v=>{let r=v-s;if(wrap){r=((r+M/2)%M+M)%M-M/2}return r};
  const B=r=>Math.abs(r)<1?(r+Math.sin(Math.PI*r)/Math.PI)/2:Math.sign(r)*.5;
  const sm=x=>x*x*(3-2*x);
  const clampT=x=>wrap?x:Math.max(0,Math.min(N-1,x));
  function goTo(i){ // jalur terpendek di loop
    const cur=idxOf(T);let dlt=i-cur;
    if(wrap){if(dlt>N/2)dlt-=N;if(dlt<-N/2)dlt+=N}
    T=clampT(Math.round(T)+dlt);
  }
  function setLine(el,html,dir){
    const old=el._cur;
    if(old&&old.dataset.v===html)return;
    const nu=document.createElement("span");nu.dataset.v=html;nu.innerHTML=html;
    el.appendChild(nu);el._cur=nu;
    if(!old||reduce){if(old)old.remove();return}
    const ease="cubic-bezier(.2,.8,.2,1)";
    nu.animate([{transform:`translateY(${dir*105}%)`},{transform:"translateY(0)"}],{duration:650,easing:ease});
    old.classList.add("out");
    old.animate([{transform:"translateY(0)"},{transform:`translateY(${-dir*105}%)`}],{duration:650,easing:ease,fill:"forwards"}).onfinish=()=>old.remove();
  }
  function setActive(i,dir){
    const x=list[i];if(!x)return;
    const p=orgPaint(x.id);shelfMem.id=x.id;
    const [t,m,dl]=cap.children;
    setLine(t,esc(shortTitle(x)),dir);
    setLine(m,esc((x.speaker||"Narasumber tidak dicatat")+" · "+orgLine(p)),dir);
    setLine(dl,esc(dayLabel(x)+(x.date?" · "+x.date:"")+" · "+STATUS[statusOf(x.id)]),dir);
    rak.style.setProperty("--org",p.color);rak.style.setProperty("--orgink",p.ink);
    if(day!==x.day){const first=day===null;day=x.day;moveInd(!first)}
  }
  function moveInd(anim){
    const b=tabsNav.querySelector(`button[data-day="${day}"]`);
    tabsNav.querySelectorAll("button").forEach(x=>x.toggleAttribute("aria-current",x===b));
    if(!b){ind.style.width="0";return}
    // Penempatan awal tanpa transisi, agar label tab aktif langsung putih.
    if(!anim||reduce){ind.style.transition="none";tabsNav.classList.add("instant")}
    ind.style.transform=`translateX(${b.offsetLeft}px)`;ind.style.width=b.offsetWidth+"px";
    if(!anim||reduce){void ind.offsetWidth;ind.style.transition="";tabsNav.classList.remove("instant")}
  }
  // Sampul yang diputar 90° tidak ikut hit-test di Chrome, jadi klik dicek terhadap kotak sampul.
  function coverHit(x,y){const c=centerTape();if(!c||Math.abs(rOf(c.v))>.5)return null;const r=c.cv.getBoundingClientRect();return x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom?c:null}
  function centerTape(){let best=null,br=1e9;tapes.forEach(t=>{const r=Math.abs(rOf(t.v));if(r<br){br=r;best=t}});return best}
  function frame(now){
    if(!root.isConnected){destroy();return}
    const dt=Math.min(.05,last?(now-last)/1000:.016);last=now;
    if(!dragging){s=reduce?T:s+(T-s)*(1-Math.exp(-dt*7));if(Math.abs(T-s)<1e-3)s=T}
    const k=1-Math.exp(-dt*12);
    const i=idxOf(s);
    if(i!==active){const dir=active<0?1:((i-active+N)%N<N/2?1:-1);active=i;setActive(i,dir)}
    for(const t of tapes){
      const r=rOf(t.v),x=r*(ws+gap)+(d-ws+1.6*gap)*B(r);
      const vis=Math.abs(x)<W/2+d;
      if(vis!==t._vis){t.e.style.visibility=vis?"":"hidden";t._vis=vis}
      if(!vis)continue;
      const o=sm(Math.max(0,1-Math.abs(r)));
      const lt=(t===hover&&o<.5&&!dragging)?1:0;t.lift+=(lt-t.lift)*(reduce?1:k);
      const tilt=(o>.5&&overCover&&ptr)?ptr:null;
      t.tx+=((tilt?tilt.y:0)-t.tx)*(reduce?1:k);t.ty+=((tilt?tilt.x:0)-t.ty)*(reduce?1:k);
      const tf=`translate3d(${x.toFixed(2)}px,${(-o*.025*H-t.lift*.045*H).toFixed(2)}px,${(o*.2*H).toFixed(2)}px) rotateZ(${(-4.5*o).toFixed(3)}deg) rotateX(${(t.tx*o).toFixed(3)}deg) rotateY(${(-90*o+t.ty*o).toFixed(3)}deg)`;
      if(tf!==t._t){t._t=tf;t.e.style.transform=tf;t.e.style.zIndex=String(Math.round(100-Math.abs(r)*4));
        t.sp.style.setProperty("--shade",(o*.55).toFixed(3));t.cv.style.setProperty("--shade",((1-o)*.5).toFixed(3));
        t.e.classList.toggle("on",o>.5)}
    }
    const still=!dragging&&Math.abs(T-s)<.002;
    if(still!==rest){rest=still;play.classList.toggle("show",rest);if(rest)placePlay()}
    if(fine&&ptr){cxs+=(cx-cxs)*(reduce?1:1-Math.exp(-dt*20));cys+=(cy-cys)*(reduce?1:1-Math.exp(-dt*20));cursor.style.transform=`translate3d(${cxs.toFixed(1)}px,${cys.toFixed(1)}px,0)`}
    raf=requestAnimationFrame(frame);
  }
  function placePlay(){
    const c=centerTape();if(!c)return;
    const rr=c.cv.getBoundingClientRect(),rb=rak.getBoundingClientRect();
    play.style.left=(rr.left-rb.left+rr.width*.1)+"px";play.style.top=(rr.bottom-rb.top-rr.height*.2)+"px";
  }
  function open(){
    if(opening)return;const c=centerTape();if(!c)return;
    const sid=c.e.dataset.sid;opening=true;
    const target="#/session/"+sid;
    if(reduce){location.hash=target;return}
    const r=c.cv.getBoundingClientRect(),vw=innerWidth,vh=innerHeight;
    const sh=document.createElement("div");sh.className="rak-sheet";sh.setAttribute("aria-hidden","true");
    sh.style.transformOrigin=`${r.left+r.width/2}px ${r.top+r.height/2}px`;
    document.body.appendChild(sh);
    const from=`inset(${r.top}px ${vw-r.right}px ${vh-r.bottom}px ${r.left}px round 4px)`;
    sh.animate([{clipPath:from,transform:"rotate(-4.5deg)"},{clipPath:"inset(0px 0px 0px 0px round 0px)",transform:"rotate(0deg)"}],{duration:1050,easing:"cubic-bezier(.76,0,.18,1)",fill:"forwards"}).onfinish=()=>{
      const drop=()=>{requestAnimationFrame(()=>{sh.animate([{clipPath:"inset(0px 0px 0px 0px)"},{clipPath:"inset(0px 0px 100% 0px)"}],{duration:420,easing:"cubic-bezier(.76,0,.18,1)",fill:"forwards"}).onfinish=()=>sh.remove()})};
      addEventListener("hashchange",drop,{once:true});
      location.hash=target;
      setTimeout(()=>{if(sh.isConnected&&location.hash!==target)sh.remove()},2500);
    };
  }
  // Interaksi
  rak.addEventListener("click",e=>{
    if(suppress){suppress=false;e.preventDefault();e.stopPropagation();return}
    if(e.target.closest(".rak-arrow")){T=clampT(Math.round(T)+(e.target.closest(".next")?1:-1));return}
    if(e.target.closest(".rak-play")){open();return}
    if(coverHit(e.clientX,e.clientY)){if(Math.abs(T-s)<.3)open();return}
    const t=e.target.closest(".tape");if(!t)return;
    const r=rOf(Number(t.dataset.v));
    if(Math.abs(r)<.5&&Math.abs(T-s)<.3)open();else T=clampT(Math.round(T)+Math.round(r));
  },true);
  rak.addEventListener("keydown",e=>{
    if(e.key==="ArrowRight"||e.key==="ArrowLeft"){e.preventDefault();T=clampT(Math.round(T)+(e.key==="ArrowRight"?1:-1))}
    else if(e.key==="Enter"&&e.target===rak){e.preventDefault();open()}
  });
  rak.addEventListener("pointerdown",e=>{
    if(e.button!==0||e.target.closest(".rak-arrow,.rak-play"))return;
    dragging=null;suppress=false;
    const x0=e.clientX,s0=s,id=e.pointerId;
    const mv=ev=>{if(ev.pointerId!==id)return;const dx=ev.clientX-x0;
      if(!dragging&&Math.abs(dx)>5){dragging=true;try{rak.setPointerCapture(id)}catch(_){}}
      if(dragging){s=s0-dx/(ws+gap);if(!wrap)s=Math.max(-.4,Math.min(N-.6,s));T=s}};
    const up=ev=>{if(ev.pointerId!==id)return;rak.removeEventListener("pointermove",mv);rak.removeEventListener("pointerup",up);rak.removeEventListener("pointercancel",up);
      if(dragging){suppress=true;T=clampT(Math.round(s));setTimeout(()=>{suppress=false},0)}dragging=null};
    rak.addEventListener("pointermove",mv);rak.addEventListener("pointerup",up);rak.addEventListener("pointercancel",up);
  });
  rak.addEventListener("wheel",e=>{
    const dx=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.shiftKey?e.deltaY:0;
    if(!dx)return;e.preventDefault();
    T=clampT(T+dx/(ws+gap));clearTimeout(wheelTimer);wheelTimer=setTimeout(()=>{T=clampT(Math.round(T))},160);
  },{passive:false});
  rak.addEventListener("pointermove",e=>{
    const rb=rak.getBoundingClientRect();cx=e.clientX-rb.left;cy=e.clientY-rb.top;
    if(!ptr){cxs=cx;cys=cy}
    const t=e.target.closest(".tape");hover=t?tapes[Number(t.dataset.v)]:null;
    const c=Math.abs(T-s)<.3?coverHit(e.clientX,e.clientY):null;overCover=!!c;
    if(c){const cr=c.cv.getBoundingClientRect();ptr={x:((e.clientX-cr.left)/cr.width-.5)*18,y:-((e.clientY-cr.top)/cr.height-.5)*12}}
    else ptr={x:0,y:0};
    cursor.classList.toggle("spine",!!t&&!overCover);cursor.classList.toggle("open",overCover);
  });
  rak.addEventListener("pointerleave",()=>{hover=null;overCover=false;ptr=null;cursor.classList.remove("spine","open");cursor.style.transform="translate3d(-200px,-200px,0)"});
  if(fine)rak.classList.add("custom-cursor");
  tabsNav.addEventListener("click",e=>{
    const b=e.target.closest("button[data-day]");if(!b)return;
    const i=list.findIndex(x=>String(x.day)===b.dataset.day);if(i>=0)goTo(i);
  });
  const idx=root.parentNode.querySelector(".shelf-index");
  if(idx){
    const find=idx.querySelector("#shelfFind"),empty=idx.querySelector(".si-empty");
    find.addEventListener("input",()=>{
      const v=find.value.trim().toLowerCase();let any=false;
      idx.querySelectorAll(".si-group").forEach(g=>{let n=0;g.querySelectorAll("li[data-q]").forEach(li=>{const ok=!v||li.dataset.q.includes(v);li.hidden=!ok;if(ok)n++});g.hidden=!n;if(n)any=true});
      empty.hidden=any;
    });
    idx.addEventListener("click",e=>{
      const b=e.target.closest("[data-shelf-go]");if(!b)return;
      const i=list.findIndex(x=>x.id===b.dataset.shelfGo);if(i<0)return;
      goTo(i);root.scrollIntoView({behavior:reduce?"auto":"smooth",block:"start"});
      setTimeout(()=>rak.focus({preventScroll:true}),reduce?0:500);
    });
  }
  const onResize=()=>{measure();moveInd(false);if(rest)placePlay()};
  addEventListener("resize",onResize);
  function destroy(){cancelAnimationFrame(raf);removeEventListener("resize",onResize);clearTimeout(wheelTimer);if(shelfLive&&shelfLive.root===root)shelfLive=null}
  shelfLive={root,destroy};
  moveInd(false);
  raf=requestAnimationFrame(frame);
}

/* ---------- session view ---------- */
function findTopic(s,id){
  for(const t of s.topics){if(t.id===id)return t;const c=t.children.find(x=>x.id===id);if(c)return c}
  return null;
}
function viewSession(s,path){
  const order=learningOrder(path), idx=order.indexOf(s.id);
  const prev=sessionById(order[idx-1]),next=sessionById(order[idx+1]);
  const overview=s.overview||(s.topics[0]?blocksToText(s.topics[0].blocks).slice(0,360):"");
  const done=!!state.progress[s.id];
  const resume=!done&&state.resume&&s.topics[0]&&state.resume!==s.topics[0].id?findTopic(s,state.resume):null;
  return `<div class="breadcrumb">${path?`<a href="#/paths">Learning path</a> / <a href="#/path/${esc(path.id)}">${esc(path.title)}</a>`:`<a href="#/dashboard">Dashboard</a> / <a href="#/sessions">Semua sesi</a>`} / ${esc(dayLabel(s))}</div>
  <section class="session-head">
    <div class="chips"><span class="chip day">${esc(dayLabel(s))}</span><span class="chip cat">${esc(s.category)}</span>${done?`<span class="chip ok">✓ Selesai</span>`:""}</div>
    <h1>${esc(s.title)}</h1>
    <div class="sub">${esc(s.speaker||"Narasumber tidak dicatat")}${s.role?" · "+esc(s.role):""}${s.date?" · "+esc(s.date):""}</div>
    ${path?`<div class="path-ctx"><a href="#/path/${esc(path.id)}">${esc(path.title)}</a> · langkah ${idx+1}/${order.length}</div>`:""}
    <div class="actions">
      ${prev?`<a class="btn" href="${sessionHref(prev.id,path)}" title="${esc(shortTitle(prev))}">← Sebelumnya</a>`:""}
      ${next?`<a class="btn" href="${sessionHref(next.id,path)}" title="${esc(shortTitle(next))}">Berikutnya →</a>`:""}
      <button class="btn" data-act="toggle-done" data-sid="${esc(s.id)}">${done?"Tandai belum selesai":"Tandai selesai"}</button>
      ${canEdit()?`<button class="btn edit-toggle" data-act="edit-mode" aria-pressed="${state.editMode}">✎ Mode edit</button>
      <button class="btn edit-only" data-act="edit-session" data-sid="${esc(s.id)}">Edit sesi</button>
      <button class="btn edit-only" data-act="add-topic" data-sid="${esc(s.id)}">Tambah topik</button>`:""}
      <a class="btn" href="#/cheatsheet/cs-${esc(s.id)}">Cheat sheet</a>
      ${dlMenu("dl-session",`data-sid="${esc(s.id)}"`,"Download")}
    </div>
  </section>
  ${resume?`<button class="btn resume" data-act="resume" data-target="topic-${esc(resume.id)}">↓ Lanjut dari: ${esc(short(resume.title,60))}</button>`:""}
  ${s.topics.length?`<details class="toc-inline" id="tocInline"><summary>Daftar isi · ${s.topics.length} topik</summary><nav>${tocLinks(s,path)}</nav></details>`:""}
  ${s.objectives&&s.objectives.length?`<div class="objectives"><b>Tujuan pembelajaran</b><ul>${s.objectives.map(o=>`<li>${esc(o)}</li>`).join("")}</ul></div>`:""}
  ${overview?`<div class="card"><h3 style="margin-top:0">Ringkasan</h3>${renderBlocks(s.overviewBlocks&&s.overviewBlocks.length?s.overviewBlocks:[{type:"p",text:overview}])}</div>`:""}
  <h2>Materi</h2>
  ${s.topics.length?s.topics.map((t,i)=>topicHtml(s,t,i)).join(""):`<div class="empty"><b>Belum ada topik</b><div>Nyalakan Mode edit untuk menambah topik pertama.</div></div>`}
  ${checkHtml(s)}
  ${quizCtaHtml(s)}
  ${finishHtml(s,path,order)}
  ${s.related&&s.related.length?`<h2>Sesi terkait</h2><div class="related">${s.related.map(id=>{const r=sessionById(id);return r?`<a href="${sessionHref(r.id)}"><b>${esc(short(shortTitle(r),52))}</b><span>${esc(dayLabel(r))} · ${esc(r.category)}</span></a>`:""}).join("")}</div>`:""}
  <div class="source">Sumber: <b>${esc(s.sourceFile||s.sourceLabel||"-")}</b>${s.date?" · "+esc(s.date):""} · Terakhir diperbarui ${fmtDate(s.updatedAt)}</div>`;
}
function checkHtml(s){
  const take=takeawaysOf(s);if(!take.length)return"";
  const obj=s.objectives||[];
  return `<section class="check card"><h2>Cek pemahaman</h2>
    <p class="muted">Sebelum membuka jawaban, coba sebutkan sendiri poin utama sesi ini${obj.length?". Pakai tujuan pembelajaran sebagai pemandu:":"."}</p>
    ${obj.length?`<ul>${obj.map(o=>`<li>${esc(o)}</li>`).join("")}</ul>`:""}
    <details class="takeaways" id="takeaways"><summary>Buka key takeaways</summary><ul>${take.map(x=>`<li>${esc(x)}</li>`).join("")}</ul></details>
  </section>`;
}
function finishHtml(s,path,order){
  const done=!!state.progress[s.id];
  const nid=nextUnfinished(order,s.id), n=nid&&sessionById(nid);
  const undo=`<button class="btn" data-act="toggle-done" data-sid="${esc(s.id)}">Tandai belum selesai</button>`;
  let body;
  if(n&&!done)body=`<button class="btn primary" data-act="finish" data-sid="${esc(s.id)}" data-href="${sessionHref(n.id,path)}">✓ Tandai selesai & lanjut ke: ${esc(shortTitle(n))}</button>`;
  else if(n)body=`<a class="btn primary" href="${sessionHref(n.id,path)}">Lanjut ke: ${esc(shortTitle(n))} →</a>${undo}`;
  else if(!done)body=`<button class="btn primary" data-act="toggle-done" data-sid="${esc(s.id)}">✓ Tandai selesai</button>`;
  else body=`<div class="finish-done"><b>🎉 ${path?"Learning path selesai: "+esc(path.title):"Semua sesi sudah selesai"}</b></div><a class="btn primary" href="#/paths">${path?"Pilih path lain":"Lihat learning path"}</a>${undo}`;
  return `<div class="finish" id="finish">${body}</div>`;
}
function topicHtml(s,t,i){
  const sid=esc(s.id),tid=esc(t.id);
  return `<section class="topic" id="topic-${tid}">
    <h3><span class="num">${String(i+1).padStart(2,"0")}</span><span>${esc(t.title)}</span>
      <span class="topic-actions edit-only">
        <button title="Naikkan" data-act="move-topic" data-sid="${sid}" data-tid="${tid}" data-dir="-1">↑</button>
        <button title="Turunkan" data-act="move-topic" data-sid="${sid}" data-tid="${tid}" data-dir="1">↓</button>
        <button title="Tambah subtopik" data-act="add-subtopic" data-sid="${sid}" data-tid="${tid}">+</button>
        <button title="Edit konten topik" data-act="edit-topic" data-sid="${sid}" data-tid="${tid}">✎</button>
      </span></h3>
    <div class="body">${renderBlocks(t.blocks)}
      <div class="topic-edit-row edit-only"><button class="btn sm" data-act="edit-topic" data-sid="${sid}" data-tid="${tid}">✎ Edit konten</button></div>
      ${t.children.map(c=>`<div class="subtopic" id="topic-${esc(c.id)}"><h4>${esc(c.title)} <span class="edit-only" style="float:right;font-weight:400"><button class="mini-btn" data-act="edit-subtopic" data-sid="${sid}" data-tid="${esc(c.id)}" data-parent="${tid}">Edit</button> <button class="mini-btn danger" data-act="del-subtopic" data-sid="${sid}" data-tid="${esc(c.id)}">Hapus</button></span></h4>${renderBlocks(c.blocks)}</div>`).join("")}
    </div>
  </section>`;
}
function tocLinks(s,path){
  const a=(t,label,cls)=>`<a ${cls?`class="${cls}"`:""} href="${sessionHref(s.id,path,t.id)}" data-toc="topic-${esc(t.id)}">${label}</a>`;
  return s.topics.map((t,i)=>a(t,`${i+1}. ${esc(short(t.title,42))}`)+t.children.map(c=>a(c,esc(short(c.title,38)),"sub")).join("")).join("");
}
function renderTOC(s,path){
  const toc=$("#toc");toc.classList.add("show");
  toc.innerHTML=`<h4>Daftar isi</h4>${tocLinks(s,path)}`;
}
function scrollToId(id){const el=document.getElementById(id);if(el)el.scrollIntoView({behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"})}
let spy=null;
function setupSpy(sid){
  const els=$$(".topic,.subtopic");if(!els.length)return;
  spy=new IntersectionObserver(entries=>{entries.forEach(en=>{
    if(!en.isIntersecting)return;
    $$("a[data-toc]").forEach(a=>a.classList.toggle("active",a.dataset.toc===en.target.id));
    // Di puncak halaman belum ada yang "dibaca"; jangan timpa posisi tersimpan.
    if(window.scrollY>200)setPos(sid,en.target.id.slice("topic-".length));
  })},{rootMargin:"-20% 0px -70% 0px"});
  els.forEach(el=>spy.observe(el));
}
function updateReadBar(){
  const bar=$("#readBar"),end=$("#finish");if(!bar)return;
  bar.hidden=!end;if(!end)return;
  const total=end.getBoundingClientRect().bottom+window.scrollY-window.innerHeight;
  bar.firstElementChild.style.width=(total>0?Math.min(100,window.scrollY/total*100):100)+"%";
}
function recordRecent(sid,tid,path){
  const pid=path?path.id:null, key=sid+"/"+(tid||"")+"/"+(pid||"");
  if(state.lastSessionRoute===key)return;
  state.lastSessionRoute=key;
  state.recent=[{sid,tid:tid||null,path:pid,ts:new Date().toISOString()},...state.recent.filter(r=>!(r.sid===sid&&r.tid===(tid||null)))].slice(0,8);
  setStore(RECENT_KEY,state.recent);
}

/* ---------- topics ---------- */
function viewTopics(){
  const cat=new URLSearchParams(location.hash.split("?")[1]||"").get("cat");
  const list=categories();
  return `<div class="breadcrumb">Knowledge Hub / Topik & kategori</div><h1>Topik & kategori</h1>
  <div class="chips" style="margin:12px 0 18px"><a class="chip ${!cat?"cat":""}" href="#/topics">Semua</a>${list.map(c=>`<a class="chip ${cat===c?"cat":""}" href="#/topics?cat=${encodeURIComponent(c)}">${esc(c)}</a>`).join("")}</div>
  ${list.filter(c=>!cat||c===cat).map(c=>`<div class="day-head"><span class="badge" style="background:var(--accent)">${esc(c)}</span><h2>${sessions().filter(s=>s.category===c).length} sesi</h2></div>
    <div class="card">${sessions().filter(s=>s.category===c).map(s=>`<div style="margin:10px 0 16px"><a href="${sessionHref(s.id)}" style="font-weight:600">${esc(s.title.replace(/^Sesi \d+ Day \d+ - /,""))}</a><div class="small muted">${esc(dayLabel(s))}</div><div class="chips" style="margin-top:6px">${s.topics.map(t=>`<a class="chip" href="${sessionHref(s.id,null,t.id)}">${esc(short(t.title,36))}</a>`).join("")}</div></div>`).join("")}</div>`).join("")}`;
}

/* ---------- search ---------- */
function buildIndex(){
  if(state.indexPath)return state.indexPath;
  const arr=[];
  sessions().forEach(s=>{
    arr.push({type:"session",sid:s.id,title:s.title,text:[s.speaker,s.role,s.category,s.overview,(s.objectives||[]).join(" "),takeawaysOf(s).join(" ")].join(" ")});
    s.topics.forEach(t=>{
      arr.push({type:"topic",sid:s.id,tid:t.id,title:t.title,text:blocksToText(t.blocks)});
      t.children.forEach(c=>arr.push({type:"subtopic",sid:s.id,tid:c.id,parent:t.id,title:c.title,text:blocksToText(c.blocks)}));
    });
  });
  (state.data.cheatsheets||[]).forEach(c=>arr.push({type:"cheat",sid:c.sessionId,cheatId:c.id,title:"Cheat sheet: "+c.title,text:JSON.stringify(c.sections)}));
  (state.data.glossary||[]).forEach(g=>arr.push({type:"term",title:g.term,text:g.definition}));
  state.indexPath=arr;return arr;
}
function scoreEntry(e,q,toks){
  const title=e.title.toLowerCase(),text=(e.text||"").toLowerCase(),qq=q.toLowerCase();
  let sc=0;
  if(title===qq)sc+=40;else if(title.includes(qq))sc+=18;
  if(text.includes(qq))sc+=8;
  toks.forEach(t=>{if(title.includes(t))sc+=6;if(text.includes(t))sc+=1});
  if(toks.every(t=>title.includes(t)||text.includes(t)))sc+=3;
  return sc;
}
function searchAll(q,cat,sid){
  q=(q||"").trim();if(!q)return[];
  const toks=q.toLowerCase().split(/\s+/).filter(Boolean);
  return buildIndex().map(e=>{
    const s=e.sid?sessionById(e.sid):null;
    if(cat&&(!s||s.category!==cat))return null;
    if(sid&&e.sid!==sid)return null;
    const sc=scoreEntry(e,q,toks);
    return sc>0?{...e,session:s,score:sc}:null;
  }).filter(Boolean).sort((a,b)=>b.score-a.score).slice(0,80);
}
function highlight(text,q){
  let out=esc(text);const toks=(q||"").split(/\s+/).filter(t=>t.length>1).sort((a,b)=>b.length-a.length);
  toks.forEach(t=>{const re=new RegExp("("+t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+")","gi");out=out.replace(re,"<mark>$1</mark>")});
  return out;
}
function snippet(text,q){
  const t=String(text||"");const i=t.toLowerCase().indexOf((q||"").toLowerCase().split(/\s+/)[0]||"");
  const start=Math.max(0,i-60);return (start>0?"…":"")+t.slice(start,start+180)+(start+180<t.length?"…":"");
}
function resultHTML(r,q){
  const s=r.session;const label=r.type==="session"?"Sesi":r.type==="topic"?"Topik":r.type==="subtopic"?"Subtopik":r.type==="cheat"?"Cheat sheet":"Istilah";
  const href=r.type==="session"?sessionHref(r.sid):r.type==="term"?"#/resources":r.type==="cheat"?`#/cheatsheet/${esc(r.cheatId)}`:sessionHref(r.sid,null,r.tid);
  return `<a class="result" href="${href}"><div class="r-top"><span class="chip">${label}</span>${s?`<span class="chip cat">${esc(s.category)}</span><span class="small muted">${esc(dayLabel(s))}</span>`:""}</div><div class="r-title">${highlight(r.title,q)}</div><div class="snippet">${highlight(snippet(r.text,q),q)}</div></a>`;
}
function viewSearch(q){
  const params=q||new URLSearchParams();
  const qq=params.get?params.get("q")||"":state.search.q;
  const cat=params.get?params.get("cat")||"":"";
  state.search={q:qq,cat};
  return `<div class="breadcrumb">Knowledge Hub / Pencarian</div><h1>Pencarian</h1>
  <div class="searchbox"><input id="searchInput" type="text" placeholder="Cari sesi, topik, istilah, atau proses…" value="${esc(qq)}" autocomplete="off">
  <select id="searchCat"><option value="">Semua kategori</option>${categories().map(c=>`<option ${cat===c?"selected":""}>${esc(c)}</option>`).join("")}</select></div>
  <div id="searchMeta" class="small muted"></div><div id="searchResults" class="results"></div>`;
}
function setupSearchView(q){
  const input=$("#searchInput"),sel=$("#searchCat"),meta=$("#searchMeta"),box=$("#searchResults");
  const initial=q&&q.get?q.get("q")||"":state.search.q;
  const cat=q&&q.get?q.get("cat")||"":"";
  const run=()=>{
    const qq=input.value.trim();
    const res=searchAll(qq,sel.value,"");
    meta.textContent=qq?`${res.length} hasil untuk “${qq}”`:"Ketik minimal satu kata untuk mencari.";
    box.innerHTML=qq?(res.length?res.map(r=>resultHTML(r,qq)).join(""):`<div class="empty"><b>Tidak ada hasil</b><div>Coba kata lain, singkatan, atau hapus filter kategori.</div></div>`):`<div class="empty"><b>Mulai mencari</b><div>Contoh: SPM, KIK-EBA, 7 Habits, ODOL, DRJM, human capital.</div></div>`;
  };
  input.value=initial;sel.value=cat;run();
  let t=null;
  input.addEventListener("input",()=>{clearTimeout(t);t=setTimeout(()=>{run();const u=new URLSearchParams();if(input.value)u.set("q",input.value);if(sel.value)u.set("cat",sel.value);history.replaceState(null,"","#/search"+(u.toString()?"?"+u:""))},180)});
  sel.addEventListener("change",()=>{run();const u=new URLSearchParams();if(input.value)u.set("q",input.value);if(sel.value)u.set("cat",sel.value);history.replaceState(null,"","#/search"+(u.toString()?"?"+u:""))});
  setTimeout(()=>input.focus(),30);
}

/* ---------- paths ---------- */
function viewPaths(){
  return `<div class="breadcrumb">Knowledge Hub / Learning path</div><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h1 style="margin:0">Learning path</h1><button class="btn primary" data-act="new-path">+ Path baru</button></div><p class="muted">Urutan belajar yang disusun dari fondasi ke topik lanjutan. Progres tersimpan di browser ini.</p>
  <div class="path-grid">${state.data.paths.map(p=>pathCard(p)).join("")}</div>`;
}
function viewPath(id){
  const p=pathById(id);if(!p)return emptyView("Path tidak ditemukan","",`#/paths`);
  const order=learningOrder(p);
  const done=order.filter(sid=>state.progress[sid]).length;
  const nextId=order.find(sid=>!state.progress[sid]);
  const complete=order.length>0&&done===order.length;
  return `<div class="breadcrumb"><a href="#/paths">Learning path</a> / ${esc(p.title)}</div><div class="path-detail">
  <h1>${esc(p.title)}</h1><p class="muted">${esc(p.description)}</p><div class="actions" style="margin:0 0 12px"><button class="btn" data-act="edit-path" data-pid="${esc(p.id)}">Edit path</button><button class="btn danger" data-act="delete-path" data-pid="${esc(p.id)}">Hapus path</button></div><div class="progress"><i style="width:${order.length?Math.round(done/order.length*100):0}%"></i></div><div class="small muted" style="margin:6px 0 16px">${done}/${order.length} sesi selesai</div>
  ${complete?`<div class="banner ok"><span>🎉</span><span><b>Path selesai.</b> Semua ${order.length} sesi sudah ditandai selesai. <a href="#/paths">Pilih path lain</a> atau buka sesi mana pun untuk mengulas.</span></div>`:""}
  ${nextId?`<p><a class="btn primary" href="${sessionHref(nextId,p)}">${done?"Lanjutkan":"Mulai"}: langkah ${order.indexOf(nextId)+1} →</a></p>`:""}
  ${order.map((sid,i)=>{const s=sessionById(sid),d=!!state.progress[sid];return `<div class="pstep ${d?"done":""} ${sid===nextId?"next":""}"><div class="no">${d?"✓":i+1}</div><div style="flex:1;min-width:0"><a href="${sessionHref(s.id,p)}" style="font-weight:600">${esc(shortTitle(s))}</a>${sid===nextId?` <span class="chip warn">Berikutnya</span>`:""}<div class="small muted">${esc(dayLabel(s))} · ${esc(s.category)} · ${allTopics(s)} topik · ${STATUS[statusOf(sid)]}</div></div><button class="btn sm" data-act="toggle-done" data-sid="${esc(s.id)}">${d?"Batalkan":"Selesai"}</button></div>`}).join("")}
  </div>`;
}

/* ---------- resources ---------- */
function openPathEditor(id){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  const p=id?(state.data.paths||[]).find(x=>x.id===id):null;
  state.pathEditId=id||null;
  const cur=p?p.sessions:[];
  openModal(`<div class="form-grid"><div class="field"><label>Judul path</label><input id="pathTitle" value="${esc(p?p.title:"Path baru")}"></div><div class="field"><label>Ikon (2 karakter)</label><input id="pathIcon" maxlength="3" value="${esc(p?p.icon||"":"07")}"></div></div>
  <div class="field"><label>Deskripsi</label><textarea id="pathDesc" style="min-height:70px">${esc(p?p.description||"":"")}</textarea></div>
  <div class="field"><label>Pilih sesi (urutkan dengan checkbox; urutan mengikuti daftar)</label><div id="pathSessions" style="max-height:300px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:8px">${learningOrder(null).map(sid=>{const s=sessionById(sid);return `<label style="display:flex;gap:8px;align-items:flex-start;padding:4px 2px"><input type="checkbox" value="${esc(sid)}" ${cur.includes(sid)?"checked":""}><span>${esc(shortTitle(s))}<span class="small muted"> ${esc(dayLabel(s))}</span></span></label>`}).join("")}</div></div>`,
  {title:id?"Edit learning path":"Learning path baru",foot:`${id?`<button class="btn danger" data-act="delete-path" data-pid="${esc(id)}">Hapus</button>`:""}<span style="flex:1"></span><button class="btn" data-close>Batal</button><button class="btn primary" data-act="save-path">Simpan</button>`});
}
function savePathEditor(){
  if(!canEdit()){return}
  const title=$("#pathTitle")?.value.trim(),description=$("#pathDesc")?.value.trim()||"",icon=$("#pathIcon")?.value.trim()||"07";
  const sessions=$$("#pathSessions input:checked").map(x=>x.value);
  if(!title){toast("Judul path wajib diisi");return}
  if(!sessions.length){toast("Pilih minimal satu sesi");return}
  state.data.paths=state.data.paths||[];
  const id=state.pathEditId||uid("path");
  const p={id,title,description,sessions,icon};
  const idx=state.data.paths.findIndex(x=>x.id===id);
  if(idx>=0)state.data.paths[idx]=p;else state.data.paths.push(p);
  commit();closeModal();go("#/path/"+id);toast("Path disimpan");
}
function deletePath(id){
  if(!canEdit()){return}
  if(!confirm("Hapus learning path ini?"))return;
  state.data.paths=(state.data.paths||[]).filter(x=>x.id!==id);
  commit();closeModal();go("#/paths");toast("Path dihapus");
}
function viewCheatsheets(){
  const list=(state.data.cheatsheets||[]).slice().sort((a,b)=>{
    if(a.sessionId==="d6-1")return -1;if(b.sessionId==="d6-1")return 1;
    const sa=sessionById(a.sessionId),sb=sessionById(b.sessionId);
    return (sa?.day||0)-(sb?.day||0)||((sa?.number||0)-(sb?.number||0));
  });
  return `<div class="breadcrumb">Knowledge Hub / Cheat sheet</div><h1>Cheat sheet</h1>
  <p class="muted">Ringkasan belajar untuk semua sesi. Versi Microsoft Office dibuat khusus dan lebih detail: fungsi, contoh, langkah, tips, dan kesalahan umum.</p>
  <div class="searchbox"><input id="cheatFilter" type="text" placeholder="Cari cheat sheet…" autocomplete="off"><button class="btn" data-act="print">Cetak</button><button class="btn primary" data-act="new-cheat">+ Cheat sheet baru</button></div>
  <div id="cheatList" class="path-grid">
  ${list.map(c=>{const s=sessionById(c.sessionId);const detail=c.sessionId==="d6-1";return `<a class="path-card" href="#/cheatsheet/${esc(c.id)}" data-cheat="${esc((c.title+" "+(c.subtitle||"")).toLowerCase())}"><div class="icon">${detail?"XL":"CS"}</div><h3>${esc(c.title.replace(/^Sesi \d+ Day \d+ - /,""))}</h3><div class="small muted">${esc(c.subtitle||"")}</div><div class="chips">${s?`<span class="chip">${esc(dayLabel(s))}</span><span class="chip cat">${esc(s.category)}</span>`:""}${detail?`<span class="chip ok">Detail</span>`:""}</div><div class="steps">${len(c.sections)} bagian</div></a>`}).join("")}
  </div>`;
}
function viewCheatsheet(id){
  const c=(state.data.cheatsheets||[]).find(x=>x.id===id||x.sessionId===id);if(!c)return emptyView("Cheat sheet tidak ditemukan","",`#/cheatsheet`);
  const s=sessionById(c.sessionId);
  const sec=sec=>{
    if(sec.type==="table")return `<div class="table-wrap"><table><thead><tr>${sec.headers.map(h=>`<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${sec.rows.map(r=>`<tr>${r.map(x=>`<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    if(sec.type==="ol")return `<ol>${sec.items.map(x=>`<li>${esc(x)}</li>`).join("")}</ol>`;
    if(sec.type==="p")return `<p>${esc(sec.text)}</p>`;
    return `<ul>${(sec.items||[]).map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`;
  };
  return `<div class="breadcrumb"><a href="#/cheatsheet">Cheat sheet</a> / ${esc(c.title)}</div>
  <div class="session-head"><div class="chips">${s?`<span class="chip day">${esc(dayLabel(s))}</span><span class="chip cat">${esc(s.category)}</span>`:""}<span class="chip">${len(c.sections)} bagian</span></div><h1>${esc(c.title)}</h1><div class="sub">${esc(c.subtitle||"")}</div><div class="actions"><button class="btn primary" data-act="print">Cetak / PDF</button><button class="btn" data-act="edit-cheat" data-id="${esc(c.id)}">Edit cheat sheet</button><button class="btn danger" data-act="delete-cheat" data-id="${esc(c.id)}">Hapus</button>${s?`<a class="btn" href="#/session/${esc(s.id)}">Buka sesi</a>`:""}<a class="btn" href="#/cheatsheet">Semua cheat sheet</a></div></div>
  <div class="cheatsheet card" style="margin-top:16px">${c.sections.map(x=>`<section class="cheat-sec"><h2>${esc(x.heading)}</h2>${sec(x)}</section>`).join("")}</div>`;
}
function openCheatEditor(id){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  const c=id?(state.data.cheatsheets||[]).find(x=>x.id===id):null;
  if(id&&!c)return;
  state.cheatDraft=c?clone(c):{id:uid("cs"),sessionId:"",title:"Cheat sheet baru",subtitle:"",sections:[{heading:"Bagian baru",type:"ul",items:[""]}]};
  state.cheatId=id||null;
  openModal(`<div class="form-grid"><div class="field"><label>Judul</label><input id="cheatTitle" value="${esc(state.cheatDraft.title)}"></div><div class="field"><label>Subjudul</label><input id="cheatSubtitle" value="${esc(state.cheatDraft.subtitle||"")}"></div></div>
    <div class="field"><label>Sesi terkait (opsional)</label><select id="cheatSession"><option value="">— tidak terkait —</option>${sessions().map(s=>`<option value="${esc(s.id)}" ${state.cheatDraft.sessionId===s.id?"selected":""}>${esc(shortTitle(s))}</option>`).join("")}</select></div>
    <div id="cheatSections"></div>
    <button class="btn sm" data-cact="add">+ Tambah bagian</button>`,
    {title:id?"Edit cheat sheet":"Cheat sheet baru",foot:`<button class="btn" data-close>Batal</button><button class="btn primary" data-act="save-cheat">Simpan</button>`});
  renderCheatSections();
}
function cheatSectionBody(sec,i){
  if(sec.type==="table")return `<div class="field"><label>Header kolom (pisahkan dengan |)</label><input data-cf="headers" value="${esc((sec.headers||[]).join(" | "))}"></div><div class="field"><label>Baris (satu baris per record, pisahkan sel dengan |)</label><textarea data-cf="rows" style="min-height:90px">${esc((sec.rows||[]).map(r=>r.join(" | ")).join("\n"))}</textarea></div>`;
  if(sec.type==="p")return `<div class="field"><textarea data-cf="text" style="min-height:100px">${esc(sec.text||"")}</textarea></div>`;
  return `<div class="field"><label>Item (satu per baris)</label><textarea data-cf="items" style="min-height:100px">${esc((sec.items||[]).join("\n"))}</textarea></div>`;
}
function renderCheatSections(){
  const wrap=$("#cheatSections");if(!wrap||!state.cheatDraft)return;
  wrap.innerHTML=state.cheatDraft.sections.map((sec,i)=>`<div class="block-card cheat-edit" data-ci="${i}"><div class="block-card-head"><input data-cf="heading" value="${esc(sec.heading)}" style="flex:1;padding:5px 8px;border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--text)"><select data-cf="type">${[["ul","Daftar"],["ol","Langkah bernomor"],["p","Paragraf"],["table","Tabel"]].map(([v,l])=>`<option value="${v}" ${sec.type===v?"selected":""}>${l}</option>`).join("")}</select><button class="mini-btn" data-cact="up" data-ci="${i}">↑</button><button class="mini-btn" data-cact="down" data-ci="${i}">↓</button><button class="mini-btn danger" data-cact="del" data-ci="${i}">Hapus</button></div><div class="block-body">${cheatSectionBody(sec,i)}</div></div>`).join("");
}
function syncCheatDraft(){
  if(!state.cheatDraft)return;
  state.cheatDraft.sections=$$("#cheatSections .cheat-edit").map(el=>{
    const heading=el.querySelector('[data-cf="heading"]')?.value||"";
    const type=el.querySelector('[data-cf="type"]')?.value||"ul";
    const sec={heading,type};
    if(type==="table"){
      sec.headers=(el.querySelector('[data-cf="headers"]')?.value||"").split("|").map(x=>x.trim()).filter(Boolean);
      sec.rows=(el.querySelector('[data-cf="rows"]')?.value||"").split("\n").map(l=>l.split("|").map(x=>x.trim())).filter(r=>r.some(Boolean));
    }else if(type==="p")sec.text=el.querySelector('[data-cf="text"]')?.value||"";
    else sec.items=(el.querySelector('[data-cf="items"]')?.value||"").split("\n").map(x=>x.trim()).filter(Boolean);
    return sec;
  });
}
function saveCheatEditor(){
  if(!canEdit()){return}
  state.cheatDraft.title=$("#cheatTitle")?.value.trim()||"Cheat sheet";
  state.cheatDraft.subtitle=$("#cheatSubtitle")?.value.trim()||"";
  state.cheatDraft.sessionId=$("#cheatSession")?.value||"";
  syncCheatDraft();
  const idx=(state.data.cheatsheets||[]).findIndex(x=>x.id===state.cheatId);
  if(idx>=0)state.data.cheatsheets[idx]=state.cheatDraft;
  else state.data.cheatsheets=(state.data.cheatsheets||[]).concat(state.cheatDraft);
  commit();closeModal();route();toast("Cheat sheet disimpan");
}
function deleteCheat(id){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  if(!confirm("Hapus cheat sheet ini?"))return;
  state.data.cheatsheets=(state.data.cheatsheets||[]).filter(x=>x.id!==id);
  commit();go("#/cheatsheet");toast("Cheat sheet dihapus");
}
document.addEventListener("click",e=>{
  const b=e.target.closest("[data-cact]");if(!b||!state.cheatDraft)return;
  syncCheatDraft();const i=Number(b.dataset.ci),a=b.dataset.cact;
  if(a==="add"){state.cheatDraft.sections.push({heading:"Bagian baru",type:"ul",items:[""]});renderCheatSections();return}
  if(a==="del"){state.cheatDraft.sections.splice(i,1);renderCheatSections();return}
  if(a==="up"&&i>0){[state.cheatDraft.sections[i-1],state.cheatDraft.sections[i]]=[state.cheatDraft.sections[i],state.cheatDraft.sections[i-1]];renderCheatSections();return}
  if(a==="down"&&i<state.cheatDraft.sections.length-1){[state.cheatDraft.sections[i+1],state.cheatDraft.sections[i]]=[state.cheatDraft.sections[i],state.cheatDraft.sections[i+1]];renderCheatSections();return}
});
document.addEventListener("change",e=>{
  if(!state.cheatDraft||!e.target.matches('[data-cf="type"]'))return;
  const el=e.target.closest(".cheat-edit"),i=Number(el.dataset.ci);
  syncCheatDraft();const type=e.target.value;const def=type==="table"?{heading:state.cheatDraft.sections[i].heading,type,headers:["Kolom 1","Kolom 2"],rows:[["",""]]}:type==="p"?{heading:state.cheatDraft.sections[i].heading,type,text:""}:{heading:state.cheatDraft.sections[i].heading,type,items:[""]};
  state.cheatDraft.sections[i]=def;renderCheatSections();
});
function openTermEditor(i){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  const g=i>=0?(state.data.glossary||[])[i]:{term:"",definition:""};
  state.termEditIndex=i;
  openModal(`<div class="field"><label>Istilah</label><input id="termName" value="${esc(g.term)}"></div><div class="field"><label>Definisi</label><textarea id="termDef" style="min-height:100px">${esc(g.definition)}</textarea></div>`,
  {title:i>=0?"Edit istilah":"Istilah baru",small:true,foot:`${i>=0?`<button class="btn danger" data-act="delete-term">Hapus</button>`:""}<span style="flex:1"></span><button class="btn" data-close>Batal</button><button class="btn primary" data-act="save-term">Simpan</button>`});
}
function saveTermEditor(){
  if(!canEdit()){return}
  const term=$("#termName")?.value.trim(),definition=$("#termDef")?.value.trim()||"";
  if(!term){toast("Istilah wajib diisi");return}
  const g={term,definition};
  state.data.glossary=state.data.glossary||[];
  if(state.termEditIndex>=0)state.data.glossary[state.termEditIndex]=g;else state.data.glossary.push(g);
  commit();closeModal();route();toast("Istilah disimpan");
}
function deleteTerm(){
  if(!canEdit()){return}
  if(!confirm("Hapus istilah ini?"))return;
  state.data.glossary=(state.data.glossary||[]).filter((_,i)=>i!==state.termEditIndex);
  commit();closeModal();route();toast("Istilah dihapus");
}
function viewResources(){
  return `<div class="breadcrumb">Knowledge Hub / Sumber & istilah</div><h1>Sumber & istilah</h1>
  <div class="grid-2"><div class="card"><h3 style="display:flex;align-items:center;gap:8px">Glosarium <button class="btn sm" data-act="new-term">+ Istilah</button></h3><input id="glossaryFilter" class="field" style="width:100%;padding:9px 11px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--text)" placeholder="Cari istilah…"><div id="glossaryList" class="glossary" style="margin-top:12px">${(state.data.glossary||[]).map((g,i)=>`<div class="gterm" data-term="${esc(g.term.toLowerCase())}"><b>${esc(g.term)} <button class="mini-btn" data-act="edit-term" data-gi="${i}">Edit</button></b><span>${esc(g.definition)}</span></div>`).join("")}</div></div>
  <div class="card"><h3>Perpustakaan sumber</h3><p class="small muted">${len(state.data.sources)} file sumber. Semua konten awal berasal dari file ini.</p><div class="table-wrap"><table><thead><tr><th>File</th><th>Sesi</th><th>Ukuran</th></tr></thead><tbody>${(state.data.sources||[]).map(x=>{const s=sessionById(x.sessionId);return `<tr><td class="mono">${esc(x.file)}</td><td>${s?`<a href="${sessionHref(s.id)}">${esc(s.id)}</a>`:"-"}</td><td>${Math.round(x.bytes/1024)} KB</td></tr>`}).join("")}</tbody></table></div></div></div>`;
}
function setupCheatFilter(){
  const f=$("#cheatFilter");if(!f)return;
  f.addEventListener("input",()=>{const q=f.value.toLowerCase();$$("#cheatList [data-cheat]").forEach(el=>el.style.display=el.dataset.cheat.includes(q)?"":"none")});
}
function setupGlossaryFilter(){
  const f=$("#glossaryFilter");if(!f)return;f.addEventListener("input",()=>{const q=f.value.toLowerCase();$$("#glossaryList .gterm").forEach(el=>el.style.display=el.dataset.term.includes(q)?"":"none")});
}

/* ---------- data view ---------- */
function viewData(){
  if(!isAdmin())return emptyView("Akses admin","Kembali ke dashboard","#/dashboard");
  const bytes=JSON.stringify(state.data).length;
  return `<div class="breadcrumb">Knowledge Hub / Data</div><h1>Data & pengaturan</h1>
  <div class="banner ${storageOK?"info":""}"><span>${storageOK?"💾":"⚠️"}</span><span>Perubahan disimpan di memori tab ini dan disinkronkan ke <b>Supabase</b> setelah kamu login. Konten tidak disimpan sebagai teks biasa di browser. Ekspor JSON jika ingin menyimpan salinan lokal.</span></div>
  <div class="grid-2"><div class="card"><h3>Status penyimpanan</h3>
    <div class="list small"><div>Penyimpanan: <b>${storageOK?"localStorage tersedia":"tidak tersedia"}</b></div><div>Ukuran data: <b>${(bytes/1024).toFixed(1)} KB</b></div><div>Terakhir disimpan: <b>${state.savedAt?new Date(state.savedAt).toLocaleString("id-ID"):"-"}</b></div><div>Sesi: <b>${sessions().length}</b> · Topik: <b>${sessions().reduce((n,s)=>n+s.topics.length,0)}</b> · Subtopik: <b>${sessions().reduce((n,s)=>n+s.topics.reduce((m,t)=>m+len(t.children),0),0)}</b></div></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px"><button class="btn primary" data-act="export">Export JSON</button><button class="btn" data-act="backup">Backup</button><button class="btn" data-act="import">Import JSON</button><button class="btn" data-act="new-session">Sesi baru</button></div>
  </div>
  <div class="card"><h3>Distribusi & versi</h3><p class="small muted">Untuk membagikan versi terbaru, ekspor JSON lalu gabungkan ke HTML dengan build script, atau kirim file HTML ini beserta JSON-nya. Data yang diimpor akan menggantikan data di browser ini.</p><div class="field"><label>Versi data</label><input readonly value="${esc(state.data.meta.version||"1.0.0")}"></div><div class="field"><label>Dibangun</label><input readonly value="${esc(state.data.meta.builtAt||"-")}"></div></div></div>
  <div class="card"><h3>Akses & pengunjung <span class="chip">live</span></h3>
    <p class="small muted">Ringkasan kunjungan dari Supabase. “Aktif sekarang” dihitung dari heartbeat 2 menit terakhir. IP disamarkan.</p>
    <div id="analyticsBody"><p class="small muted">Memuat…</p></div>
  </div>
  <div class="card"><h3>Backup</h3><p class="small muted">Gunakan <b>Export JSON</b> untuk menyimpan salinan penuh. Data utama ada di Supabase dan dilindungi RLS; jangan menyimpan salinan di tempat publik.</p></div></div>`;
}

/* ---------- visuals ---------- */
function allFlowBlocks(){
  const out=[];
  sessions().forEach(s=>{
    (s.topics||[]).forEach(t=>{
      (t.blocks||[]).forEach(b=>{if(b.type==="flow")out.push({s,t,owner:t,b})});
      (t.children||[]).forEach(c=>{
        (c.blocks||[]).forEach(b=>{if(b.type==="flow")out.push({s,t,owner:c,b})});
      });
    });
  });
  return out;
}
function allChartBlocks(){
  const out=[];
  sessions().forEach(s=>{
    (s.topics||[]).forEach(t=>{
      (t.blocks||[]).forEach(b=>{if(b.type==="chart")out.push({s,t,owner:t,b})});
      (t.children||[]).forEach(c=>{
        (c.blocks||[]).forEach(b=>{if(b.type==="chart")out.push({s,t,owner:c,b})});
      });
    });
  });
  return out;
}
function viewVisuals(){
  const flows=allFlowBlocks();
  const charts=allChartBlocks();
  const topicCount=s=>(s.topics||[]).reduce((n,t)=>n+1+len(t.children),0);
  const ranked=[...sessions()].sort((a,b)=>topicCount(b)-topicCount(a)).slice(0,12);
  const maxTopic=Math.max(1,...ranked.map(topicCount));
  const days=[...new Set(sessions().map(s=>s.day))].sort((a,b)=>a-b);
  const maxDay=Math.max(1,...days.map(d=>sessions().filter(s=>s.day===d).length));
  const stat=(n,l)=>`<div class="card" style="padding:14px"><div style="font-size:26px;font-weight:700;line-height:1.1">${n}</div><div class="small muted">${l}</div></div>`;
  const bar=(pct)=>`<div style="height:10px;background:var(--panel-2);border:1px solid var(--line);border-radius:999px;overflow:hidden"><i style="display:block;height:100%;width:${pct}%;background:var(--navy)"></i></div>`;
  return `<div class="breadcrumb">Knowledge Hub / Grafik &amp; diagram</div>
  <div style="display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:12px"><div><h1 style="margin:0">Grafik &amp; diagram</h1><p class="muted" style="margin:4px 0 0">${charts.length} chart dari Lab Visual dan ${flows.length} alur proses Modul JET Roadster 2026.</p></div></div>
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px"><a class="btn" href="#/map">Buka mind map</a><a class="btn ghost" href="#/sessions">Semua sesi</a></div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:16px">
    ${stat(sessions().length,"sesi")}${stat(sessions().reduce((n,s)=>n+topicCount(s),0),"topik & subtopik")}${stat(charts.length,"chart")}${stat(flows.length,"alur proses")}${stat(len(state.data.glossary),"istilah glosarium")}
  </div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;margin-bottom:18px">
    <div class="card"><h3 style="margin-top:0">Sesi per hari</h3>
      ${days.map(d=>{const n=sessions().filter(s=>s.day===d).length;return `<div style="display:grid;grid-template-columns:90px 1fr 28px;gap:8px;align-items:center;margin:7px 0"><a href="#/sessions">${esc(dayLabel(d))}</a>${bar(Math.round(n/maxDay*100))}<b style="text-align:right">${n}</b></div>`}).join("")}
    </div>
    <div class="card"><h3 style="margin-top:0">12 sesi dengan topik terbanyak</h3>
      ${ranked.map(s=>{const n=topicCount(s);return `<div style="display:grid;grid-template-columns:minmax(120px,1fr) 1.2fr 28px;gap:8px;align-items:center;margin:7px 0"><a href="#/session/${esc(s.id)}" title="${esc(s.title)}">${esc(short(shortTitle(s),40))}</a>${bar(Math.round(n/maxTopic*100))}<b style="text-align:right">${n}</b></div>`}).join("")}
    </div>
  </div>
  <h2>Chart &amp; grafik</h2>
  <p class="muted">Chart di bawah dibuat ulang dari halaman <b>Lab Visual</b> modul: SROI, sensitivitas pendapatan, EVM, 70:20:10, forecast vs aktual, matriks risiko, DSCR, dan three-way matching.</p>
  ${charts.length?charts.map(f=>`<div class="card" style="margin:12px 0"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px"><div><a href="#/session/${esc(f.s.id)}/${esc(f.owner.id)}"><b>${esc(shortTitle(f.s))}</b></a><div class="small muted">${esc(dayLabel(f.s))} · ${esc(f.owner.title)}</div></div></div>${renderBlocks([f.b])}</div>`).join(""):`<div class="empty"><b>Belum ada chart</b><div>Chart akan muncul setelah blok chart ditambahkan.</div></div>`}
  <h2>Alur proses</h2>
  <p class="muted">Setiap diagram di bawah berasal dari bagian <b>Visualisasi dan langkah kerja</b> di sesi terkait. Klik judul untuk membuka materi aslinya.</p>
  ${flows.length?flows.map(f=>`<div class="card" style="margin:12px 0">
    <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px">
      <div><a href="#/session/${esc(f.s.id)}/${esc(f.owner.id)}"><b>${esc(shortTitle(f.s))}</b></a><div class="small muted">${esc(dayLabel(f.s))} · ${esc(f.owner.title)}</div></div>
      <span class="chip">${f.b.steps.length} langkah</span>
    </div>
    ${renderBlocks([f.b])}
  </div>`).join(""):`<div class="empty"><b>Belum ada diagram alur</b><div>Tambahkan blok “Alur” lewat Mode edit.</div></div>`}`;
}

/* ---------- contributors ---------- */
function isAiContributor(login,type){
  const l=String(login||"").toLowerCase();
  if(String(type||"").toLowerCase()==="bot"||l.endsWith("[bot]"))return true;
  return AI_LOGIN_RE.test(l);
}
function contribLines(x){return (Number(x.additions)||0)+(Number(x.deletions)||0)}
function contribMetric(x){return state.contribSort==="commits"?(Number(x.contributions)||0):contribLines(x)}
const numFmt=n=>Number(n||0).toLocaleString("id-ID");
async function fetchContribStats(headers){
  const url=`https://api.github.com/repos/${CONTRIB_REPO}/stats/contributors`;
  for(let i=0;i<3;i++){
    const r=await fetch(url,{headers});
    if(r.status===200){
      try{const j=await r.json();if(Array.isArray(j)&&j.length)return j}catch(e){}
      return [];
    }
    if(r.status!==202)return [];
    await new Promise(res=>setTimeout(res,1400));
  }
  return [];
}
async function loadContributors(force){
  if(appEnv()==="local"){
    state.contributors={...CONTRIB_FALLBACK,source:"local-fixture"};
    if(location.hash.startsWith("#/contributors"))route();
    return;
  }
  const cached=getStore(CONTRIB_CACHE,null);
  if(!force&&cached&&cached.data&&Date.now()-cached.ts<15*60*1000){
    state.contributors={...cached.data,source:"cache"};
    if(location.hash.startsWith("#/contributors"))route();
    return;
  }
  if(state.contribLoading)return;
  state.contribLoading=true;
  try{
    const headers={Accept:"application/vnd.github+json"};
    const cr=await fetch(`https://api.github.com/repos/${CONTRIB_REPO}/contributors?per_page=100`,{headers});
    if(!cr.ok)throw new Error("GitHub contributors API "+cr.status);
    const cdata=await cr.json();
    const sdata=await fetchContribStats(headers);
    const stats={};
    sdata.forEach(x=>{if(x&&x.author&&x.author.login)stats[x.author.login.toLowerCase()]=x});
    const fb={};
    CONTRIB_FALLBACK.contributors.forEach(x=>{fb[x.login.toLowerCase()]=x});
    const lineData=(login,st)=>{
      const fallback=fb[login.toLowerCase()]||{};
      const weeks=(st&&st.weeks)||[];
      const add=weeks.reduce((n,w)=>n+(w.a||0),0);
      const del=weeks.reduce((n,w)=>n+(w.d||0),0);
      if(!weeks.length||(add===0&&del===0)){
        return {additions:fallback.additions||0,deletions:fallback.deletions||0,commits:(st&&st.total)||fallback.commits||0,weeks:[]};
      }
      return {additions:add,deletions:del,commits:(st&&st.total)||0,weeks:weeks.slice(-16)};
    };
    const map={};
    (Array.isArray(cdata)?cdata:[]).forEach(c=>{
      if(!c.login||isAiContributor(c.login,c.type))return;
      const lc=lineData(c.login,stats[c.login.toLowerCase()]);
      map[c.login.toLowerCase()]={
        login:c.login,avatar_url:c.avatar_url,html_url:c.html_url,
        contributions:c.contributions||0,commits:lc.commits,
        additions:lc.additions,deletions:lc.deletions,weeks:lc.weeks,
      };
    });
    Object.values(stats).forEach(st=>{
      const a=st.author||{};
      if(!a.login||isAiContributor(a.login,a.type))return;
      const k=a.login.toLowerCase();if(map[k])return;
      const lc=lineData(a.login,st);
      map[k]={
        login:a.login,avatar_url:a.avatar_url||`https://github.com/${a.login}.png?size=80`,
        html_url:a.html_url||`https://github.com/${a.login}`,
        contributions:st.total||0,commits:lc.commits,
        additions:lc.additions,deletions:lc.deletions,weeks:lc.weeks,
      };
    });
    const list=Object.values(map).sort((a,b)=>b.contributions-a.contributions);
    const data={source:"live",updatedAt:new Date().toISOString(),contributors:list};
    state.contributors=data;
    setStore(CONTRIB_CACHE,{ts:Date.now(),data});
  }catch(e){
    state.contributors={...CONTRIB_FALLBACK,source:"snapshot",error:e.message||"Gagal memuat GitHub"};
  }finally{
    state.contribLoading=false;
    if(location.hash.startsWith("#/contributors"))route();
  }
}
function viewContributors(){
  const c=state.contributors;
  if(!c)return `<div class="breadcrumb">Knowledge Hub / Kontributor</div><h1>Kontributor &amp; leaderboard</h1><div class="card"><p class="muted">Memuat data kontributor dari GitHub…</p></div>`;
  const list=(c.contributors||[]).slice();
  const byLines=state.contribSort!=="commits";
  list.sort((a,b)=>contribMetric(b)-contribMetric(a)||(b.contributions||0)-(a.contributions||0));
  const max=Math.max(1,...list.map(contribMetric));
  const totalCommits=list.reduce((n,x)=>n+(Number(x.contributions)||0),0);
  const totalLines=list.reduce((n,x)=>n+contribLines(x),0);
  const sourceLabel=c.source==="live"?"Live GitHub API":c.source==="cache"?"Cache 15 menit":"Snapshot";
  const stamp=c.updatedAt?new Date(c.updatedAt).toLocaleString("id-ID"):"-";
  const stat=(n,l)=>`<div class="card" style="padding:14px"><div style="font-size:24px;font-weight:700;line-height:1.1">${n}</div><div class="small muted">${l}</div></div>`;
  return `<div class="breadcrumb">Knowledge Hub / Kontributor</div>
  <div style="display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:12px"><div><h1 style="margin:0">Kontributor &amp; leaderboard</h1><p class="muted" style="margin:4px 0 0">Siapa yang paling banyak menulis kode dan materi. Data diambil dari GitHub, akun AI/bot disembunyikan.</p></div>
    <span style="flex:1"></span>
    <a class="btn" target="_blank" rel="noopener" href="https://github.com/${esc(CONTRIB_REPO)}/graphs/contributors">Buka graph GitHub</a>
    <button class="btn ghost" data-act="contrib-refresh">Muat ulang</button>
  </div>
  ${c.error?`<div class="banner"><span>⚠️</span><span>Gagal memuat live GitHub: ${esc(c.error)}. Menampilkan snapshot terakhir.</span></div>`:""}
  <div class="banner info"><span>ℹ️</span><span>Akun AI/bot seperti <b>Claude, Gemini, OpenCode, Copilot</b>, dependabot, dan sejenisnya tidak ditampilkan. Sumber: <b>${esc(sourceLabel)}</b> · ${esc(stamp)}.</span></div>
  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:16px">
    ${stat(list.length,"kontributor")}${stat(numFmt(totalCommits),"commit")}${stat(numFmt(totalLines),"baris ditambah/dihapus")}${stat("26","sesi di knowledge hub")}
  </div>
  <div class="card" style="margin-bottom:14px"><h3 style="margin-top:0">Wajah kontributor</h3>
    <div class="contrib-avatars">${list.map(x=>`<a href="${esc(x.html_url)}" target="_blank" rel="noopener" title="@${esc(x.login)}"><img src="${esc(x.avatar_url)}" alt="${esc(x.login)}" loading="lazy"><span>@${esc(x.login)}</span></a>`).join("")}</div>
  </div>
  <div class="card"><div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px"><h3 style="margin:0">Leaderboard</h3><span class="chip">${byLines?"urut baris kode":"urut commit"}</span><span style="flex:1"></span>
    <button class="btn sm ${byLines?"primary":""}" data-act="contrib-sort" data-by="lines">Baris kode</button>
    <button class="btn sm ${!byLines?"primary":""}" data-act="contrib-sort" data-by="commits">Commit</button>
  </div>
  ${list.length?list.map((x,i)=>{const val=contribMetric(x),pct=Math.round(val/max*100);return `<div class="contrib-row">
    <span class="contrib-rank">${i+1}</span>
    <img class="contrib-avatar" src="${esc(x.avatar_url)}" alt="${esc(x.login)}" loading="lazy">
    <div class="contrib-person"><a href="${esc(x.html_url)}" target="_blank" rel="noopener">@${esc(x.login)}</a><span>${numFmt(x.contributions)} commit · +${numFmt(x.additions)} / −${numFmt(x.deletions)} baris</span></div>
    <div class="contrib-bar"><i style="width:${pct}%"></i></div>
    <b class="contrib-value">${byLines?numFmt(contribLines(x))+" baris":numFmt(x.contributions)+" commit"}</b>
  </div>`}).join(""):`<div class="empty"><b>Tidak ada kontributor yang ditampilkan</b><div>Semua akun terdeteksi sebagai AI/bot atau data GitHub kosong.</div></div>`}
  <p class="small muted" style="margin-top:12px">Cara hitung: <b>commit</b> dari GitHub contributors API; <b>baris</b> = additions + deletions dari GitHub stats. Angka bisa berbeda dengan halaman graph GitHub karena merge commit dan commit yang tidak menyentuh kode. Akun AI/bot difilter dengan daftar nama dan tipe bot.</p>
  </div>`;
}

/* ---------- mind map ---------- */
function mapTree(){
  const ex=state.map.expanded;
  const days=[...new Set(sessions().map(s=>s.day))].sort((a,b)=>a-b);
  const sessNode=s=>{
    const node={id:"s-"+s.id,type:"session",label:s.title.replace(/^Sesi \d+ Day \d+ - /,""),sub:`${dayShort(s.day)}${s.number?" · S"+s.number:""} · ${s.category}`,sid:s.id,hasKids:s.topics.length>0,children:[]};
    if(ex[node.id])node.children=s.topics.map(t=>topicNode(t,s.id));
    return node;
  };
  const topicNode=(t,sid)=>{
    const node={id:"t-"+t.id,type:"topic",label:t.title,sub:"Topik",sid,tid:t.id,hasKids:t.children.length>0,children:[]};
    if(ex[node.id])node.children=t.children.map(c=>({id:"c-"+c.id,type:"subtopic",label:c.title,sub:"Subtopik",sid,tid:c.id,hasKids:false,children:[]}));
    return node;
  };
  const root={id:"root",type:"root",label:"Jetro Knowledge Hub",sub:`${sessions().length} sesi · ${sessions().reduce((n,s)=>n+allTopics(s),0)} topik`,hasKids:true,children:[]};
  root.children=ex.root===false?[]:days.map(d=>{
    const node={id:"day-"+d,type:"day",label:dayLabel(d),sub:`${sessions().filter(s=>s.day===d).length} sesi`,hasKids:true,children:[]};
    if(ex[node.id]===true)node.children=sessions().filter(s=>s.day===d).sort((a,b)=>(a.number||0)-(b.number||0)).map(sessNode);
    return node;
  });
  return root;
}
function viewMap(){
  return `<div class="breadcrumb">Knowledge Hub / Mind map</div><div style="display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;margin-bottom:12px"><div><h1 style="margin:0">Mind map</h1><p class="muted" style="margin:4px 0 0">Klik sesi atau topik untuk membuka materi; Day atau +/− untuk membuka cabang. Seret untuk menggeser, scroll untuk zoom.</p></div></div>
  <div class="map-shell"><div class="map-toolbar"><button class="btn sm" data-act="map-expand">Buka semua sesi</button><button class="btn sm" data-act="map-collapse">Ringkas</button><span class="spacer"></span><button class="btn sm" data-act="map-zoom" data-dir="-1">−</button><button class="btn sm" data-act="map-zoom" data-dir="1">+</button><button class="btn sm" data-act="map-fit">Fit</button></div>
  <div class="map-canvas" id="mapCanvas"><svg id="mapSvg"><g id="mapViewport"></g></svg></div>
  <div class="legend"><span><i style="background:var(--navy)"></i>Hari</span><span><i style="background:var(--panel);border:1px solid var(--line-2)"></i>Sesi</span><span><i style="background:var(--panel-2);border:1px solid var(--line-2)"></i>Topik</span><span><i style="background:var(--yellow)"></i>Aksen</span></div></div>`;
}
// Satuan transform = piksel canvas; SVG sengaja tanpa viewBox agar tidak diskalakan dua kali.
// READ = zoom terkecil yang teksnya masih terbaca.
const MAP={PAD:16,HALF:23,MIN:.2,MAX:2.2,READ:.85};
let MAP_NODES={},MAP_BOX=null;
const mapWidth=n=>n.type==="root"?200:190;
function afterMap(refit){
  const root=mapTree();MAP_NODES={};
  const ROW=64,COL=238,NH=MAP.HALF*2;
  let cursor=0;
  (function layout(n,depth){
    n.x=30+depth*COL;
    n.children=n.children||[];
    if(n.children.length){const ys=n.children.map(c=>layout(c,depth+1));n.y=(ys[0]+ys[ys.length-1])/2}
    else{n.y=cursor*ROW+ROW/2;cursor++}
    return n.y;
  })(root,0);
  const vp=$("#mapViewport");
  const links=[];const nodes=[];
  (function walk(n){
    MAP_NODES[n.id]=n;nodes.push(n);
    n.children.forEach(c=>{links.push([n,c]);walk(c)});
  })(root);
  MAP_BOX={x0:root.x,x1:Math.max(...nodes.map(n=>n.x+mapWidth(n))),y0:Math.min(...nodes.map(n=>n.y))-MAP.HALF,y1:Math.max(...nodes.map(n=>n.y))+MAP.HALF};
  vp.innerHTML=links.map(([a,b])=>`<path class="map-link" d="M ${a.x+208} ${a.y} C ${a.x+250} ${a.y}, ${b.x-40} ${b.y}, ${b.x} ${b.y}"/>`).join("")+
   nodes.map(n=>{
     const w=mapWidth(n),h=NH,id=esc(n.id),open=n.children.length>0;
     const page=n.type==="session"||n.type==="topic"||n.type==="subtopic";
     const trunc=(s,l)=>String(s||"").length>l?String(s).slice(0,l-1)+"…":String(s||"");
     return `<g class="map-node type-${n.type}" data-node="${id}" transform="translate(${n.x},${n.y-h/2})">
       <g class="map-body" data-key="open:${id}" tabindex="0" role="${page?"link":"button"}" aria-label="${page?"Buka materi: ":""}${esc(n.label)}"${page?"":` aria-expanded="${open}"`}>
         <rect width="${w}" height="${h}" rx="9"></rect><rect class="bar" width="4" height="${h}" rx="2"></rect>
         <text x="13" y="19">${esc(trunc(n.label,n.type==="day"?16:n.hasKids?25:27))}</text>
         <text class="sub" x="13" y="34">${esc(trunc(n.sub,n.hasKids?28:32))}</text>
       </g>
       ${n.hasKids?`<g class="caret-wrap" data-toggle="${id}" data-key="toggle:${id}" transform="translate(${w-16},${h/2})" ${page?`tabindex="0" role="button" aria-label="${open?"Tutup":"Buka"} cabang ${esc(n.label)}" aria-expanded="${open}"`:`aria-hidden="true"`}><circle class="caret-hit" r="15"></circle><circle class="caret" r="9"></circle><text class="caret-t" x="0" y="4" text-anchor="middle">${open?"−":"+"}</text></g>`:""}
     </g>`
   }).join("");
  const canvas=$("#mapCanvas");
  canvas.onwheel=e=>{e.preventDefault();const r=canvas.getBoundingClientRect();zoomMap(state.map.zoom*(e.deltaY>0?0.9:1.1),e.clientX-r.left,e.clientY-r.top)};
  // Pointer capture starts only after the pointer moves. Capturing on pointerdown would retarget
  // the click to the canvas, so node clicks inside the viewport would never reach their handler.
  let drag=null,moved=false;
  canvas.onpointerdown=e=>{if(e.button!==0)return;drag={x:e.clientX,y:e.clientY,px:state.map.px,py:state.map.py,id:e.pointerId};moved=false};
  canvas.onpointermove=e=>{
    if(!drag)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!moved){if(Math.hypot(dx,dy)<5)return;moved=true;canvas.classList.add("grabbing");canvas.setPointerCapture(drag.id)}
    state.map.px=drag.px+dx;state.map.py=drag.py+dy;applyMapTransform();
  };
  const endDrag=()=>{drag=null;canvas.classList.remove("grabbing")};
  canvas.onpointerup=endDrag;canvas.onpointercancel=endDrag;
  canvas.onclick=e=>{if(!moved)activateMap(e.target)};
  canvas.onkeydown=e=>{
    if((e.key!=="Enter"&&e.key!==" ")||!e.target.closest("[data-node]"))return;
    e.preventDefault();if(!e.repeat)activateMap(e.target);
  };
  // Node yang difokus lewat Tab digeser ke dalam pandangan.
  canvas.onfocusin=e=>{
    const g=e.target.closest("[data-node]"),n=g&&MAP_NODES[g.dataset.node];
    if(n&&e.target.matches(":focus-visible"))revealMap({...n,children:[]});
  };
  if(refit||!state.map.fitted){state.map.fitted=true;fitMap(MAP.READ)}
  applyMapTransform();
}
// Badan sesi/topik/subtopik menuju materi; caret, Day, dan root membuka atau menutup cabang.
function activateMap(target){
  const tog=target.closest("[data-toggle]");
  if(tog){const n=MAP_NODES[tog.dataset.toggle];if(n)toggleMapNode(n);return}
  const g=target.closest("[data-node]"),n=g&&MAP_NODES[g.dataset.node];if(!n)return;
  if(n.type==="session")go("#/session/"+n.sid);
  else if(n.type==="topic"||n.type==="subtopic")go("#/session/"+n.sid+"/"+n.tid);
  else toggleMapNode(n);
}
function toggleMapNode(old){
  const vp=$("#mapViewport"),active=document.activeElement;
  const key=active&&vp.contains(active)?active.dataset.key:null;
  state.map.expanded[old.id]=!old.children.length;
  afterMap(false);
  // Node yang diklik tetap di tempatnya walau tata letak berubah.
  const n=MAP_NODES[old.id];
  state.map.px+=(old.x-n.x)*state.map.zoom;state.map.py+=(old.y-n.y)*state.map.zoom;
  revealMap(n);
  if(key){const el=[...vp.querySelectorAll("[data-key]")].find(x=>x.dataset.key===key);if(el)el.focus({preventScroll:true})}
}
// Geser (dan bila perlu perkecil sampai batas terbaca) agar node beserta anaknya terlihat.
function revealMap(n){
  const c=$("#mapCanvas"),m=state.map,P=MAP.PAD,w=c.clientWidth,h=c.clientHeight;
  const list=[n,...n.children];
  const x0=n.x,x1=Math.max(...list.map(k=>k.x+mapWidth(k)));
  const y0=Math.min(...list.map(k=>k.y))-MAP.HALF,y1=Math.max(...list.map(k=>k.y))+MAP.HALF;
  const z=Math.min(m.zoom,Math.max(MAP.READ,Math.min((w-2*P)/(x1-x0),(h-2*P)/(y1-y0))));
  m.px+=n.x*(m.zoom-z);m.py+=n.y*(m.zoom-z);m.zoom=z;
  const pan=(pos,lo,hi,view,end)=>{
    const a=pos+lo*z,b=pos+hi*z;
    if(b-a>view-2*P)return pos+(end?view-P-b:P-a);
    return pos+(a<P?P-a:b>view-P?view-P-b:0);
  };
  m.px=pan(m.px,x0,x1,w,true);m.py=pan(m.py,y0,y1,h,false);
  applyMapTransform();
}
function applyMapTransform(){$("#mapViewport").setAttribute("transform",`translate(${state.map.px},${state.map.py}) scale(${state.map.zoom})`)}
function zoomMap(z,cx,cy){const m=state.map;z=Math.max(MAP.MIN,Math.min(MAP.MAX,z));const ox=(cx-m.px)/m.zoom,oy=(cy-m.py)/m.zoom;m.zoom=z;m.px=cx-ox*z;m.py=cy-oy*z;applyMapTransform()}
// Semua node terlihat; bila perlu zoom di bawah `min`, mulai dari root dengan zoom `min`.
function fitMap(min=MAP.MIN){
  const c=$("#mapCanvas");if(!c||!MAP_BOX)return;
  const w=c.clientWidth,h=c.clientHeight,b=MAP_BOX,P=MAP.PAD;
  const z=Math.max(min,Math.min((w-2*P)/(b.x1-b.x0),(h-2*P)/(b.y1-b.y0),1.25));
  const place=(view,lo,hi,start)=>(hi-lo)*z<=view-2*P?(view-(hi+lo)*z)/2:Math.min(P-lo*z,Math.max(view-P-hi*z,start));
  state.map.zoom=z;
  state.map.px=place(w,b.x0,b.x1,P-b.x0*z);
  state.map.py=place(h,b.y0,b.y1,h/2-MAP_NODES.root.y*z);
  applyMapTransform();
}

/* ---------- actions ---------- */
async function copyText(text){
  try{
    await navigator.clipboard.writeText(text);
    toast("Disalin ke clipboard");
  }catch(e){
    try{
      const ta=document.createElement("textarea");
      ta.value=text;ta.style.position="fixed";ta.style.opacity="0";
      document.body.appendChild(ta);ta.select();document.execCommand("copy");ta.remove();
      toast("Disalin ke clipboard");
    }catch(x){toast("Gagal menyalin")}
  }
}
// Menu unduh yang terbuka dekat tepi kanan layar dibuka ke kiri.
document.addEventListener("toggle",e=>{
  const d=e.target;if(!d.classList||!d.classList.contains("dl-menu")||!d.open)return;
  d.classList.remove("dl-right");const pop=d.querySelector(".dl-pop");
  if(pop&&pop.getBoundingClientRect().right>document.documentElement.clientWidth-8)d.classList.add("dl-right");
},true);
document.addEventListener("click",e=>{
  document.querySelectorAll("details.dl-menu[open]").forEach(d=>{if(!d.contains(e.target))d.open=false});
  if($("#sidebar").classList.contains("open")&&!e.target.closest("#sidebar,#menuBtn"))setSidebar(false);
  const toc=e.target.closest("a[data-toc]");
  if(toc){
    e.preventDefault();const d=toc.closest("details");if(d)d.open=false;scrollToId(toc.dataset.toc);
    // daftar isi yang menutup menyembunyikan link terfokus: pindahkan fokus ke topiknya
    const el=d&&document.getElementById(toc.dataset.toc);if(el){el.tabIndex=-1;el.focus({preventScroll:true})}
    return}
  const cp=e.target.closest("[data-copy]");
  if(cp){copyText(cp.dataset.copy);return}
  const t=e.target.closest("[data-act]");if(t){handleAction(t);return}
  if(e.target.closest("[data-close]"))closeModal();
  if(e.target.id==="modalBack")closeModal();
});
function handleAction(el){
  const a=el.dataset.act, sid=el.dataset.sid;
  if(["edit-mode","edit-session","new-session","add-topic","edit-topic","add-subtopic","edit-subtopic","del-subtopic","move-topic"].includes(a)&&!canEdit()){lockApp();toast("Akun ini hanya bisa membaca");return}
  if(a==="auth-open"){state.auth?openAccountModal():openAuthModal();return}
  if(a==="user-approve"){updateUser(el.dataset.uid,{p_status:"approved"});return}
  if(a==="user-reject"){updateUser(el.dataset.uid,{p_status:"rejected"});return}
  if(a==="user-toggle-active"){updateUser(el.dataset.uid,{p_active:el.dataset.active!=="1"});return}
  if(a==="user-reset"){sendUserReset(el.dataset.email);return}
  if(a==="user-new"){openNewUserModal();return}
  if(a==="user-create"){createAccount();return}
  if(a==="contrib-sort"){state.contribSort=el.dataset.by==="commits"?"commits":"lines";setStore("jmhub.contribSort",state.contribSort);route();return}
  if(a==="contrib-refresh"){state.contributors=null;loadContributors(true);route();return}
  if(a==="ann-refresh"){loadAnnouncements(false);return}
  if(a==="ann-filter"){state.annFilter=el.dataset.filter==="history"?"history":"inbox";route();return}
  if(a==="ann-read"){annRun(sdk=>sdk.markRead(el.dataset.id,true).then(()=>toast("Ditandai sudah dibaca")));return}
  if(a==="ann-unread"){annRun(sdk=>sdk.markRead(el.dataset.id,false).then(()=>toast("Ditandai belum dibaca")));return}
  if(a==="ann-dismiss"){annRun(sdk=>sdk.dismiss(el.dataset.id).then(()=>toast("Pengumuman dihapus dari kotak masuk")));return}
  if(a==="ann-restore"){annRun(sdk=>sdk.restore(el.dataset.id).then(()=>toast("Pengumuman dikembalikan ke kotak masuk")));return}
  if(a==="ann-read-all"){annRun(sdk=>sdk.markAllRead().then(n=>toast(n?`${n} pengumuman ditandai dibaca`:"Tidak ada pengumuman baru")));return}
  if(a==="ann-dismiss-all"){
    if(!confirm("Hapus semua pengumuman dari kotak masuk? Riwayat tetap tersimpan."))return;
    annRun(sdk=>sdk.dismissAll().then(n=>toast(n?`${n} pengumuman dihapus dari kotak masuk`:"Kotak masuk sudah kosong")));return;
  }
  if(a==="auth-login"){loginPassword();return}
  if(a==="auth-reset"){resetFromModal();return}
  if(a==="auth-logout"){logoutAuth();closeModal();return}
  if(a==="auth-setpass"){setPassword();return}
  if(a==="profile-save"){saveProfile();return}
  if(a==="auth-reset-self"){resetOwnPassword();return}
  if(a==="edit-cheat"){openCheatEditor(el.dataset.id);return}
  if(a==="new-cheat"){openCheatEditor(null);return}
  if(a==="new-path"){openPathEditor(null);return}
  if(a==="edit-path"){openPathEditor(el.dataset.pid);return}
  if(a==="save-path"){savePathEditor();return}
  if(a==="delete-path"){deletePath(el.dataset.pid);return}
  if(a==="new-term"){openTermEditor(-1);return}
  if(a==="edit-term"){openTermEditor(Number(el.dataset.gi));return}
  if(a==="save-term"){saveTermEditor();return}
  if(a==="delete-term"){deleteTerm();return}
  if(a==="delete-cheat"){deleteCheat(el.dataset.id);return}
  if(a==="save-cheat"){saveCheatEditor();return}
  if(a==="toggle-done"){state.progress[sid]=!state.progress[sid];setStore(PROG_KEY,state.progress);route();return}
  if(a==="finish"){state.progress[sid]=true;setStore(PROG_KEY,state.progress);go(el.dataset.href);return}
  if(a==="resume"){const id=el.dataset.target;state.resume=null;el.remove();scrollToId(id);return}
  if(a==="edit-mode"){state.editMode=!state.editMode;setStore(EDIT_KEY,state.editMode);el.setAttribute("aria-pressed",state.editMode);applyEditMode();return}
  if(a==="edit-session"){openSessionForm(sid);return}
  if(a==="new-session"){openSessionForm(null);return}
  if(a==="add-topic"){openTopicForm(sid,null,null);return}
  if(a==="edit-topic"){openTopicForm(sid,el.dataset.tid,null);return}
  if(a==="add-subtopic"){openTopicForm(sid,null,el.dataset.tid);return}
  if(a==="edit-subtopic"){openTopicForm(sid,el.dataset.tid,el.dataset.parent);return}
  if(a==="del-subtopic"){if(confirm("Hapus subtopik ini?")){const s=sessionById(sid);s.topics.forEach(t=>t.children=t.children.filter(c=>c.id!==el.dataset.tid));s.updatedAt=new Date().toISOString();s.updatedBy=authDisplay();commit();route()}return}
  if(a==="move-topic"){moveTopic(sid,el.dataset.tid,Number(el.dataset.dir));return}
  if(a==="dl-session"||a==="dl-all"){
    const fmt=el.dataset.fmt==="txt"?"txt":"md",menu=el.closest("details");if(menu)menu.open=false;
    if(a==="dl-all"){downloadText(`jetro-knowledge-hub-semua-sesi-${ymd(new Date())}.${fmt}`,allSessionsExport(fmt),fmt);toast("Semua sesi diunduh");return}
    const s=sessionById(sid);if(!s)return;
    downloadText(sessionFileName(s,fmt),sessionExport(s,fmt),fmt);toast("Sesi diunduh");return}
  if(a==="export"){exportData();return}
  if(a==="backup"){exportData(true);return}
  if(a==="import"){pickImport();return}
  if(a==="sb-save"){const url=$("#sbUrl")?.value.trim(),key=$("#sbKey")?.value.trim();if(!url||!key){toast("Isi URL dan key");return}state.remote.cfg={url,key};setStore("jmhub.remote",state.remote.cfg);startRemote();sbPull(true);return}
  if(a==="sb-login"){sbLogin();return}
  if(a==="sb-pull"){sbPull(true);return}
  if(a==="sb-push"){sbPush(false);return}
  if(a==="sb-logout"){sbLogout();return}
  if(a==="analytics-refresh"){loadAnalytics();return}
  if(a==="quiz-mode"){const box=$("#quizStart");if(box)box.dataset.mode=el.value;return}
  if(a==="cert-load"){
    const jet=$("#certJet")?.value.trim().toUpperCase()||"",password=$("#certPassword")?.value||"";
    if(!/^[a-z0-9-]{3,32}$/i.test(jet)){toast("Masukkan nomor JET yang valid");return}
    if(password.length<10||password.length>72){toast("Password riwayat harus 10–72 karakter");return}
    const saved=getStore("jmhub.cert.identity",{});
    const identity={
      fullName:$("#certName")?.value.trim()||saved.fullName||"",
      employeeNumber:$("#certNK")?.value.trim()||saved.employeeNumber||"",
      bidang:$("#certBidang")?.value.trim()||saved.bidang||"",
    };
    setStore("jmhub.cert.identity",identity);
    loadCertificates(jet,password,identity);return;
  }
  if(a==="cert-issue"){issueCertificateFromList(el.dataset.sid||null);return}
  if(a==="open-cert"){
    const code=certCode(el.dataset.code),row=state.certList&&state.certList.rows&&state.certList.rows.find(r=>r.verify_code===code);
    if(row)state.certLookup=row;
    go("#/certificate/"+encodeURIComponent(code));return;
  }
  if(a==="cert-print"){printCertificate();return}
  if(a==="verify-open"){
    const code=$("#verifyCode")?.value.trim()||"";
    if(!code){toast("Masukkan kode sertifikat");return}
    go("#/verify/"+encodeURIComponent(code));return;
  }
  if(a==="quiz-start"){
    const mode=quizMode($('input[name="quiz-mode"]:checked')?.value);
    const sessionId=$('input[name="quiz-session"]:checked')?.value||"";
    const jetNumber=$("#quizJetNumber")?.value.trim()||"",password=$("#quizPassword")?.value||"";
    let identity=null;
    if(mode==="ujian"){
      if(!/^[a-z0-9-]{3,32}$/i.test(jetNumber)){toast("Masukkan nomor JET (3–32 karakter: huruf, angka, atau tanda hubung)");return}
      if(password.length<10||password.length>72){toast("Password riwayat harus 10–72 karakter");return}
      const fullName=$("#quizFullName")?.value.trim()||"",employeeNumber=$("#quizEmployeeNumber")?.value.trim()||"",bidang=$("#quizBidang")?.value.trim()||"";
      if(fullName.length<2){toast("Isi nama lengkap untuk sertifikat");return}
      if(employeeNumber.length<2){toast("Isi NK (Nomor Karyawan)");return}
      if(bidang.length<2){toast("Isi Bidang");return}
      identity={fullName,employeeNumber,bidang};
      setStore("jmhub.cert.identity",identity);
    }
    if(!sbBase()||!state.remote.cfg.key){toast("Konfigurasikan Supabase terlebih dahulu");return}
    startQuiz(sessionId,mode,mode==="ujian"?jetNumber.toUpperCase():"",mode==="ujian"?password:"",identity);
    openQuizRun(sessionId,mode);return;
  }
  if(a==="quiz-practice"){startQuiz(sid||"","latihan");openQuizRun(sid||"","latihan");return}
  if(a==="quiz-back"){if(state.quiz)state.quiz.password="";state.quiz=null;go("#/quiz");return}
  if(a==="quiz-retry"){
    if(!state.quiz)return;
    state.quiz.loading=true;state.quiz.error="";state.quiz.token=uid("quiz");
    loadQuizQuestions(state.quiz.sessionId,state.quiz.token);route();
    return;
  }
  if(a==="quiz-answer"){
    const quiz=state.quiz;
    if(!quiz||quiz.checked[el.dataset.qid]||quiz.checking||quiz.submitting)return;
    quiz.answers[el.dataset.qid]=el.value;
    route();$('input[name="quiz-answer"]:checked')?.focus({preventScroll:true});return;
  }
  if(a==="quiz-prev"||a==="quiz-next"){if(state.quiz)showQuizQuestion(state.quiz.index+(a==="quiz-next"?1:-1));return}
  if(a==="quiz-jump"){showQuizQuestion(Number(el.dataset.i));return}
  if(a==="quiz-check"){checkQuizAnswer();return}
  if(a==="quiz-finish"){if(state.quiz&&state.quiz.mode==="latihan"){state.quiz.finished=true;route();window.scrollTo({top:0})}return}
  if(a==="quiz-submit"){submitQuiz();return}
  if(a==="quiz-records-load"){
    const jetNumber=$("#quizRecordJet")?.value.trim()||"",password=$("#quizRecordPassword")?.value||"";
    if(!/^[a-z0-9-]{3,32}$/i.test(jetNumber)){toast("Masukkan nomor JET yang valid");return}
    if(password.length<10||password.length>72){toast("Masukkan password riwayat (10–72 karakter)");return}
    loadQuizRecords(jetNumber.toUpperCase(),password);return;
  }
  if(a==="quiz-editor-filter"){
    if(!state.quizEditor)return;
    const sessionId=$("#quizEditorSession")?.value||"";
    state.quizEditor.sessionId=sessionId;state.quizEditor.loading=true;state.quizEditor.error="";state.quizEditor.token=uid("quiz-editor");
    loadQuizEditorQuestions(sessionId,state.quizEditor.token);route();return;
  }
  if(a==="quiz-question-new"){openQuizQuestionEditor(null);return}
  if(a==="quiz-question-edit"){openQuizQuestionEditor(el.dataset.id);return}
  if(a==="quiz-question-save"){saveQuizQuestion(el.dataset.id);return}
  if(a==="quiz-question-delete"){deleteQuizQuestion(el.dataset.id);return}
  if(a==="print"){window.print();return}
  if(a==="reset"){resetData();return}
  if(a==="map-zoom"){zoomMap(state.map.zoom*(Number(el.dataset.dir)>0?1.15:0.87),$("#mapCanvas").clientWidth/2,$("#mapCanvas").clientHeight/2);return}
  if(a==="map-fit"){fitMap();return}
  if(a==="map-expand"){state.map.expanded.root=true;sessions().forEach(s=>{state.map.expanded["s-"+s.id]=true;state.map.expanded["day-"+s.day]=true});afterMap(true);return}
  if(a==="map-collapse"){state.map.expanded={};afterMap(true);return}
}
function moveTopic(sid,tid,dir){
  const s=sessionById(sid);const i=s.topics.findIndex(t=>t.id===tid);const j=i+dir;if(j<0||j>=s.topics.length)return;
  [s.topics[i],s.topics[j]]=[s.topics[j],s.topics[i]];s.updatedAt=new Date().toISOString();s.updatedBy=authDisplay();commit();route();
}

/* ---------- modal ---------- */
function openModal(html,ctx){
  closeModal();
  const back=document.createElement("div");back.id="modalBack";back.className="modal-back";back.innerHTML=`<div class="modal ${ctx&&ctx.small?"sm":""}" role="dialog" aria-modal="true"><div class="modal-head"><h3>${esc(ctx&&ctx.title||"")}</h3><button class="x" data-close aria-label="Tutup">×</button></div><div class="modal-body">${html}</div><div class="modal-foot">${ctx&&ctx.foot||""}</div></div>`;
  document.body.appendChild(back);state.modal=ctx;
  const first=back.querySelector("input,textarea,select");if(first)setTimeout(()=>first.focus(),30);
}
function closeModal(){const m=$("#modalBack");if(m)m.remove();state.modal=null;state.draft=null}
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"){closeModal();setSidebar(false);document.querySelectorAll("details.dl-menu[open]").forEach(d=>d.open=false);if(e.target.classList?.contains("term"))e.target.blur()}
  if(e.key==="/"&&!e.target.matches("input,textarea,select")){e.preventDefault();$("#globalSearch")?.focus()}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();saveNow();toast("Data disimpan")}
});

document.addEventListener("keydown",e=>{
  if(e.ctrlKey||e.metaKey||e.altKey||e.repeat||state.modal||!state.quiz||!$(".quiz-runner"))return;
  if(e.target.matches?.('input:not([type="radio"]),textarea,select,button,a,summary'))return;
  const el=/^[1-4]$/.test(e.key)?$$('.quiz-runner input[name="quiz-answer"]')[Number(e.key)-1]:e.key==="Enter"?$(".quiz-runner [data-quiz-primary]"):null;
  if(el&&!el.disabled){e.preventDefault();el.click()}
});

/* ---------- session editor ---------- */
function openSessionForm(sid){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  const s=sid?sessionById(sid):null;
  const v=(k,d="")=>esc(s?(s[k]??d):d);
  const html=`<div class="form-grid">
    <div class="field"><label>Judul sesi</label><input id="fTitle" value="${v("title")}" placeholder="Sesi X Day Y - ..."></div>
    <div class="field"><label>Kategori</label><input id="fCat" list="catList" value="${v("category")}"><datalist id="catList">${categories().map(c=>`<option>${esc(c)}</option>`).join("")}</datalist></div>
    <div class="field"><label>Day</label><input id="fDay" type="number" min="1" max="9" value="${esc(s?s.day:5)}"></div>
    <div class="field"><label>Nomor sesi</label><input id="fNum" type="number" min="1" max="20" value="${esc(s&&s.number?s.number:"")}" placeholder="kosongkan bila tidak ada"></div>
    <div class="field"><label>Narasumber</label><input id="fSpeaker" value="${v("speaker")}"></div>
    <div class="field"><label>Jabatan / peran</label><input id="fRole" value="${v("role")}"></div>
    <div class="field"><label>Tanggal</label><input id="fDate" value="${v("date")}" placeholder="contoh: 7 Desember 2026"></div>
    <div class="field"><label>File sumber</label><input id="fSource" value="${v("sourceFile")}"></div>
  </div>
  <div class="field"><label>Ringkasan</label><textarea id="fOverview" style="min-height:90px">${v("overview")}</textarea></div>
  <div class="form-grid"><div class="field"><label>Tujuan pembelajaran (satu per baris)</label><textarea id="fObj">${esc((s&&s.objectives||[]).join("\n"))}</textarea></div>
  <div class="field"><label>Key takeaways (satu per baris)</label><textarea id="fTake">${esc((s?takeawaysOf(s):[]).join("\n"))}</textarea></div></div>
  <div class="field"><label>ID sesi terkait (pisahkan koma)</label><input id="fRelated" value="${esc((s&&s.related||[]).join(", "))}" placeholder="d2-1, d3-2"></div>
  ${s?`<div class="banner"><span>⚠️</span><span>Menghapus sesi juga menghapus seluruh topik di dalamnya. Tindakan ini tidak bisa dibatalkan.</span></div>`:""}`;
  const foot=`${s?`<button class="btn danger" data-act="delete-session" data-sid="${esc(s.id)}">Hapus sesi</button>`:""}<span style="flex:1"></span><button class="btn" data-close>Batal</button><button class="btn primary" data-act="save-session" data-sid="${esc(sid||"")}">Simpan</button>`;
  openModal(html,{title:s?"Edit sesi":"Sesi baru",foot});
}
function saveSessionForm(sid){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  const s=sid?sessionById(sid):null;
  const val=id=>$("#"+id)?.value.trim()||"";
  const day=Number(val("fDay"))||1,num=val("fNum")?Number(val("fNum")):null;
  if(!val("fTitle")){toast("Judul wajib diisi");return}
  const obj=val("fObj").split("\n").map(x=>x.trim()).filter(Boolean);
  const take=val("fTake").split("\n").map(x=>x.trim()).filter(Boolean);
  const rel=val("fRelated").split(",").map(x=>x.trim()).filter(Boolean);
  if(!s){
    const id=uid("d"+day+"-"+(num||"x")).replace(/[^a-z0-9-]/gi,"");
    state.data.sessions.push({id,day,number:num,title:val("fTitle"),speaker:val("fSpeaker"),role:val("fRole"),date:val("fDate")||null,category:val("fCat")||"Lainnya",sourceFile:val("fSource")||"input manual",sourceLabel:val("fSource")||"input manual",overview:val("fOverview"),metaLines:[],objectives:obj,keyTakeaways:take,related:rel,topics:[],updatedAt:new Date().toISOString(),updatedBy:authDisplay()});
  }else{
    Object.assign(s,{day,number:num,title:val("fTitle"),speaker:val("fSpeaker"),role:val("fRole"),date:val("fDate")||null,category:val("fCat")||"Lainnya",sourceFile:val("fSource")||s.sourceFile,overview:val("fOverview"),objectives:obj,keyTakeaways:take,related:rel,updatedAt:new Date().toISOString(),updatedBy:authDisplay()});
    delete s.takeaways;
  }
  state.data.categories=[...new Set(sessions().map(x=>x.category))].sort();
  commit();closeModal();route();toast("Sesi disimpan");
}
function deleteSession(sid){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  if(!confirm("Hapus sesi ini beserta semua topiknya? Tindakan ini tidak bisa dibatalkan."))return;
  state.data.sessions=state.data.sessions.filter(s=>s.id!==sid);commit();closeModal();go("#/sessions");toast("Sesi dihapus");
}
document.addEventListener("click",e=>{if(e.target.closest('[data-act="save-session"]'))saveSessionForm(e.target.closest('[data-act="save-session"]').dataset.sid);
  if(e.target.closest('[data-act="delete-session"]'))deleteSession(e.target.closest('[data-act="delete-session"]').dataset.sid)});

/* ---------- topic / block editor ---------- */
function openTopicForm(sid,tid,parentTid){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  const s=sessionById(sid);if(!s)return;
  let t=null;let parent=null;
  if(tid){if(parentTid){parent=s.topics.find(x=>x.id===parentTid);t=parent?.children.find(c=>c.id===tid)}else t=s.topics.find(x=>x.id===tid)}
  if(parentTid&&!parent)return;
  const draft={sid,tid:tid||null,parentTid:parentTid||null,topic:t?clone(t):{id:uid("t"),title:"",blocks:[{type:"p",text:""}],children:[]}};
  const d=draft.topic;
  const html=`<div class="field"><label>Judul ${parentTid?"subtopik":"topik"}</label><input id="tTitle" value="${esc(d.title)}" placeholder="Judul topik"></div>
  <div class="hint">Susun konten sebagai blok. Gunakan tabel untuk data tabular, struktur organisasi untuk hierarki, dan alur untuk proses.</div>
  <div id="blockList"></div>
  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
    <button class="btn sm" data-bact="add" data-btype="p">+ Paragraf</button>
    <button class="btn sm" data-bact="add" data-btype="ul">+ Daftar</button>
    <button class="btn sm" data-bact="add" data-btype="table">+ Tabel</button>
    <button class="btn sm" data-bact="add" data-btype="org">+ Struktur</button>
    <button class="btn sm" data-bact="add" data-btype="flow">+ Alur</button>
    <button class="btn sm" data-bact="add" data-btype="code">+ Kode</button>
    <button class="btn sm" data-bact="add" data-btype="quote">+ Kutipan</button>
  </div>`;
  const foot=`${t?`<button class="btn danger" data-act="delete-topic" data-sid="${esc(sid)}" data-tid="${esc(tid)}" data-parent="${esc(parentTid||"")}">Hapus</button>`:""}<span style="flex:1"></span><button class="btn" data-close>Batal</button><button class="btn primary" data-act="save-topic">Simpan</button>`;
  openModal(html,{title:t?"Edit "+(parentTid?"subtopik":"topik"):"Tambah "+(parentTid?"subtopik":"topik"),foot});
  state.draft=draft;
  renderBlockList();
}
function defaultBlock(type){
  if(type==="p")return{type:"p",text:""};
  if(type==="ul"||type==="ol")return{type,items:[""]};
  if(type==="flow")return{type,steps:[""]};
  if(type==="code")return{type,lang:"excel",text:""};
  if(type==="table")return{type,headers:["Kolom 1","Kolom 2"],rows:[["",""]]};
  if(type==="org")return{type,label:"Struktur",nodes:[{id:"n0",parent:null,label:"Puncak",sub:""}]};
  return{type,text:""};
}
function renderBlockList(){
  const d=state.draft.topic,wrap=$("#blockList");if(!wrap)return;
  wrap.innerHTML=d.blocks.map((b,i)=>blockCard(b,i)).join("")||`<div class="empty"><b>Belum ada blok</b><div>Tambahkan paragraf atau tabel.</div></div>`;
}
function blockCard(b,i){
  let body="";
  if(b.type==="p"||b.type==="quote"||b.type==="callout")body=`<textarea data-bi="${i}" data-bf="text" placeholder="Tulis teks…">${esc(b.text||"")}</textarea>`;
  else if(b.type==="ul"||b.type==="ol")body=`<textarea data-bi="${i}" data-bf="itemsText" placeholder="Satu item per baris">${esc((b.items||[]).join("\n"))}</textarea>`;
  else if(b.type==="flow")body=`${(b.steps||[]).map((x,si)=>`<div style="display:flex;gap:6px;margin-bottom:5px"><span class="chip">${si+1}</span><input data-bi="${i}" data-si="${si}" value="${esc(x)}" style="flex:1;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--text)"><button class="mini-btn" data-bact="del-step" data-bi="${i}" data-si="${si}">×</button></div>`).join("")}<button class="mini-btn" data-bact="add-step" data-bi="${i}">+ Langkah</button>`;
  else if(b.type==="code")body=`<div style="display:flex;gap:6px;align-items:center;margin-bottom:6px"><input data-bi="${i}" data-bf="lang" value="${esc(b.lang||"excel")}" placeholder="excel" style="width:120px;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--text)"><span class="small muted">label bahasa / jenis</span></div><textarea class="code-input" data-bi="${i}" data-bf="text" rows="5" spellcheck="false" placeholder="=VLOOKUP(A2,$D$2:$F$100,3,FALSE)">${esc(b.text||"")}</textarea>`;
  else if(b.type==="table"){
    const hs=b.headers||[],rs=b.rows||[];
    body=`<table class="table-editor"><thead><tr>${hs.map((h,ci)=>`<th><input data-bi="${i}" data-h="${ci}" value="${esc(h)}"></th>`).join("")}</tr></thead><tbody>${rs.map((r,ri)=>`<tr>${r.map((c,ci)=>`<td><input data-bi="${i}" data-r="${ri}" data-c="${ci}" value="${esc(c)}"></td>`).join("")}</tr>`).join("")}</tbody></table>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"><button class="mini-btn" data-bact="add-row" data-bi="${i}">+ Baris</button><button class="mini-btn" data-bact="add-col" data-bi="${i}">+ Kolom</button><button class="mini-btn danger" data-bact="del-row" data-bi="${i}">− Baris</button><button class="mini-btn danger" data-bact="del-col" data-bi="${i}">− Kolom</button></div>`;
  }else if(b.type==="org"){
    const nodes=b.nodes||[];
    body=`<div class="field" style="margin-bottom:6px"><label>Label struktur</label><input data-bi="${i}" data-bf="label" value="${esc(b.label||"")}"></div>
    <div class="hint">Atur induk (parent) untuk membentuk hierarki. Satu node tanpa induk menjadi akar.</div>
    ${nodes.map((n,ni)=>`<div class="org-editor-row"><input data-bi="${i}" data-n="${ni}" data-nf="label" value="${esc(n.label)}" placeholder="Nama"><input data-bi="${i}" data-n="${ni}" data-nf="sub" value="${esc(n.sub||"")}" placeholder="Jabatan/keterangan"><select data-bi="${i}" data-n="${ni}" data-np="1">${`<option value="">— akar —</option>`+nodes.filter(x=>x.id!==n.id).map(x=>`<option value="${esc(x.id)}" ${n.parent===x.id?"selected":""}>${esc(x.label)}</option>`).join("")}</select><button class="mini-btn danger" data-bact="del-node" data-bi="${i}" data-n="${ni}">×</button></div>`).join("")}
    <button class="mini-btn" data-bact="add-node" data-bi="${i}">+ Node</button>`;
  }
  return `<div class="block-card" data-block="${i}"><div class="block-card-head"><select data-btype="${i}">${[["p","Paragraf"],["ul","Daftar bullet"],["ol","Daftar nomor"],["table","Tabel"],["org","Struktur organisasi"],["flow","Alur proses"],["code","Kode / formula"],["quote","Kutipan"],["callout","Catatan"]].map(([v,l])=>`<option value="${v}" ${b.type===v?"selected":""}>${l}</option>`).join("")}</select><span class="spacer"></span><button class="mini-btn" data-bact="up" data-bi="${i}">↑</button><button class="mini-btn" data-bact="down" data-bi="${i}">↓</button><button class="mini-btn danger" data-bact="del" data-bi="${i}">Hapus</button></div><div class="block-body">${body}</div></div>`;
}
function syncDraft(){
  const d=state.draft?.topic;if(!d)return;
  $$("#blockList input[data-bi],#blockList textarea[data-bi],#blockList select[data-bi]").forEach(el=>{
    const i=Number(el.dataset.bi),b=d.blocks[i];if(!b)return;
    if(el.dataset.bf){const f=el.dataset.bf;if(f==="itemsText")b.items=el.value.split("\n");else b[f]=el.value}
    else if(el.dataset.h!==undefined){b.headers[Number(el.dataset.h)]=el.value}
    else if(el.dataset.r!==undefined){b.rows[Number(el.dataset.r)][Number(el.dataset.c)]=el.value}
    else if(el.dataset.n!==undefined&&el.dataset.nf){b.nodes[Number(el.dataset.n)][el.dataset.nf]=el.value}
    else if(el.dataset.np!==undefined){b.nodes[Number(el.dataset.n)].parent=el.value||null}
    else if(el.dataset.si!==undefined){b.steps[Number(el.dataset.si)]=el.value}
  });
}
document.addEventListener("input",e=>{
  const el=e.target;if(!el.closest("#blockList")||!state.draft)return;
  const i=Number(el.dataset.bi),b=state.draft.topic.blocks[i];if(!b)return;
  if(el.dataset.bf){if(el.dataset.bf==="itemsText")b.items=el.value.split("\n");else b[el.dataset.bf]=el.value}
  else if(el.dataset.h!==undefined){b.headers[Number(el.dataset.h)]=el.value}
  else if(el.dataset.r!==undefined){b.rows[Number(el.dataset.r)][Number(el.dataset.c)]=el.value}
  else if(el.dataset.nf){b.nodes[Number(el.dataset.n)][el.dataset.nf]=el.value}
  else if(el.dataset.np!==undefined){b.nodes[Number(el.dataset.n)].parent=el.value||null}
  else if(el.dataset.si!==undefined){b.steps[Number(el.dataset.si)]=el.value}
});
document.addEventListener("change",e=>{
  const el=e.target;
  if(el.matches("[data-btype]")&&state.draft){syncDraft();const i=Number(el.dataset.btype);state.draft.topic.blocks[i]=defaultBlock(el.value);renderBlockList();return}
  if(el.matches("[data-bact]"))return;
});
document.addEventListener("click",e=>{
  const btn=e.target.closest("[data-bact]");if(!btn||!state.draft)return;
  e.preventDefault();syncDraft();const i=Number(btn.dataset.bi),d=state.draft.topic,act=btn.dataset.bact;
  if(act==="add"){d.blocks.push(defaultBlock(btn.dataset.btype||"p"));renderBlockList();return}
  if(act==="del"){d.blocks.splice(i,1);renderBlockList();return}
  if(act==="up"&&i>0){[d.blocks[i-1],d.blocks[i]]=[d.blocks[i],d.blocks[i-1]];renderBlockList();return}
  if(act==="down"&&i<d.blocks.length-1){[d.blocks[i+1],d.blocks[i]]=[d.blocks[i],d.blocks[i+1]];renderBlockList();return}
  const b=d.blocks[i];if(!b)return;
  if(act==="add-step"){b.steps.push("");renderBlockList();return}
  if(act==="del-step"){b.steps.splice(Number(btn.dataset.si),1);renderBlockList();return}
  if(act==="add-row"){b.rows.push(b.headers.map(()=>""));renderBlockList();return}
  if(act==="add-col"){b.headers.push("Kolom");b.rows.forEach(r=>r.push(""));renderBlockList();return}
  if(act==="del-row"){b.rows.pop();renderBlockList();return}
  if(act==="del-col"){b.headers.pop();b.rows.forEach(r=>r.pop());renderBlockList();return}
  if(act==="add-node"){b.nodes.push({id:"n"+Date.now().toString(36),parent:(b.nodes[0]||{}).id||null,label:"Node baru",sub:""});renderBlockList();return}
  if(act==="del-node"){const n=b.nodes[Number(btn.dataset.n)];b.nodes=b.nodes.filter(x=>x.id!==n.id);b.nodes.forEach(x=>{if(x.parent===n.id)x.parent=null});renderBlockList();return}
});
document.addEventListener("click",e=>{
  const btn=e.target.closest('[data-act="save-topic"]');if(btn){saveTopicForm();return}
  const del=e.target.closest('[data-act="delete-topic"]');if(del){deleteTopic(del.dataset.sid,del.dataset.tid,del.dataset.parent);return}
});
function saveTopicForm(){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  syncDraft();const d=state.draft?.topic;if(!d)return;
  if(!$("#tTitle")?.value.trim()){toast("Judul topik wajib diisi");return}
  d.title=$("#tTitle").value.trim();d.content=blocksToText(d.blocks);d.blocks=d.blocks.filter(b=>blocksToText([b]).trim()||b.type==="table"||b.type==="org");
  const s=sessionById(state.draft.sid);
  if(state.draft.parentTid){
    const p=s.topics.find(t=>t.id===state.draft.parentTid);
    if(state.draft.tid){const idx=p.children.findIndex(c=>c.id===state.draft.tid);p.children[idx]=d}
    else p.children.push(d);
  }else{
    if(state.draft.tid){const idx=s.topics.findIndex(t=>t.id===state.draft.tid);s.topics[idx]=d}
    else s.topics.push(d);
  }
  s.updatedAt=new Date().toISOString();s.updatedBy=authDisplay();commit();closeModal();route();toast("Topik disimpan");
}
function deleteTopic(sid,tid,parent){
  if(!canEdit()){toast("Akun ini hanya bisa membaca");return}
  if(!confirm("Hapus topik ini?"))return;
  const s=sessionById(sid);
  if(parent){const p=s.topics.find(t=>t.id===parent);p.children=p.children.filter(c=>c.id!==tid)}
  else s.topics=s.topics.filter(t=>t.id!==tid);
  s.updatedAt=new Date().toISOString();s.updatedBy=authDisplay();commit();closeModal();route();toast("Topik dihapus");
}

/* ---------- Supabase Auth + remembered device ---------- */
function authEmail(){return state.auth?.email||""}
function authRole(){return state.auth?.role||""}
function authName(){return state.auth?.name||state.auth?.nickname||authEmail().split("@")[0]||"Akun"}
function authDisplay(){const n=authName(),k=state.auth?.nickname||"";return k&&k!==n?`${n} (${k})`:n}
const AUTH_TTL=30*24*60*60*1000;
function authSave(j,email,uid,fresh){
  const prev=state.auth||{};
  state.auth={access_token:j.access_token,refresh_token:j.refresh_token||prev.refresh_token||"",expires_at:Date.now()+((j.expires_in||3600)*1000),started_at:(fresh||!prev.started_at)?Date.now():prev.started_at,email:email||j.user?.email||prev.email||"",uid:uid||j.user?.id||prev.uid||"",role:prev.role||"",status:prev.status||"",active:prev.active!==false};
  setStore("jmhub.auth",state.auth);
  state.remote.token=state.auth.access_token;
}
function sessionExpired(){return !!(state.auth?.started_at&&(Date.now()-state.auth.started_at)>AUTH_TTL)}
async function authRefreshIfNeeded(){
  if(!state.auth?.refresh_token)return;
  if(state.auth.expires_at&&state.auth.expires_at>Date.now()+60000)return;
  const cfg=state.remote.cfg||{};
  if(!cfg.url||!cfg.key)return;
  try{
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/token?grant_type=refresh_token",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({refresh_token:state.auth.refresh_token})});
    const j=await r.json();if(!r.ok)throw new Error(j.error_description||j.msg||"refresh failed");
    authSave(j,state.auth.email,state.auth.uid);
  }catch(e){/* keep session; reads still work */}
}
async function loadProfile(){
  if(!state.auth)return;
  const cfg=state.remote.cfg||{};
  try{
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/rest/v1/profiles?id=eq."+encodeURIComponent(state.auth.uid)+"&select=email,role,display_name,nickname,bidang,status,active",{headers:{apikey:cfg.key,Authorization:"Bearer "+state.auth.access_token}});
    if(r.ok){const rows=await r.json();if(rows[0]){state.auth.role=rows[0].role;state.auth.email=rows[0].email||state.auth.email;state.auth.name=rows[0].display_name||"";state.auth.nickname=rows[0].nickname||"";state.auth.bidang=rows[0].bidang||"";state.auth.status=rows[0].status||"";state.auth.active=rows[0].active!==false;setStore("jmhub.auth",state.auth);updateRoleUI()}}
  }catch(e){}
}
async function registerDevice(){
  if(!state.auth)return;
  const cfg=state.remote.cfg||{};
  if(!cfg.url||!cfg.key)return;
  let id=null;try{id=localStorage.getItem("jmhub.device")}catch(e){}
  if(!id){id="dev-"+uid("d");try{localStorage.setItem("jmhub.device",id)}catch(e){}}
  const ip=await publicIP();
  try{
    await fetch(cfg.url.replace(/\/+$/,"")+"/rest/v1/devices?on_conflict=id",{method:"POST",headers:{apikey:cfg.key,Authorization:"Bearer "+state.auth.access_token,"Content-Type":"application/json",Prefer:"resolution=merge-duplicates,return=minimal"},body:JSON.stringify({id,user_id:state.auth.uid,ip,ua:navigator.userAgent,label:deviceLabel(navigator.userAgent),last_seen:new Date().toISOString()})});
  }catch(e){}
}
function updateAuthUI(){
  const btn=$("#authBtn");if(btn){btn.textContent=state.auth?authName():"Masuk";btn.title=state.auth?`${authDisplay()} · ${authEmail()} · ${authRole()||"user"}`:"Masuk dengan email"}
  const out=$("#logoutBtn");if(out)out.hidden=!state.auth;
  updateSyncPill();
}
function updateRoleUI(){
  const admin=isAdmin(),editor=canEdit();
  const qe=$('#nav button[data-nav="quiz-editor"]');if(qe)qe.hidden=!editor;
  const users=$('#nav button[data-nav="users"]');if(users)users.hidden=!admin;
  const dataBtn=$('#nav button[data-nav="data"]');if(dataBtn)dataBtn.hidden=!admin;
  const annBtn=$('#nav button[data-nav="announcements"]');if(annBtn)annBtn.hidden=!hubOK();
  updateAnnouncementNav();
  const lockBtn=$("#lockBtn");if(lockBtn){lockBtn.title="Kunci aplikasi";lockBtn.setAttribute("aria-label","Kunci aplikasi")}
  const out=$("#logoutBtn");if(out)out.hidden=!state.auth;
  applyEditMode();
}
async function loadFlags(){
  try{const f=await hubRpc("get_app_flags",{});state.flags=f||{}}
  catch(e){state.flags={}}
  updateAppPickerFlags();
}
function appFlag(key){
  const defaults={
    knowledge_hub:{enabled:true,wip:false,roles:["owner","admin","maintainer","viewer"]},
    jetro_hub:{enabled:true,wip:true,roles:["owner","admin"]},
    jetro_runner:{enabled:true,wip:false,roles:["owner","admin","maintainer","viewer"]},
    whistle_app:{enabled:true,wip:false,roles:["owner","admin","maintainer","viewer"]},
    time_capsule:{enabled:true,wip:false,roles:["owner","admin","maintainer","viewer"]},
    jetro_rpg:{enabled:true,wip:false,roles:["owner","admin","maintainer","viewer"]},
    admin_app:{enabled:true,wip:false,roles:["owner","admin"]}
  };
  return {...(defaults[key]||{enabled:true,wip:false,roles:["owner","admin","maintainer","viewer"]}),...(state.flags&&state.flags[key]||{})};
}
function appAllowed(key){
  const c=appFlag(key),role=authRole();
  if(c.enabled===false)return false;
  if(role==="owner")return true;
  return Array.isArray(c.roles)&&c.roles.includes(role);
}
const APP_CATALOG=[
  {key:"knowledge_hub",name:"Jetro Knowledge Hub",desc:"Materi, quiz, sertifikat",category:"Belajar",icon:"JK",tone:"",href:"index.html",keywords:"learning materi quiz sertifikat knowledge"},
  {key:"jetro_hub",name:"Jetro Hub",desc:"Angkatan, struktur, agenda, games",category:"Komunitas",icon:"JH",tone:"jh",href:"jh.html",keywords:"angkatan struktur divisi leaders agenda games bingo"},
  {key:"time_capsule",name:"Jetro Time Capsule",desc:"Arsip kenangan, surat, dan foto angkatan",category:"Komunitas",icon:"TC",tone:"capsule",href:"capsule.html",keywords:"time capsule kenangan arsip surat foto memori batch kolaboratif event"},
  {key:"jetro_runner",name:"Jetro Runner",desc:"GPS lari, rute, event, komunitas",category:"Komunitas",icon:"RN",tone:"runner",href:"runner.html",keywords:"runner lari gps rute event tantangan feed"},
  {key:"jetro_rpg",name:"JETRO RPG",desc:"Roadster Chronicles ? dunia sosial pixel-art",category:"Komunitas",icon:"RP",tone:"rpg",href:"rpg.html",keywords:"rpg game pixel dunia sosial roadster jetro city plaza jasa marga avatar quest guild saham rupiah"},
  {key:"whistle_app",name:"Jetro Whistle",desc:"Pesan, moderasi, kampanye",category:"Komunitas",icon:"W",tone:"whistle",href:"whistle-app.html",keywords:"whistle pesan inbox moderasi kampanye anonym"},
  {key:"admin_app",name:"Jetro Admin",desc:"Akun, role, analitik, audit",category:"Admin",icon:"AD",tone:"admin",href:"admin.html",keywords:"admin akun role analitik audit pengguna flags",adminOnly:true}
];
let pickerQuery="";
let pickerCategory="Semua";
const RECENT_APPS_KEY="jmhub.recentApps";
function pickerApp(key){return APP_CATALOG.find(a=>a.key===key)||null}
function pickerRecentKeys(){
  try{
    const rows=JSON.parse(localStorage.getItem(RECENT_APPS_KEY)||"[]");
    return Array.isArray(rows)?rows.filter(k=>typeof k==="string"):[];
  }catch(e){return []}
}
function recordRecentApp(key){
  if(!key)return;
  try{
    const rows=[key,...pickerRecentKeys().filter(k=>k!==key)].slice(0,6);
    localStorage.setItem(RECENT_APPS_KEY,JSON.stringify(rows));
  }catch(e){}
}
function pickerAppVisible(app){
  if(!app)return false;
  if(app.adminOnly&&!isAdmin())return false;
  return appFlag(app.key).enabled!==false;
}
function appCardHtml(app){
  if(!pickerAppVisible(app))return "";
  const flag=appFlag(app.key),allowed=appAllowed(app.key),locked=!allowed;
  const badge=locked?"Terkunci":(flag.wip?"WIP":"Buka");
  const note=locked?(app.adminOnly?"Khusus owner/admin":"Belum dibuka untuk role kamu"):app.desc;
  const classic=`app-choice${locked?" disabled":""}`;
  const inner=`
    <span class="app-choice-icon ${app.tone}">${esc(app.icon)}</span>
    <span class="app-choice-copy"><b>${esc(app.name)}</b><span>${esc(note)}</span></span>
    <span class="app-choice-badge ${locked?"locked":"open"}">${esc(badge)}</span>
    <span class="app-choice-arrow" aria-hidden="true">›</span>`;
  if(app.key==="knowledge_hub"){
    return `<button class="${classic}" type="button" data-app-key="${esc(app.key)}" ${locked?"disabled":""} aria-disabled="${locked?"true":"false"}">${inner}</button>`;
  }
  if(!allowed){
    return `<button class="${classic}" type="button" data-app-key="${esc(app.key)}" disabled aria-disabled="true">${inner}</button>`;
  }
  return `<a class="${classic}" href="${esc(app.href)}" data-app-key="${esc(app.key)}" aria-disabled="false">${inner}</a>`;
}
function recentAppHtml(app){
  if(!pickerAppVisible(app)||!appAllowed(app.key))return "";
  const tag=app.key==="knowledge_hub"?"button":"a";
  const open=tag==="button"?"type=\"button\"":`href="${esc(app.href)}"`;
  const close=tag==="button"?"</button>":"</a>";
  return `<${tag} class="app-recent-item" ${open} data-app-key="${esc(app.key)}"><span class="app-recent-icon ${esc(app.tone)}">${esc(app.icon)}</span><span>${esc(app.name.replace("Jetro ",""))}</span></${tag}>`;
}
function updateAppPickerFlags(){
  const grid=$("#appChoiceGrid");
  if(!grid)return;
  const search=$("#appSearch");
  if(search&&search.value!==pickerQuery)search.value=pickerQuery;
  const clear=$("#appSearchClear");
  if(clear)clear.hidden=!pickerQuery;
  const cats=$("#appCats");
  if(cats){
    const categories=["Semua",...[...new Set(APP_CATALOG.filter(pickerAppVisible).map(a=>a.category))]];
    if(!categories.includes(pickerCategory))pickerCategory="Semua";
    cats.innerHTML=categories.map(cat=>`<button type="button" class="app-cat${pickerCategory===cat?" active":""}" data-app-cat="${esc(cat)}">${esc(cat)}</button>`).join("");
  }
  const q=pickerQuery.trim().toLowerCase();
  const visible=APP_CATALOG.filter(app=>{
    if(!pickerAppVisible(app))return false;
    if(pickerCategory!=="Semua"&&app.category!==pickerCategory)return false;
    if(!q)return true;
    return `${app.name} ${app.desc} ${app.category} ${app.keywords||""}`.toLowerCase().includes(q);
  });
  grid.innerHTML=visible.map(appCardHtml).join("");
  const empty=$("#appPickerEmpty");
  if(empty)empty.hidden=visible.length>0;
  const recent=$("#appRecent"),recentList=$("#appRecentList");
  if(recent&&recentList){
    const keys=pickerRecentKeys();
    const rows=!q&&pickerCategory==="Semua"?keys.map(pickerApp).filter(Boolean):[];
    recent.hidden=rows.length===0;
    recentList.innerHTML=rows.map(recentAppHtml).join("");
  }
}
function initAppPicker(){
  const grid=$("#appChoiceGrid");
  const recent=$("#appRecentList");
  const search=$("#appSearch");
  const clear=$("#appSearchClear");
  const cats=$("#appCats");
  const handlePickerClick=(event)=>{
    const item=event.target.closest("[data-app-key]");
    if(!item)return;
    const key=item.dataset.appKey;
    if(!key||!appAllowed(key))return;
    recordRecentApp(key);
    if(key==="knowledge_hub"){
      event.preventDefault();
      enterKnowledge();
    }
  };
  grid?.addEventListener("click",handlePickerClick);
  recent?.addEventListener("click",handlePickerClick);
  search?.addEventListener("input",()=>{pickerQuery=search.value||"";updateAppPickerFlags()});
  clear?.addEventListener("click",()=>{pickerQuery="";if(search)search.value="";updateAppPickerFlags();search?.focus()});
  cats?.addEventListener("click",(event)=>{
    const button=event.target.closest("[data-app-cat]");
    if(!button)return;
    pickerCategory=button.dataset.appCat||"Semua";
    updateAppPickerFlags();
  });
  updateAppPickerFlags();
}
function resetAppPickerFilters(){
  pickerQuery="";
  pickerCategory="Semua";
  const search=$("#appSearch");
  if(search)search.value="";
}
function openAuthModal(){
  openModal(`<div class="field"><label>Email</label><input id="authEmail" type="email" value="${esc(authEmail())}" placeholder="nama@email.com" autocomplete="username"></div>
  <div class="field"><label>Password</label><input id="authPass" type="password" placeholder="••••••••" autocomplete="current-password"></div>
  <div id="authStatus" class="small muted" style="min-height:18px"></div>
  <div class="hint">Gunakan akun yang sudah disetujui admin. Lupa password? Kirim email reset dari tombol di bawah.</div>`,
  {title:"Masuk ke Knowledge Hub",small:true,foot:`<button class="btn" data-act="auth-reset">Kirim reset password</button><button class="btn primary" data-act="auth-login">Login</button>`});
}
function openAccountModal(){
  openModal(`<div class="field"><label>Nama lengkap</label><input id="profName" type="text" maxlength="120" value="${esc(state.auth?.name||"")}" placeholder="Nama sesuai sertifikat" autocomplete="name"></div>
  <div class="field"><label>Nama panggilan</label><input id="profNick" type="text" maxlength="60" value="${esc(state.auth?.nickname||"")}" placeholder="Nama yang tampil di aplikasi" autocomplete="nickname"></div>
  <div class="field"><label>Bidang</label><input id="profBidang" type="text" maxlength="100" value="${esc(state.auth?.bidang||"")}" placeholder="Contoh: Bidang Operasi" autocomplete="organization-title"></div>
  <div class="list small" style="margin-top:10px"><div>Email: <b>${esc(authEmail())}</b></div><div>Peran: <b>${esc(userRoleLabel(authRole()))}</b></div><div>Perangkat: <b>${esc(deviceLabel(navigator.userAgent))}</b></div><div class="muted">Nama lengkap dan panggilan dipakai di sertifikat dan daftar pengguna.</div></div>
  <div class="field" style="margin-top:14px"><label>Ganti password</label><input id="newPass" type="password" placeholder="minimal 8 karakter" autocomplete="new-password"></div>
  <div id="newPassMsg" class="small muted"></div>`,
  {title:"Akun & profil",small:true,foot:`<button class="btn primary" data-act="profile-save">Simpan profil</button><button class="btn" data-act="auth-setpass">Simpan password</button><button class="btn" data-act="auth-reset-self">Reset via email</button><button class="btn danger" data-act="auth-logout">Keluar</button>`});
}
async function saveProfile(){
  const name=$("#profName")?.value.trim(),nick=$("#profNick")?.value.trim()||"",bidang=$("#profBidang")?.value.trim()||"";
  if(!name){toast("Nama lengkap wajib diisi");return}
  try{
    const r=await fetch(sbBase()+"/rest/v1/profiles?id=eq."+encodeURIComponent(state.auth.uid),{method:"PATCH",headers:{...sbHeaders(true),Prefer:"return=representation"},body:JSON.stringify({display_name:name,nickname:nick||null,bidang:bidang||null})});
    if(!r.ok)throw new Error((await r.text())||"Gagal menyimpan profil");
    const row=(await r.json())[0]||{};
    state.auth.name=row.display_name||name;state.auth.nickname=row.nickname||"";state.auth.bidang=row.bidang||"";
    setStore("jmhub.auth",state.auth);updateAuthUI();closeModal();toast("Profil disimpan");
  }catch(e){toast("Gagal menyimpan profil: "+e.message)}
}
async function resetOwnPassword(){
  const msg=$("#newPassMsg"),cfg=state.remote.cfg||{};
  try{
    if(msg)msg.textContent="Mengirim email reset…";
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/recover",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({email:authEmail(),options:{redirect_to:location.origin+location.pathname}})});
    if(!r.ok){const j=await r.json();throw new Error(j.msg||j.error_description||"Gagal mengirim.")}
    if(msg)msg.textContent="Email reset dikirim. Cek inbox.";
    toast("Email reset dikirim");
  }catch(e){if(msg)msg.textContent=e.message}
}
async function setPassword(){
  const pass=$("#newPass")?.value||"",msg=$("#newPassMsg");
  if(pass.length<8){if(msg)msg.textContent="Password minimal 8 karakter.";return}
  const cfg=state.remote.cfg||{};
  try{
    if(msg)msg.textContent="Menyimpan…";
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/user",{method:"PUT",headers:{apikey:cfg.key,Authorization:"Bearer "+state.auth.access_token,"Content-Type":"application/json"},body:JSON.stringify({password:pass})});
    if(!r.ok){const j=await r.json();throw new Error(j.msg||j.error_description||"Gagal menyimpan")}
    if(msg)msg.textContent="Password tersimpan. Login berikutnya bisa langsung pakai password.";
    toast("Password disimpan");
  }catch(e){if(msg)msg.textContent=e.message}
}
async function sendMagicLink(){
  const email=$("#authEmail")?.value.trim();if(!email){toast("Isi email dulu");return}
  const cfg=state.remote.cfg||{};const st=$("#authStatus");
  try{
    if(st)st.textContent="Mengirim link…";
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/otp",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({email,create_user:false,options:{email_redirect_to:location.origin+location.pathname}})});
    const j=await r.json();if(!r.ok)throw new Error(j.msg||j.error_description||"Gagal mengirim");
    if(st)st.textContent="Cek email untuk link login.";
  }catch(e){if(st)st.textContent=e.message}
}
async function resetFromModal(){
  const email=$("#authEmail")?.value.trim(),st=$("#authStatus");
  if(!email){if(st)st.textContent="Isi email dulu.";return}
  const cfg=state.remote.cfg||{};
  try{
    if(st)st.textContent="Mengirim email reset…";
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/recover",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({email,options:{redirect_to:location.origin+location.pathname}})});
    if(!r.ok){const j=await r.json();throw new Error(j.msg||j.error_description||"Gagal mengirim.")}
    if(st)st.textContent="Email reset dikirim. Cek inbox.";
  }catch(e){if(st)st.textContent=e.message}
}
async function loginPassword(){
  const email=$("#authEmail")?.value.trim(),pass=$("#authPass")?.value||"";
  const cfg=state.remote.cfg||{};const st=$("#authStatus");
  if(!email||!pass){if(st)st.textContent="Isi email dan password.";return}
  try{
    if(st)st.textContent="Login…";
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({email,password:pass})});
    const j=await r.json();if(!r.ok)throw new Error(j.error_description||j.msg||"Login gagal");
    authSave(j,email,j.user?.id,true);state.auth.status="";state.auth.role="";await loadProfile();await registerDevice();updateAuthUI();updateRoleUI();closeModal();
    if(!hubOK()){showPending(state.auth.status==="approved"?"disabled":(state.auth.status||"pending"));return}
    await loadFlags();if(appAllowed("knowledge_hub"))await sbPull(false);showAppPicker();toast("Login berhasil");
  }catch(e){if(st)st.textContent=e.message}
}
async function authInit(){
  const raw=location.hash.replace(/^#/,"");
  if(raw.includes("error=")){
    const p=new URLSearchParams(raw);
    state.authError=(p.get("error_description")||"Magic link tidak valid atau kedaluwarsa.").replace(/\+/g," ");
    history.replaceState(null,"",location.pathname+location.search);
  }
  if(raw.includes("type=recovery"))state.recovery=true;
  if(raw.includes("access_token=")){
    const p=new URLSearchParams(raw);
    const at=p.get("access_token"),rt=p.get("refresh_token");
    if(at){authSave({access_token:at,refresh_token:rt,expires_in:Number(p.get("expires_in")||3600)},p.get("email")||"",p.get("user_id")||"",true);state.justMagic=true;history.replaceState(null,"",location.pathname+location.search)}
  }
  if(state.auth&&!state.auth.started_at){state.auth.started_at=Date.now();setStore("jmhub.auth",state.auth)}
  if(state.auth&&sessionExpired()){state.auth=null;state.remote.token="";try{localStorage.removeItem("jmhub.auth")}catch(e){}}
  await authRefreshIfNeeded();
  if(state.auth){state.remote.token=state.auth.access_token;await loadProfile();await registerDevice();if(hubOK())await loadFlags();if(hubOK()&&!lockedSession()&&appAllowed("knowledge_hub"))await sbPull(false)}
  updateAuthUI();updateRoleUI();
}
function logoutAuth(){state.auth=null;state.remote.token="";state.remote.rev=null;state.remote.pending=false;state.data=clone(EMBEDDED);resetAnnouncements();state.appChosen=false;state.relock=false;try{localStorage.removeItem("jmhub.auth");localStorage.removeItem(DATA_KEY);sessionStorage.removeItem("jmhub.app");sessionStorage.removeItem("jmhub.locked")}catch(e){}showLockForm("");updateAuthUI();updateRoleUI();try{route()}catch(e){}toast("Sudah keluar")}
function requireAuth(){if(state.auth)return true;openAuthModal();toast("Login dulu untuk mengedit");return false}

function isLocalHostUrl(url){
  try{
    const base=(typeof location!=="undefined"&&location.origin&&location.origin!=="null")?location.origin:"http://127.0.0.1";
    const u=new URL(String(url||""),base);
    return (u.protocol==="http:"||u.protocol==="https:")&&["127.0.0.1","localhost","::1"].includes(u.hostname.toLowerCase());
  }catch(e){return false}
}
function appEnv(){
  const e=state.data?.meta?.env||(typeof window!=="undefined"&&window.__JM_ENV__?.env)||"";
  if(e==="local"||e==="production")return e;
  return isLocalHostUrl(state.remote?.cfg?.url||"")?"local":"production";
}
function validateRuntimeEnv(){
  const cfg=state.remote.cfg||{};
  if(!cfg.url||!cfg.key)return true;
  const env=appEnv();
  if(env==="local"){
    if(!isLocalHostUrl(cfg.url)||String(cfg.url).toLowerCase().includes("supabase.co")){
      throw new Error("Pelanggaran isolasi environment: mode LOCAL tidak boleh terhubung ke URL produksi ("+cfg.url+").");
    }
  }else{
    if(isLocalHostUrl(cfg.url)||String(cfg.key).toLowerCase().includes("local-dev")){
      throw new Error("Pelanggaran isolasi environment: mode PRODUCTION tidak boleh memakai konfigurasi local/mock.");
    }
  }
  return true;
}
function updateEnvBadge(){
  const b=$("#envBadge");if(!b)return;
  b.hidden=appEnv()!=="local";
}

/* ---------- Supabase shared sync (publishable key + authenticated editor) ---------- */
function sbBase(){validateRuntimeEnv();return (state.remote.cfg.url||"").replace(/\/+$/,"")}
function sbHeaders(auth){
  const h={"apikey":state.remote.cfg.key,"Content-Type":"application/json"};
  const token=state.remote.token||(state.auth&&state.auth.access_token)||"";
  h.Authorization="Bearer "+(token||state.remote.cfg.key);
  return h;
}
function sbStatus(txt,ok){state.remote.status=txt;const el=$("#sbStatus");if(el){el.textContent=txt;el.dataset.ok=ok?"1":"0"}updateSyncPill()}
async function sbPull(explicit){
  if(lockedSession()||!appAllowed("knowledge_hub"))return;
  if(!sbBase()||!state.remote.cfg.key){if(explicit)toast("Isi URL dan publishable key dulu");return}
  try{
    sbStatus("Menarik data…");
    const r=await fetch(sbBase()+"/rest/v1/hub_state?id=eq.main&select=data,updated_at",{headers:sbHeaders(true)});
    if(!r.ok)throw new Error(await r.text());
    const rows=await r.json();
    if(!rows.length){sbStatus("Terhubung · belum ada data remote",true);if(explicit)toast("Remote masih kosong");return}
    const row=rows[0];const err=validData(row.data);
    if(err){sbStatus("Data remote tidak valid",false);if(explicit)alert("Data remote tidak valid: "+err);return}
    if(!explicit&&state.dirty){sbStatus("Remote lebih baru, tapi ada perubahan lokal",false);return}
    if(!explicit&&state.data.sessions.length&&state.remote.rev&&new Date(row.updated_at)<=new Date(state.remote.rev)){sbStatus("Tersinkron",true);return}
    if(explicit&&!confirm("Tarik data remote dan ganti data di browser ini?"))return;
    state.remote.suspendPush=true;state.data=row.data;mergeOrgImages(state.data);state.remote.rev=row.updated_at;state.indexPath=null;initTerms();saveNow();state.remote.suspendPush=false;route();
    sbStatus("Tersinkron · "+new Date(row.updated_at).toLocaleTimeString("id-ID"),true);toast("Data remote diterapkan");
  }catch(e){sbStatus("Gagal menarik: "+e.message,false);if(explicit)alert(e.message)}
}
async function sbPush(silent){
  if(!appAllowed("knowledge_hub"))return false;
  if(!sbBase()||!state.remote.cfg.key){if(!silent)toast("Supabase belum dikonfigurasi");return false}
  try{
    sbStatus("Mengirim…");
    const body=[{id:"main",data:state.data,updated_at:new Date().toISOString()}];
    const r=await fetch(sbBase()+"/rest/v1/hub_state?on_conflict=id",{method:"POST",headers:{...sbHeaders(true),"Prefer":"resolution=merge-duplicates,return=minimal"},body:JSON.stringify(body)});
    if(!r.ok)throw new Error(await r.text());
    state.remote.rev=new Date().toISOString();
    sbStatus("Tersinkron · "+new Date().toLocaleTimeString("id-ID"),true);
    if(!silent)toast("Data terkirim ke Supabase");
    return true;
  }catch(e){sbStatus("Gagal mengirim: "+e.message,false);if(!silent)alert(e.message);return false}
}
async function sbLogin(){
  const url=$("#sbUrl")?.value.trim(),key=$("#sbKey")?.value.trim(),email=$("#sbEmail")?.value.trim(),pass=$("#sbPass")?.value||"";
  if(!url||!key||!email||!pass){toast("Lengkapi URL, key, email, dan password");return}
  state.remote.cfg={url,key};setStore("jmhub.remote",state.remote.cfg);
  try{
    sbStatus("Login…");
    const r=await fetch(url.replace(/\/+$/,"")+"/auth/v1/token?grant_type=password",{method:"POST",headers:{"apikey":key,"Content-Type":"application/json"},body:JSON.stringify({email,password:pass})});
    const j=await r.json();if(!r.ok)throw new Error(j.error_description||j.msg||"Login gagal");
    state.remote.token=j.access_token;sessionStorage.setItem("jmhub.sb.token",j.access_token);localStorage.setItem("jmhub.sb.email",email);state.remote.email=email;
    sbStatus("Login sebagai "+email,true);route();toast("Login berhasil");
  }catch(e){sbStatus("Login gagal: "+e.message,false)}
}
function sbLogout(){state.remote.token="";sessionStorage.removeItem("jmhub.sb.token");sbStatus("Belum terhubung");route()}
function startRemote(){
  const cfg=state.remote.cfg||{};
  if(!cfg.url||!cfg.key||!hubOK()||lockedSession()||!appAllowed("knowledge_hub"))return;
  clearInterval(state.remote.timer);
  state.remote.timer=setInterval(()=>{if(!state.dirty)sbPull(false);loadAnnouncements(true)},8000);
  sbPull(false);
  loadAnnouncements(true);
}

/* ---------- visitor analytics ---------- */
function visitorId(){
  let v=null;try{v=localStorage.getItem("jmhub.visitor")}catch(e){}
  if(!v){v=(crypto.randomUUID?crypto.randomUUID():uid("v"));try{localStorage.setItem("jmhub.visitor",v)}catch(e){}}
  return v;
}
function sessionId(){let s=sessionStorage.getItem("jmhub.session");if(!s){s=uid("s");sessionStorage.setItem("jmhub.session",s)}return s}
function deviceLabel(ua){
  ua=ua||"";const b=/Edg\//.test(ua)?"Edge":/Chrome\//.test(ua)?"Chrome":/Firefox\//.test(ua)?"Firefox":/Safari\//.test(ua)?"Safari":"Browser";
  const o=/Windows/.test(ua)?"Windows":/Android/.test(ua)?"Android":/iPhone|iPad|iOS/.test(ua)?"iOS":/Mac OS X/.test(ua)?"macOS":/Linux/.test(ua)?"Linux":"?";
  return b+" · "+o;
}
async function publicIP(){
  if(appEnv()==="local")return "127.0.0.1";
  let ip=sessionStorage.getItem("jmhub.ip");if(ip)return ip;
  try{const r=await fetch("https://api.ipify.org?format=json",{cache:"no-store"});const j=await r.json();ip=j.ip;sessionStorage.setItem("jmhub.ip",ip)}catch(e){ip=null}
  return ip;
}
async function trackVisit(kind){
  const cfg=state.remote.cfg||{};if(!cfg.url||!cfg.key)return;
  const ip=await publicIP();
  const body={visitor_id:visitorId(),session_id:sessionId(),ip,ua:navigator.userAgent,path:location.hash||"#/dashboard",referrer:document.referrer||null,lang:navigator.language||null,tz:(Intl.DateTimeFormat().resolvedOptions().timeZone||null),screen:`${innerWidth}x${innerHeight}`};
  const h=sbHeaders(false);
  try{
    if(kind==="open")await fetch(cfg.url.replace(/\/+$/,"")+"/rest/v1/rpc/log_visit",{method:"POST",headers:h,body:JSON.stringify({p_visitor_id:body.visitor_id,p_session_id:body.session_id,p_ip:body.ip,p_ua:body.ua,p_path:body.path,p_referrer:body.referrer,p_lang:body.lang,p_tz:body.tz,p_screen:body.screen})});
    await fetch(cfg.url.replace(/\/+$/,"")+"/rest/v1/rpc/touch_presence",{method:"POST",headers:h,body:JSON.stringify({p_visitor_id:body.visitor_id,p_session_id:body.session_id,p_ip:body.ip,p_ua:body.ua,p_path:body.path,p_lang:body.lang,p_tz:body.tz,p_screen:body.screen})});
  }catch(e){}
}
function startTracking(){
  if(state.tracked)return;state.tracked=true;
  trackVisit("open");
  setInterval(()=>{if(document.visibilityState==="visible")trackVisit("heartbeat")},60000);
}
async function loadAnalytics(){
  const box=$("#analyticsBody");if(!box)return;
  const cfg=state.remote.cfg||{};
  if(!cfg.url||!cfg.key){box.innerHTML=`<p class="small muted">Aktifkan Supabase untuk melihat statistik akses.</p>`;return}
  box.innerHTML=`<p class="small muted">Memuat statistik…</p>`;
  try{
    const [s,live,rows]=await Promise.all([
      hubRpc("get_hub_stats",{}),
      hubRpc("get_hub_live_users",{}),
      hubRpc("get_hub_recent_users",{})
    ]);
    const n=v=>Number(v||0).toLocaleString("id-ID");
    const who=u=>`<b>${esc(u.display_name||u.email||"-")}</b>${u.nickname?`<div class="small muted">${esc(u.nickname)}</div>`:""}`;
    box.innerHTML=`<div class="analytics-grid">
      <div class="stat"><div class="n">${n(s.active_now)}</div><div class="l">Aktif sekarang (±2 mnt)</div></div>
      <div class="stat"><div class="n">${n(s.unique_visitors)}</div><div class="l">Pengunjung unik</div></div>
      <div class="stat"><div class="n">${n(s.unique_ips)}</div><div class="l">IP unik</div></div>
      <div class="stat"><div class="n">${n(s.visits_24h)}</div><div class="l">Kunjungan 24 jam</div></div>
      <div class="stat"><div class="n">${n(s.total_visits)}</div><div class="l">Total kunjungan</div></div>
    </div>
    <h3 style="margin:18px 0 8px">Aktif sekarang <span class="chip ok">live</span></h3>
    <div class="table-wrap"><table><thead><tr><th>Nama</th><th>Akun</th><th>Role</th><th>Halaman</th><th>Terakhir</th></tr></thead><tbody>
    ${live.length?live.map(u=>`<tr><td>${who(u)}</td><td>${esc(u.email||"-")}</td><td>${esc(userRoleLabel(u.role))}</td><td class="mono">${esc(u.path||"-")}</td><td>${new Date(u.last_seen).toLocaleTimeString("id-ID")}</td></tr>`).join(""):`<tr><td colspan="5" class="muted">Tidak ada pengguna aktif dalam 2 menit terakhir.</td></tr>`}
    </tbody></table></div>
    <h3 style="margin:18px 0 8px">Riwayat kunjungan</h3>
    <div class="table-wrap"><table><thead><tr><th>Waktu</th><th>Nama</th><th>Akun</th><th>Role</th><th>Halaman</th><th>Perangkat</th><th>IP</th></tr></thead><tbody>
    ${rows.length?rows.map(r=>`<tr><td>${new Date(r.created_at).toLocaleString("id-ID")}</td><td>${who(r)}</td><td>${esc(r.email||"-")}</td><td>${esc(userRoleLabel(r.role))}</td><td class="mono">${esc(r.path||"-")}</td><td>${esc(deviceLabel(r.ua))}</td><td class="mono">${esc(r.ip_masked||"-")}</td></tr>`).join(""):`<tr><td colspan="7" class="muted">Belum ada kunjungan tercatat.</td></tr>`}
    </tbody></table></div>
    <div class="hint">Admin-only. Nama dan akun berasal dari sesi login yang tercatat; IP disamarkan. Data mentah tidak dapat dibaca dari browser pengguna biasa.</div>
    <div style="margin-top:8px"><button class="btn sm" data-act="analytics-refresh">Refresh statistik</button></div>`;
  }catch(e){box.innerHTML=`<p class="small" style="color:var(--danger)">Gagal memuat analitik: ${esc(e.message)}</p>`}
}

/* ---------- admin: users & roles ---------- */
async function hubRpc(name,payload){
  if(!sbBase()||!state.remote.cfg.key)throw new Error("Supabase belum dikonfigurasi.");
  const r=await fetch(sbBase()+"/rest/v1/rpc/"+name,{method:"POST",headers:sbHeaders(true),body:JSON.stringify(payload||{})});
  if(!r.ok)throw new Error((await r.text())||("RPC "+name+" gagal ("+r.status+")."));
  return r.json();
}
function userRoleLabel(r){return r==="owner"?"Owner":r==="admin"?"Admin":r==="maintainer"?"Maintainer":r==="viewer"?"Viewer":(r||"-")}
function userStatusChip(s){return s==="approved"?'<span class="chip ok">Disetujui</span>':s==="rejected"?'<span class="chip warn">Ditolak</span>':'<span class="chip">Menunggu</span>'}
function viewUsers(){
  if(!isAdmin())return emptyView("Akses admin","Kembali ke dashboard","#/dashboard");
  const rows=state.users||[];
  const pending=rows.filter(u=>u.status==="pending").length;
  const owner=isOwner();
  const projectRef=String(state.remote.cfg.url||"").replace(/^https?:\/\//,"").split(".")[0];
  const authDash=projectRef?`https://supabase.com/dashboard/project/${projectRef}/auth/users`:"https://supabase.com/dashboard";
  return `<div class="breadcrumb">Knowledge Hub / Pengguna</div><h1>Kelola pengguna ${pending?`<span class="chip warn">${pending} menunggu</span>`:""}</h1>
  <div class="banner info"><span>👥</span><span>Setujui atau tolak pendaftar, lalu atur role. <b>Viewer</b> hanya bisa membaca dan quiz; <b>Maintainer</b> bisa mengedit konten dan quiz; <b>Admin</b> bisa menyetujui pengguna dan melihat analitik; <b>Owner</b> bisa mengangkat admin.</span></div>
  <div style="margin:10px 0 14px"><button class="btn primary" data-act="user-new">+ Tambah akun</button></div>
  ${state.userLoading?'<p class="muted">Memuat pengguna…</p>':rows.length?`<div class="table-wrap"><table><thead><tr><th>Nama / email</th><th>Role</th><th>Status</th><th>Aktif</th><th>Aksi</th></tr></thead><tbody>
  ${rows.map(u=>{
    const self=state.auth&&state.auth.uid===u.id;
    const locked=self||(u.role==="owner"&&!owner)||(u.role==="admin"&&!owner);
    const roleOpts=["viewer","maintainer","admin","owner"].map(r=>`<option value="${r}" ${u.role===r?"selected":""} ${(!owner&&(r==="owner"||r==="admin"))?"disabled":""}>${userRoleLabel(r)}</option>`).join("");
    const sub=[u.email||"",u.nickname||"",u.bidang||""].filter(Boolean).map(esc).join(" · ");
    return `<tr><td><b>${esc(u.display_name||u.email||"-")}</b><div class="small muted">${sub}</div></td>
      <td>${locked?`<b>${esc(userRoleLabel(u.role))}</b>`:`<select data-user-role data-uid="${esc(u.id)}" ${u.role==="owner"&&!owner?"disabled":""}>${roleOpts}</select>`}</td>
      <td>${userStatusChip(u.status)}</td>
      <td>${u.active?'<span class="chip ok">Aktif</span>':'<span class="chip warn">Nonaktif</span>'}</td>
      <td><div style="display:flex;gap:6px;flex-wrap:wrap">
        ${u.status==="pending"?`<button class="btn sm primary" data-act="user-approve" data-uid="${esc(u.id)}" ${locked?"disabled":""}>Setujui</button><button class="btn sm danger" data-act="user-reject" data-uid="${esc(u.id)}" ${locked?"disabled":""}>Tolak</button>`:""}
        ${u.status==="rejected"?`<button class="btn sm" data-act="user-approve" data-uid="${esc(u.id)}" ${locked?"disabled":""}>Setujui</button>`:""}
        ${u.status==="approved"?`<button class="btn sm" data-act="user-toggle-active" data-uid="${esc(u.id)}" data-active="${u.active?"1":"0"}" ${locked?"disabled":""}>${u.active?"Nonaktifkan":"Aktifkan"}</button>`:""}
        ${u.email?`<button class="btn sm" data-act="user-reset" data-email="${esc(u.email)}">Reset password</button>`:""}
      </div></td></tr>`}).join("")}</tbody></table></div>`:'<p class="muted">Belum ada pengguna.</p>'}
  ${(()=>{
    const changed=[...sessions()].filter(s=>s.updatedAt).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0,12);
    return `<h2 style="margin:24px 0 8px;font-size:18px">Modul terbaru diubah</h2>
    <div class="table-wrap"><table><thead><tr><th>Modul</th><th>Diubah</th><th>Oleh</th><th>Topik</th></tr></thead><tbody>
    ${changed.length?changed.map(s=>`<tr><td><b>${esc(s.title)}</b><div class="small muted">Day ${esc(s.day)}${s.category?" · "+esc(s.category):""}</div></td><td>${new Date(s.updatedAt).toLocaleString("id-ID")}</td><td>${esc(s.updatedBy||"-")}</td><td>${allTopics(s)}</td></tr>`).join(""):`<tr><td colspan="4" class="muted">Belum ada modul yang diubah.</td></tr>`}
    </tbody></table></div>`;
  })()}
  <p class="small muted" style="margin-top:12px">Akun owner tidak dapat diubah oleh admin. Hanya owner yang dapat memberikan role admin/owner. Reset password mengirim email dari Supabase; bila kena rate limit, set password lewat dashboard Auth.</p>`;
}
function openNewUserModal(){
  if(!isAdmin())return;
  const owner=isOwner();
  const opts=["viewer","maintainer","admin","owner"].map(r=>`<option value="${r}" ${(!owner&&(r==="admin"||r==="owner"))?"disabled":""}>${userRoleLabel(r)}</option>`).join("");
  openModal(`<div class="field"><label>Nama lengkap</label><input id="newUserName" type="text" maxlength="120" placeholder="Nama pengguna" autocomplete="off"></div>
  <div class="field"><label>Email</label><input id="newUserEmail" type="email" placeholder="nama@email.com" autocomplete="off"></div>
  <div class="field"><label>Password sementara</label><input id="newUserPass" type="password" minlength="8" placeholder="minimal 8 karakter" autocomplete="new-password"></div>
  <div class="field"><label>Role</label><select id="newUserRole">${opts}</select></div>
  <div id="newUserMsg" class="small muted" style="min-height:18px"></div>
  <div class="hint">Akun langsung disetujui. Jika <b>Confirm email</b> masih aktif di Supabase, pengguna harus mengonfirmasi email sebelum bisa login. Matikan Confirm email agar signup langsung masuk.</div>`,
  {title:"Tambah akun",small:true,foot:`<button class="btn" data-close>Tutup</button><button class="btn primary" data-act="user-create">Buat akun</button>`});
}
async function createAccount(){
  const name=$("#newUserName")?.value.trim()||"",email=$("#newUserEmail")?.value.trim()||"",pass=$("#newUserPass")?.value||"",role=$("#newUserRole")?.value||"viewer",msg=$("#newUserMsg");
  if(!name||!email){if(msg)msg.textContent="Nama dan email wajib diisi.";return}
  if(pass.length<8){if(msg)msg.textContent="Password minimal 8 karakter.";return}
  if((role==="admin"||role==="owner")&&!isOwner()){if(msg)msg.textContent="Hanya owner yang dapat membuat admin/owner.";return}
  try{
    if(msg)msg.textContent="Membuat akun…";
    const cfg=state.remote.cfg||{};
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/signup",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({email,password:pass,data:{full_name:name}})});
    const j=await r.json();if(!r.ok)throw new Error(j.msg||j.error_description||"Gagal membuat akun.");
    const uid=j.user?.id||j.id;
    if(!uid)throw new Error("Supabase tidak mengembalikan user id. Email mungkin sudah terdaftar.");
    let lastErr=null;
    for(let i=0;i<4;i++){
      try{await hubRpc("admin_update_user",{p_user_id:uid,p_status:"approved",p_role:role,p_active:true});lastErr=null;break}
      catch(e){lastErr=e;await new Promise(res=>setTimeout(res,350))}
    }
    if(lastErr)throw lastErr;
    closeModal();toast("Akun dibuat: "+email);state.users=null;loadUsers();
    if(!j.access_token)setTimeout(()=>toast("Jika Confirm email aktif, pengguna harus konfirmasi email dulu."),2600);
  }catch(e){if(msg)msg.textContent=e.message;toast("Gagal: "+e.message)}
}
async function loadUsers(){  if(!isAdmin()||state.userLoading)return;
  state.userLoading=true;
  try{const rows=await hubRpc("admin_list_users",{});state.users=Array.isArray(rows)?rows:[]}
  catch(e){state.users=[];toast("Gagal memuat pengguna: "+e.message)}
  state.userLoading=false;
  if(parseRoute().parts[0]==="users")route();
}
async function updateUser(uid,changes){
  try{
    await hubRpc("admin_update_user",{p_user_id:uid,...changes});
    toast("Pengguna diperbarui");
    state.users=null;
    await loadUsers();
  }catch(e){toast("Gagal: "+e.message)}
}
async function sendUserReset(email){
  if(!email)return;
  const cfg=state.remote.cfg||{};
  try{
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/recover",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({email,options:{redirect_to:location.origin+location.pathname}})});
    if(!r.ok){const j=await r.json();throw new Error(j.msg||j.error_description||"Gagal mengirim.")}
    toast("Email reset dikirim ke "+email);
  }catch(e){toast("Gagal: "+e.message)}
}

/* ---------- import / export ---------- */
const MIME={json:"application/json",md:"text/markdown;charset=utf-8",txt:"text/plain;charset=utf-8"};
function downloadText(name,text,type){
  const blob=new Blob([text],{type:MIME[type]||type||MIME.txt});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500);
}
function download(name,obj){downloadText(name,JSON.stringify(obj,null,2),"json")}
function exportData(backup){
  const d=clone(state.data);d.exportedAt=new Date().toISOString();d.exportedBy="Jetro Knowledge Hub";d.progress=state.progress;
  const stamp=new Date().toISOString().slice(0,10);
  download(`jm-knowledge-${backup?"backup-":""}${stamp}.json`,d);toast(backup?"Backup diunduh":"JSON diekspor");
}
function pickImport(){
  const inp=document.createElement("input");inp.type="file";inp.accept=".json,application/json";inp.onchange=()=>{const f=inp.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{try{const d=JSON.parse(r.result);const err=validData(d);if(err){alert("Import ditolak: "+err);return}if(!confirm(`Import akan mengganti ${sessions().length} sesi saat ini dengan ${d.sessions.length} sesi dari file. Lanjutkan?`))return;state.data=d;if(d.progress)state.progress=d.progress;commit();go("#/dashboard");toast("Data berhasil diimpor")}catch(e){alert("File JSON tidak valid: "+e.message)}};r.readAsText(f)};inp.click();
}
function resetData(){
  if(!confirm("Reset ke data awal? Semua perubahan lokal akan hilang."))return;
  if(!confirm("Konfirmasi terakhir: perubahan yang belum diekspor tidak bisa dikembalikan."))return;
  state.data=clone(EMBEDDED);state.progress={};state.pos={};state.recent=[];state.lastSessionRoute=null;setStore(PROG_KEY,{});setStore(POS_KEY,{});setStore(RECENT_KEY,[]);commit();go("#/dashboard");toast("Data direset");
}

/* ---------- theme / init ---------- */
function applyTheme(){document.documentElement.dataset.theme=state.theme;$("#themeBtn").textContent=state.theme==="dark"?"☀️":"🌙"}
function applyEditMode(){const on=canEdit()&&state.editMode;document.body.classList.toggle("editing",on)}
function toast(msg){const t=$("#toast");t.textContent=msg;t.classList.add("show");clearTimeout(t._t);t._t=setTimeout(()=>t.classList.remove("show"),2400)}
function hubOK(){
  return !!(state.auth&&state.auth.access_token&&!sessionExpired()&&state.auth.status==="approved"&&state.auth.active!==false);
}
function canEdit(){return hubOK()&&["owner","admin","maintainer"].includes(state.auth.role)}
function isAdmin(){return hubOK()&&["owner","admin"].includes(state.auth.role)}
function isOwner(){return hubOK()&&state.auth.role==="owner"}
function isPublicCertRoute(){return /^#\/(verify|certificate)(\/|$)/.test(location.hash)}
function setAppLocked(locked){
  const app=document.querySelector(".app");
  if(app){app.inert=locked;if(locked)app.setAttribute("aria-hidden","true");else app.removeAttribute("aria-hidden")}
  document.body.classList.toggle("locked",locked);
}
function showAppPicker(){
  const p=$("#appPicker"),f=$("#lockForm"),pc=$("#pendingCard");
  $("#lockScreen")?.removeAttribute("hidden");
  if(p)p.hidden=false;
  if(f)f.hidden=true;
  if(pc)pc.hidden=true;
  state.appChosen=false;
  const who=$("#pickerUser");
  if(who)who.textContent=state.auth?`Masuk sebagai ${authDisplay()} · ${userRoleLabel(authRole())}`:"";
  resetAppPickerFilters();
  updateAppPickerFlags();
  setAppLocked(true);
}
function showLockForm(msg){
  const p=$("#appPicker"),f=$("#lockForm"),pc=$("#pendingCard");
  $("#lockScreen")?.removeAttribute("hidden");
  if(p)p.hidden=true;
  if(f)f.hidden=false;
  if(pc)pc.hidden=true;
  const err=$("#lockError");if(err)err.textContent=msg||"";
  const lf=$("#lockLoginForm"),sf=$("#signupForm"),sm=$("#signupMsg");
  if(lf)lf.hidden=false;if(sf)sf.hidden=true;if(sm)sm.textContent="";
  const ss=$("#showSignup");if(ss)ss.hidden=false;
  const lo=$("#lockLogout");if(lo)lo.hidden=true;
  const lt=$("#lockTitle"),ls=$("#lockSubtitle");
  if(lt)lt.textContent="Masuk";
  if(ls)ls.textContent="Gunakan email dan password akun yang sudah disetujui admin.";
  const em=$("#lockEmail");if(em&&!em.value)em.value=authEmail();
  const e=$("#lockEmail");if(e)setTimeout(()=>e.focus(),40);
  state.appChosen=false;
  setAppLocked(true);
}
function showPending(status){
  const p=$("#appPicker"),f=$("#lockForm"),pc=$("#pendingCard");
  $("#lockScreen")?.removeAttribute("hidden");
  if(p)p.hidden=true;
  if(f)f.hidden=true;
  if(pc)pc.hidden=false;
  const title=$("#pendingTitle"),text=$("#pendingText");
  if(status==="rejected"){
    if(title)title.textContent="Pendaftaran ditolak";
    if(text)text.textContent="Akun ini tidak disetujui admin. Hubungi admin bila menurutmu ini keliru.";
  }else if(status==="disabled"||state.auth?.active===false){
    if(title)title.textContent="Akun dinonaktifkan";
    if(text)text.textContent="Akses akun ini sedang dinonaktifkan. Hubungi admin.";
  }else{
    if(title)title.textContent="Menunggu persetujuan";
    if(text)text.textContent="Akunmu sudah terdaftar. Admin perlu menyetujui sebelum kamu bisa membuka data. Coba masuk lagi nanti.";
  }
  setAppLocked(true);
}
function lockApp(){
  if(!state.auth){showLockForm("");return}
  state.relock=true;
  state.data=clone(EMBEDDED);
  resetAnnouncements();
  state.remote.rev=null;
  clearInterval(state.remote.timer);state.remote.timer=null;
  const c=$("#content"),t=$("#toc");if(c)c.innerHTML="";if(t)t.innerHTML="";
  try{sessionStorage.setItem("jmhub.locked","1")}catch(e){}
  showLockForm("Aplikasi dikunci. Masukkan password untuk membuka.");
  const lt=$("#lockTitle"),ls=$("#lockSubtitle"),ss=$("#showSignup");
  const lo=$("#lockLogout");
  if(lt)lt.textContent="Aplikasi terkunci";
  if(ls)ls.textContent=`Masukkan password akun ${authEmail()} untuk membuka.`;
  if(ss)ss.hidden=true;
  if(lo)lo.hidden=false;
}
function lockedSession(){try{return sessionStorage.getItem("jmhub.locked")==="1"}catch(e){return false}}
function showLockAuth(msg){showLockForm(msg)}
async function tryUnlock(e){
  e.preventDefault();
  const email=$("#lockEmail")?.value.trim(),pass=$("#lockPass")?.value||"";
  const btn=$("#lockSubmit"),err=$("#lockError");
  if(!email||!pass){if(err)err.textContent="Isi email dan password.";return}
  if(err)err.textContent="";
  if(btn){btn.disabled=true;btn.textContent="Masuk…"}
  try{
    const cfg=state.remote.cfg||{};
    if(!cfg.url||!cfg.key)throw new Error("Supabase belum dikonfigurasi.");
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/token?grant_type=password",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({email,password:pass})});
    const j=await r.json();if(!r.ok)throw new Error(j.error_description||j.msg||"Email atau password salah.");
    authSave(j,email,j.user?.id,true);
    state.remote.rev=null;
    state.auth.status="";state.auth.role="";
    await loadProfile();await registerDevice();updateAuthUI();updateRoleUI();
    if(!hubOK()){showPending(state.auth.status==="approved"?"disabled":(state.auth.status||"pending"));return}
    const relock=state.relock;
    if(relock){state.relock=false;try{sessionStorage.removeItem("jmhub.locked")}catch(e){}}
    await loadFlags();
    if(relock&&!appAllowed("knowledge_hub")){showAppPicker();toast("Knowledge Hub sedang dinonaktifkan");return}
    if(appAllowed("knowledge_hub"))await sbPull(false);
    if(relock){
      state.appChosen=true;
      $("#lockScreen")?.setAttribute("hidden","");
      setAppLocked(false);
      startTracking();startRemote();route();toast("Aplikasi terbuka");
      return;
    }
    showAppPicker();
    toast("Login berhasil");
  }catch(x){if(err)err.textContent=x.message||"Login gagal."}
  finally{if(btn){btn.disabled=false;btn.textContent="Masuk"}}
}
async function enterKnowledge(){
  if(!hubOK()){showLockForm("Masuk dulu untuk membuka knowledge.");return}
  if(!appAllowed("knowledge_hub")){toast("Knowledge Hub belum dibuka untuk role kamu");showAppPicker();return}
  state.appChosen=true;
  try{sessionStorage.setItem("jmhub.app","kh")}catch(e){}
  $("#lockScreen")?.setAttribute("hidden","");
  setAppLocked(false);
  try{await sbPull(false)}catch(e){}
  startTracking();startRemote();route();
}
async function sendPasswordReset(){
  const email=$("#lockEmail")?.value.trim(),msg=$("#lockError");
  if(!email){if(msg)msg.textContent="Isi email dulu.";return}
  try{
    const cfg=state.remote.cfg||{};
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/recover",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({email,options:{redirect_to:location.origin+location.pathname}})});
    if(!r.ok){const j=await r.json();throw new Error(j.msg||j.error_description||"Gagal mengirim email reset.")}
    if(msg)msg.textContent="Email reset dikirim. Cek inbox.";
  }catch(x){if(msg)msg.textContent=x.message}
}
function showSignup(on){
  const lf=$("#lockLoginForm"),sf=$("#signupForm"),err=$("#lockError");
  if(lf)lf.hidden=!!on;
  if(sf)sf.hidden=!on;
  if(err)err.textContent="";
  const t=$("#lockTitle"),s=$("#lockSubtitle");
  if(t)t.textContent=on?"Daftar akun":"Masuk";
  if(s)s.textContent=on?"Buat akun dulu. Admin perlu menyetujui sebelum data bisa dibuka.":"Gunakan email dan password akun yang sudah disetujui admin.";
  const e=on?$("#signupName"):$("#lockEmail");if(e)setTimeout(()=>e.focus(),40);
}
async function submitSignup(e){
  e.preventDefault();
  const name=$("#signupName")?.value.trim()||"",email=$("#signupEmail")?.value.trim()||"",pass=$("#signupPass")?.value||"",pass2=$("#signupPass2")?.value||"",msg=$("#signupMsg");
  if(!email||!pass){if(msg)msg.textContent="Isi email dan password.";return}
  if(pass.length<8){if(msg)msg.textContent="Password minimal 8 karakter.";return}
  if(pass!==pass2){if(msg)msg.textContent="Konfirmasi password tidak sama.";return}
  try{
    if(msg)msg.textContent="Mendaftar…";
    const cfg=state.remote.cfg||{};
    const r=await fetch(cfg.url.replace(/\/+$/,"")+"/auth/v1/signup",{method:"POST",headers:{apikey:cfg.key,"Content-Type":"application/json"},body:JSON.stringify({email,password:pass,data:{full_name:name}})});
    const j=await r.json();if(!r.ok)throw new Error(j.msg||j.error_description||"Pendaftaran gagal.");
    if(j.access_token){authSave(j,email,j.user?.id,true);await loadProfile();showPending(state.auth.status||"pending");toast("Akun dibuat. Menunggu persetujuan admin.")}
    else if(msg)msg.textContent="Pendaftaran berhasil. Cek email untuk konfirmasi, lalu tunggu persetujuan admin.";
  }catch(x){if(msg)msg.textContent=x.message}
}
async function init(){
  const publicRoute=isPublicCertRoute();
  const forceChooser=new URLSearchParams(location.search).get("apps")==="1";
  document.body.classList.add("locked");
  $("#lockLoginForm")?.addEventListener("submit",tryUnlock);
  $("#signupForm")?.addEventListener("submit",submitSignup);
  $("#showSignup")?.addEventListener("click",()=>showSignup(true));
  $("#showLogin")?.addEventListener("click",()=>showSignup(false));
  $("#forgotPass")?.addEventListener("click",sendPasswordReset);
  $("#lockLogout")?.addEventListener("click",logoutAuth);
  $("#pendingLogout")?.addEventListener("click",logoutAuth);
  $("#pendingRetry")?.addEventListener("click",async()=>{
    const btn=$("#pendingRetry");
    if(btn){btn.disabled=true;btn.textContent="Memeriksa…"}
    try{
      await authInit();
      if(hubOK()){showAppPicker();toast("Akun sudah disetujui")}
      else if(!state.auth){showLockForm("Sesi berakhir. Silakan masuk lagi.")}
      else showPending(state.auth?.active===false?"disabled":(state.auth?.status||"pending"));
    }catch(e){toast("Gagal memeriksa: "+e.message)}
    finally{if(btn){btn.disabled=false;btn.textContent="Cek lagi"}}
  });
  initAppPicker();
  $("#lockBtn")?.addEventListener("click",lockApp);
  $("#logoutBtn")?.addEventListener("click",logoutAuth);
  initTerms();applyTheme();applyEditMode();updateSavePill();updateSyncPill();
  const countEl=$('#nav button[data-nav="sessions"] .count');if(countEl)countEl.textContent=sessions().length;
  const sideCount=$("#sideCount");if(sideCount)sideCount.textContent=sessions().length;
  const sd=$("#sideDate");if(sd&&state.data.meta.builtAt)sd.textContent=fmtDate(state.data.meta.builtAt);
  $("#authBtn")?.addEventListener("click",()=>state.auth?openAccountModal():openAuthModal());
  $("#themeBtn").onclick=()=>{state.theme=state.theme==="dark"?"light":"dark";if(storageOK)localStorage.setItem(THEME_KEY,state.theme);applyTheme()};
  $("#menuBtn").onclick=()=>setSidebar(!$("#sidebar").classList.contains("open"));
  $("#globalSearch").addEventListener("keydown",e=>{if(e.key==="Enter"){go("#/search?q="+encodeURIComponent(e.target.value.trim()))}});
  $("#globalSearch").addEventListener("input",e=>{});
  $("#searchTopBtn").onclick=()=>go("#/search?q="+encodeURIComponent($("#globalSearch").value.trim()));
  $("#nav").addEventListener("click",e=>{const b=e.target.closest("button[data-nav]");if(b){setSidebar(false);go(b.dataset.href||("#/"+b.dataset.nav))}});
  window.addEventListener("hashchange",route);
  window.addEventListener("scroll",updateReadBar,{passive:true});
  window.addEventListener("resize",updateReadBar);
  window.addEventListener("beforeprint",()=>{const d=$("#takeaways");if(d)d.open=true});
  document.addEventListener("change",e=>{const s=e.target.closest("select[data-user-role]");if(s)updateUser(s.dataset.uid,{p_role:s.value})});

  const su=state.data.meta.supabase||{};
  if(su.url&&su.key)state.remote.cfg={url:su.url,key:su.key};
  try{validateRuntimeEnv()}catch(err){showLockForm(err.message);return}
  updateEnvBadge();

  await authInit();

  if(publicRoute){
    document.body.classList.remove("locked");
    $("#lockScreen")?.setAttribute("hidden","");
    route();
    return;
  }

  if(state.recovery){
    state.recovery=false;
    setTimeout(()=>openAccountModal(),500);
  }

  if(hubOK()){
    if(lockedSession()){
      state.relock=true;
      showLockForm("Aplikasi dikunci. Masukkan password untuk membuka.");
      const lt=$("#lockTitle"),ls=$("#lockSubtitle"),ss=$("#showSignup");
      if(lt)lt.textContent="Aplikasi terkunci";
      if(ls)ls.textContent=`Masukkan password akun ${authEmail()} untuk membuka.`;
      if(ss)ss.hidden=true;
      const lo=$("#lockLogout");if(lo)lo.hidden=false;
    }else if(forceChooser||sessionStorage.getItem("jmhub.app")!=="kh"||!appAllowed("knowledge_hub")){
      showAppPicker();
    }else{
      state.appChosen=true;
      $("#lockScreen")?.setAttribute("hidden","");
      setAppLocked(false);
      startTracking();startRemote();route();
    }
  }else if(state.auth){
    showPending(state.auth.status==="approved"?"disabled":(state.auth.status||"pending"));
  }else{
    try{sessionStorage.removeItem("jmhub.locked")}catch(e){}
    showLockForm(state.authError||"");
  }

  startRemote();
  route();
  setInterval(()=>{if(state.dirty)saveNow()},5000);
  setInterval(async()=>{
    if(!state.auth)return;
    await authRefreshIfNeeded();
    if(sessionExpired()){
      logoutAuth();
      showLockForm("Sesi berakhir. Silakan masuk lagi.");
    }
  },10*60*1000);
}
window.JMHub={state,sessionExport,allSessionsExport,sessionFileName,sessions,sessionById,openTopicForm,renderBlockList,sbPush,sbPull,learningOrder,nextUnfinished,continueTarget,takeawaysOf,viewCheatsheet,appEnv,validateRuntimeEnv,publicIP,loadContributors};
document.addEventListener("DOMContentLoaded",init);
})();
