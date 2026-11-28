import { setMessage } from "./i18n.js";
import { normalizeForSpeech, speechChunks } from "./speech-normalize.js";
import { encodeSpeechWave } from "./speech-wave.js";

const states = {
  idle: ["listen", "speaker"],
  preparing: ["listen", "speaker"],
  prepared: ["listen", "speaker"],
  loading: ["cancel", "stop"],
  ready: ["play", "play"],
  starting: ["play", "play"],
  playing: ["pause", "pause"],
  buffering: ["pause", "pause"],
  paused: ["resume", "play"],
  finished: ["listen", "speaker"]
};
const neuralLanguages = new Set(["kk", "ru", "en"]);

let stopActivePlayer;
let warmWorker;
let warmTimeout;

export function stopReadAloud() {
  stopActivePlayer?.();
}

function clearWarmWorker() {
  clearTimeout(warmTimeout);
  warmWorker?.worker.terminate();
  warmWorker = undefined;
}

function keepWorkerWarm(worker, model, language) {
  clearWarmWorker();
  warmWorker = { worker, model, language };
  warmTimeout = setTimeout(clearWarmWorker, 45000);
}

function takeWorker(model, language) {
  if (warmWorker?.model === model && warmWorker.language === language) {
    const { worker } = warmWorker;
    warmWorker = undefined;
    clearTimeout(warmTimeout);
    return worker;
  }
  if (model !== "espeak") clearWarmWorker();
  return new Worker(model === "espeak" ? "/vendor/speech/worker.js" : "/neural-speech.js", { type: "module" });
}

function canPrepareInBackground() {
  const connection = navigator.connection;
  return !connection?.saveData && !/(?:2g|3g)$/u.test(connection?.effectiveType ?? "") && !(navigator.deviceMemory < 3);
}

export function warmReadAloud(language) {
  if (!neuralLanguages.has(language) || stopActivePlayer || !canPrepareInBackground()) return;
  if (warmWorker?.model === "piper" && warmWorker.language === language) return;
  let worker;
  try {
    worker = takeWorker("piper", language);
    keepWorkerWarm(worker, "piper", language);
    worker.onmessage = ({ data }) => {
      if (data.error && warmWorker?.worker === worker) clearWarmWorker();
    };
    worker.onerror = (event) => {
      event.preventDefault();
      if (warmWorker?.worker === worker) clearWarmWorker();
    };
    worker.postMessage({ model: "piper", language, preload: true });
  } catch {
    if (warmWorker?.worker === worker) clearWarmWorker();
  }
}

window.addEventListener("pagehide", clearWarmWorker);

function levelSpeech(samples) {
  let peak = 0;
  let squares = 0;
  for (const sample of samples) {
    peak = Math.max(peak, Math.abs(sample));
    squares += sample * sample;
  }
  if (!Number.isFinite(peak) || peak < .001) throw new Error("No audible speech");
  const gain = Math.min(3.5, .92 / peak, .075 / Math.sqrt(squares / samples.length));
  for (let index = 0; index < samples.length; index++) samples[index] *= gain;
}

