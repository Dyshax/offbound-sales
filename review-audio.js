const ready = (target, event) => new Promise((resolve,reject) => {
  const done = () => { clear(); resolve(); };
  const fail = () => { clear(); reject(Error("Ce fichier ne peut pas être lu dans Chrome.")); };
  const clear = () => { target.removeEventListener(event,done); target.removeEventListener("error",fail); };
  target.addEventListener(event,done,{once:true}); target.addEventListener("error",fail,{once:true});
});

// Each recording is an independent Opus file. Only one audio segment is held in memory.
export async function* audioClips(file,offset=0) {
  const video=document.createElement("video"), url=URL.createObjectURL(file);
  let captured;
  try {
    video.muted=true; video.preload="auto";
    const loaded=ready(video,"loadeddata"); video.src=url; await loaded;
    if (offset>0) { const sought=ready(video,"seeked"); video.currentTime=offset; await sought; }
    await video.play();
    captured=video.captureStream();
    video.pause();
    const tracks=captured.getAudioTracks();
    if (!tracks.length) throw Error("La vidéo doit contenir une piste audio lisible par Chrome.");
    const audio=new MediaStream(tracks);
    while (!video.ended) {
      const start=video.currentTime, chunks=[];
      const recorder=new MediaRecorder(audio,{mimeType:"audio/webm;codecs=opus",audioBitsPerSecond:48000});
      recorder.ondataavailable=event=>{if (event.data.size) chunks.push(event.data);};
      const stopped=ready(recorder,"stop");
      const played=new Promise((resolve,reject)=>{
        video.onended=resolve; video.onerror=()=>reject(Error("La lecture de la vidéo a été interrompue."));
        video.ontimeupdate=()=>{if(video.currentTime-start>=60) resolve();};
      });
      recorder.start();
      try { await video.play(); await played; }
      finally { video.pause(); recorder.stop(); await stopped; }
      const until=video.currentTime, last=video.ended || (Number.isFinite(video.duration) && until>=video.duration-.02);
      if (chunks.length && until>start) yield {audio:new Blob(chunks,{type:"audio/webm"}),start,until,last};
      if (last || until<=start) break;
    }
  } finally {
    video.pause(); video.onended=video.onerror=video.ontimeupdate=null;
    for (const t of captured?.getTracks()||[]) t.stop();
    video.removeAttribute("src");video.load();URL.revokeObjectURL(url);
  }
}
export async function transcribeClip(key,clip) {
  const body=new FormData();
  body.append("file",clip.audio,"extrait.webm"); body.append("language","fr"); body.append("model","whisper-1");
  body.append("response_format","verbose_json"); body.append("timestamp_granularities[]","segment");
  const response=await fetch("https://api.openai.com/v1/audio/transcriptions",{method:"POST",body,
    headers:{Authorization:"Bearer "+key},credentials:"omit",redirect:"error",signal:AbortSignal.timeout(90000)});
  if(!response.ok) throw Error("Transcription refusée par OpenAI (HTTP "+response.status+"). Vérifie ta clé et tes crédits.");
  const data=await response.json();
  const segments=(data.segments||[]).filter(s=>typeof s.text==="string" && s.text.trim() && Number.isFinite(s.start))
    .map(s=>({at:Math.min(clip.until,clip.start+Math.max(0,s.start)),text:s.text.trim()}));
  if(!segments.length && data.text?.trim()) segments.push({at:clip.start,text:data.text.trim()});
  return segments;
}
