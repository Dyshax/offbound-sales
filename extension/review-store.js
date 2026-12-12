let opening;
function database() {
  if (!opening) opening = new Promise((resolve,reject) => {
    const req = indexedDB.open("OffboundSalesReviews",1);
    req.onupgradeneeded = () => {
      const records = req.result.createObjectStore("reviews",{keyPath:["owner","id"]});
      records.createIndex("owner","owner");
      req.result.createObjectStore("media");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening=null; reject(req.error); };
  });
  return opening;
}
async function run(stores, mode, action) {
  const db = await database();
  return new Promise((resolve,reject) => {
    const tx = db.transaction(stores,mode);
    const request = action(tx);
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error || Error("Enregistrement interrompu."));
  });
}
export const ownerOf = profile => profile.id ? "account/"+profile.id : "localProfile";
export const listReviews = owner => run(["reviews"],"readonly",tx=>tx.objectStore("reviews").index("owner").getAll(owner));
export const getReview = (owner,id) => run(["reviews"],"readonly",tx=>tx.objectStore("reviews").get([owner,id]));
export const getMovie = (owner,id) => run(["media"],"readonly",tx=>tx.objectStore("media").get([owner,id]));
export const getCover = (owner,id) => run(["media"],"readonly",tx=>tx.objectStore("media").get([owner,id,"cover"]));
export function cacheCover(owner,id,cover) {
  return run(["reviews","media"],"readwrite",tx=>{
    const exists=tx.objectStore("reviews").getKey([owner,id]);
    exists.onsuccess=()=>{
      if(exists.result) tx.objectStore("media").put(cover,[owner,id,"cover"]);
    };
  });
}
export const saveReview = record => run(["reviews"],"readwrite",tx=>tx.objectStore("reviews").put(record));
export function addVideo(owner,file,offer,source=null) {
  const entry = {owner,id:crypto.randomUUID(),name:file.name,kind:"video",created:Date.now(),
    stage:"saved",offer,callType:source?.callType||"auto",sourceId:source?.id||"",segments:[],offset:0};
  return run(["reviews","media"],"readwrite",tx=>{
    tx.objectStore("media").add(file,[owner,entry.id]);
    return tx.objectStore("reviews").add(entry);
  }).then(()=>entry);
}
export async function archiveCall(owner,recap,offer) {
  const id=recap.callId;
  return navigator.locks.request("call/"+owner+"/"+id,async()=>{
    if (await getReview(owner,id)) return id;
    await saveReview({owner,id,kind:"call",created:Date.now(),name:"Appel du "+new Date().toLocaleString("fr-FR",{day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"}),
      stage:"saved",callType:recap.callType,offer,notes:recap.notes,segments:recap.turns.map(text=>({text,at:null})),complete:true});
    return id;
  });
}
export function removeReview(owner,id) {
  return run(["media","reviews"],"readwrite",tx=>{
    tx.objectStore("media").delete([owner,id]);
    tx.objectStore("media").delete([owner,id,"cover"]);
    return tx.objectStore("reviews").delete([owner,id]);
  });
}
