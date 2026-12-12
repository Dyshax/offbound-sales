import { analyser, VoiceGate } from "./audio-analysis.js";
import { connectTranscription, TranscriptionTrack } from "./realtime-transcription.js";

const speakers = ["Vous", "Prospect"];

export async function startCallAudio(key, signal, onTurn, onError, onActivity = () => {}, monitor = {}) {
  const capture = new AbortController(), life = capture.signal;
  const tracks = [], channels = [], gates = [];
  let graph, sequence = 0, busy = false, stopping = false, drained;
  function reportActivity(speaker) {
    const pending = channels.some(channel => channel.pending.size > 0);
    const next = pending || gates.some(gate => gate.active);
    if (next !== busy && !life.aborted) {
      busy = next;
      onActivity(busy, busy ? speaker : undefined);
    }
    if (!pending) drained?.();
  }
  function releaseTracks() {
    for (const track of tracks) { track.removeEventListener("ended", lost); track.stop(); }
  }
  function close() {
    if (life.aborted) return;
    capture.abort();
    signal.removeEventListener("abort", close);
    releaseTracks();
    graph?.close().catch(() => {});
    graph = null;
    for (const channel of channels) channel?.close();
    drained?.();
  }
  function fail(message) {
    if (life.aborted) return;
    close();
    onError(message);
  }
  function lost() {
    fail("Le micro ou le partage audio a été coupé. Relance le direct.");
  }
  function keep(stream) {
    for (const track of stream.getTracks()) {
      tracks.push(track);
      if (life.aborted) track.stop(); else track.addEventListener("ended", lost, { once: true });
    }
    life.throwIfAborted();
    return stream;
  }
  signal.throwIfAborted();
  signal.addEventListener("abort", close, { once: true });
  try {
    const controller = globalThis.CaptureController ? new CaptureController() : undefined;
    controller?.setFocusBehavior?.("no-focus-change");
    const share = keep(await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 1 }, audio: { suppressLocalAudioPlayback: false },
      controller, systemAudio: "include", selfBrowserSurface: "exclude", surfaceSwitching: "exclude"
    }));
    if (!share.getAudioTracks().length) throw new Error("Aucun son partagé. Sélectionne l’onglet ou l’écran entier et coche le partage audio.");
    monitor.onMicroRequest?.();
    const mic = keep(await navigator.mediaDevices.getUserMedia({
      video: false, audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 }
    }));
    const inputs = [mic.getAudioTracks()[0], share.getAudioTracks()[0]];
    if (!inputs[0]) throw new Error("Aucune piste micro disponible.");
    monitor.onConnecting?.();
    await Promise.all(speakers.map(async (speaker, index) => {
      const socket = await connectTranscription(key, life, event => {
        channels[index]?.receive(event);
        reportActivity(speaker);
      }, fail);
      life.throwIfAborted();
      const channel = new TranscriptionTrack(socket, speaker, () => ++sequence, (turn, final) => {
        if (final) onTurn(turn); else monitor.onPartial?.(turn);
      }, fail);
      channels[index] = channel;
      gates[index] = new VoiceGate(pcm => channel.append(pcm), () => channel.commit());
    }));
    life.throwIfAborted();
    const opened = await analyser({ streams: [mic, new MediaStream(share.getAudioTracks())] }, 24000,
      (channel, pcm, rms, at) => {
        if (!life.aborted) {
          gates[channel].push(pcm, rms, at);
          reportActivity(speakers[channel]);
        }
      }, (channel, level) => {
        if (!life.aborted && !inputs[channel].muted) monitor.onLevel?.(channel, level);
      });
    if (life.aborted) { await opened.close(); life.throwIfAborted(); }
    graph = opened;
    if (tracks.some(t => t.readyState === "ended")) throw new Error("Le partage audio a été interrompu.");
    inputs.forEach((track, channel) => {
      const update = () => monitor.onSource?.(channel, track.label, track.muted);
      track.addEventListener("mute", update, { signal: life });
      track.addEventListener("unmute", update, { signal: life });
      update();
    });
    return async function stop() {
      if (stopping || life.aborted) return;
      stopping = true;
      releaseTracks();
      const ending = graph;
      graph = null;
      try {
        await ending.close();
        if (life.aborted) return;
        for (const gate of gates) gate.flush();
        if (channels.some(channel => channel.pending.size)) {
          await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error("Appel terminé. OpenAI n’a pas confirmé les derniers mots.")), 6000);
            drained = () => { clearTimeout(timer); resolve(); };
          });
        }
      } finally { close(); }
    };
  } catch (e) {
    close();
    if (e.name === "NotAllowedError") throw new Error("Accès refusé ou partage annulé. Autorise le son de l’appel et le micro pour démarrer.");
    if (e.name === "NotFoundError") throw new Error("Aucun micro disponible. Branche ton micro et relance le direct.");
    if (e.name === "TimeoutError") throw Error("OpenAI n’a pas répondu à temps. Relance le coach.");
    throw e;
  }
}
