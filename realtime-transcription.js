const session = {
  type: "transcription",
  audio: { input: {
    format: { type: "audio/pcm", rate: 24000 },
    transcription: { model: "gpt-live-transcribe", languages: ["fr"], delay: "low" },
    turn_detection: null
  } }
};

export async function connectTranscription(key, signal, onEvent, onFailure) {
  const response = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ session }), credentials: "omit", redirect: "error", cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
  });
  if (!response.ok) {
    const reasons = {
      401: "Vérifie ta clé API OpenAI.",
      403: "Vérifie l’accès de ton projet OpenAI à GPT-Live-Transcribe.",
      429: "Vérifie le quota et les limites de ton projet OpenAI."
    };
    throw Error(reasons[response.status] || "OpenAI a refusé la session live (HTTP " + response.status + ").");
  }
  const { value } = await response.json();
  signal.throwIfAborted();
  if (!value) throw Error("OpenAI n’a pas renvoyé de jeton pour le direct.");
  const ws = new WebSocket("wss://api.openai.com/v1/realtime?intent=transcription",
    ["realtime", "openai-insecure-api-key." + value]);
  let ready = false;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail("OpenAI n’a pas confirmé la connexion au direct."), 15000);
    function fail(message) {
      if (signal.aborted) return;
      clearTimeout(timer);
      if (ready) onFailure(message); else reject(Error(message));
    }
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      ws.close();
      reject(signal.reason);
    }, { once: true });
    ws.onerror = ws.onclose = () => fail("Connexion au direct OpenAI interrompue. Relance le coach.");
    ws.onmessage = ({ data }) => {
      if (signal.aborted) return;
      try {
        const event = JSON.parse(data);
        if (event.type === "error" || event.type === "conversation.item.input_audio_transcription.failed") {
          const code = String(event.error?.code || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0,60);
          return fail("OpenAI a interrompu la transcription" + (code ? " (" + code + ")" : "") + ".");
        }
        if (!ready) {
          if (event.type === "session.created") ws.send(JSON.stringify({ type: "session.update", session }));
          if (event.type === "session.updated") {
            const input = event.session?.audio?.input;
            if (event.session?.type !== "transcription" || input?.transcription?.model !== session.audio.input.transcription.model ||
                input.format?.rate !== 24000 || input.turn_detection != null) {
              return fail("OpenAI n’a pas activé le modèle de transcription demandé.");
            }
            ready = true;
            clearTimeout(timer);
            resolve();
          }
        } else onEvent(event);
      } catch { fail("Réponse du direct OpenAI illisible."); }
    };
  });
  return ws;
}

export class TranscriptionTrack {
  constructor(socket, speaker, nextId, onTranscript, onFailure) {
    this.socket = socket;
    this.speaker = speaker;
    this.nextId = nextId;
    this.onTranscript = onTranscript;
    this.onFailure = onFailure;
    this.unacknowledged = [];
    this.byItem = new Map();
    this.pending = new Set();
    this.early = new Map();
  }
  send(event) {
    if (this.socket.readyState !== WebSocket.OPEN || this.socket.bufferedAmount > 1024 * 1024) {
      this.onFailure("La connexion OpenAI ne suit plus le son de l’appel. Relance le coach.");
      return;
    }
    try { this.socket.send(JSON.stringify(event)); }
    catch { this.onFailure("Connexion au direct OpenAI interrompue. Relance le coach."); }
  }
  append(pcm) {
    if (this.closed) return;
    if (!this.current) {
      this.current = { id: this.nextId(), text: "", samples: 0 };
      this.pending.add(this.current);
      this.unacknowledged.push(this.current);
    }
    this.current.samples += pcm.length;
    const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    this.send({ type: "input_audio_buffer.append", audio: btoa(String.fromCharCode(...bytes)) });
  }
  commit() {
    const turn = this.current;
    if (!turn || this.closed) return;
    // A click on Stop can flush less than the API minimum of 100 ms.
    if (turn.samples < 2400) this.append(new Int16Array(2400 - turn.samples));
    if (this.closed) return;
    this.current = null;
    turn.timer = setTimeout(() => this.onFailure("La transcription OpenAI ne répond plus. Relance le coach."), 30000);
    this.send({ type: "input_audio_buffer.commit" });
  }
  receive(event) {
    const item = event.item_id;
    if (!item) return;
    if (event.type === "input_audio_buffer.committed") {
      const turn = this.unacknowledged.shift();
      if (!turn) return;
      this.byItem.set(item, turn);
      for (const saved of this.early.get(item) || []) this.receive(saved);
      this.early.delete(item);
      return;
    }
    const final = event.type === "conversation.item.input_audio_transcription.completed";
    if (!final && event.type !== "conversation.item.input_audio_transcription.delta") return;
    let turn = this.byItem.get(item);
    if (!turn && !final && !this.early.has(item) && this.unacknowledged.length === 1) {
      turn = this.unacknowledged[0];
    }
    if (!turn) {
      // A delta can precede the commit acknowledgement. Match overlapping turns by item ID.
      if (!this.early.has(item)) this.early.set(item, []);
      this.early.get(item).push(event);
      return;
    }
    turn.text = final ? event.transcript.trim() : turn.text + event.delta;
    this.onTranscript({ id: turn.id, speaker: this.speaker, text: turn.text }, final);
    if (final) {
      clearTimeout(turn.timer);
      this.pending.delete(turn);
      this.byItem.delete(item);
    }
  }
  close() {
    this.closed = true;
    for (const turn of this.pending) clearTimeout(turn.timer);
    this.pending.clear();
    this.byItem.clear();
    this.early.clear();
    this.unacknowledged.length = 0;
  }
}
