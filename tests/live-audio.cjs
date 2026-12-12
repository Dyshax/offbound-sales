const { test } = require("node:test");
const assert = require("node:assert/strict");

test("the coach waits for both speakers and all transcripts, including during long answers", async t => {
  const { startCallAudio } = await import("../extension/call-audio.js");
  const worklets = [], sockets = [], requests = [], turns = [], drafts = [], activity = [], errors = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    frames = 0;
    constructor(url, protocols) {
      assert.equal(url, "wss://api.openai.com/v1/realtime?intent=transcription");
      assert.deepEqual(protocols, ["realtime", "openai-insecure-api-key.temporary"]);
      sockets.push(this);
      queueMicrotask(() => this.emit("session.created"));
    }
    emit(type, data) { this.onmessage({ data: JSON.stringify({ type, ...data }) }); }
    send(message) {
      const event = JSON.parse(message);
      if (event.type === "session.update") {
        assert.equal(event.session.audio.input.format.rate, 24000);
        queueMicrotask(() => this.emit("session.updated", { session: event.session }));
      } else if (event.type === "input_audio_buffer.append") {
        assert.equal(Buffer.from(event.audio, "base64").length, 4800);
        this.frames++;
      } else {
        assert.equal(event.type, "input_audio_buffer.commit");
        const item_id = "item" + requests.length;
        this.emit("input_audio_buffer.committed", { item_id });
        requests.push(transcript => this.emit("conversation.item.input_audio_transcription.completed", { item_id, transcript }));
      }
    }
    close() { this.readyState = 3; }
  }
  class AudioNode {
    connect() {}
    disconnect() {}
  }
  class AudioContext {
    currentTime = 0;
    audioWorklet = { addModule: async () => {} };
    resume() {}
    async close() {}
    createGain() { return Object.assign(new AudioNode(), { gain: {} }); }
    createMediaStreamSource() { return new AudioNode(); }
  }
  class Worklet extends AudioNode {
    port = { postMessage: () => this.port.onmessage({ data: { flushed: true } }) };
    constructor(ctx) { super(); this.ctx = ctx; worklets.push(this); }
  }
  const track = Object.assign(new EventTarget(), { stop() {}, readyState: "live" });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const globals = {
    AudioContext, AudioWorkletNode: Worklet, MediaStream: class {}, WebSocket: Socket,
    CaptureController: class { setFocusBehavior() {} },
    navigator: { mediaDevices: { getDisplayMedia: async () => stream, getUserMedia: async () => stream } }
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/realtime/client_secrets");
    assert.equal(options.headers.Authorization, "Bearer simulated");
    assert.equal(JSON.parse(options.body).session.audio.input.transcription.model, "gpt-live-transcribe");
    return Response.json({ value: "temporary" });
  });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const stop = await startCallAudio("simulated", controller.signal, turn => turns.push(turn), error => errors.push(error),
    (busy, speaker) => activity.push([busy, speaker]), { onPartial: turn => drafts.push(turn) });
  const frame = (channel, level, count) => {
    const worklet = worklets[channel];
    for (let i = 0; i < count; i++) {
      worklet.ctx.currentTime += 0.1;
      worklet.port.onmessage({ data: { pcm: new Int16Array(2400).fill(level) } });
    }
  };
  const settle = async (index, text) => {
    requests[index](text);
    await new Promise(resolve => setImmediate(resolve));
  };

  frame(1, 8000, 2);
  assert.equal(sockets[1].frames, 2);
  assert.equal(requests.length, 0);
  sockets[1].emit("conversation.item.input_audio_transcription.delta", { item_id: "item0", delta: "Je perds" });
  sockets[1].emit("conversation.item.input_audio_transcription.delta", { item_id: "item0", delta: " du temps" });
  assert.deepEqual(drafts.at(-1), { id: 1, speaker: "Prospect", text: "Je perds du temps" });
  assert.equal(turns.length, 0);
  frame(1, 8000, 108);
  await settle(0, "Je perds du temps.");
  assert.deepEqual(activity, [[true, "Prospect"]]);
  frame(1, 8000, 4); frame(1, 0, 5);
  frame(0, 8000, 2); frame(0, 0, 5);
  await settle(2, "Combien ?");
  assert.deepEqual(activity, [[true, "Prospect"]]); // Earlier prospect audio is still transcribing.
  await settle(1, "Deux heures.");
  assert.deepEqual(activity, [[true, "Prospect"], [false, undefined]]);
  assert.deepEqual(turns.map(t => [t.id, t.speaker]), [[1, "Prospect"], [3, "Vous"], [2, "Prospect"]]);
  frame(0, 8000, 110); await settle(3, "D'accord.");
  frame(0, 0, 5);  // Silence after an exact chunk boundary must not issue a new request.
  assert.equal(requests.length, 4);
  assert.deepEqual(activity.slice(-2), [[true, "Vous"], [false, undefined]]);
  frame(1, 8000, 2);
  const stopping = stop();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 5);
  await settle(4, "À demain.");
  await stopping;
  assert.ok(sockets.every(s => s.readyState === 3));
  assert.equal(turns.at(-1).text, "À demain.");
  assert.deepEqual(errors, []);
});

test("un refus OpenAI ou un arrêt pendant la connexion libère les deux pistes", async t => {
  const { startCallAudio } = await import("../extension/call-audio.js");
  const tracks = [];
  function input() {
    const track = Object.assign(new EventTarget(), { readyState: "live", stop() { this.readyState = "ended"; } });
    tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  }
  t.mock.getter(globalThis, "navigator", () => ({ mediaDevices: { getDisplayMedia: input, getUserMedia: input } }));
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  const controller = new AbortController();
  await assert.rejects(startCallAudio("fixture", controller.signal, assert.fail, assert.fail), /quota/);
  assert.equal(tracks.length, 2);
  assert.ok(tracks.every(track => track.readyState === "ended"));
  request.mock.mockImplementation((_url, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  }));
  const next = startCallAudio("fixture", controller.signal, assert.fail, assert.fail);
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(next, { name: "AbortError" });
  assert.equal(tracks.length, 4);
  assert.ok(tracks.every(track => track.readyState === "ended"));
});
