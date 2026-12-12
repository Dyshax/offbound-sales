export const method = await fetch(new URL("./method.json", import.meta.url)).then(response => {
  if (!response.ok) throw Error("La méthode Offbound est indisponible.");
  return response.json();
});

const fields = [
  ["offer", "Que vends-tu ?", "Automatisation de la création de devis"],
  ["audience", "À qui ?", "Équipes commerciales de PME"],
  ["result", "Quel résultat vises-tu ?", "Réduire le temps passé sur chaque devis"],
  ["delivery", "Livrables", "Ce que ton client reçoit"],
  ["price", "Prix et conditions", "Tarifs et modalités que tu peux annoncer"],
  ["proof", "Cas client", "Un résultat concret que tu peux citer"]
];
const cycleLabels = { flex: "Selon le prospect", single: "En un appel", two: "En deux appels" };
export function offerForm(root, save, idPrefix = "offer") {
  const form = document.createElement("form");
  form.className = "offer-form";
  for (const [key, title, placeholder] of fields) {
    const label = document.createElement("label"), input = document.createElement("textarea");
    input.id = idPrefix + "-" + key; input.name = key; input.placeholder = placeholder;
    input.maxLength = 1000; input.rows = 2;
    label.htmlFor = input.id; label.textContent = title;
    const field = document.createElement("div");
    field.append(label, input);
    form.append(field);
  }
  const label = document.createElement("label"), cycle = document.createElement("select");
  cycle.id = idPrefix + "-cycle"; cycle.name = "cycle";
  label.htmlFor = cycle.id; label.textContent = "Comment vends-tu habituellement ?";
  for (const [key, title] of Object.entries(cycleLabels)) cycle.add(new Option(title, key));
  const submit = document.createElement("button"), status = document.createElement("p");
  submit.textContent = "Enregistrer mes infos"; submit.className = "secondary";
  status.setAttribute("role", "status");
  const cycleField = document.createElement("div");
  cycleField.append(label, cycle);
  form.append(cycleField, submit, status); root.append(form);
  form.onsubmit = async event => {
    event.preventDefault(); submit.disabled = true; status.textContent = "Enregistrement…";
    try {
      await save(Object.fromEntries([...new FormData(form)].map(([k,v]) => [k,v.trim()])));
      status.textContent = "Tes infos sont enregistrées.";
    } catch (e) { status.textContent = e.message; }
    finally { submit.disabled = false; }
  };
  return function fill(offer = {}) {
    for (const [key] of fields) form.elements.namedItem(key).value = offer[key] || "";
    cycle.value = offer.cycle || "flex"; status.textContent = "";
  };
}

export function showMethod(root) {
  root.replaceChildren();
  for (const [key, title] of [["r1","R1 · Premier appel"],["r2","R2 · Reprise"]]) {
    const heading = document.createElement("strong"), list = document.createElement("ol");
    heading.textContent = title;
    for (const stage of method.stages[key]) {
      const li = document.createElement("li"); li.textContent = stage; list.append(li);
    }
    root.append(heading, list);
  }
}

export function detectType(text) {
  const words = text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[’']/g," ");
  if (new RegExp(method.future).test(words)) return "";
  for (const [kind, pattern] of Object.entries(method.signals)) {
    if (new RegExp(pattern).test(words)) return kind;
  }
  return "";
}
export function initialType(manual, prior, cycle) {
  if (manual === "r1" || manual === "r2") return manual;
  return prior ? "r2" : cycle === "single" ? "r1" : "auto";
}
export const typeLabel = kind => ({r1:"R1", r2:"R2", auto:"Détection en cours"})[kind];

export function preview(root) {
  root.innerHTML = `<header><h2>Aperçu de l’appel</h2><div class="preview-tabs" role="group" aria-label="Scénario de démonstration">
    <button type="button" data-example="r1" aria-pressed="true">R1</button><button type="button" data-example="r2" aria-pressed="false">R2</button></div></header>
    <div class="preview-scene" aria-live="polite" aria-atomic="true"><div class="preview-situation"><span>Le prospect</span><select aria-label="Moment du premier appel"><option value="discovery">Découverte</option><option value="closing">Décision en R1</option></select></div><blockquote></blockquote>
    <article class="preview-cue"><div class="preview-mast"><img width="20" height="20" alt=""><strong data-cue-title></strong><span></span></div><p></p>
    <footer><button type="button" data-preview-memo aria-pressed="false"><span data-memo-action>Mémo</span></button></footer></article></div>`;
  root.querySelector("img").src = new URL("./icon48.png", import.meta.url);
  bindPreview(root);
}

export function bindPreview(root) {
  const samples = {
    r1:["Découverte","« On passe deux heures sur chaque devis. »","Vous faites combien de devis par semaine ?","Combien de temps vous prend un devis ?"],
    closing:["Décision","« Le périmètre me convient. Le tarif aussi. »","Est-ce qu’on valide le démarrage ensemble ?","Que pensez-vous de la proposition ?"],
    r2:["Décision","« Mon associé trouve la proposition trop chère. »","Qu’est-ce qui lui paraît trop cher dans la proposition ?","Quel a été le retour de votre associé ?"]
  };
  let kind = "r1", memo = false;
  const buttons = root.querySelectorAll("[data-example]"), toggle = root.querySelector("[data-preview-memo]");
  const memoAction = toggle.querySelector("[data-memo-action]");
  const moment = root.querySelector(".preview-situation select");
  const scenarioStage = root.querySelector(".scenario-stage");
  const cueStage = root.querySelector(".preview-mast span");
  function draw() {
    moment.hidden = kind !== "r1";
    const [stage, quote, question, asked] = samples[kind === "r1" && moment.value === "closing" ? "closing" : kind];
    for (const btn of buttons) btn.setAttribute("aria-pressed", String(btn.dataset.example === kind));
    root.querySelector("blockquote").textContent = quote;
    root.querySelector("[data-cue-title]").textContent = memo ? "Dernière question posée" : "Question à poser";
    if (cueStage) cueStage.textContent = kind.toUpperCase() + " · " + stage;
    if (scenarioStage) {
      scenarioStage.hidden = !moment.hidden;
      scenarioStage.textContent = stage;
    }
    root.querySelector(".preview-cue p").textContent = memo ? asked : question;
    if (memoAction) memoAction.textContent = memo ? "Prompteur" : "Mémo";
    toggle.setAttribute("aria-pressed", String(memo));
  }
  for (const btn of buttons) btn.onclick = () => { kind = btn.dataset.example; memo = false; draw(); };
  moment.onchange = () => { memo = false; draw(); };
  toggle.onclick = () => { memo = !memo; draw(); };
  draw();
}
