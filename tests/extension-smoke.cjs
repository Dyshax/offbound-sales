// Run with Playwright Core and Chrome for Testing. All external traffic is intercepted.
const { chromium } = require(process.env.PLAYWRIGHT_CORE_PATH || "playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const { generateKeyPairSync, sign } = require("node:crypto");

const impactQuestion = "Combien de temps ça te prend ?";
const impactVariant = "Sur le dernier devis, tu y as passé combien de temps ?";
const impactPoint = "Temps consacré aux devis";
const quoteReflection = "Si je comprends bien, ça te prend du temps.";
const diagnosisStep = "Frein prioritaire confirmé";
const impactStep = "Conséquence réelle du frein";

function adviceFor({ conversation }) {
  const latest = conversation.at(-1);
  const prospect = conversation.find(turn => turn.text === "Je perds du temps.");
  const seller = conversation.find(turn => turn.speaker === "Vous" && turn.text === "Qu’est-ce qui te bloque ?");
  const hasImpact = latest?.text === "Deux heures par devis.";
  let question = !prospect ? "Pourquoi maintenant ?" : impactQuestion;
  if (hasImpact) question = "Ces deux heures t’empêchent de faire quoi ?";
  if (latest?.text === "Je travaille aussi le dimanche.") question = "Travailles-tu tous les dimanches ?";
  // Deliberately suggest another question even after the seller has just asked one.
  // The coach must keep both windows in listening mode for that turn.
  return {
    phase: "Découverte",
    memoire: "Découverte en cours.",
    pointManquant: prospect ? {
      extraitScript: impactStep,
      libelle: hasImpact ? "Conséquence concrète" : impactPoint
    } : null,
    variante: prospect ? (hasImpact ? "Avec ces deux heures, que ferais-tu ?" : impactVariant) : "",
    question,
    angle: prospect && !hasImpact ? "Fais-lui chiffrer le temps perdu." : "",
    reformulation: prospect ? quoteReflection : "",
    tourReformule: prospect?.id || null,
    echanges: seller ? [
      { question: {tour: seller.id, citation: seller.text},
        reponses: prospect ? [{tour: prospect.id, citation: prospect.text}, {tour: prospect.id, citation: "9000 euros"}] : [],
        statut: prospect ? "repondue" : "en_attente" },
      { question: {tour: seller.id, citation: "Qui signe le devis ?"}, reponses: [], statut: "en_attente" }
    ] : [],
    suivi: prospect ? [
      { extraitScript: diagnosisStep, reponse: { tour: prospect.id, citation: prospect.text } },
      { extraitScript: impactStep, reponse: { tour: prospect.id, citation: "9000 euros" } }
    ] : [],
    faits: prospect ? [
      { sujet: "Douleur", tour: prospect.id, citation: prospect.text },
      { sujet: "Budget", tour: prospect.id, citation: "9000 euros" }
    ] : []
  };
}

async function run() {
  const extension = path.resolve(__dirname, "../extension");
  const profileFolder=process.env.CHROME_TEST_PROFILE_ROOT ? require("node:fs").mkdtempSync(path.join(process.env.CHROME_TEST_PROFILE_ROOT,"smoke-")) : "";
  const context = await chromium.launchPersistentContext(profileFolder, {
    executablePath: process.env.CHROME_FOR_TESTING, headless: true, channel: "chromium",
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension]
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
    assert.equal(manifest.name, "Offbound Sales");
    assert.equal(manifest.action.default_title, "Ouvrir Offbound Sales");
    const extensionURL = worker.url().replace(/worker\.js$/, "");
    const calls = [];
    const pair = generateKeyPairSync("rsa", {modulusLength:2048});
    const jwk = { ...pair.publicKey.export({format:"jwk"}), kid:"fixture", alg:"RS256" };
    let nonce;
    let rejectKey = false;
    let releaseAdvice;
    await context.routeWebSocket("wss://api.openai.com/v1/realtime?intent=transcription", ws => {
      let index = 0, previous = 0, crossings = 0, voiced = 0, partial = false;
      const item = () => ({ item_id: "utterance-" + index });
      ws.send(JSON.stringify({ type: "session.created" }));
      ws.onMessage(message => {
        const event = JSON.parse(message);
        const emit = (type, data) => ws.send(JSON.stringify({ type, ...item(), ...data }));
        if (event.type === "session.update") {
          assert.equal(event.session.audio.input.transcription.model, "gpt-live-transcribe");
          emit("session.updated", { session: event.session });
        } else if (event.type === "input_audio_buffer.append") {
          const bytes = Buffer.from(event.audio, "base64");
          for (let i = 0; i < bytes.length; i += 2) {
            const sample = bytes.readInt16LE(i);
            if (Math.abs(sample) < 200) continue;
            if (previous < 0 && sample > 0) crossings++;
            previous = sample; voiced++;
          }
          if (!partial && voiced > 4000) {
            partial = true;
            emit("conversation.item.input_audio_transcription.delta", {
              delta: crossings * 24000 / voiced > 650 ? "Je perds" : "Qu’est-ce qui"
            });
          }
        } else {
          assert.equal(event.type, "input_audio_buffer.commit");
          emit("input_audio_buffer.committed");
          emit("conversation.item.input_audio_transcription.completed", {
            transcript: crossings * 24000 / voiced > 650 ? "Je perds du temps." : "Qu’est-ce qui te bloque ?"
          });
          index++; previous = crossings = voiced = 0; partial = false;
        }
      });
    });
    await context.route(/^https?:\/\//, async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.hostname === "auth.openai.com") {
        if (url.pathname === "/.well-known/jwks.json") return route.fulfill({json:{keys:[jwk]}});
        assert.equal(url.pathname, "/api/accounts/oauth/token");
        const form = new URLSearchParams(request.postData());
        assert.equal(form.get("client_id"), "approved-test");
        assert.ok(form.get("code_verifier")?.length >= 43);
        const encode = data => Buffer.from(JSON.stringify(data)).toString("base64url");
        const body = encode({alg:"RS256",kid:"fixture"}) + "." + encode({iss:"https://auth.openai.com",aud:"approved-test",sub:"test-user",nonce,exp:Math.floor(Date.now()/1000)+120});
        return route.fulfill({json:{ id_token:body+"."+sign("sha256",Buffer.from(body),pair.privateKey).toString("base64url"),
          access_token:"simulated-plan", expires_in:3600, scope:"chatgpt.tokens.use.direct" }});
      }
      if (url.hostname === "api.openai.com" && url.pathname === "/v1/models") {
        return route.fulfill({json:{models:[{visibility:"list",slug:"test-plan-model"}]}});
      }
      if (url.hostname === "meet.google.com") {
        return route.fulfill({ contentType: "text/html; charset=utf-8", body:
          '<button aria-label="Turn on captions" onclick="this.ariaLabel=\'Turn off captions\';document.querySelector(\'section\').hidden=false">CC</button><section hidden></section>' });
      }
      if (!["api.openai.com", "api.anthropic.com"].includes(url.hostname)) return route.abort();
      if (url.pathname === "/v1/realtime/client_secrets") {
        assert.equal(request.headers().authorization, "Bearer fixture-only");
        return route.fulfill({ json: { value: "temporary-test-token" } });
      }
      const data = request.postDataJSON();
      if (data.stream) {
        assert.equal(request.headers().authorization,"Bearer simulated-plan");
        assert.equal(data.model,"test-plan-model"); assert.equal(data.store,false); assert.ok(Array.isArray(data.input));
        return route.fulfill({ contentType:"text/event-stream", body:'data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed"}\n\n' });
      }
      const input = data.input || data.messages[0].content;
      const coach = input.startsWith("{");
      const prompt = coach ? JSON.parse(input) : null;
      calls.push({ url: url.hostname, prompt, instructions: data.instructions || data.system });
      if (rejectKey) return route.fulfill({ status: 401, json: {} });
      if (prompt?.conversation.at(-1)?.text === "Je travaille aussi le dimanche.") {
        await new Promise(resolve => { releaseAdvice = resolve; });
      }
      const text = coach ? JSON.stringify(adviceFor(prompt)) : "OK";
      const content = [{ type: data.model.startsWith("claude") ? "text" : "output_text", text }];
      return route.fulfill({ json: data.model.startsWith("claude") ? { content } : { output: [{ content }] } });
    });
    const panel = await context.newPage();
    await panel.exposeFunction("captureNonce", value => { nonce = value; });
    await panel.addInitScript(() => {
      if (location.protocol === "chrome-extension:") chrome.identity.getProfileUserInfo = async () => ({ id: "test", email: "test@example.invalid" });
    });
    await panel.goto(extensionURL + "panel.html");
    const capture = async name => {
      if (!process.env.OFFBOUND_PREVIEWS) return;
      await panel.evaluate(() => document.fonts.ready);
      await panel.screenshot({path:path.join(process.env.OFFBOUND_PREVIEWS,name+".png"),animations:"disabled"});
    };
    await panel.locator("#start").waitFor();
    await panel.locator("#callType").selectOption("r2");
    await panel.getByText("Mon associé trouve", {exact:false}).waitFor();
    await panel.locator("[data-preview-memo]").click();
    assert.match(await panel.locator("#exampleCue").innerText(),/Quel a été le retour de votre associé/);
    await panel.locator('[data-example="r1"]').click();
    await panel.locator(".preview-situation select").selectOption("closing");
    assert.match(await panel.locator("#exampleCue").innerText(),/démarrage/);
    assert.equal(await panel.locator("#callType").inputValue(),"r2");
    await panel.locator("#callType").selectOption("auto");
    for (const summary of await panel.locator(".launch-settings summary").all()) {
      await summary.click();
      assert.equal(await summary.evaluate(el=>el.parentElement.open), true);
      await summary.click();
    }
    await panel.locator("#account summary").click();
    await panel.keyboard.press("Escape");
    assert.equal(await panel.locator("#account").evaluate(el=>el.open),false);
    const plan = await panel.evaluate(async () => {
      const {signInChatGPT, planText} = await import("./chatgpt.js");
      chrome.identity.launchWebAuthFlow = async ({url}) => {
        const q = new URL(url).searchParams;
        await window.captureNonce(q.get("nonce"));
        const redirect = new URL(q.get("redirect_uri"));
        redirect.search = new URLSearchParams({ code:"fixture", state:q.get("state") });
        return redirect.href;
      };
      const connection = await signInChatGPT("approved-test");
      const result = await planText(connection, "Test", "Test");
      await chrome.storage.session.remove(connection.handle);
      return result;
    });
    assert.equal(plan,"OK");
    await panel.locator("#start").click(); await panel.locator("#setup").waitFor();
    await capture("connexion");
    assert.equal(await panel.locator("#chatgpt").isDisabled(), true); await panel.locator("#key").fill("fixture-only");
    await panel.locator("#connect button").click(); await panel.locator("#home").waitFor();
    assert.match(await panel.locator("#methodOutline").textContent(), /Trouver ce qui coince/);
    assert.equal(await panel.locator("#saveScript, #script").count(), 0);
    await panel.locator("#offer-offer").fill("Automatisation des devis");
    await panel.locator("#offer-cycle").selectOption("single");
    await panel.locator("#offerEditor .offer-form button").click();
    const meet = await context.newPage();
    await meet.goto("https://meet.google.com/abc-defg-hij"); await meet.bringToFront();
    const tabId = await worker.evaluate(async () => (await chrome.tabs.query({url:"https://meet.google.com/*"}))[0].id);
    const opened = context.waitForEvent("page");
    await panel.evaluate(async id => (await import("./open-coach.js")).openCoach(await chrome.tabs.get(id)), tabId);
    const launched = await opened;
    await launched.waitForURL(extensionURL + "panel.html?meet=" + tabId);
    const launchedURL = launched.url(); await launched.close();
    await panel.goto(launchedURL); await panel.bringToFront(); await panel.locator("#captions").click();
    await panel.getByRole("heading", { name:"Pourquoi maintenant ?" }).waitFor({ timeout: 8000 });
    assert.equal(await panel.locator("#rephrase").isVisible(), false);
    assert.equal(calls.at(-1).url, "api.openai.com");
    await panel.locator("#stop").click(); await panel.bringToFront();
    await panel.waitForFunction(async()=>{
      const {listReviews,ownerOf}=await import("./review-store.js");
      const owner=ownerOf(await chrome.identity.getProfileUserInfo({accountStatus:"ANY"}));
      return (await listReviews(owner)).some(r=>r.kind==="call" && r.segments.length);
    });

    await panel.locator("#account summary").click(); await panel.locator("#change").click();
    await panel.locator("#back").click();
    await panel.goto(extensionURL + "panel.html"); await panel.locator("#home").waitFor();
    await panel.evaluate(() => {
      const ctx = new AudioContext();
      window.fixtureContext = ctx;
      window.channels = [];
      function input(frequency) {
        const oscillator = ctx.createOscillator(), gain = ctx.createGain(), out = ctx.createMediaStreamDestination();
        oscillator.frequency.value = frequency; gain.gain.value = 0;
        oscillator.connect(gain).connect(out); oscillator.start();
        channels.push({ gain, stream: out.stream });
        return out.stream;
      }
      navigator.mediaDevices.getDisplayMedia = async options => {
        if (!options.systemAudio || options.audio.suppressLocalAudioPlayback) throw Error("Invalid share settings");
        if (!navigator.userActivation.isActive) throw new DOMException("Missing share gesture", "InvalidStateError");
        if (window.cancelShare) throw new DOMException("Cancelled", "NotAllowedError");
        await ctx.resume();
        if (window.delayShare) await new Promise(resolve => { window.approveShare = resolve; });
        return window.noSound ? new MediaStream() : input(1000);
      };
      navigator.mediaDevices.getUserMedia = async () => {
        if (window.denyMic) throw new DOMException("Denied", "NotAllowedError");
        return input(300);
      };
    });
    await panel.evaluate(() => { window.cancelShare = true; });
    await panel.locator("#start").click(); await panel.getByText(/Accès refusé/).waitFor();
    await panel.waitForFunction(() => !documentPictureInPicture.window);
    await panel.evaluate(() => { window.cancelShare = false; window.noSound = true; });
    await panel.locator("#start").click(); await panel.getByText(/Aucun son partagé/).waitFor();
    await panel.evaluate(() => { window.noSound = false; window.denyMic = true; });
    await panel.locator("#start").click(); await panel.getByText(/Accès refusé/).waitFor();
    assert.equal(await panel.evaluate(() => channels[0].stream.getAudioTracks()[0].readyState), "ended");
    await panel.waitForFunction(() => !documentPictureInPicture.window);
    await panel.evaluate(() => { window.denyMic = false; window.channels = []; window.delayShare = true; });
    await panel.locator("#start").click();
    // Keep the picker pending. The start gesture must open native PiP even if approval takes a while.
    await panel.waitForFunction(() => documentPictureInPicture.window?.document.querySelector("#question") &&
      typeof window.approveShare === "function", null, {polling: 100, timeout: 6000});
    const tabsDuringCall = context.pages().length;
    await panel.locator('.rail a[href="#videos"]').click();
    await panel.locator("#library").waitFor();
    await panel.locator('.rail a[href="#bilans"]').click();
    await panel.waitForFunction(() => document.querySelector("#title").textContent === "Mes bilans");
    await panel.locator("#directNav").click();
    await panel.locator("#live").waitFor();
    assert.equal(context.pages().length, tabsDuringCall);
    const checkPromptOnly = async () => {
      const state = await panel.evaluate(() => {
        const doc = documentPictureInPicture.window.document;
        return {
          questionVisible: doc.getElementById("question").getClientRects().length > 0,
          memoVisible: doc.querySelector(".floating-record").getClientRects().length > 0,
          expanded: doc.getElementById("memoToggle").getAttribute("aria-expanded")
        };
      });
      assert.deepEqual(state, { questionVisible: true, memoVisible: false, expanded: "false" });
    };
    const openMemo = async () => {
      await panel.evaluate(() => documentPictureInPicture.window.document.getElementById("memoToggle").click());
      assert.equal(await panel.evaluate(() => documentPictureInPicture.window.document
        .getElementById("memoToggle").getAttribute("aria-expanded")), "true");
    };
    const captureMemo = async name => {
      if (!process.env.OFFBOUND_PREVIEWS) return;
      await panel.evaluate(async () => {
        const doc = documentPictureInPicture.window.document;
        const frame = document.createElement("iframe");
        frame.id = "memoCapture";
        frame.style.cssText = "position:fixed;inset:0;z-index:100;width:570px;height:385px;border:0";
        document.body.append(frame);
        const preview = frame.contentDocument;
        const style = preview.createElement("link");
        style.rel = "stylesheet";
        style.href = chrome.runtime.getURL("panel.css");
        const ready = new Promise((resolve,reject) => { style.onload=resolve;style.onerror=reject; });
        preview.head.append(style);
        preview.body.replaceWith(preview.importNode(doc.body,true));
        await ready;
        await preview.fonts.ready;
      });
      const frame = panel.locator("#memoCapture");
      for (const width of [570,390,320]) {
        await frame.evaluate((el,w)=>el.style.width=w+"px",width);
        assert.ok(await frame.evaluate(el=>el.contentDocument.documentElement.scrollWidth<=el.clientWidth));
        await frame.screenshot({path:path.join(process.env.OFFBOUND_PREVIEWS,name+"-"+width+".png")});
      }
      await frame.evaluate(el=>el.remove());
    };
    await checkPromptOnly();
    assert.ok(await panel.evaluate(()=>documentPictureInPicture.window.document.getElementById("memoIntro").hidden));
    await panel.evaluate(() => window.approveShare());
    await panel.locator("#captionStatus").filter({hasText:"connectés"}).waitFor();
    assert.ok(await panel.locator("#micName").textContent());
    assert.equal(await panel.locator("#micMeter").getAttribute("data-heard"), "false");
    assert.equal(await panel.locator("#callMeter").getAttribute("data-heard"), "false");
    await panel.waitForFunction(()=>!documentPictureInPicture.window.document.getElementById("memoIntro").hidden);
    await openMemo();
    await panel.waitForFunction(()=>documentPictureInPicture.window.document.getElementById("phase").textContent.includes("Découverte"));
    assert.equal(await panel.evaluate(()=>documentPictureInPicture.window.document.querySelector("#memoIntro p").innerText), "Pourquoi maintenant ?");
    assert.equal(await panel.locator("#qaList li").count(),0);
    await captureMemo("Memo");
    await panel.evaluate(()=>documentPictureInPicture.window.document.getElementById("memoToggle").click());
    await checkPromptOnly();
    await worker.evaluate(async id => { await chrome.tabs.update(id, { active: true }); }, tabId);
    for (const index of [1, 0]) {
      await panel.evaluate(i => {
        const gain = channels[i].gain.gain, now = fixtureContext.currentTime;
        gain.setValueAtTime(0.4, now + 0.1);
      }, index);
      const source = index === 1 ? "micMeter" : "callMeter";
      await panel.waitForFunction(id => Number(documentPictureInPicture.window.document
        .getElementById(id).dataset.level) > 0, source, {polling: 50});
      if (index === 1) assert.equal(await panel.locator("#callMeter").getAttribute("data-heard"), "false");
      const draft = index === 1 ? "Qu’est-ce qui" : "Je perds";
      await panel.waitForFunction(text => document.querySelector("#turns p")?.textContent.endsWith(text), draft, {polling: 50});
      assert.ok(!calls.some(c => c.prompt?.conversation.some(t => t.text === draft)));
      await panel.evaluate(i => channels[i].gain.gain.setValueAtTime(0, fixtureContext.currentTime), index);
      const final = index === 1 ? "Qu’est-ce qui te bloque ?" : "Je perds du temps.";
      await panel.waitForFunction(text => document.querySelector("#turns p")?.textContent.endsWith(text), final, {polling: 100});
      await panel.waitForFunction(count => document.querySelectorAll("#turns p").length === count,
        index === 1 ? 1 : 2, {polling: 100});
      if (index === 1) {
        await openMemo();
        await panel.waitForFunction(()=>documentPictureInPicture.window.document.querySelector("#memoIntro p").innerText === "Laisse le prospect répondre.");
        assert.equal(await panel.locator("#qaList strong").textContent(),final);
        await captureMemo("Attente");
        await panel.evaluate(()=>documentPictureInPicture.window.document.getElementById("memoToggle").click());
      }
    }
    assert.deepEqual(await panel.locator("#turns b").allTextContents(), ["Prospect", "Vous"]);
    await panel.getByRole("heading", {name:"Combien de temps ça te prend ?"}).waitFor();
    assert.match(await panel.locator("#clientQuote").innerText(), /Je perds du temps/);
    await panel.waitForFunction(question => documentPictureInPicture.window?.document.getElementById("question")?.innerText === question,
      impactQuestion, {polling: 100, timeout: 8000});
    await capture("direct");
    await openMemo();
    assert.equal(await panel.evaluate(() => documentPictureInPicture.window.document
      .getElementById("question").getClientRects().length), 0);
    for (const id of ["micMeter", "callMeter"]) {
      assert.equal(await panel.locator("#" + id).getAttribute("data-heard"), "true");
      assert.equal(await panel.locator("#" + id).getAttribute("data-level"), "0");
    }
    const history = await panel.evaluate(() => {
      const popup = documentPictureInPicture.window.document;
      const factsPane = popup.querySelector(".client-pane").getBoundingClientRect();
      const answersPane = popup.querySelector(".qa-pane").getBoundingClientRect();
      return {qa: popup.getElementById("qaList").innerText, facts: popup.getElementById("facts").innerText,
        sideBySide: factsPane.width > 0 && answersPane.width > 0 && Math.abs(factsPane.top - answersPane.top) <= 1 &&
          answersPane.right <= factsPane.left + 1 && answersPane.top < popup.defaultView.innerHeight,
        emptyHidden: !popup.getElementById("qaEmpty").getClientRects().length};
    });
    assert.ok(history.emptyHidden);
    assert.deepEqual(await panel.evaluate(()=> {
      const doc = documentPictureInPicture.window.document;
      return ["#memoIntro p","#memoIntro small","#qaCount"].map(sel=>doc.querySelector(sel).innerText);
    }), [impactQuestion,"Fais-lui chiffrer le temps perdu.","1"]);
    assert.ok(!history.qa.includes(impactQuestion));
    await captureMemo("En-appel");
    assert.ok(history.sideBySide);
    assert.match(history.qa, /Qu’est-ce qui te bloque/);
    assert.match(history.qa, /Je perds du temps/);
    assert.match(history.facts, /Je perds du temps/);
    assert.doesNotMatch(history.qa, /9000|Qui signe le devis/);
    assert.equal(await worker.evaluate(async id => (await chrome.tabs.get(id)).active, tabId), true);
    await panel.evaluate(() => documentPictureInPicture.window.close());
    await panel.bringToFront(); await panel.locator("#float").waitFor();
    assert.ok(await panel.evaluate(() => channels.every(c => c.stream.getTracks().every(t => t.readyState === "live"))));
    await panel.locator("#float").click();
    await panel.waitForFunction(question => documentPictureInPicture.window?.document.getElementById("question")?.innerText === question,
      impactQuestion, {polling: 100});
    await checkPromptOnly();
    await openMemo();
    assert.equal(await panel.evaluate(() => documentPictureInPicture.window.document.getElementById("qaList").innerText), history.qa);
    await panel.evaluate(() => documentPictureInPicture.window.document.querySelector(".end-call").click());
    await panel.locator("#idle").waitFor();
    await panel.waitForFunction(() => !documentPictureInPicture.window);
    assert.equal(await panel.locator("#audioCheck").isVisible(), false);
    await panel.getByRole("button", {name:"Voir mon débrief"}).click();
    await panel.locator("#debrief").waitFor();
    assert.match(await panel.locator("#recapTurns").textContent(), /Je perds du temps/);
    assert.equal(await panel.locator("#recapQuestions strong").innerText(),"Qu’est-ce qui te bloque ?");
    assert.equal(await panel.locator("#recapQuestions p").innerText(),"Je perds du temps.");
    assert.ok(await panel.evaluate(() => channels.every(c => c.stream.getTracks().every(t => t.readyState === "ended"))));
    await panel.locator("#account summary").click(); await panel.locator("#change").click();
    await panel.getByRole("radio", { name: "Claude" }).check(); await panel.fill("#key", "fixture-only");
    rejectKey = true;
    await panel.locator("#connect button").click(); await panel.getByText(/Vérifie ta clé/).waitFor();
    rejectKey = false;
    await panel.locator("#connect button").click(); await panel.getByText("Claude", { exact: true }).first().waitFor({state:"attached"});
    await panel.locator("#home").waitFor();
    await panel.goto(extensionURL + "panel.html"); await panel.locator("#home").waitFor();
    await panel.locator("#start").click(); await panel.getByText(/Saisis ta clé API OpenAI/).waitFor();
    await meet.reload(); await meet.bringToFront();
    await panel.goto(extensionURL + "panel.html?meet=" + tabId);
    await panel.bringToFront(); await panel.locator("#captions").click();
    await panel.getByRole("heading", { name:"Pourquoi maintenant ?" }).waitFor({ timeout: 8000 });
    await meet.waitForFunction(() => document.querySelector("button").ariaLabel === "Turn off captions");
    await meet.evaluate(() => {
      const section = document.querySelector("section");
      section.setAttribute("role","region"); section.ariaLabel = "Sous-titres";
      section.innerHTML = '<div><span class="NWpY1d">Prospect</span><div class="ygicle">Je perds du temps.</div></div>';
    });
    await panel.getByRole("heading", { name:"Combien de temps ça te prend ?" }).waitFor({ timeout: 12000 });
    assert.equal(await panel.locator("#angle").innerText(), impactPoint);
    assert.equal(await panel.locator("#rephrase").innerText(), impactVariant);
    assert.equal(await panel.locator("#reflection").innerText(), quoteReflection);
    assert.match(await panel.locator("#facts").innerText(), /Je perds du temps/);
    assert.doesNotMatch(await panel.locator("#facts").innerText(), /9000/);
    await checkPromptOnly();
    await openMemo();
    assert.equal(await panel.evaluate(() => documentPictureInPicture.window.document
      .getElementById("audioCheck").getClientRects().length), 0);
    await panel.evaluate(() => documentPictureInPicture.window.document.querySelector(".memo-alternatives summary").click());
    const floating = await panel.evaluate(() => {
      const pip = window.documentPictureInPicture.window;
      return pip && { question:pip.document.getElementById("question").textContent, facts:pip.document.getElementById("facts").textContent,
        quote:pip.document.getElementById("clientQuote").textContent, rephrase:pip.document.getElementById("rephrase").innerText,
        point:pip.document.getElementById("angle").innerText, reflection:pip.document.getElementById("reflection").innerText,
        bullets:pip.document.querySelectorAll("#facts li").length, title:pip.document.title };
    });
    assert.match(floating?.question || "", /Combien de temps/);
    assert.match(floating.facts, /Je perds du temps/);
    assert.equal(floating.title, "Offbound Sales");
    assert.equal(floating.quote, "« Je perds du temps. »");
    assert.equal(floating.rephrase, impactVariant);
    assert.equal(floating.point, impactPoint);
    assert.equal(floating.reflection, quoteReflection);
    assert.equal(floating.bullets, 1);
    await panel.waitForFunction(() => {
      const win = documentPictureInPicture.window;
      const mast = win.document.querySelector(".call-mast");
      return win.getComputedStyle(mast).backgroundColor === "rgb(245, 240, 229)" &&
        mast.querySelector("img").naturalWidth > 0 &&
        ["400", "500", "600"].every(weight => Array.from(win.document.fonts)
          .some(font => font.family === "ZT Nature" && font.weight === weight && font.status === "loaded"));
    }, null, {timeout: 5000});
    assert.equal(await meet.locator("#facts, #question").count(), 0);
    const last = calls.at(-1);
    assert.equal(last.url, "api.anthropic.com");
    assert.match(last.prompt.script, /jusqu|en un appel/i);
    assert.ok(last.instructions.startsWith(require("node:fs").readFileSync(path.join(extension,"prompt-r1.md"), "utf8")));
    assert.equal(last.prompt.offre.offer, "Automatisation des devis");
    assert.equal(last.prompt.typeAppel, "r1");
    assert.deepEqual(last.prompt.conversation.map(x => x.text), ["Je perds du temps."]);
    // Check for even a brief stale suggestion in either window if speech starts during a request.
    await panel.evaluate(() => {
      window.displayed = [];
      for (const doc of [document, documentPictureInPicture.window.document]) {
        new MutationObserver(() => window.displayed.push(doc.getElementById("question").textContent))
          .observe(doc.getElementById("question"), { subtree: true, childList: true, characterData: true });
      }
    });
    const slowRequest = panel.waitForRequest(request => request.url().startsWith("https://api.anthropic.com/") &&
      request.method() === "POST" && JSON.parse(request.postDataJSON().messages[0].content).conversation.at(-1)?.text === "Je travaille aussi le dimanche.");
    await meet.evaluate(() => {
      document.querySelector("section").insertAdjacentHTML("beforeend", '<div><span class="NWpY1d">Prospect</span><div class="ygicle">Je travaille aussi le dimanche.</div></div>');
    });
    await slowRequest;
    const sellerAnalysis = panel.waitForResponse(response => {
      if (!response.url().startsWith("https://api.anthropic.com/") || response.request().method() !== "POST") return false;
      const prompt = JSON.parse(response.request().postDataJSON().messages[0].content);
      return prompt.conversation.at(-1)?.text === "Depuis quand ?";
    });
    await meet.evaluate(() => {
      document.querySelector("section").insertAdjacentHTML("beforeend", '<div><span class="NWpY1d">Vous</span><div class="ygicle">Depuis quand ?</div></div>');
    });
    await panel.locator("#turns").getByText("Depuis quand ?", {exact:false}).waitFor({state:"attached"});
    assert.match(await panel.locator("#clientQuote").innerText(), /Je travaille aussi le dimanche/);
    releaseAdvice();
    await sellerAnalysis;
    await panel.waitForFunction(() => [document, documentPictureInPicture.window.document].every(doc =>
      doc.getElementById("question").textContent === "Laisse le prospect répondre." &&
      !doc.getElementById("angle").textContent && !doc.getElementById("rephrase").textContent));
    await meet.evaluate(() => {
      document.querySelector("section").insertAdjacentHTML("beforeend", '<div><span class="NWpY1d">Prospect</span><div class="ygicle">Deux heures par devis.</div></div>');
    });
    await panel.getByRole("heading", {name: "Ces deux heures t’empêchent de faire quoi ?"}).waitFor({ timeout: 12000 });
    assert.equal(await panel.locator("#angle").innerText(), "Conséquence concrète");
    assert.equal(await panel.locator("#reflection").isVisible(), false);
    assert.ok(!(await panel.evaluate(() => window.displayed)).includes("Travailles-tu tous les dimanches ?"));
    const remembered = calls.at(-1).prompt.suivi;
    assert.ok(remembered.some(point => point.extraitScript === diagnosisStep));
    assert.ok(!remembered.some(point => point.extraitScript === impactStep));
    await panel.locator("#stop").click(); await panel.locator("#idle").waitFor();
    await panel.reload(); await panel.locator("#home").waitFor();
    assert.equal(await panel.locator("#offer-offer").inputValue(), "Automatisation des devis");
    await panel.locator("#account summary").click(); await panel.locator("#logout").click();
    await panel.locator("#setup").waitFor();
    const saved = await panel.evaluate(() => chrome.storage.local.get("account/test"));
    assert.equal(saved["account/test"].offer.cycle, "single"); assert.ok(!saved["account/test"].connection);
    console.log("PASS: action, OAuth, API keys, Meet, automatic audio PiP, background coaching, reopen, stop, verified quotes and logout.");
  } finally { await context.close(); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
