import {videoShelf} from "./video-shelf.js";
import {offerForm} from "./sales.js";
import {addVideo,getMovie,getReview,listReviews,ownerOf,removeReview,saveReview} from "./review-store.js";
const $=id=>document.getElementById(id);
const node=(tag,text,cls="")=>{const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;};
const clock=s=>Math.floor(s/60)+":"+String(Math.floor(s%60)).padStart(2,"0");
const labels={saved:"À analyser",working:"Analyse en cours",ready:"Bilan disponible",failed:"À reprendre"};
let owner="",active=null,version=0,objectURL="",source=null,timer,viewId="",route="",accountOwner="";
async function profile() {
  const info=await chrome.identity.getProfileUserInfo({accountStatus:"ANY"});
  owner=ownerOf(info); $("profile").textContent=info.email || "Mon espace sur ce profil Chrome";
}
const fillOffer=offerForm($("spaceOffer"),async offer=>{
  const expected=owner;
  if(ownerOf(await chrome.identity.getProfileUserInfo({accountStatus:"ANY"}))!==expected)throw Error("Le profil a changé.");
  await navigator.locks.request("offbound-config/"+expected,async()=>{
    const prefs=(await chrome.storage.local.get(expected))[expected]||{};
    await chrome.storage.local.set({[expected]:{...prefs,offer}});
  });
},"space-offer");
function release(){
  $("movie").pause(); $("movie").removeAttribute("src"); $("movie").load();
  if(objectURL)URL.revokeObjectURL(objectURL);objectURL="";viewId="";$("playError").hidden=true;
}
function jump(at){
  const b=node("button",clock(at),"jump"); b.setAttribute("aria-label","Revoir le passage à "+clock(at));
  b.onclick=()=>{const v=$("movie");v.currentTime=at;v.scrollIntoView({block:"center"});v.play().catch(()=>{});};return b;
}
const shelf=videoShelf({get:$,pick,importFile});
const normalized=text=>text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("fr");
let reviewRows=[];
function filterReviews() {
  const query=normalized($("reviewSearch").value.trim()),type=$("reviewFilter").value;
  let visible=0;
  for(const {link,kind,index} of reviewRows){
    link.hidden=!!((type && kind!==type) || (query && !index.includes(query)));
    if(!link.hidden)visible++;
  }
  $("reviewCount").textContent=query||type ? visible+" sur "+reviewRows.length : visible+" bilan"+(visible>1?"s":"");
  $("noReviewMatch").hidden=visible>0 || !reviewRows.length;
  $("items").hidden=!$("noReviewMatch").hidden;
}
$("reviewSearch").oninput=$("reviewFilter").onchange=filterReviews;
$("clearReviews").onclick=()=>{
  $("reviewFilter").value=$("reviewSearch").value="";
  filterReviews();$("reviewSearch").focus();
};
function pick(item=null){source=item;$("file").click();}
$("add").onclick=()=>pick();$("attach").onclick=()=>pick(active);
$("file").onchange=()=>{
  const file=$("file").files[0], linked=source;source=null;$("file").value="";
  if(file)void importFile(file,linked);
};
let importing=false;
async function importFile(file,linked=null){
  if(importing)return;
  if(!file.size || !(/^(audio|video)\//.test(file.type) || /\.(mp4|m4v|webm|mov|mkv|avi|wmv|mp3|m4a|wav|ogg|aac|flac|opus)$/i.test(file.name))){
    $("status").textContent="Choisis un enregistrement vidéo ou audio.";return;
  }
  importing=true;$("library").setAttribute("aria-busy","true");$("status").textContent="Import en cours…";
  try {
    const user=owner, initialRoute=route, settings=(await chrome.storage.local.get(user))[user];
    if(ownerOf(await chrome.identity.getProfileUserInfo({accountStatus:"ANY"}))!==user) return;
    const item=await addVideo(user,file,linked?.offer || settings?.offer || {},linked);
    if(user===owner && initialRoute===route) location.hash=(linked ? "bilans/" : "videos/")+item.id;
  } catch(e){$("status").textContent=e.name==="QuotaExceededError"?"L’espace disponible dans Chrome est insuffisant pour cette vidéo.":e.message;}
  finally{importing=false;$("library").removeAttribute("aria-busy");}
}
function coaching(item) {
  const box=$("points");box.replaceChildren();
  if(item.stage!=="ready")return;
  for(const [kind,label] of [["improvement","À améliorer"],["strength","Points forts"]]){
    const points=(item.points||[]).filter(p=>p.kind===kind);
    box.append(node("h3",label));
    if(!points.length) box.append(node("p","Aucun passage suffisamment précis pour conclure."));
    for(const p of points){
      const article=node("article",""), line=item.segments[p.segment];
      article.append(node("strong",p.title),node("p",p.why));
      if(line?.at!=null && item.kind==="video") article.append(jump(line.at));
      article.append(node("blockquote",p.quote));
      if(p.action)article.append(node("p",p.action));
      if(p.phrase)article.append(node("p","À essayer en appel · « "+p.phrase+" »","try-next"));
      box.append(article);
    }
  }
}
async function render(focus){
  const rev=++version;clearTimeout(timer);$("status").textContent="";
  const [section,id]=route.split("/");
  const videos=section==="videos",account=section==="compte";
  if(!videos || id)shelf.clear();
  $("accountPage").hidden=!account;
  if(account){
    active=null;if(viewId)release();
    $("record").hidden=$("library").hidden=true;
    if(accountOwner!==owner){
      const prefs=(await chrome.storage.local.get(owner))[owner];
      if(rev!==version)return;
      fillOffer(prefs?.offer);accountOwner=owner;
    }
    if(focus && rev===version)focusHeading($("accountPage"));
    return;
  }
  const records=(await listReviews(owner)).sort((a,b)=>b.created-a.created);if(rev!==version)return;
  active=id ? records.find(r=>r.id===id) : null;
  $("record").hidden=!active;$("library").hidden=!!active;
  if(!active){
    if(viewId)release();
    $("title").textContent=videos?"Mes vidéos":"Mes bilans";
    $("intro").textContent=videos?"Revois tes appels et retrouve les passages à travailler.":"Retrouve tes points forts et les questions à essayer au prochain appel.";
    $("add").hidden=!videos;
    if(id) $("status").textContent="Ce bilan est introuvable dans ce profil.";
    if(focus)focusHeading($("library"));
    if(videos){
      const recordings=records.filter(r=>r.kind==="video");
      shelf.show(recordings,owner);
      if(recordings.some(r=>r.stage==="working"))timer=setTimeout(refresh,2200);
      return;
    }
    const list=$("items"),focused=document.activeElement.closest(".entry")?.hash;list.replaceChildren();
    $("reviewTools").hidden=!records.length;
    reviewRows=[];
    for(const r of records){const link=node("a","","entry");link.href="#bilans/"+r.id;
      const arrow=document.createElementNS("http://www.w3.org/2000/svg","svg");
      arrow.setAttribute("class","ui entry-arrow");arrow.setAttribute("aria-hidden","true");
      const use=document.createElementNS(arrow.namespaceURI,"use");use.setAttribute("href","ui.svg#arrow");arrow.append(use);
      const date=new Date(r.created).toLocaleDateString("fr-FR");
      const kind=["r1","r2"].includes(r.callType)?r.callType:"";
      const source=[r.kind==="call"?"Appel":"Vidéo",kind.toUpperCase(),labels[r.stage]].filter(Boolean).join(" · ");
      link.append(node("small",date),node("strong",r.name),node("small",source),arrow);list.append(link);
      reviewRows.push({link,kind,index:normalized([date,r.name,r.notes,source].join(" "))});
      if(link.hash===focused)link.focus({preventScroll:true});
    }
    filterReviews();
    if(!records.length)list.append($("firstReview").content.cloneNode(true));
    if(records.some(r=>r.stage==="working")) timer=setTimeout(refresh,2200);
    return;
  }
  const item=active,first=viewId!==item.id;
  if(first){release();viewId=item.id;$("audioKey").value="";}
  $("name").textContent=item.name;$("meta").textContent=[new Date(item.created).toLocaleDateString("fr-FR"),item.kind==="call"?"Appel en direct":"Vidéo",["r1","r2"].includes(item.callType)?item.callType.toUpperCase():null].filter(Boolean).join(" · ");
  $("spaceBack").href="#"+section;$("spaceBack").textContent=videos?"← Mes vidéos":"← Mes bilans";
  if(focus)focusHeading($("record"));
  $("notes").textContent=item.notes||"";$("movie").hidden=item.kind!=="video";
  if(!objectURL && item.kind==="video"){
    const file=await getMovie(owner,id);if(rev!==version)return;
    if(file){objectURL=URL.createObjectURL(file);$("movie").src=objectURL;}
  }
  $("transcript").hidden=!item.segments.length;
  const parts=$("segments");parts.replaceChildren();
  for(const s of item.segments){const li=node("li","");if(s.at!=null && item.kind==="video")li.append(jump(s.at));li.append(document.createTextNode(s.text));parts.append(li);}
  const config=(await chrome.storage.local.get(owner))[owner]||{};if(rev!==version)return;
  const running=item.stage==="working",canRun=item.stage!=="ready"&&!running;
  $("spaceConnect").hidden=!canRun || !!config.connection;$("run").hidden=!canRun || !config.connection;
  $("keyField").hidden=!(canRun && item.kind==="video" && !item.complete && config.connection && config.connection.provider!=="openai");
  $("run").textContent=item.stage==="failed"?"Reprendre l’analyse":"Analyser l’appel";
  $("reviewPhase").dataset.stage=item.stage;
  $("reviewPhase").textContent=item.error || (running?(item.complete?"Rédaction du bilan.":"Transcription en cours"+(item.offset?" · "+clock(item.offset):"")+"."):
    item.stage==="ready"?"Analyse terminée.":!config.connection?"Connecte ton IA pour obtenir tes conseils.":item.kind==="video"?"L’audio sera envoyé à OpenAI et le texte à ton coach.":"Ton coach analysera les échanges de cet appel.");
  $("delete").disabled=running;$("attach").hidden=item.kind!=="call";
  const related=$("related");related.replaceChildren();
  for(const r of records.filter(r=>r.id===item.sourceId || r.sourceId===item.id)){const a=node("a",(r.kind==="call"?"Appel associé · ":"Vidéo associée · ")+r.name);a.href="#bilans/"+r.id;related.append(a);}
  coaching(item);
  if(running){await chrome.runtime.sendMessage({type:"review-start",id,owner}).catch(()=>{});if(rev===version)timer=setTimeout(refresh,2000);}
}
function focusHeading(section){
  const heading=section.querySelector("h1");heading.tabIndex=-1;heading.focus({preventScroll:true});
}
async function refresh(focus=false){
  if(!route || !owner)return;
  const next=version+1;
  try{await render(focus);}catch(e){if(next===version)$("status").textContent=e.message;}
}
export function showSpace(nextRoute,focus=false){
  if(!nextRoute.startsWith("bilans")) $("reviewFilter").value=$("reviewSearch").value="";
  reviewRows=[];$("reviewTools").hidden=$("noReviewMatch").hidden=true;$("items").hidden=false;
  route=nextRoute;
  version++;
  clearTimeout(timer);
  accountOwner="";
  $("accountPage").hidden=$("library").hidden=$("record").hidden=true;
  if(viewId)release();
  active=null;
  shelf.clear();
  $("items").replaceChildren();
  $("spaceView").hidden=!route;
  if(route)void refresh(focus);
}
$("movie").onerror=()=>{if(objectURL)$("playError").hidden=false;};
$("run").onclick=async()=>{
  const r=active;if(!r)return;
  try {
    const response=await chrome.runtime.sendMessage({type:"review-start",id:r.id,owner,key:$("audioKey").value.trim(),start:true});
    if(!response?.ok)throw Error(response?.error||"Impossible de démarrer l’analyse.");
    $("audioKey").value="";refresh();
  } catch(e){$("status").textContent=e.message;}
};
$("delete").onclick=async()=>{const r=active;if(!r || !confirm("Supprimer cet appel, son enregistrement et son bilan de ce profil ?"))return;
  try {await navigator.locks.request("review/"+owner+"/"+r.id,{ifAvailable:true},async lock=>{
    if(!lock || (await getReview(owner,r.id))?.stage==="working")throw Error("L’analyse est en cours.");
    await removeReview(owner,r.id);
    if(active?.id===r.id) location.hash=route.split("/")[0];
  });}catch(e){$("status").textContent=e.message;}};
window.addEventListener("focus",()=>refresh());
chrome.identity.onSignInChanged.addListener(async()=>{
  $("reviewSearch").value=$("reviewFilter").value="";
  owner="";source=null;showSpace(route);
  await profile();
  refresh();
});
await profile();