export function bindReadAloud(button, output, status) {
  const label = button.querySelector(".button-label");
  const icon = button.querySelector("use");
  const voice = document.querySelector("#kazakh-voice");
  let playback = null;
  let state = "idle";

  function update(next, message, params) {
    state = next;
    button.dataset.playback = next;
    setMessage(label, states[next][0]);
    icon.setAttribute("href", "#icon-" + states[next][1]);
    setMessage(status, message, params);
  }

  function releaseWorker(current, keepWarm = false) {
    clearTimeout(current.timeout);
    const worker = current.worker;
    current.worker = null;
    current.continueSpeech = null;
    if (!worker) return;
    worker.onmessage = null;
    worker.onerror = null;
    if (keepWarm) keepWorkerWarm(worker, current.workerModel, current.language);
    else worker.terminate();
  }

  function releaseMedia(current) {
    if (!current.url) return;
    current.audio.pause();
    current.audio.removeAttribute("src");
    current.audio.load();
    URL.revokeObjectURL(current.url);
    current.url = null;
  }

  function stop(message) {
    const previous = playback;
    playback = null;
    if (stopActivePlayer === stop) stopActivePlayer = undefined;
    if (previous) {
      if (previous.requested) setAudioSession("auto");
      releaseWorker(previous);
      releaseMedia(previous);
      if (previous.source) previous.source.onended = null;
      previous.context?.close().catch(() => {});
    }
    update("idle", message);
  }

  function setAudioSession(type) {
    try {
      if (navigator.audioSession) navigator.audioSession.type = type;
    } catch {
      // Some browsers expose only part of the Audio Session API.
    }
  }

  function useAudioContext(current) {
    if (!(window.AudioContext || window.webkitAudioContext)) {
      stop("audioError");
      return;
    }
    current.pcm = true;
    releaseMedia(current);
    if (state !== "prepared") update("ready", "manualPlay");
  }

  function finishClip(current, index) {
    if (playback !== current || index !== current.index) return;
    current.source = null;
    current.index++;
    if (state !== "paused") play(current);
  }

  function openAudioContext(current) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    const context = new Audio();
    current.context = context;
    context.addEventListener("statechange", () => {
      if (playback === current && state === "playing" && context.state !== "running") update("paused", "paused");
    });
    return context;
  }

  function requestPlayback(current) {
    current.requested = true;
    setAudioSession("playback");
    if (current.clips.length) return;
    // Authorize this audio element while the tap is still active. Real speech
    // replaces this silent clip on the same element as soon as it is ready.
    stageMedia(current, { samples: new Float32Array(1600), sampleRate: 16000 }, -1);
    current.audio.play().catch(() => {});
  }

  async function playPcm(current, clip, index) {
    const context = current.context ?? openAudioContext(current);
    await context.resume();
    if (playback !== current || current.source) return;
    const source = context.createBufferSource();
    current.source = source;
    source.buffer = context.createBuffer(1, clip.samples.length, clip.sampleRate);
    source.buffer.getChannelData(0).set(clip.samples);
    source.connect(context.destination);
    source.onended = () => finishClip(current, index);
    source.start();
  }

  function stageMedia(current, clip, index) {
    if (!current.url || current.mediaIndex !== index) {
      releaseMedia(current);
      const wave = encodeSpeechWave(clip.samples, clip.sampleRate);
      current.url = URL.createObjectURL(new Blob([wave], { type: "audio/wav" }));
      current.mediaIndex = index;
      current.audio.src = current.url;
    }
  }

  async function play(current) {
    const index = current.index;
    const clip = current.clips[index];
    if (!clip) {
      if (current.done) update("finished", "finished");
      else if (index) update("buffering", "nextAudio");
      return;
    }
    const pcm = current.pcm;
    update("starting");
    try {
      if (pcm) await playPcm(current, clip, index);
      else {
        stageMedia(current, clip, index);
        await current.audio.play();
      }
      if (playback !== current || current.pcm !== pcm || current.index !== index) return;
      const paused = pcm ? current.context.state !== "running" : current.audio.paused;
      const message = paused ? "paused" : clip.fallback ? "playingFallback" : "playing";
      update(paused ? "paused" : "playing", message);
    } catch (error) {
      if (playback !== current || current.pcm !== pcm || current.index !== index) return;
      if (error.name === "NotAllowedError") update("ready", "manualPlay");
      else if (!pcm && error.name === "NotSupportedError") useAudioContext(current);
      else stop("audioError");
    }
  }

  function playIfWaiting(current) {
    const first = current.clips[0];
    // A short title can finish before the following sentence is generated.
    if (!current.index && !current.done && current.clips.length === 1 &&
        first.samples.length < first.sampleRate * 2.25) return;
    if (state === "preparing" && current.clips.length) {
      update("prepared", "speechPrepared");
      stageMedia(current, current.clips[0], 0);
    } else if (state === "loading" || state === "buffering") play(current);
  }

  function prepare(current, model, remainingText = current.text) {
    const neural = model !== "espeak";
    const voiceFailed = () => {
      if (playback !== current) return;
      releaseWorker(current);
      if (!neural) {
        stop("audioError");
        return;
      }
      const remainder = current.segments.slice(current.spoken).join(" ");
      if (!remainder) {
        current.done = true;
        playIfWaiting(current);
        return;
      }
      if (!current.clips.length) update(state === "preparing" ? state : "loading", "fallbackVoice");
      const useMms = model === "piper" && current.language === "kk" && !current.clips.length;
      prepare(current, useMms ? "mms" : "espeak", remainder);
    };
    const keepAlive = () => {
      clearTimeout(current.timeout);
      current.timeout = setTimeout(voiceFailed, neural ? 95000 : 40000);
    };

    try {
      const worker = takeWorker(model, current.language);
      current.worker = worker;
      current.workerModel = model;
      keepAlive();
      const preview = neural && state === "preparing";
      if (preview) current.continueSpeech = () => {
        current.continueSpeech = null;
        worker.postMessage({ continueSpeech: true });
        keepAlive();
      };
      worker.onmessage = ({ data }) => {
        if (playback !== current || current.worker !== worker || data.preload) return;
        if (data.waiting) {
          if (current.continueSpeech) clearTimeout(current.timeout);
          return;
        }
        if (data.phase) {
          keepAlive();
          if (current.clips.length) return;
          const next = state === "preparing" ? state : "loading";
          if (data.phase === "synthesis") update(next, "makingAudio");
          else if (data.percent !== current.percent) {
            current.percent = data.percent;
            update(next, "loadingProgress", { percent: data.percent });
          }
          return;
        }
        if (data.done) {
          releaseWorker(current, neural);
          current.done = true;
          playIfWaiting(current);
          return;
        }
        if (data.error || !data.samples?.length || !data.sampleRate) {
          voiceFailed();
          return;
        }
        try {
          levelSpeech(data.samples);
        } catch {
          voiceFailed();
          return;
        }
        current.clips.push({ samples: data.samples, sampleRate: data.sampleRate,
          fallback: model !== "piper" && neuralLanguages.has(current.language) });
        if (neural) {
          current.spoken = data.index + 1;
          keepAlive();
        } else {
          releaseWorker(current);
          current.done = true;
        }
        playIfWaiting(current);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        if (current.worker === worker) voiceFailed();
      };
      worker.postMessage(neural ? { model, preview, language: current.language, segments: current.segments, speaker: current.speaker } :
        { text: remainingText, language: current.language });
    } catch {
      voiceFailed();
    }
  }

  function start(preview = false) {
    const language = output.lang || "kk";
    const text = normalizeForSpeech(output.textContent.replace(/\s+/gu, " "), language);
    if (!text) return;
    stopReadAloud();

    const audio = new Audio();
    const current = { audio, language, text, clips: [], index: 0, spoken: 0, pcm: false };
    playback = current;
    stopActivePlayer = stop;
    audio.preload = "auto";
    audio.addEventListener("ended", () => {
      if (playback === current && !current.pcm && audio.ended) finishClip(current, current.mediaIndex);
    });
    audio.addEventListener("pause", () => {
      if (playback === current && !current.pcm && state === "playing" && audio.paused && !audio.ended) update("paused", "paused");
    });
    audio.addEventListener("error", () => {
      if (playback === current && !current.pcm && current.url && current.mediaIndex >= 0) useAudioContext(current);
    });
    const neural = neuralLanguages.has(language);
    if (neural) {
      current.segments = speechChunks(text, 80);
      if (language === "kk") current.speaker = voice.value;
    }
    update(preview ? "preparing" : "loading", neural ? "loadingVoice" : "makingAudio");
    if (!preview) requestPlayback(current);
    prepare(current, neural ? "piper" : "espeak");
  }

  function prepareOutput() {
    if (neuralLanguages.has(output.lang) && canPrepareInBackground()) start(true);
    else update("idle");
  }

  voice.addEventListener("change", () => {
    if (playback?.language === "kk") {
      stop();
      prepareOutput();
    }
  });
  button.addEventListener("click", () => {
    const current = playback;
    if (state === "idle") start();
    else if (state === "preparing") {
      requestPlayback(current);
      current.continueSpeech?.();
      update("loading", "makingAudio");
    }
    else if (state === "loading") stop("cancelled");
    else if (state === "playing" || state === "buffering") {
      update("paused", "paused");
      if (current.pcm) {
        current.context.suspend().catch(() => {
          if (playback === current) stop("audioError");
        });
      } else current.audio.pause();
    } else if (state !== "starting") {
      requestPlayback(current);
      if (state === "finished") current.index = 0;
      current.continueSpeech?.();
      play(current);
    }
  });
  window.addEventListener("pagehide", () => stop());
  return { stop, prepare: prepareOutput };
}
