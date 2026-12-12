export async function openCoach(tab) {
  const url = new URL(chrome.runtime.getURL("panel.html"));
  if (tab.url?.startsWith("https://meet.google.com/")) url.searchParams.set("meet", tab.id);
  const views = (await chrome.runtime.getContexts({contextTypes:["TAB"],windowIds:[tab.windowId]}))
    .filter(view => view.frameId === 0 && view.documentUrl?.split(/[?#]/)[0] === chrome.runtime.getURL("panel.html"));
  const existing = views.find(view => view.tabId === tab.id) ||
    views.find(view => view.documentUrl.split("#")[0] === url.href);
  if (existing) {
    const update = { active:true };
    const destination = new URL(existing.documentUrl);
    if (destination.hash && destination.hash !== "#coach") {
      destination.hash = "coach";
      update.url = destination.href;
    }
    await chrome.tabs.update(existing.tabId, update);
  }
  else await chrome.tabs.create({ url: url.href, windowId: tab.windowId, index: tab.index + 1 });
}
