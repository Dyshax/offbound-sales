const { test } = require("node:test");
const assert = require("node:assert/strict");

test("le coach utilise le prompt complet en R1 et en auto, puis la méthode de reprise en R2", async t => {
  const { readFileSync } = require("node:fs");
  const { join } = require("node:path");
  const { nextQuestion } = await import("../extension/coach.js");
  const prompt = readFileSync(join(__dirname, "../extension/prompt-r1.md"), "utf8");
  const example = JSON.parse(prompt.split("```json")[1].split("```")[0]);
  const conversation = [{ id: 12, speaker: "Prospect", text: example.faits[0].citation }];
  const cycle = "Vente en deux appels.";
  let request, reads = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url instanceof URL) {
      reads++;
      return new Response(readFileSync(url));
    }
    request = JSON.parse(options.body);
    return Response.json({ output: [{ content: [{ type: "output_text", text: JSON.stringify(example) }] }] });
  });
  const ask = (typeAppel, suivi = []) => nextQuestion({provider:"openai", key:"fixture"},
    { typeAppel, conversation, suivi, script:cycle });
  const first = await ask("auto");
  assert.ok(request.instructions.startsWith(prompt));
  assert.ok(request.instructions.endsWith(cycle));
  assert.equal(first.pointManquant, "Volume des rendez-vous tenus");
  assert.deepEqual(first.suivi, example.suivi);
  example.suivi = [];
  example.pointManquant.extraitScript = "Rendez-vous réservés";
  const repeated = await ask("r1", first.suivi);
  assert.ok(request.instructions.startsWith(prompt));
  assert.equal(repeated.question, "");
  assert.equal(reads, 1);
  example.pointManquant.extraitScript = "Rendez-vous";
  assert.equal((await ask("r1")).pointManquant, "");
  example.pointManquant.extraitScript = "Date du prochain échange";
  assert.ok((await ask("r1")).pointManquant);
  await ask("r2");
  assert.doesNotMatch(request.instructions, /Prompt R1/);
  assert.match(request.instructions, /Quand typeAppel est r2/);
});

test("les deux voix alimentent le suivi de la trame et la prochaine intervention", async t => {
  const { nextQuestion, isSellerQuestion } = await import("../extension/coach.js");
  const script = "Quel problème rencontres-tu ?\nCombien de temps cela prend-il ?";
  const problem = "Quel problème rencontres-tu ?";
  const time = "Combien de temps cela prend-il ?";
  const seller = { id: 1, speaker: "Alexis (Vous)", text: "Qu'est-ce qui te bloque ?" };
  const prospect = { id: 2, speaker: "Léa", text: "Les devis me prennent trop de temps." };
  const quantify = { id: 3, speaker: "Vous", text: "Le dernier devis, tu y as passé combien de temps ?" };
  const spontaneous = { id: 4, speaker: "Prospect", text: "Rien que mardi, trois heures." };
  const pending = { extraitScript: time, libelle: "Temps passé sur un devis" };
  const askedProof = { tour: 1, citation: "Qu'est-ce qui te bloque ?" };
  const answerProof = { tour: 2, citation: "Les devis me prennent trop de temps." };
  const advice = {
    phase: "Découverte", memoire: "Les devis prennent du temps.",
    question: "Sur le dernier devis, combien de temps y as-tu passé ?", pointManquant: pending,
    variante: "Le dernier devis, ça t'a pris combien d'heures ?",
    reformulation: "Donc les devis te prennent du temps.", tourReformule: 2,
    angle: "Chiffre la dernière occurrence."
  };
  let raw, input;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    input = JSON.parse(JSON.parse(options.body).input);
    return Response.json({ output: [{ content: [{ type: "output_text", text: JSON.stringify(raw) }] }] });
  });
  async function coach(conversation, result, suivi = []) {
    raw = { ...advice, ...result };
    return nextQuestion({ provider: "openai", key: "fixture" }, { script, conversation, suivi });
  }

  // Neither displaying a suggestion nor a quote attributed to the wrong voice covers a point.
  const heard = await coach([seller, prospect], { suivi: [
    { extraitScript: problem, posee: askedProof, reponse: answerProof },
    { extraitScript: time, posee: answerProof, reponse: askedProof },
    { extraitScript: "Quel est ton budget ?", reponse: answerProof },
    { extraitScript: time, reponse: { tour: 2, citation: "trois heures" } }
  ] });
  assert.deepEqual(heard.suivi, [{ extraitScript: problem, posee: askedProof, reponse: answerProof }]);
  assert.equal(heard.pointManquant, pending.libelle);
  assert.equal(heard.variante, advice.variante);
  assert.equal(heard.reformulation, advice.reformulation);
  assert.ok(isSellerQuestion(seller));
  assert.equal(isSellerQuestion({ ...seller, speaker: "Intervenant" }), false);

  const waiting = await coach([seller, prospect, quantify], { suivi: [
    { extraitScript: time, posee: { tour: 3, citation: quantify.text } }
  ] }, heard.suivi);
  assert.equal(waiting.question, "");
  assert.equal(waiting.attente, "prospect");
  assert.equal(waiting.pointManquant + waiting.variante + waiting.reformulation, "");
  assert.equal(waiting.suivi[1].posee.tour, 3);
  assert.equal(waiting.suivi[1].reponse, undefined);

  const answered = await coach([spontaneous], { suivi: [
    { extraitScript: time, reponse: { tour: 4, citation: "trois heures" } }
  ] }, heard.suivi);
  assert.equal(answered.question, ""); // Reject a model suggestion targeting an already answered point.
  assert.equal(answered.suivi[1].posee, undefined); // The prospect can volunteer the answer.
  assert.equal(answered.suivi[1].reponse.tour, 4);
  assert.deepEqual(answered.suivi[0], heard.suivi[0]); // Old proofs remain after rolling out of the transcript window.

  const corrected = await coach([{ ...spontaneous, text: "Il faut que je vérifie." }], {}, answered.suivi);
  assert.deepEqual(input.suivi, heard.suivi); // A revised caption invalidates the proof before the model sees it.
  assert.deepEqual(corrected.suivi, heard.suivi);
  assert.equal(corrected.question, advice.question);

  const query = await coach([{ id: 5, speaker: "Léa", text: "Ça coûte combien ?" }], { attente: "commercial" });
  assert.equal(query.attente, "commercial");
  assert.equal(query.question, "");
  const duplicate = await coach([prospect], { variante: advice.question });
  assert.equal(duplicate.variante, "");
  const alreadyAsked = await coach([seller, prospect], { question: "Qu’est-ce qui te bloque?" });
  assert.equal(alreadyAsked.question, "");
  assert.equal(alreadyAsked.echanges.length, 1);
  assert.equal((await coach([seller, prospect], { variante: seller.text })).variante, "");
  const opening = await coach([], {});
  assert.equal(opening.question, advice.question);
  assert.equal(opening.pointManquant, "");
});

