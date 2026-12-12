import {getMovie,getCover,cacheCover} from "./review-store.js";

const statuses = {saved:"À analyser",working:"Analyse en cours",ready:"Bilan prêt",failed:"À reprendre"};
const formatDate = new Intl.DateTimeFormat("fr-FR",{day:"numeric",month:"short",year:"numeric"});
const element = (tag,cls,text="") => {
  const el=document.createElement(tag);el.className=cls;el.textContent=text;return el;
};
const searchable = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("fr");
function icon(name) {
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  const use=document.createElementNS(svg.namespaceURI,"use");
  use.setAttribute("href","ui.svg#"+name);svg.setAttribute("aria-hidden","true");svg.append(use);return svg;
}
function duration(seconds) {
  const total=Math.floor(seconds), minutes=Math.floor(total/60);
  return minutes+":"+String(total%60).padStart(2,"0");
}
async function captureCover(file) {
  const video=document.createElement("video");
  const url=URL.createObjectURL(file);
  video.muted=true; video.preload="auto"; video.playsInline=true;
  try {
    return await new Promise(resolve=>{
      const finish=still=>{
        clearTimeout(timeout);
        resolve({still,duration:Number.isFinite(video.duration)?video.duration:0,audio:!video.videoWidth});
      };
      const timeout=setTimeout(()=>resolve(null),5500);
      const capture=()=>{
        if(!video.videoWidth){finish("");return;}
        const canvas=document.createElement("canvas");
        const scale=Math.min(1,512/Math.max(video.videoWidth,video.videoHeight));
        canvas.width=Math.max(1,Math.round(video.videoWidth*scale));
        canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
        try {
          canvas.getContext("2d").drawImage(video,0,0,canvas.width,canvas.height);
          finish(canvas.toDataURL("image/jpeg",.74));
        } catch { finish(""); }
      };
      video.onloadeddata=()=>{
        if(!video.videoWidth || !Number.isFinite(video.duration) || video.duration<.1){capture();return;}
        video.onseeked=capture;video.currentTime=Math.min(2,video.duration*.15);
      };
      video.onerror=()=>{clearTimeout(timeout);resolve(null);};
      video.src=url;
    });
  } finally {
    video.onerror=video.onloadeddata=video.onseeked=null;video.removeAttribute("src");video.load();
    URL.revokeObjectURL(url);
  }
}
function createCard(record) {
  const card=element("a","video-card");
  card.href="#videos/"+record.id;
  const title=record.name.replace(/\.(mp4|mov|m4v|mkv|webm|avi|wav|m4a|mp3|ogg|aac|flac)$/i,"").replace(/_/g," ").trim() || record.name;
  const frame=element("div","video-cover");
  frame.setAttribute("aria-hidden","true");frame.append(icon("film"));
  const text=element("div","video-card-copy"), data=element("div","video-meta");
  const date=element("time","",formatDate.format(record.created));date.dateTime=new Date(record.created).toISOString();
  data.append(date);
  if(["r1","r2"].includes(record.callType))data.append(element("span","call-kind",record.callType.toUpperCase()));
  const row=element("div","video-card-foot");
  const stage=element("span","video-stage",statuses[record.stage]||"À analyser");
  stage.dataset.stage=record.stage;
  const open=element("span","open-video");
  open.setAttribute("aria-label",record.stage==="ready"?"Ouvrir le bilan":"Ouvrir l’enregistrement");open.append(icon("arrow"));
  row.append(stage,open);text.append(data,element("h2","video-name",title),row);card.append(frame,text);
  return card;
}
export function videoShelf({get,pick,importFile}) {
  const root=get("items"),library=get("library"),tools=get("videoTools"),search=get("videoSearch"),filter=get("videoFilter");
  let owner="",rows=[],revision="",queue=[],decoding=false,depth=0;
  const cards=new Map();
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries) if(entry.isIntersecting){
      observer.unobserve(entry.target);
      queue.push({element:entry.target,owner,id:entry.target.dataset.id});
    }
    hydrate();
  },{rootMargin:"160px"});
  async function hydrate(){
    if(decoding)return;decoding=true;
    try{
      while(queue.length){
        const job=queue.shift();
        const valid=()=>owner===job.owner && job.element.isConnected && library.dataset.view==="videos";
        if(!valid())continue;
        try {
          let cover=await getCover(job.owner,job.id);
          if(!cover && valid()){
            const file=await getMovie(job.owner,job.id);
            if(file && valid()){
              cover=await captureCover(file);
              if(cover)await cacheCover(job.owner,job.id,cover);
            }
          }
          if(!cover || !valid())continue;
          const frame=job.element.querySelector(".video-cover");
          if(cover.still){const img=new Image();img.alt="";img.src=cover.still;frame.replaceChildren(img);frame.classList.add("has-still");}
          else if(cover.audio)frame.replaceChildren(icon("live"));
          if(cover.duration>0)frame.append(element("span","video-duration",duration(cover.duration)));
        } catch { /* Le fichier reste accessible lorsque son aperçu est indisponible. */ }
      }
    }finally{decoding=false;}
  }
  function resetFilters(){search.value="";filter.value="";applyFilter();search.focus();}
  function applyFilter(){
    if(library.dataset.view!=="videos" || !rows.length)return;
    const query=searchable(search.value.trim());
    let count=0;
    for(const r of rows){
      const card=cards.get(r.id);
      card.hidden=!!((filter.value && r.stage!==filter.value) || (query&&!searchable(r.name.replace(/_/g," ")).includes(query)));
      if(!card.hidden)count++;
    }
    const filtered=Boolean(query||filter.value);
    get("videoCount").textContent=filtered ? count+" sur "+rows.length : count+" vidéo"+(count>1?"s":"");
    const empty=get("noVideoMatch");if(empty)empty.hidden=count>0;
  }
  function clear(){
    observer.disconnect();queue=[];cards.clear();revision="";rows=[];depth=0;
    get("fileDrag").hidden=true;tools.hidden=true;delete library.dataset.view;
  }
  function show(records,currentOwner){
    library.dataset.view="videos";
    if(owner!==currentOwner){owner=currentOwner;search.value="";filter.value="";revision="";}
    rows=records;tools.hidden=!rows.length;get("add").hidden=!rows.length;
    const signature=JSON.stringify(rows.map(r=>[r.id,r.stage,r.callType,r.name,r.created]));
    if(signature===revision)return;
    const previousFocus=root.contains(document.activeElement)?document.activeElement.closest(".video-card")?.dataset.id:null;
    revision=signature;observer.disconnect();queue=[];cards.clear();root.replaceChildren();
    if(!rows.length){
      const fragment=get("firstVideo").content.cloneNode(true);
      fragment.querySelector("button").onclick=()=>pick();root.append(fragment);return;
    }
    const grid=element("div","video-grid");
    for(const record of rows){
      const card=createCard(record);card.dataset.id=record.id;cards.set(record.id,card);
      grid.append(card);observer.observe(card);
    }
    const noMatch=element("div","no-matches");noMatch.id="noVideoMatch";
    const clearBtn=element("button","clear-filters","Effacer les filtres");clearBtn.onclick=resetFilters;
    noMatch.append(element("h2","","Aucune vidéo trouvée"),clearBtn);root.append(grid,noMatch);applyFilter();
    const restored=cards.get(previousFocus);
    if(restored && !restored.hidden)restored.focus({preventScroll:true});
  }
  search.oninput=filter.onchange=applyFilter;
  const dragging=e=>library.dataset.view==="videos" && e.dataTransfer?.types.includes("Files");
  library.addEventListener("dragenter",e=>{if(dragging(e)){e.preventDefault();depth++;get("fileDrag").hidden=false;}});
  library.addEventListener("dragover",e=>{if(dragging(e)){e.preventDefault();e.dataTransfer.dropEffect="copy";}});
  library.addEventListener("dragleave",e=>{if(dragging(e)){depth=Math.max(0,depth-1);if(!depth)get("fileDrag").hidden=true;}});
  library.addEventListener("drop",e=>{
    if(!dragging(e))return;e.preventDefault();depth=0;get("fileDrag").hidden=true;
    if(e.dataTransfer.files.length!==1){get("status").textContent="Dépose un seul enregistrement à la fois.";return;}
    importFile(e.dataTransfer.files[0]);
  });
  return {show,clear};
}
