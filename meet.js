// Injected only after the seller starts a call. A port ties capture to the open panel.
(() => {
  if (globalThis.offboundMeetReady) return;
  globalThis.offboundMeetReady = true;
  let active = false;
  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== "offbound-meet") return;
    if (active) { port.postMessage({ error: "Un coach suit déjà cet appel." }); port.disconnect(); return; }
    active = true;
    const rows = new Map();
    const meeting = location.pathname;
    let sequence = 0, enabledHere = false, previousStatus = "", stopped = false;
    const region = '[role="region"][aria-label*="caption" i], [role="region"][aria-label*="sous-titre" i], [role="region"][aria-label*="sous titre" i], .a4cQT';
    const ccButton = (on) => [...document.querySelectorAll("button[aria-label], [role=button][aria-label]")]
      .find(b => (on ? /turn off captions|désactiver les sous.titres/i : /turn on captions|activer les sous.titres/i)
        .test(b.ariaLabel) && (on || !/désactiver/i.test(b.ariaLabel)));
    function emit(row) {
      if (row.sent === row.text || !row.text || stopped) return;
      row.sent = row.text;
      port.postMessage({ turn: { id: row.id, speaker: row.speaker, text: row.text.slice(-2400) } });
    }
    function update(node, speaker, text) {
      const clean = text.replace(/\s+/g, " ").trim();
      if (!clean) return;
      let row = rows.get(node);
      if (!row || row.speaker !== speaker) {
        if (row) { clearTimeout(row.timer); emit(row); }
        row = { id: ++sequence, speaker: speaker.slice(0, 100) };
        rows.set(node, row);
      }
      if (row.text === clean) return;
      clearTimeout(row.timer);
      row.text = clean;
      port.postMessage({ partial: { id: row.id, speaker: row.speaker, text: clean.slice(-2400) } });
      row.timer = setTimeout(() => emit(row), 1250);
    }
    function scan() {
      if (location.pathname !== meeting || document.querySelector('button[aria-label*="Rejoin" i], button[aria-label*="Rejoindre à nouveau" i]')) {
        port.postMessage({ error: "Appel terminé." }); return;
      }
      const box = document.querySelector(region);
      const known = [...(box || document).querySelectorAll(".ygicle, .bh44bd")];
      for (const speech of known) {
        let row = speech.parentElement;
        while (row && row !== box && row !== document.body && !row.querySelector(".NWpY1d, .KcIKyf")) row = row.parentElement;
        const speaker = row && row !== box && row !== document.body
          ? row.querySelector(".NWpY1d, .KcIKyf")?.textContent?.trim()
          : "";
        update(speech, speaker || "Intervenant", speech.textContent);
      }
      if (box && !known.length) {
        // Find the smallest row containing a speaker and spoken text, including nested spans.
        const leaves = [...box.querySelectorAll("div,span")].filter(n => !n.children.length && n.textContent.trim());
        const processed = new Set();
        for (const leaf of leaves) {
          let row = leaf.parentElement;
          while (row && row !== box && row.innerText.trim() === leaf.innerText.trim()) row = row.parentElement;
          if (!row || (row === box && box.children.length > 2) || processed.has(row)) continue;
          const lines = row.innerText.trim().split(/\n+/).map(s => s.trim()).filter(Boolean);
          if (lines.length >= 2 && lines[0].length <= 100) {
            processed.add(row); update(row, lines[0], lines.slice(1).join(" "));
          }
        }
      }
      for (const [node, row] of rows) if (!node.isConnected) {
        clearTimeout(row.timer); emit(row); rows.delete(node);
      }
      if (!box && !known.length && !enabledHere) {
        const button = ccButton(false);
        if (button) { button.click(); enabledHere = true; }
      }
      const status = box || known.length || ccButton(true) ? "Sous-titres actifs" : "Active les sous-titres (CC) dans Meet.";
      if (status !== previousStatus) { port.postMessage({ status }); previousStatus = status; }
    }
    scan();
    const interval = setInterval(scan, 550);
    port.onDisconnect.addListener(() => {
      stopped = true; active = false;
      clearInterval(interval);
      for (const row of rows.values()) clearTimeout(row.timer);
      if (enabledHere) ccButton(true)?.click();
    });
  });
})();
