import {archiveCall} from "./review-store.js";
import { requestText, nextQuestion, isClientTurn, isSellerQuestion, updateExchanges } from "./coach.js";
import { startCallAudio } from "./call-audio.js";
import { signInChatGPT } from "./chatgpt.js";
import { showSpace } from "./espace.js";

import { method, offerForm, bindPreview, showMethod, detectType, initialType, typeLabel } from "./sales.js";

const $ = id => document.getElementById(id);
let user, config, connection, session, floating, clientId, access = 0;
let preparation = null, linkedOffer = null;
const currentOffer = () => preparation?.offer || linkedOffer?.offer || config?.offer || {};
let studioContext = "", studioOrigin = "", lastRecap = null, transfer = null, archived = null;
const workspaceTitles = {coach:"Coach en direct", videos:"Analyse vidéo", bilans:"Mes bilans", compte:"Mon compte", connexion:"Connexion IA"};
const spaceRoute = /^(?:compte|(?:videos|bilans)(?:\/[a-f0-9-]{36})?)$/;
const profile = () => chrome.identity.getProfileUserInfo({ accountStatus: "ANY" });
const slot = () => user.id ? "account/" + user.id : "localProfile";
function notice(text = "") {
  const inLauncher = !$("coachView").hidden && !$("home").hidden && !$("idle").hidden && !$("settings").open;
  const region = $("notice");
  (inLauncher ? $("launchFeedback") : $("pageFeedback")).append(region);
  region.textContent = text; region.hidden = !text;
}
const launchTitle = $("idleTitle").cloneNode(true);
const launchHint = $("idleHint").textContent;
const prospectHint = $("clientQuote").textContent;
function view(name) {
  for (const id of ["setup", "home"]) $(id).hidden = id !== name;
  $("account").open = false;
  $("account").hidden = name !== "home" || Boolean(session);
  $("key").value = "";
  notice();
}
function home() {
  view("home");
  displayOffer();
  $("transcriptionKeyField").hidden = !connection || connection.provider === "openai";
  $("captions").hidden = !connection || !new URL(location.href).searchParams.has("meet");
  $("connected").textContent = {openai:"OpenAI",claude:"Claude",chatgpt:"Forfait ChatGPT"}[connection?.provider] || "À configurer";
  $("logout").hidden = !connection;

}
function setup() {
  view("setup"); $("back").hidden = false;
  $("connect").elements.namedItem("provider").value = connection?.provider === "claude" ? "claude" : "openai";
}
function workspaceRoute(focus = false) {
  const hash = location.hash.slice(1).toLowerCase();
  const inSpace = spaceRoute.test(hash);
  const section = inSpace ? hash.split("/")[0] : hash === "connexion" && !session ? "connexion" : "coach";
  const atCoach = section === "coach";
  document.body.dataset.route = section;
  document.title = atCoach ? "Offbound Sales" : workspaceTitles[section] + " · Offbound Sales";
  $("account").open = false;
  for (const link of document.querySelectorAll(".rail nav a, #account a[href='#compte']")) {
    if (link.hash === "#" + (section === "connexion" ? "coach" : section)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  $("coachView").hidden = inSpace;
  if (user && !inSpace) {
    if (section === "connexion" && $("setup").hidden) setup();
    else if (atCoach && $("home").hidden) home();
  }
  $("account").hidden = !user || Boolean(session) || section === "connexion";
  showSpace(inSpace ? hash : "", focus);
  if (focus) {
    window.scrollTo(0,0);
    if (!inSpace) $("main").focus({preventScroll:true});
  }
}
function openConnection() {
  if (session) return;
  if (location.hash !== "#connexion") history.pushState({fromWorkspace:true}, "", "#connexion");
  workspaceRoute();
  $("key").focus();
}
function closeConnection() {
  if (location.hash !== "#connexion") { home(); return; }
  if (history.state?.fromWorkspace) history.back();
  else {
    history.replaceState(null, "", "#coach");
    workspaceRoute(true);
  }
}
async function identify() {
  const ticket = ++access;
  finish(); linkedOffer = null; setContext(""); resetDebrief(); $("account").hidden = true; user = null; connection = null; config = null;
  $("callType").value = "auto"; $("home").hidden = true; $("setup").hidden = true;
  const current = await profile();
  if (ticket !== access) return;
  const key = current.id ? "account/" + current.id : "localProfile";
  const saved = (await chrome.storage.local.get(key))[key] || {};
  if (ticket !== access) return;
  const { script: retiredScript, ...settings } = saved;
  user = current; config = settings; connection = settings.connection;
  if (connection?.provider === "chatgpt" && !(await chrome.storage.session.get(connection.handle))[connection.handle]) connection = null;
  const linked = await chrome.runtime.sendMessage({type:"linked-offer"}).catch(() => null);
  if (ticket !== access) return;
  linkedOffer = linked;
  home();
  workspaceRoute();
}
async function persist(next) {
  await chrome.storage.local.set({ [slot()]: next });
  config = next;
}
function finish(message = "") {
  const call = session;
  session = null;
  $("transcriptionKey").value = "";
  if (call) {
    clearTimeout(call.timer); clearInterval(call.clock); call.controller.abort(); call.port?.disconnect();
    if (call.turns.size) { prepareDebrief(call); setContext(""); $("callType").value = "auto"; }
  }
  floating?.close(); floating = null;
  $("audioCheck").hidden = true; $("micName").textContent = "";
  $("angle").textContent = ""; $("facts").replaceChildren();
  paintExchanges(document, []);
  $("reflection").textContent = "";
  $("phase").textContent = ""; $("rephrase").textContent = ""; $("rephrase").parentElement.hidden = true;
  $("clientQuote").textContent = prospectHint; $("clientQuote").classList.remove("spoken");
  $("clientQuote").hidden = false;
  $("actionLabel").textContent = "Question à poser";
  $("live").hidden = true; $("idle").hidden = false; $("settings").hidden = false; $("account").hidden = false;
  $("turns").replaceChildren(); $("question").textContent = ""; $("activity").textContent = "";
  if (message) notice(message);
}
async function stopCall() {
  const call = session;
  if (!call || call.ending) return;
  call.ending = true;
  let message = "Appel terminé.";
  if (call.stopAudio) {
    listen("Le coach termine la transcription.");
    try { await call.stopAudio(); } catch (error) { message = error.message; }
  }
  if (session === call) finish(message);
}
function resetDebrief() {
  lastRecap = null; transfer = null; archived = null;
  $("debrief").hidden = true; $("showDebrief").hidden = true;
  $("showDebrief").setAttribute("aria-expanded", "false");
  $("recapMemory").textContent = ""; $("recapFacts").replaceChildren(); $("recapTurns").replaceChildren();
  $("recapQuestions").replaceChildren();
  $("idleTitle").replaceChildren(...launchTitle.cloneNode(true).childNodes);
  $("idleHint").textContent = launchHint;
  $("start").classList.remove("secondary"); $("startLabel").textContent = "Lancer le coach";
}
function prepareDebrief(call) {
  $("idleTitle").textContent = "Dernier appel";
  $("idleHint").textContent = "Retrouve les échanges de cet appel dans cet onglet.";
  $("recapMemory").textContent = call.memory;
  $("recapMemory").hidden = !call.memory;
  paintFacts($("recapFacts"), call.facts);
  $("recapFactsTitle").hidden = !call.facts.size;
  $("recapQuestionsTitle").hidden = !call.echanges.length;
  paintQuestionList($("recapQuestions"), call.echanges, true);
  const turns = [...call.turns.values()].sort((a, b) => a.id - b.id);
  lastRecap = {
    callId: call.id, callType: call.kind, priorId: call.kind === "r2" ? call.prior?.id : null,
    sourceAccount: call.sourceAccount, anchor: [...call.facts.values()][0]?.citation || "",
    notes: [call.memory, ...[...call.facts.values()].map(f => f.sujet + " · " + f.citation)].filter(Boolean).join("\n\n"),
    turns: turns.map(t => t.speaker + " · " + t.text)
  };
  transfer = null;
  if(call.owner) {
    archived=archiveCall(call.owner,lastRecap,call.offer);
    archived.catch(()=>notice("Le bilan n’a pas pu être enregistré. Rouvre-le pour réessayer."));
  }
  $("recapTurns").replaceChildren(...turns.map(turn => {
    const item = document.createElement("li"), speaker = document.createElement("b");
    speaker.textContent = turn.speaker;
    item.append(speaker, " · " + turn.text); return item;
  }));
  $("debrief").querySelector("details").open = !call.memory && !call.facts.size && !call.echanges.length;
  $("debrief").hidden = true; $("showDebrief").hidden = false;
  $("showDebrief").textContent = "Voir mon débrief"; $("showDebrief").setAttribute("aria-expanded", "false");
  $("start").classList.add("secondary"); $("startLabel").textContent = "Lancer un nouvel appel";
}
function paintFacts(list, facts) {
  const doc = list.ownerDocument;
  list.replaceChildren(...[...facts.values()].reverse().map(f => {
    const li = doc.createElement("li"), title = doc.createElement("b");
    title.textContent = f.sujet;
    li.title = f.speaker;
    li.append(title, " · « " + f.citation + " »"); return li;
  }));
}
function paintExchanges(doc, exchanges) {
  doc.getElementById("qaCount").textContent = exchanges.length ? String(exchanges.length) : "";
  doc.getElementById("qaEmpty").hidden = exchanges.length > 0;
  paintQuestionList(doc.getElementById("qaList"), [...exchanges].reverse());
}
function paintQuestionList(list, exchanges, ended = false) {
  const doc = list.ownerDocument;
  const items = exchanges.map((exchange,index) => {
    const item = doc.createElement("li"), question = doc.createElement("strong");
    question.textContent = exchange.question.citation;
    item.append(question);
    for (const reply of exchange.reponses) {
      const response = doc.createElement("p");
      response.textContent = reply.citation;
      item.append(response);
    }
    if (!exchange.reponses.length || exchange.statut === "partielle") {
      const status = doc.createElement("small");
      status.textContent = exchange.reponses.length ? "À préciser" :
        ended || index > 0 ? "Aucune réponse identifiée" : "En attente de réponse";
      item.append(status);
    }
    return item;
  });
  list.replaceChildren(...items);
}
function refreshRecord(call) {
  const docs = floating && !floating.closed ? [document, floating.document] : [document];
  for (const doc of docs) {
    paintFacts(doc.getElementById("facts"), call.facts);
    hideRepeatedQuote(doc,call);
    paintExchanges(doc, call.echanges);
  }
}
function hideRepeatedQuote(doc,call) {
  const quote = doc.getElementById("clientQuote");
  quote.hidden = [...call.facts.values()].some(f =>
    f.tour === call.client?.id && quote.textContent === "« " + f.citation + " »");
}
const inputMeters = ["micMeter", "callMeter"];
function paintInput(doc, channel, input) {
  const meter = doc.getElementById(inputMeters[channel]);
  const status = input.muted ? "piste muette" : input.level ? "son reçu" :
    input.heard ? "silence, son déjà reçu" : "en attente de son";
  meter.dataset.level = String(input.level);
  meter.dataset.heard = String(input.heard);
  meter.dataset.muted = String(input.muted);
  const label = (channel === 0 ? "Micro" : "Son de l’appel") + " · " + input.label + " · " + status;
  meter.title = label; meter.setAttribute("aria-label", label);
  meter.dataset.signal = input.muted ? "Muet" : input.heard ? "Son reçu" : "En attente";
  if (channel === 0) doc.getElementById("micName").textContent = "Micro utilisé · " + input.label;
}
function updateInput(call, channel) {
  if (session !== call || !call.inputs[channel].label) return;
  const docs = floating && !floating.closed ? [document, floating.document] : [document];
  for (const doc of docs) {
    doc.getElementById("audioCheck").hidden = !call.inputs.every(source => source.label);
    paintInput(doc, channel, call.inputs[channel]);
    if (doc !== document) refreshMemoIntro(doc,call);
  }
}
function renderFloating() {
  if (!floating || floating.closed || !session) return;
  const doc = floating.document;
  for (const id of ["question","angle","actionLabel","rephrase","reflection"]) doc.getElementById(id).textContent = $(id).textContent;
  const phase = $("phase").textContent;
  doc.getElementById("phase").textContent = phase.startsWith(typeLabel("auto") + " · ") ? phase.split(" · ").slice(1).join(" · ") : phase;
  doc.getElementById("rephrase").parentElement.hidden = $("rephrase").parentElement.hidden;
  syncQuote(doc);
  doc.querySelector(".coach-error").textContent = session.failed ? $("activity").textContent : "";
  doc.querySelector("#again").hidden = !session.failed;
}
function refreshMemoIntro(doc,call) {
  const ready = call.inputs ? call.inputs.every(input => input.label && !input.muted)
    : $("captionStatus").textContent === "Sous-titres actifs";
  const card = doc.getElementById("memoIntro");
  card.hidden = !ready || call.failed || call.ending;
  if (card.hidden) return;
  const suggest = $("actionLabel").textContent === "Question à poser" && !call.audioBusy && !call.partials.size;
  const opening = !call.turns.size && !call.audioDrafts.size;
  const label = suggest ? (opening ? "Pour ouvrir l’appel" : "Ta prochaine question") : "Conseil du coach";
  const cue = suggest ? $("question").textContent :
    call.audioBusy || call.partials.size ? "Écoute la suite de l’échange." :
    opening ? "Tu mènes l’appel, je te souffle les questions." : $("question").textContent;
  const tip = suggest && call.advice?.revision === call.revision ? call.advice.result.angle : "";
  if (card.querySelector("p").textContent === cue && card.querySelector("small").textContent === tip &&
      card.querySelector("strong").textContent === label) return;
  card.querySelector("strong").textContent = label;
  card.querySelector("p").textContent = cue;
  card.querySelector("small").textContent = tip;
  card.scrollTop = 0;
}
function syncQuote(doc) {
  const quote = doc.getElementById("clientQuote");
  quote.textContent = $("clientQuote").textContent;
  quote.classList.toggle("spoken", $("clientQuote").classList.contains("spoken"));
  if (session) {
    hideRepeatedQuote(doc,session);
    refreshMemoIntro(doc,session);
  }
}
async function openFloating() {
  const call = session;
  if (!call || (floating && !floating.closed)) return;
  if (!window.documentPictureInPicture) throw new Error("Fenêtre flottante indisponible dans cette version de Chrome.");
  const win = await window.documentPictureInPicture.requestWindow({ width: 440, height: 212, disallowReturnToOpener: true });
  if (session !== call) { win.close(); return; }
  floating = win;
  const doc = win.document;
  doc.title = "Offbound Sales";
  // The detached document can block links back to extension assets.
  const css = doc.createElement("style");
  const sheet = document.querySelector('link[href="panel.css"]').sheet;
  css.textContent = Array.from(sheet.cssRules)
    .filter(rule => rule.type !== CSSRule.FONT_FACE_RULE)
    .map(rule => rule.cssText).join("\n");
  doc.head.append(css);
  for (const [style, weight] of [["Regular", "400"], ["Medium", "500"], ["SemiBold", "600"]]) {
    loadFloatingFont(win, style, weight).catch(() => {}); // Keep the system fallback if loading fails.
  }
  doc.body.className = "floating";
  doc.documentElement.lang = "fr";
  doc.body.append(document.querySelector(".call-sheet").cloneNode(true));
  const record = doc.createElement("div");
  record.className = "floating-record";
  record.id = "floatingRecord"; record.hidden = true;
  record.append(doc.querySelector(".qa-pane"), doc.querySelector(".client-pane"));
  doc.querySelector(".cards").append(record);
  const typeControl = $("liveType").closest("label").cloneNode(true);
  const select = typeControl.querySelector("select"); select.id = "floatingType"; select.value = call.manual;
  select.onchange = () => { $("liveType").value = select.value; $("liveType").onchange(); };
  const intro = doc.createElement("div");
  intro.id = "memoIntro";
  intro.hidden = true;
  intro.setAttribute("role","status");
  intro.append(doc.createElement("strong"), doc.createElement("p"), doc.createElement("small"), document.querySelector(".voice-print").cloneNode(true));
  record.prepend(intro);
  const logo = document.querySelector(".wordmark img");
  if (logo.complete && logo.naturalWidth) {
    const canvas = document.createElement("canvas");
    canvas.width = 48; canvas.height = 48;
    canvas.getContext("2d").drawImage(logo, 0, 0, 48, 48);
    doc.querySelector(".call-brand img").src = canvas.toDataURL();
  }
  const mast = doc.querySelector(".call-mast");
  const memoTitle = doc.createElement("h2");
  memoTitle.className = "memo-title"; memoTitle.textContent = "Mémo de l’appel";
  mast.replaceChildren(mast.querySelector("img"), doc.getElementById("actionLabel"), memoTitle, doc.getElementById("phase"), typeControl);
  const alternatives = doc.createElement("details"), summary = doc.createElement("summary");
  alternatives.className = "memo-alternatives"; summary.textContent = "Détail du conseil";
  alternatives.append(summary, doc.querySelector(".gap"), doc.querySelector(".rephrase"));
  record.querySelector(".client-pane").append(alternatives);
  const footer = doc.createElement("footer"), status = doc.createElement("p"), stop = doc.createElement("button"), again = doc.createElement("button");
  status.className = "fine coach-error"; stop.className = "end-call"; again.className = "text";
  stop.textContent = "Terminer"; stop.onclick = stopCall;
  again.id = "again"; again.textContent = "Réessayer"; again.onclick = () => $("retry").click();
  const memo = doc.createElement("button");
  memo.id = "memoToggle"; memo.className = "text"; memo.textContent = "Mémo";
  memo.setAttribute("aria-expanded", "false"); memo.setAttribute("aria-controls", record.id);
  let compactSize;
  memo.onclick = () => {
    const opening = record.hidden;
    if (opening) compactSize = { width: win.innerWidth, height: win.innerHeight };
    record.hidden = !opening;
    doc.body.classList.toggle("memo-open", opening);
    memo.setAttribute("aria-expanded", String(opening));
    memo.textContent = opening ? "Prompteur" : "Mémo";
    const width = opening ? Math.max(compactSize.width, 570) : compactSize.width;
    const height = opening ? Math.max(compactSize.height, 385) : compactSize.height;
    try { win.resizeBy(width - win.innerWidth, height - win.innerHeight); } catch {
      // Keep the memo usable at the current size when resizing is restricted.
    }
  };
  footer.append($("audioCheck").cloneNode(true), status, again, memo, stop); doc.body.append(footer);
  win.addEventListener("pagehide", () => { if (floating === win) { floating = null; $("float").hidden = false; } }, { once: true });
  $("float").hidden = true; renderFloating();
}
async function launchFloating(call) {
  $("float").hidden = true;
  try {
    await openFloating();
  } catch {
    if (session !== call) return;
    $("float").hidden = !window.documentPictureInPicture;
    notice(window.documentPictureInPicture
      ? "Clique sur « Ouvrir la fenêtre flottante » pour placer le coach au-dessus de ta visio."
      : "La fenêtre flottante est indisponible dans ce navigateur. Le coach continue dans cet onglet.");
  }
}
async function loadFloatingFont(win, style, weight) {
  const response = await fetch(chrome.runtime.getURL(`fonts/ZTNature-${style}.woff2`));
  const font = new win.FontFace("ZT Nature", await response.arrayBuffer(), { weight });
  await font.load();
  if (!win.closed) win.document.fonts.add(font);
}
function showTurns(call) {
  const turns = [...call.turns.values(), ...call.audioDrafts.values()];
  $("turns").replaceChildren(...turns.sort((a,b) => b.id-a.id).slice(0,8).map(t => {
    const p = document.createElement("p"), b = document.createElement("b");
    b.textContent = t.speaker; p.append(b, t.text); return p;
  }));
}
function showLiveQuote(call) {
  let latest = call.client;
  for (const turn of call.audioDrafts.values()) {
    if (isClientTurn(turn) && (!latest || turn.id >= latest.id)) latest = turn;
  }
  $("clientQuote").textContent = latest ? "« " + latest.text + " »" : prospectHint;
  $("clientQuote").classList.toggle("spoken", Boolean(latest));
  hideRepeatedQuote(document,call);
  if (floating && !floating.closed) syncQuote(floating.document);
}
function listen(message) {
  $("actionLabel").textContent = "Écoute";
  $("question").textContent = message;
  $("angle").textContent = ""; $("reflection").textContent = "";
  $("rephrase").textContent = ""; $("rephrase").parentElement.hidden = true;
  renderFloating();
}
function presentAdvice(call) {
  if (call.audioBusy || call.partials.size || call.advice?.revision !== call.revision) return;
  const result = call.advice.result;
  if (!call.turns.size && call.kind === "r2" && call.prior?.opening) {
    result.question = call.prior.opening;
    result.phase = "Reprise du R1";
  }
  $("phase").textContent = [typeLabel(call.kind), result.phase].filter(Boolean).join(" · ");
  if (!result.question) {
    const wait = { prospect: "Laisse le prospect répondre.", commercial: "Réponds à la question du prospect." };
    listen(wait[result.attente] || "Écoute la suite de l’échange.");
    return;
  }
  $("actionLabel").textContent = "Question à poser";
  $("question").textContent = result.question;
  call.last = result.question;
  $("angle").textContent = result.pointManquant;
  $("rephrase").textContent = result.variante;
  $("rephrase").parentElement.hidden = !result.variante;
  $("reflection").textContent = result.source && result.source.id === call.client?.id &&
    result.source.text === call.client.text ? result.reformulation : "";
  renderFloating();
}
function schedule(call) {
  if (call.ending || call.audioBusy || call.timer || call.busy || call.failed || call.partials.size || call.advice?.revision === call.revision) return;
  call.timer = setTimeout(() => { call.timer = null; advise(call); }, 180);
}
async function advise(call) {
  if (session !== call || call.ending || call.audioBusy || call.busy || call.failed || call.partials.size || call.advice?.revision === call.revision) return;
  call.busy = true;
  const revision = call.revision, strategy = call.strategy;
  const conversation = [...call.turns.values()].sort((a,b) => a.id-b.id).slice(-28);
  $("activity").textContent = "Le coach lit l’échange…"; $("retry").hidden = true;
  try {
    const cycle = method.cycles[call.offer.cycle] || method.cycles.flex;
    const script = call.kind === "r2" ? [...method.stages.r2, method.guide.r2, cycle].join("\n") : cycle;
    const result = await nextQuestion(connection, { script,
      typeAppel: call.kind, offre: call.offer, notesRendezVous: call.context, bilanR1: call.kind === "r2" ? call.prior : null,
      memoire: call.memory, faitsConnus: [...call.facts.values()].slice(-24), questionPrecedente: call.last,
      suivi: call.suivi, echanges: call.echanges, conversation }, call.controller.signal);
    if (session !== call) return;
    // A later speaker can start while the coach is reading. Retain verified
    // progress from an intact transcript, but only display advice for the latest turn.
    if (strategy !== call.strategy || conversation.some(t => call.turns.get(t.id)?.text !== t.text || call.partials.has(t.id))) return;
    call.memory = result.memoire; call.suivi = result.suivi;
    const finalTurns = [...call.turns.values()].filter(t => !call.partials.has(t.id));
    call.echanges = updateExchanges(result.echanges, finalTurns);
    for (const fact of result.faits) {
      const key = fact.sujet.toLocaleLowerCase("fr");
      call.facts.delete(key); call.facts.set(key, fact);
    }
    refreshRecord(call);
    call.advice = { revision, result };
    presentAdvice(call);
    $("activity").textContent = "";
  } catch (e) {
    if (session !== call || call.revision !== revision || call.partials.size) return;
    call.failed = true; $("activity").textContent = e.message; $("retry").hidden = false;
  } finally {
    call.busy = false;
    if (session === call) renderFloating();
    if (session === call && call.revision !== revision) schedule(call);
  }
}
function receiveTurn(call, message) {
  if (session !== call) return;
  if (message.error) { finish(message.error); return; }
  if (message.status) { $("captionStatus").textContent = message.status; renderFloating(); }
  const t = message.turn || message.partial;
  if (!t) return;
  const previous = call.turns.get(t.id);
  if (message.partial) call.partials.add(t.id);
  else {
    const wasPartial = call.partials.delete(t.id);
    if (!wasPartial && previous?.text === t.text && previous.speaker === t.speaker) return;
  }
  call.turns.set(t.id, t);
  if (isClientTurn(t) && (!call.client || t.id >= call.client.id) && (t.id !== call.client?.id || t.text !== call.client?.text)) {
    call.client = t;
    $("clientQuote").textContent = "« " + t.text + " »"; $("clientQuote").classList.add("spoken");
    $("clientQuote").hidden = false;
  }
  if (previous && previous.text !== t.text) {
    for (const [subject, fact] of call.facts) {
      if (fact.tour === t.id && !t.text.includes(fact.citation)) call.facts.delete(subject);
    }
  }
  if (call.turns.size > 100) call.turns.delete(call.turns.keys().next().value);
  showTurns(call);
  if (message.turn) {
    call.echanges = updateExchanges(call.echanges, [t]);
    if (call.manual === "auto" && !call.prior && !call.detected) {
      const signal = detectType(t.text);
      if (signal) { call.detected = signal; changeType(call, signal); }
    }
    call.revision++;
    schedule(call);
  }
  if (message.turn || (previous && previous.text !== t.text)) refreshRecord(call);
  if (message.turn || isClientTurn(t) || isSellerQuestion(t)) {
    const latest = [...call.turns.values()].reduce((a, b) => a.id > b.id ? a : b);
    listen(isSellerQuestion(latest) ? "Laisse le prospect répondre." : "Le coach écoute l’échange.");
  } else renderFloating();
}
function changeType(call, kind) {
  if (call.kind === kind) return;
  if ((call.kind === "r2") !== (kind === "r2")) call.suivi = [];
  call.kind = kind; call.strategy++; call.revision++;
  call.advice = null; call.failed = false;
  $("phase").textContent = typeLabel(kind);
  listen("Le coach reprend le fil de l’échange.");
  schedule(call);
}
$("liveType").onchange = () => {
  if (!session) return;
  session.manual = $("liveType").value;
  const other = floating?.document.getElementById("floatingType");
  if (other) other.value = session.manual;
  const kind = session.manual === "auto" && !session.prior && session.detected ? session.detected :
    initialType(session.manual, session.prior, session.offer.cycle);
  changeType(session, kind);
};
function newCall() {
  const offer = currentOffer();
  const manual = $("callType").value, prior = preparation?.prior || null;
  const kind = initialType(manual, prior, offer.cycle);
  $("liveType").value = manual;
  $("phase").textContent = typeLabel(kind);
  const started = performance.now();
  const updateClock = () => {
    const seconds = Math.floor((performance.now()-started)/1000);
    $("elapsed").dateTime = "PT" + seconds + "S";
    $("elapsed").textContent = [Math.floor(seconds/60),seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
  };
  updateClock();
  return { id: crypto.randomUUID(), clock:setInterval(updateClock,1000), context: studioContext, offer, kind, manual, prior, strategy: 0, detected: "",
    owner: slot(), sourceAccount: preparation?.account || linkedOffer?.account || "", revision: 0, turns: new Map(), partials: new Set(), facts: new Map(), suivi: [], echanges: [],
    last: "", memory: "", controller: new AbortController(), audioDrafts: new Map() };
}
async function startCaptions() {
  if (session) return;
  const meetId = Number(new URL(location.href).searchParams.get("meet"));
  const call = newCall();
  session = call;
  try {
    notice();
    $("captionStatus").textContent = "Connexion à Meet…"; $("question").textContent = "Lecture du script…";
    const popupReady = launchFloating(call);
    const tab = meetId ? await chrome.tabs.get(meetId).catch(() => null) : null;
    if (session !== call) return;
    if (!/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:[/?#]|$)/i.test(tab?.url || "")) {
      finish("Ouvre l’onglet de ton appel Google Meet, puis clique sur l’icône Offbound Sales dans Chrome."); return;
    }
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["meet.js"] });
    if (session !== call) return;
    const port = chrome.tabs.connect(tab.id, { name: "offbound-meet", frameId: 0 });
    call.port = port;
    $("live").hidden = false; $("idle").hidden = true; $("settings").hidden = true; $("account").hidden = true;
    $("captionStatus").textContent = "Connexion à Meet…"; $("question").textContent = "Lecture du script…";
    $("phase").textContent = typeLabel(call.kind); $("retry").hidden = true;
    paintFacts($("facts"), call.facts); renderFloating();
    port.onDisconnect.addListener(() => {
      const error = chrome.runtime.lastError;
      if (session === call) finish(error ? "Connexion à Meet perdue. Relance le coach." : "L’onglet de l’appel a été fermé ou rechargé.");
    });
    port.onMessage.addListener(message => receiveTurn(call, message));
    await popupReady;
    if (session !== call) return;
    if (floating) await chrome.tabs.update(tab.id, { active: true });
    await advise(call);
  } catch (e) {
    if (session === call) finish("Impossible de démarrer dans cet onglet. Rejoins l’appel Meet et réessaie.");
  }
}
async function startAudio() {
  if (session) return;
  if (!connection) { openConnection(); return; }
  const key = connection.provider === "openai" ? connection.key : $("transcriptionKey").value.trim();
  if (!key) { notice("Saisis ta clé API OpenAI pour transcrire l’audio."); $("transcriptionKey").focus(); return; }
  const call = newCall();
  session = call;
  notice();
  call.inputs = Array.from({ length: 2 }, () => ({ label: "", muted: false, level: 0, heard: false }));
  $("live").hidden = false; $("idle").hidden = true; $("settings").hidden = true; $("account").hidden = true;
  $("float").hidden = false; $("retry").hidden = true;
  $("captionStatus").textContent = "Choisis la source et autorise ton micro.";
  $("actionLabel").textContent = "Partage audio";
  $("question").textContent = "Choisis ta visio et active le partage du son.";
  try {
    // Ask for capture before PiP consumes the launch click. Never wait for the picker between the two requests.
    const audioReady = startCallAudio(key, call.controller.signal,
      turn => {
        if (session !== call) return;
        call.audioDrafts.delete(turn.id);
        if (turn.text) receiveTurn(call, { turn }); else showTurns(call);
        showLiveQuote(call);
      },
      error => { if (session === call) finish(error); },
      (busy, speaker) => {
        if (session !== call) return;
        call.audioBusy = busy;
        if (busy) listen(speaker === "Prospect" ? "Le coach écoute le prospect." : "Le coach écoute l’échange.");
        else if (!busy && !call.ending) { presentAdvice(call); schedule(call); }
      }, {
        onPartial(turn) {
          if (session !== call || !turn.text) return;
          call.audioDrafts.set(turn.id, turn);
          showTurns(call);
          showLiveQuote(call);
        },
        onConnecting() {
          if (session !== call) return;
          $("actionLabel").textContent = "Connexion";
          $("captionStatus").textContent = $("question").textContent = "Connexion au direct OpenAI…";
          renderFloating();
        },
        onMicroRequest() {
          if (session !== call) return;
          $("actionLabel").textContent = "Microphone";
          $("captionStatus").textContent = $("question").textContent = "Autorise ton micro dans Chrome.";
          renderFloating();
        },
        onSource(channel, label, muted) {
          const input = call.inputs[channel];
          input.label = label || (channel === 0 ? "Microphone par défaut de Chrome" : "Audio partagé");
          input.muted = muted;
          if (muted) input.level = 0;
          updateInput(call, channel);
        },
        onLevel(channel, amplitude) {
          const input = call.inputs[channel];
          const level = amplitude < 0.028 ? 0 : amplitude < 0.12 ? 1 : amplitude < 0.35 ? 2 : 3;
          if (input.level === level) return;
          input.level = level;
          if (level) input.heard = true;
          updateInput(call, channel);
        }
      });
    [call.stopAudio] = await Promise.all([audioReady, launchFloating(call)]);
    if (session !== call) return;
    $("transcriptionKey").value = "";
    $("captionStatus").textContent = "Micro et visio connectés";
    if (!call.turns.size && !call.audioBusy) {
      if (call.kind === "r2" && call.prior?.opening) {
        $("phase").textContent = "R2 · Reprise du R1"; $("actionLabel").textContent = "Question à poser";
        $("question").textContent = call.prior.opening;
      } else listen("En attente de la première prise de parole.");
    }
    renderFloating();
    await advise(call);
  } catch (e) {
    if (session === call) finish(e.message);
  }
}
function action(id, handler, event = "click") {
  $(id).addEventListener(event, async e => {
    e.preventDefault();
    const button = event === "submit" ? e.submitter || $(id).querySelector("button") : $(id);
    button.disabled = true;
    try { await handler(); } catch (err) { notice(err.message); } finally {
      button.disabled = false;
      if ((id === "start" || id === "captions") && !session && !$("home").hidden) button.focus();
    }
  });
}
action("float", openFloating);
const fillOffer = offerForm($("offerEditor"), async offer => {
  if (preparation || linkedOffer) throw Error("Modifie cette fiche dans le studio.");
  await persist({ ...config, offer });
  $("offerSummary").textContent = offer.offer || "Mon cycle de vente";
});
function displayOffer() {
  const offer = currentOffer();
  fillOffer(offer);
  $("offerSummary").textContent = offer.offer || "Renseigner mon offre";
  $("offerEditor").hidden = Boolean(preparation || linkedOffer);
  $("linkedOffer").hidden = !preparation && !linkedOffer;
}
function drawVoicePrint() {
  const group = $("ribbons");
  const strands = [
    [0,171, 120,170, 172,38, 289,152, 404,270, 460,360, 568,151, 633,26, 701,40, 806,184],
    [0,144, 151,250, 184,266, 306,159, 441,42, 459,8, 553,133, 639,246, 664,368, 806,128],
    [0,152, 132,118, 188,233, 301,180, 408,130, 450,-80, 588,116, 670,232, 735,314, 806,117]
  ];
  for (let i=0; i<=96; i++) {
    const t=i/96, u=1-t;
    const xy=strands[0].map((x,j)=> (u*u*x + 2*t*u*strands[1][j] + t*t*strands[2][j]).toFixed(2));
    const line=document.createElementNS(group.namespaceURI,"path");
    line.setAttribute("d","M"+xy.slice(0,2).join(" ")+" C"+xy.slice(2).join(" "));
    line.setAttribute("stroke-opacity",String(.32+.54*Math.pow(Math.abs(2*t-1),2)));
    line.setAttribute("stroke-width",".85");
    group.append(line);
  }
}
drawVoicePrint();
bindPreview(document.querySelector(".coach-preview"));
function syncPreview() {
  const kind = $("callType").value === "r2" || ($("callType").value === "auto" && preparation?.prior) ? "r2" : "r1";
  document.querySelector('[data-example="'+kind+'"]').click();
}
$("callType").addEventListener("change",syncPreview);
showMethod($("methodOutline"));
$("skipToMain").onclick = event => {
  event.preventDefault();
  $("main").focus();
};
function setContext(value, prep = null) {
  studioContext = value; preparation = prep;
  $("callContext").textContent = [prep?.prior && "R1 · " + prep.prior.name, value].filter(Boolean).join("\n") || (prep ? "Fiche offre du studio" : "");
  $("studioContext").hidden = !value && !prep;
  $("callType").value = prep?.manual || "auto";
  syncPreview();
  if (config) displayOffer();
}
$("clearContext").onclick = () => setContext("");
document.addEventListener("click", event => {
  if (!$("account").contains(event.target)) $("account").open = false;
  const link = event.target.closest("a[href='#connexion']");
  if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    if (session) {
      location.hash = "coach";
      notice("Termine l’appel pour changer de connexion IA.");
    } else openConnection();
  }
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && $("account").open) {
    $("account").open = false;
    $("account").querySelector("summary").focus();
  }
});
action("archiveRecap", async () => {
  const recap = lastRecap;
  if (!recap) return;
  let id;
  try { id=await (archived ||= archiveCall(slot(),recap,currentOffer())); }
  catch { if(recap===lastRecap) archived=null; throw Error("Impossible de conserver ce bilan dans Chrome. Réessaie."); }
  if(recap===lastRecap) location.hash = "bilans/"+id;
});
action("exportRecap", async () => {
  if (!lastRecap || !studioOrigin) return;
  transfer = { ticket: crypto.randomUUID(), until: Date.now() + 20 * 60000 };
  await chrome.tabs.create({url: new URL("/#bilan=" + transfer.ticket, studioOrigin).href});
});
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "read-recap" || !transfer || message.ticket !== transfer.ticket) return;
  if (!sender.tab || sender.frameId !== 0 || new URL(sender.url).origin !== studioOrigin) return;
  reply(transfer.until > Date.now() && lastRecap ? { recap: lastRecap } : { error: "Le lien a expiré. Rouvre le débrief depuis le coach." });
});
action("showDebrief", () => {
  const opening = $("debrief").hidden;
  $("debrief").hidden = !opening; $("showDebrief").setAttribute("aria-expanded", String(opening));
  $("showDebrief").textContent = opening ? "Masquer le débrief" : "Voir mon débrief";
});
async function useConnection(candidate) {
  const previous = config.connection;
  await persist({ ...config, connection: candidate }); connection = candidate;
  if (previous?.handle && previous.handle !== candidate.handle) await chrome.storage.session.remove(previous.handle);
  home();
  if (!currentOffer().offer) $("settings").open = true;
  closeConnection();
}
action("chatgpt", async () => {
  const ticket = access, candidate = await signInChatGPT(clientId);
  try {
    await requestText(candidate, "Réponds uniquement OK.", "Test de connexion.");
    if (ticket !== access) throw new Error("Le profil Chrome a changé.");
    await useConnection(candidate); notice("Ton forfait ChatGPT alimente maintenant le coach.");
  } catch (e) { await chrome.storage.session.remove(candidate.handle); throw e; }
});
action("connect", async () => {
  const ticket = access, candidate = { provider: $("connect").elements.namedItem("provider").value, key: $("key").value.trim() };
  if (!candidate.key) throw new Error("Saisis ta clé API.");
  notice("Test de la clé en cours…");
  await requestText(candidate, "Réponds uniquement OK.", "Test de connexion.");
  const current = await profile();
  if (ticket !== access || current.id !== user?.id) return;
  await useConnection(candidate);
}, "submit");
action("back", closeConnection); action("change", openConnection);
action("logout", async () => {
  if (connection?.handle) await chrome.storage.session.remove(connection.handle);
  await persist(config.offer ? {offer:config.offer} : {});
  await identify(); openConnection(); notice("Connexion IA effacée de ce profil.");
});
action("start", startAudio); action("captions", startCaptions); action("stop", stopCall);
action("retry", () => { if (session) { session.failed = false; return advise(session); } });
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area!=="local" || !user || !changes[slot()] || !config)return;
  const next=changes[slot()].newValue||{};
  if(JSON.stringify(config.offer)!==JSON.stringify(next.offer)){
    config={...config,offer:next.offer};displayOffer();
  }
});
chrome.identity.onSignInChanged.addListener(() => identify().catch(e => notice(e.message)));
window.addEventListener("hashchange", () => workspaceRoute(true));
window.addEventListener("pagehide", () => finish());
try {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  ({ clientId } = await (await fetch(chrome.runtime.getURL("chatgpt-client.json"))).json());
  $("chatgpt").disabled = !clientId;
  if (clientId) $("planInfo").textContent = "Utilise ton forfait éligible et autorise Offbound Sales dans la fenêtre OpenAI.";

  const studio = await (await fetch("studio.json")).json();
  studioOrigin = studio.origin && new URL(studio.origin).protocol === "https:" ? studio.origin : "";
  $("studioFoot").hidden = !studioOrigin;
  $("exportRecap").hidden = !studioOrigin;
  if (studioOrigin) for (const link of document.querySelectorAll("[data-hosted]")) {
    const route = link.dataset.hosted === "accueil" ? "videos" : link.dataset.hosted;
    link.href = new URL("/#" + route, studioOrigin);
    link.target = "_blank";
    link.rel = "noopener";
  }
  const url = new URL(location.href);
  if (url.searchParams.has("connexion")) {
    url.searchParams.delete("connexion");url.hash="connexion";
    history.replaceState(null, "", url);
  }
  await identify();
  const handoff = new URL(location.href).searchParams.get("preparation");
  if (handoff && /^[a-f0-9-]{36}$/.test(handoff)) {
    const key = "prep/" + handoff;
    const data = (await chrome.storage.session.get(key))[key];
    await chrome.storage.session.remove(key);
    const updatedURL = new URL(location.href);
    updatedURL.searchParams.delete("preparation");
    history.replaceState(history.state, "", updatedURL);
    if (data?.expires > Date.now() && data.profile === user.id) {
      if (data.preparation) linkedOffer = {offer:data.preparation.offer, account:data.preparation.account};
      setContext(data.context, data.preparation);
    }
  }
} catch (e) { notice("Initialisation impossible. " + e.message); }
