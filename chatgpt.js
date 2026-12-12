// Public OAuth client only. Enable after OpenAI registers the HTTPS callback and grants plan usage.
const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const planScope = "chatgpt.tokens.use.direct";
const utf8 = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
const decode = str => Uint8Array.from(atob(str.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));

async function json(url, options = {}) {
  const response = await fetch(url, { credentials:"omit", redirect:"error", referrerPolicy:"no-referrer", signal:AbortSignal.timeout(18000), ...options });
  if (!response.ok) throw new Error("ChatGPT a refusé la demande (" + response.status + "). Vérifie ton accès au forfait.");
  return response.json();
}
async function tokens(params) {
  return json(issuer + "/api/accounts/oauth/token", { method:"POST", body:new URLSearchParams({ ...params, resource }) });
}
async function verifyIdentity(token, clientId, nonce) {
  const [head, payload, signature] = token.split(".");
  const read = data => JSON.parse(new TextDecoder().decode(decode(data)));
  const header = read(head), claims = read(payload);
  const { keys } = await json(issuer + "/.well-known/jwks.json");
  const jwk = keys.find(k => k.kid === header.kid && k.kty === "RSA");
  if (!jwk || header.alg !== "RS256") throw new Error("Signature du compte ChatGPT inconnue.");
  const key = await crypto.subtle.importKey("jwk", jwk, {name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  const signed = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decode(signature), utf8.encode(head + "." + payload));
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!signed || claims.iss !== issuer || !aud.includes(clientId) || (aud.length > 1 && claims.azp !== clientId) ||
      !claims.sub || claims.nonce !== nonce || !Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now()) {
    throw new Error("Identité ChatGPT non vérifiée.");
  }
}
function sessionTokens(data, previous = {}) {
  if (!data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0 ||
      !(data.scope || previous.scope || "").split(" ").includes(planScope)) {
    throw new Error("Le compte n’a pas autorisé l’utilisation du forfait ChatGPT.");
  }
  return { access: data.access_token, refresh: data.refresh_token || previous.refresh, scope: data.scope || previous.scope,
    expires: Date.now() + data.expires_in * 1000 };
}
export async function signInChatGPT(clientId) {
  if (!clientId) throw new Error("L’autorisation OpenAI pour Offbound Sales est nécessaire.");
  const redirect = chrome.identity.getRedirectURL("chatgpt"), verifier = random(), state = random(), nonce = random();
  const challenge = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(verifier))));
  const params = new URLSearchParams({ client_id:clientId, redirect_uri:redirect, response_type:"code", resource,
    scope:"openid profile email offline_access resource.invoke " + planScope, state, nonce, code_challenge:challenge, code_challenge_method:"S256" });
  const callback = await chrome.identity.launchWebAuthFlow({ url:issuer + "/api/accounts/authorize?" + params, interactive:true });
  const url = new URL(callback);
  if (url.origin + url.pathname !== redirect || url.searchParams.get("state") !== state) throw new Error("Retour de connexion invalide.");
  if (url.searchParams.has("error") || !url.searchParams.get("code")) throw new Error("Connexion ChatGPT annulée ou refusée.");
  const data = await tokens({ grant_type:"authorization_code", client_id:clientId, code:url.searchParams.get("code"), code_verifier:verifier, redirect_uri:redirect });
  await verifyIdentity(data.id_token || "", clientId, nonce);
  const credentials = sessionTokens(data);
  const catalog = await json(resource + "/models", { headers:{Authorization:"Bearer " + credentials.access} });
  const models = (catalog.models || []).filter(m => m.visibility === "list" && m.slug);
  const model = (models.find(m => m.slug === "gpt-6.2-sol") || models[0])?.slug;
  if (!model) throw new Error("Aucun modèle disponible sur ce forfait ChatGPT.");
  const handle = "chatgpt/" + crypto.randomUUID();
  await chrome.storage.session.set({ [handle]:credentials });
  return { provider:"chatgpt", clientId, handle, model };
}
export async function planText(connection, instructions, input, signal) {
  const { handle, clientId, model } = connection;
  const token = await navigator.locks.request(handle, async () => {
    let creds = (await chrome.storage.session.get(handle))[handle];
    if (!creds) throw new Error("Reconnecte ton compte ChatGPT dans Connexion IA.");
    if (Date.now() + 30000 >= creds.expires) {
      if (!creds.refresh) throw new Error("Ta session a expiré. Reconnecte ChatGPT.");
      creds = sessionTokens(await tokens({ grant_type:"refresh_token", client_id:clientId, refresh_token:creds.refresh }), creds);
      await chrome.storage.session.set({ [handle]:creds });
    }
    return creds.access;
  });
  const timeout = AbortSignal.timeout(30000);
  const reply = await fetch(resource + "/responses", { method:"POST", credentials:"omit", redirect:"error",
    headers:{"Content-Type":"application/json",Authorization:"Bearer " + token},
    body:JSON.stringify({ model, instructions, input:[{role:"user",content:input}], store:false, stream:true }),
    signal:signal ? AbortSignal.any([signal,timeout]) : timeout });
  if (!reply.ok) throw new Error("Forfait ChatGPT indisponible (" + reply.status + "). Vérifie ta session et tes limites.");
  let text = "", completed = false;
  for (const line of (await reply.text()).split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim(); if (!data || data === "[DONE]") continue;
    const event = JSON.parse(data);
    if (event.type === "response.output_text.delta") text += event.delta;
    if (event.type === "response.completed") completed = true;
    if (event.type === "response.failed" || event.type === "error") throw new Error("ChatGPT n’a pas pu terminer sa réponse.");
  }
  if (!text || !completed) throw new Error("Réponse ChatGPT interrompue.");
  return text;
}
