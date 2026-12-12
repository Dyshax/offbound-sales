(async () => {
  const button = document.getElementById("openExtension");
  if (!button || location.pathname !== "/") return;
  // Chrome match patterns omit ports. Confirm the exact studio before binding.
  const linked = await chrome.runtime.sendMessage({ type: "check-studio" });
  if (!linked?.ok) return;
  document.documentElement.dataset.extension = "connected";
  button.hidden = false;
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type !== "studio-offer" || sender.id !== chrome.runtime.id || !message.account) return;
    fetch("/api/preparation", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({account:message.account})})
      .then(response => response.ok ? response.json() : null).then(reply, () => reply(null));
    return true;
  });
  const confirm = document.getElementById("confirmImport");
  confirm.addEventListener("click", async event => {
    const ticket = /^#bilan=([a-f0-9-]{36})$/.exec(location.hash)?.[1];
    if (!event.isTrusted || !ticket || confirm.disabled) return;
    const name = document.getElementById("importName");
    if (!name.reportValidity()) return;
    confirm.disabled = true;
    const status = document.getElementById("importStatus");
    status.textContent = "Enregistrement…";
    try {
      const { recap, error } = await chrome.runtime.sendMessage({type:"read-recap",ticket}) || {};
      if (!recap) throw Error(error || "Rouvre le débrief depuis l’onglet du coach.");
      const account = document.getElementById("importAccount").dataset.account;
      const response = await fetch("/api/reviews/direct", {method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...recap, account, outcome:document.getElementById("outcome").value, name:name.value.trim()})});
      if (!response.ok) throw Error((await response.text()).slice(0,180));
      const { id } = await response.json();
      document.getElementById("importDialog").close();
      location.replace("#bilans/" + id);
    } catch(error) {
      status.textContent = error.message.includes("Receiving end") ? "Garde l’onglet du coach ouvert et réessaie." : error.message;
    } finally { confirm.disabled = false; }
  });
  button.addEventListener("click", async event => {
    if (!event.isTrusted || button.disabled) return;
    const context = document.getElementById("context").value.trim().slice(0, 3000);
    const status = document.getElementById("extensionStatus");
    button.disabled = true;
    try {
      const studio = document.getElementById("studio");
      const response = await fetch("/api/preparation", { method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({account:studio.dataset.account, priorId:studio.dataset.prior || null}) });
      if (!response.ok) { status.textContent = await response.text(); return; }
      const preparation = await response.json();
      preparation.manual = document.getElementById("callType").value;
      const reply = await chrome.runtime.sendMessage({ type: "open-coach", context, preparation });
      if (!reply?.ok) throw Error();
      status.textContent = "Le coach est ouvert dans Chrome.";
    } catch {
      status.textContent = "Recharge le studio pour reconnecter l’extension.";
    } finally { button.disabled = false; }
  });
})().catch(() => {});
