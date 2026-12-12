import {planText} from "./chatgpt.js";
import {getReview,saveReview,ownerOf} from "./review-store.js";
import {openCoach} from "./open-coach.js";
chrome.action.onClicked.addListener(openCoach);
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

const studioConfig = fetch(chrome.runtime.getURL("studio.json")).then(response => response.json());
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!sender.tab || sender.frameId !== 0 || !["check-studio", "open-coach"].includes(message?.type)) return;
  (async () => {
    const { origin } = await studioConfig;
    if (new URL(sender.url).origin !== origin || new URL(sender.url).pathname !== "/") return { ok: false };
    if (message.type === "check-studio") return { ok: true };
    if (typeof message.context !== "string" || message.context.length > 3000) return { ok: false };
    if (!message.context && !message.preparation) {
      await openCoach(sender.tab);
      return { ok: true };
    }
    const id = crypto.randomUUID(), key = "prep/" + id;
    const profile = await chrome.identity.getProfileUserInfo({accountStatus:"ANY"});
    if (message.preparation?.account) {
      await chrome.storage.session.set({["studioLink/" + profile.id]: {tab:sender.tab.id, account:message.preparation.account}});
    }
    const old = await chrome.storage.session.get(null);
    const expired = Object.keys(old).filter(k => k.startsWith("prep/") && old[k].expires <= Date.now());
    if (expired.length) await chrome.storage.session.remove(expired);
    await chrome.storage.session.set({ [key]: { context: message.context, preparation: message.preparation, profile: profile.id, expires: Date.now() + 60000 } });
    try {
      await chrome.tabs.create({ url: chrome.runtime.getURL("panel.html?preparation=" + id), windowId: sender.tab.windowId });
    } catch (error) { await chrome.storage.session.remove(key); throw error; }
    return { ok: true };
  })().then(reply, () => reply({ ok: false }));
  return true;
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "linked-offer" || sender.url?.split(/[?#]/)[0] !== chrome.runtime.getURL("panel.html")) return;
  (async () => {
    const profile = await chrome.identity.getProfileUserInfo({accountStatus:"ANY"});
    const key = "studioLink/" + profile.id, link = (await chrome.storage.session.get(key))[key];
    if (!link) return null;
    return chrome.tabs.sendMessage(link.tab, {type:"studio-offer", account:link.account}, {frameId:0});
  })().then(value => reply(value || null), () => reply(null));
  return true;
});

const workspacePage=chrome.runtime.getURL("panel.html");
const enginePage=chrome.runtime.getURL("review-engine.html");
let creating;
async function ensureEngine(){
  if(creating) return creating;
  creating=(async()=>{
    const found=await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[enginePage]});
    if(!found.length) await chrome.offscreen.createDocument({url:"review-engine.html",reasons:["BLOBS"],
      justification:"Extraire la piste audio et terminer l’analyse des enregistrements après la fermeture de l’espace."});
  })();
  try{await creating;}finally{creating=null;}
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  const page=sender.url?.split(/[?#]/)[0];
  if(sender.id!==chrome.runtime.id || !(message?.type==="review-start" && page===workspacePage ||
       ["review-credentials","review-plan-text"].includes(message?.type) && page===enginePage)) return;
  (async()=>{
    const owner=ownerOf(await chrome.identity.getProfileUserInfo({accountStatus:"ANY"}));
    if(owner!==message.owner)throw Error("Le profil Chrome a changé.");
    const config=(await chrome.storage.local.get(owner))[owner]||{};
    if(message.type==="review-plan-text"){
      if(config.connection?.provider!=="chatgpt")throw Error("Reconnecte ton compte ChatGPT.");
      return {text:await planText(config.connection,message.instructions,message.input)};
    }
    const keyName="review-audio/"+owner;
    if(message.type==="review-credentials"){
      const audioKey=config.connection?.provider==="openai"?config.connection.key:(await chrome.storage.session.get(keyName))[keyName];
      return {connection:config.connection,audioKey};
    }
    if(typeof message.id!=="string")throw Error("Bilan inconnu.");
    const record=await getReview(owner,message.id);
    if(!record)throw Error("Bilan introuvable dans ce profil.");
    if(message.start && record.stage!=="working"){
      if(record.stage==="ready")return {ok:true};
      if(!config.connection)throw Error("Connecte ton IA dans le coach.");
      if(record.kind==="video" && !record.complete && config.connection.provider!=="openai"){
        if(!message.key)throw Error("Saisis la clé OpenAI pour la transcription.");
        await chrome.storage.session.set({[keyName]:message.key});
      }
      record.stage="working";record.error="";await saveReview(record);
    }
    if(record.stage!=="working")return {ok:true};
    try{
      await ensureEngine();
      let result;
      for(let i=0;i<12 && !result?.ok;i++){
        result=await chrome.runtime.sendMessage({type:"review-run-engine",owner,id:record.id}).catch(()=>null);
        if(!result?.ok) await new Promise(resolve=>setTimeout(resolve,100));
      }
      if(!result?.ok)throw Error("Le moteur d’analyse ne répond pas. Réessaie.");
    }catch(e){record.stage="failed";record.error=e.message;await saveReview(record);throw e;}
    return {ok:true};
  })().then(reply,e=>reply({ok:false,error:e.message}));
  return true;
});