test("l'historique associe les citations entendues en direct, même si une réponse arrive plus tard", async () => {
  const { updateExchanges } = await import("../extension/coach.js");
  const seller = { id: 5, speaker: "Alexis (Vous)", text: "Très bien. Qui prépare les devis ? Et qui les signe ?" };
  const question = { tour: 5, citation: "Qui prépare les devis ?" };
  const signer = { tour: 5, citation: "Et qui les signe ?" };
  const opening = updateExchanges([], [seller]);
  assert.deepEqual(opening.map(row => row.question), [question, signer]);
  assert.ok(opening.every(row => row.statut === "en_attente" && !row.reponses.length));

  const prospect = { id: 8, speaker: "Léa", text: "Chez nous, c'est moi qui les prépare." };
  const first = { tour: 8, citation: "c'est moi qui les prépare." };
  const partial = { question, reponses: [first], statut: "partielle" };
  const linked = updateExchanges(opening, [prospect], [partial]);
  assert.deepEqual(linked[0], partial);
  assert.deepEqual(linked[1], opening[1]); // Never silently attach an adjacent prospect turn.
  assert.deepEqual(updateExchanges(linked, [seller, prospect], [partial]), linked);

  const other = { id: 18, speaker: "Léa", text: "On est deux avec mon associée à préparer les devis." };
  const second = { tour: 18, citation: other.text };
  const complete = updateExchanges(linked, [other], [{ question, reponses: [second], statut: "repondue" }]);
  assert.deepEqual(complete[0].reponses, [first, second]);
  assert.equal(complete[0].statut, "repondue");
  assert.equal(complete[1].statut, "en_attente");
  assert.equal(linked[0].reponses.length, 1); // Older session snapshots remain immutable.

  const correction = { ...other, text: "Je n'ai pas bien entendu." };
  const revised = updateExchanges(complete, [correction]);
  assert.deepEqual(revised[0].reponses, [first]);
  assert.equal(revised[0].statut, "partielle");
  const newQuestion = { ...seller, text: "Et qui les signe ?" };
  assert.deepEqual(updateExchanges(revised, [newQuestion]), [opening[1]]);

  const earlier = { id: 1, speaker: "Prospect", text: "Ça dépend." };
  const stranger = { id: 9, speaker: "Intervenant", text: "Oui." };
  const wrong = updateExchanges(opening, [earlier, prospect, seller, stranger], [
    { question: { tour: 5, citation: "Quel est le budget ?" }, reponses: [first], statut: "repondue" },
    { question: { tour: 8, citation: prospect.text }, reponses: [first], statut: "repondue" },
    { question, reponses: [
      { tour: 1, citation: earlier.text }, { tour: 9, citation: stranger.text },
      { tour: 5, citation: seller.text }, { tour: 8, citation: "9 000 euros" }
    ], statut: "repondue" }
  ]);
  assert.deepEqual(wrong, opening);

  const oral = { id: 30, speaker: "Vous", text: "Et vous mobilisez quel budget pour ça" };
  const verbal = updateExchanges([], [oral], [{ question: { tour: 30, citation: oral.text }, reponses: [] }]);
  assert.equal(verbal[0].question.citation, oral.text);
});

test("le contexte envoyé au coach reste court sur un appel long", async t => {
  const { nextQuestion, updateExchanges } = await import("../extension/coach.js");
  const turns = Array.from({ length: 245 }, (_, id) => ({ id, speaker: "Vous", text: "Et le dossier " + id + " ?" }));
  const history = updateExchanges([], turns);
  assert.equal(history.length, 200);
  let input;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    input = JSON.parse(JSON.parse(options.body).input);
    return Response.json({ output: [{ content: [{ type: "output_text", text: '{"question":"","phase":"","memoire":""}' }] }] });
  });
  const next = await nextQuestion({ provider: "openai", key: "fixture" }, { script: "Budget", conversation: [], echanges: history });
  assert.ok(input.echanges.length <= 12);
  assert.deepEqual(input.echanges.at(-1).question, history.at(-1).question);
  assert.deepEqual(next.echanges, history);
});
