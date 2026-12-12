const assert = require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {execFileSync}=require("node:child_process");
const {chromium}=require(process.env.PLAYWRIGHT_CORE_PATH||"playwright-core");
async function run(){
  const source=path.resolve(__dirname,"../extension");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"offbound-space-")), mp4=path.join(dir,"Appel atelier.mp4");
  const ext=path.join(dir,"extension");fs.cpSync(source,ext,{recursive:true});
  const fix={kind:"improvement",segment:0,quote:"trois heures",title:"Chiffrer l’impact",why:"La fréquence reste ouverte.",action:"Demande la fréquence.",phrase:"Combien de devis par mois ?"};
  // Offscreen documents are outside Playwright's page routes. Stub only external providers in this test package.
  fs.writeFileSync(path.join(ext,"review-engine.html"),fs.readFileSync(path.join(ext,"review-engine.html"),"utf8").replace("review-engine.js","test-engine.js"));
  function providers(fix) {
    const original=fetch;
    globalThis.fetch=async(url,options)=>{
      const target=new URL(url,location.href);
      if(target.origin===location.origin)return original(url,options);
      if(target.origin!=="https://api.openai.com" || options.headers.Authorization!=="Bearer fixture")throw Error("Unexpected request");
      if(target.pathname==="/v1/audio/transcriptions"){
        const clip=options.body.get("file");if(clip.type!=="audio/webm" || clip.size<1200)throw Error("Missing encoded audio");
        const audio=await new OfflineAudioContext(1,1,16000).decodeAudioData(await clip.arrayBuffer());
        if(!audio.getChannelData(0).some(n=>Math.abs(n)>.003))throw Error("La piste audio capturée est silencieuse.");
        if(options.body.get("response_format")!=="verbose_json")throw Error("Missing timecodes");
        return Response.json({segments:[{start:.4,text:"Nous perdons trois heures sur chaque devis."}]});
      }
      if(target.pathname!=="/v1/responses" || !JSON.parse(options.body).input.includes("trois heures"))throw Error("Missing evidence");
      return Response.json({output:[{content:[{type:"output_text",text:JSON.stringify({points:[fix,{...fix,quote:"Phrase inventée"}]})}]}]});
    };
  }
  fs.writeFileSync(path.join(ext,"test-engine.js"),"("+providers.toString()+")("+JSON.stringify(fix)+");await import('./review-engine.js');");
  execFileSync(process.env.TEST_PYTHON||"python",["-c",[
    "import av,sys,math","from array import array","c=av.open(sys.argv[1],'w')",
    "v=c.add_stream('libx264',rate=1);v.width=32;v.height=32;a=c.add_stream('aac',rate=16000);a.layout='mono'",
    "for i in range(3):"," f=av.VideoFrame(32,32,'yuv420p')"," for p in f.planes:p.update(bytes(p.buffer_size))",
    " for packet in v.encode(f):c.mux(packet)","for p in v.encode():c.mux(p)",
    "voice=av.AudioFrame(format='s16',layout='mono',samples=48000);voice.sample_rate=16000",
    "voice.planes[0].update(array('h',[int(2000*math.sin(i/8)) for i in range(48000)]).tobytes())",
    "for p in [*a.encode(voice),*a.encode()]:c.mux(p)","c.close()"].join("\n"),mp4]);
  const profileRoot=process.env.CHROME_TEST_PROFILE_ROOT||os.tmpdir();
  const ctx=await chromium.launchPersistentContext(fs.mkdtempSync(path.join(profileRoot,"offbound-test-")),{executablePath:process.env.CHROME_FOR_TESTING,channel:"chromium",headless:true,
    args:["--load-extension="+ext,"--disable-extensions-except="+ext]});
  try{
    const worker=ctx.serviceWorkers()[0]||await ctx.waitForEvent("serviceworker");
    const base=worker.url().replace(/worker.js$/,"");
    const panel=await ctx.newPage(); await panel.goto(base+"panel.html");await panel.locator("#start").waitFor();
    const owner=await panel.evaluate(async()=>{const p=await chrome.identity.getProfileUserInfo({accountStatus:"ANY"});
      const k=p.id?"account/"+p.id:"localProfile";await chrome.storage.local.set({[k]:{connection:{provider:"openai",key:"fixture"},offer:{cycle:"single",offer:"Audit"}}});return k;});
    ctx.on("weberror",e=>console.error("Browser error",e.error().message));
    const urls=[];ctx.on("request",r=>urls.push(r.url()));
    await ctx.route("https://**/*",r=>r.abort());
    const space=panel, tabCount=ctx.pages().length;
    await panel.evaluate(()=>{window.workspaceTestMarker=true;});
    await panel.locator('[data-studio="video"]').click();
    await space.locator("h1#title").waitFor();assert.equal(space.url(),base+"panel.html#videos");
    assert.equal(ctx.pages().length,tabCount);
    assert.equal(await panel.evaluate(()=>window.workspaceTestMarker),true);
    assert.equal(await panel.locator('[data-studio="video"]').getAttribute("aria-current"),"page");
    assert.equal(await space.locator("#title").innerText(),"Mes vidéos");assert.equal(await space.locator("#items a").count(),0);
    try {await space.locator("#items .empty").waitFor({timeout:4500});} catch(e) {
      console.error("Espace",await space.locator("main").innerText());throw e;
    }
    await space.locator('nav a[href="#bilans"]').click();
    await space.locator(".empty-reviews").waitFor();
    assert.equal(await space.locator('nav a[href="#bilans"]').getAttribute("aria-current"),"page");
    await space.goBack();
    await space.locator("#items .first-video").waitFor();
    await space.goForward();
    await space.locator(".empty-reviews").waitFor();
    assert.equal(await space.evaluate(()=>window.workspaceTestMarker),true);
    await space.locator("#account summary").click();
    await space.locator('[data-studio="compte"]').click();
    await space.locator("#space-offer-cycle").selectOption("single");
    await space.locator("#space-offer-offer").fill("Audit industriel");await space.locator("#spaceOffer .offer-form button").click();
    await space.getByText("Tes infos sont enregistrées.").waitFor();
    await space.locator('#accountPage a[href="#connexion"]').click();
    await space.locator("#setup:not([hidden])").waitFor();
    await space.locator("#back").click();
    await space.locator("#accountPage:not([hidden])").waitFor();
    assert.equal(await space.locator("#space-offer-offer").inputValue(),"Audit industriel");
    await space.locator("#directNav").click();
    await space.locator("#start").waitFor();
    assert.equal(await space.locator("#offerSummary").textContent(),"Audit industriel");
    assert.equal(ctx.pages().length,tabCount);
    await space.locator('nav a[href="#videos"]').click();await space.locator("#items .empty").waitFor();
    const preview=process.env.OFFBOUND_PREVIEWS;
    if(preview){
      await space.setViewportSize({width:1440,height:900});await space.evaluate(()=>document.fonts.ready);
      await space.locator(".first-video-art img").evaluate(img=>img.decode());
      await space.screenshot({path:path.join(preview,"videos-empty-desktop.png")});
      await space.setViewportSize({width:390,height:844});
      await space.screenshot({path:path.join(preview,"videos-empty-mobile.png")});
    }
    const selecting=space.waitForEvent("filechooser");
    await space.getByRole("button",{name:"Choisir un fichier"}).click();await (await selecting).setFiles(mp4);
    try{await space.locator("#movie[src]").waitFor({timeout:5000});}catch(e){
      console.error("Import",space.url(),await space.locator("#status").textContent(),await space.locator("#profile").textContent());throw e;
    }
    await space.waitForFunction(()=>document.querySelector("#movie").readyState>=1);
    assert.equal(await space.locator("#name").innerText(),"Appel atelier.mp4");
    const recordURL=space.url();
    assert.match(recordURL,/\/panel\.html#videos\/[a-f0-9-]{36}$/);
    assert.equal(await space.locator("#spaceBack").getAttribute("href"),"#videos");
    await space.locator("#run").click();
    await space.waitForFunction(()=>document.querySelector("#reviewPhase").textContent.includes("Transcription en cours"));
    await space.close();
    const reopened=await ctx.newPage();
    const legacyURL=new URL("espace.html"+new URL(recordURL).hash,base);
    await reopened.goto(legacyURL.href);
    await reopened.waitForURL(recordURL);
    try{await reopened.locator("#points article").first().waitFor({timeout:30000});}catch(e){
      console.error("État du bilan",await reopened.locator("#reviewPhase").textContent(),await reopened.locator("#status").textContent(),urls.filter(u=>u.startsWith("https://")).map(x=>new URL(x).pathname));
      throw e;
    }
    assert.equal(await reopened.locator("#points article").count(),1);
    assert.match(await reopened.locator("#points").innerText(),/Combien de devis/);
    await reopened.locator("#points .jump").click();
    assert.ok(await reopened.locator("#movie").evaluate(v=>v.currentTime>=0.38));
    await reopened.locator('nav a[href="#bilans"]').click();await reopened.locator(".entry").waitFor();
    await reopened.locator("#reviewSearch").fill("ATELIER");
    assert.equal(await reopened.locator(".entry:visible").count(),1);
    await reopened.locator("#reviewFilter").selectOption("r2");
    await reopened.locator("#noReviewMatch").waitFor();
    await reopened.locator("#clearReviews").click();
    assert.equal(await reopened.locator(".entry:visible").count(),1);
    assert.equal(await reopened.locator(".entry").count(),1);await reopened.reload();await reopened.locator(".entry").waitFor();
    await reopened.locator('nav a[href="#videos"]').click();
    const firstCard=reopened.locator(".video-card");
    await firstCard.locator(".video-cover img").waitFor();await firstCard.locator(".video-duration").waitFor();
    const originalId=recordURL.split("/").at(-1);
    await reopened.evaluate(async({owner,originalId})=>{
      const {getMovie,addVideo,saveReview}=await import("./review-store.js");
      const file=await getMovie(owner,originalId);
      const second=await addVideo(owner,new File([file],"Découverte_équipe_Nord.mp4",{type:"video/mp4"}),{});
      await saveReview({...second,callType:"r1"});
    },{owner,originalId});
    await reopened.reload();await reopened.locator(".video-card").nth(1).waitFor();
    assert.match(await reopened.locator(".video-name").first().innerText(),/Découverte équipe Nord/);
    await reopened.locator("#videoSearch").fill("decouverte");assert.equal(await reopened.locator(".video-card:visible").count(),1);
    await reopened.locator("#videoFilter").selectOption("ready");await reopened.getByText("Aucune vidéo trouvée").waitFor();
    await reopened.getByRole("button",{name:"Effacer les filtres"}).click();assert.equal(await reopened.locator(".video-card:visible").count(),2);
    for(const width of [320,768,1440]){
      await reopened.setViewportSize({width,height:900});
      assert.equal(await reopened.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,"Vidéothèque "+width);
    }
    if(preview){
      await reopened.locator(".video-card .video-cover img").nth(1).waitFor();
      await reopened.screenshot({path:path.join(preview,"videos-gallery-desktop.png")});
    }
    await reopened.evaluate(async({owner,originalId})=>{
      const {listReviews,removeReview}=await import("./review-store.js");
      for(const item of await listReviews(owner))if(item.id!==originalId)await removeReview(owner,item.id);
    },{owner,originalId});
    await reopened.locator('nav a[href="#bilans"]').click();await reopened.locator(".entry").waitFor();
    const count=await reopened.evaluate(async()=>{const {listReviews}=await import("./review-store.js");return (await listReviews("account/other")).length;});
    assert.equal(count,0);
    await reopened.locator(".entry").click();
    assert.equal(await reopened.locator("#spaceBack").getAttribute("href"),"#bilans");
    reopened.once("dialog",d=>d.accept());await reopened.locator("#delete").click();
    await reopened.locator(".empty").waitFor();
    await reopened.locator('nav a[href="#videos"]').click();
    await reopened.locator(".first-video").waitFor();
    await reopened.locator("#library").evaluate(el=>{
      const dt=new DataTransfer();dt.items.add(new File(["hello"],"notes.txt",{type:"text/plain"}));
      el.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}));
    });
    assert.match(await reopened.locator("#status").innerText(),/vidéo ou audio/);
    await reopened.locator("#library").evaluate(el=>{
      const dt=new DataTransfer();dt.items.add(new File(["fixture"],"Test audio.wav",{type:"audio/wav"}));
      el.dispatchEvent(new DragEvent("dragenter",{bubbles:true,cancelable:true,dataTransfer:dt}));
      el.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt}));
    });
    await reopened.getByRole("heading",{name:"Test audio.wav"}).waitFor();
    assert.ok(!urls.some(u=>/^https?:\/\/(127\.|localhost)/.test(u)));
    console.log("PASS: extension-only navigation, playable MP4, background transcription, grounded advice, timecodes, profile isolation and deletion.");
  } finally {await ctx.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
