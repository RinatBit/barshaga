import { getLocale, onLocaleChange, setMessage } from "./i18n.js";
import { stopReadAloud } from "./read-aloud.js";
import { copyOutput } from "./result-actions.js";
import { encodeMicrophoneWave, maxSpeechSeconds, speechSampleRate } from "./speech-wave.js";

const tool = document.querySelector("#transcript");
const panel = document.querySelector("#transcript-panel");
const language = document.querySelector("#transcript-language");
const record = document.querySelector("#transcript-record");
const label = record.querySelector(".button-label");
const icon = record.querySelector("use");
const cancel = document.querySelector("#transcript-cancel");
const timer = document.querySelector("#transcript-clock");
const status = document.querySelector("#transcript-status");
const error = document.querySelector("#transcript-error");
const result = document.querySelector("#transcript-result");
const title = document.querySelector("#transcript-title");
const text = document.querySelector("#transcript-text");
const copy = document.querySelector("#transcript-copy");
const feedback = document.querySelector("#transcript-feedback");

const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
const supported = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && Decoder);
const buttonText = {
  idle: "recordStart",
  requesting: "recordRequest",
  recording: "recordStop",
  processing: "recordStart"
};
let active = null;
let state = "idle";
let choseLanguage = false;

function showError(key) {
  setMessage(error, key);
  error.hidden = !key;
}

function setState(next, message) {
  state = next;
  panel.dataset.state = next;
  setMessage(label, buttonText[next]);
  icon.setAttribute("href", next === "recording" ? "#icon-stop" : "#icon-microphone");
  setMessage(status, message);
  record.disabled = !supported || next === "requesting" || next === "processing";
  language.disabled = next !== "idle";
  cancel.hidden = next === "idle";
  timer.hidden = next !== "recording";
}

function clearResult() {
  result.hidden = true;
  text.textContent = "";
  setMessage(feedback);
}

function releaseMicrophone(current) {
  clearTimeout(current.limit);
  clearInterval(current.clock);
  current.stream?.getTracks().forEach((track) => track.stop());
  current.stream = null;
}

function finish(current, message, problem) {
  if (active !== current) return;
  active = null;
  clearTimeout(current.finalize);
  current.controller.abort();
  releaseMicrophone(current);
  if (current.recorder && current.recorder.state !== "inactive") {
    try {
      current.recorder.stop();
    } catch {
      // The microphone tracks have already been released.
    }
  }
  current.chunks.length = 0;
  const focused = document.activeElement;
  setState("idle", message);
  if (!choseLanguage) language.value = getLocale();
  showError(problem);
  if (tool.open && (focused === record || focused === cancel || focused === document.body)) {
    if (message === "audioTranscribed") title.focus();
    else record.focus();
  }
}

function updateTimer(current) {
  const seconds = Math.min(maxSpeechSeconds, Math.floor((performance.now() - current.started) / 1000));
  const time = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  if (timer.textContent !== time) timer.textContent = time;
}

async function recognize(current, blob) {
  let deadline;
  let problem = "micError";
  try {
    const audio = await new Decoder(1, 1, speechSampleRate).decodeAudioData(await blob.arrayBuffer());
    if (active !== current) return;
    const wave = encodeMicrophoneWave(audio);
    if (!wave) {
      finish(current, null, "audioNoSpeech");
      return;
    }
    problem = "audioService";
    setMessage(status, "audioTranscribing");
    deadline = setTimeout(() => current.controller.abort(), 70000);
    const response = await fetch("/api/transcribe?language=" + current.language, {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: wave,
      signal: current.controller.signal
    });
    if (active !== current) return;
    if (!response.ok) {
      finish(current, null, response.status === 429 ? "rewriteRate" : "audioService");
      return;
    }
    const data = await response.json();
    if (active !== current) return;
    if (typeof data.text !== "string") {
      finish(current, null, "audioService");
      return;
    }
    if (!data.text.trim()) {
      finish(current, null, "audioNoSpeech");
      return;
    }
    text.lang = current.language;
    text.textContent = data.text;
    result.hidden = false;
    finish(current, "audioTranscribed");
  } catch (cause) {
    finish(current, null, cause.name === "AbortError" ? "audioServerTimeout" : problem);
  } finally {
    clearTimeout(deadline);
  }
}

function stopRecording(current) {
  if (active !== current || state !== "recording") return;
  current.shouldRecognize = true;
  clearTimeout(current.limit);
  clearInterval(current.clock);
  setState("processing", "audioPreparing");
  try {
    current.recorder.stop();
    current.finalize = setTimeout(() => finish(current, null, "micError"), 6000);
  } catch {
    finish(current, null, "micError");
  }
}

async function startRecording() {
  if (!supported || active) return;
  const current = { language: language.value, chunks: [], controller: new AbortController() };
  active = current;
  showError();
  setState("requesting", "micPermission");

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    });
    current.stream = stream;
    if (active !== current) {
      releaseMicrophone(current);
      return;
    }
    if (document.hidden || !tool.open) {
      finish(current, "recordCancelled");
      return;
    }

    stopReadAloud();
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 128000 });
    current.recorder = recorder;
    recorder.addEventListener("dataavailable", ({ data }) => {
      if (active === current && data.size) current.chunks.push(data);
    });
    recorder.addEventListener("error", () => finish(current, null, "micError"));
    recorder.addEventListener("stop", () => {
      if (active !== current) return;
      clearTimeout(current.finalize);
      releaseMicrophone(current);
      if (!current.shouldRecognize) {
        finish(current, null, "micInterrupted");
        return;
      }
      if (!current.chunks.length) {
        finish(current, null, "audioNoSpeech");
        return;
      }
      const audio = new Blob(current.chunks, { type: current.chunks[0].type });
      current.chunks.length = 0;
      recognize(current, audio);
    });
    recorder.start();
    clearResult();
    current.started = performance.now();
    updateTimer(current);
    setState("recording", "recordLive");
    if (document.activeElement === document.body || document.activeElement === record) record.focus();
    current.clock = setInterval(() => updateTimer(current), 250);
    current.limit = setTimeout(() => stopRecording(current), maxSpeechSeconds * 1000);
  } catch (cause) {
    const key = cause.name === "NotAllowedError" || cause.name === "SecurityError" ? "micDenied" :
      cause.name === "NotFoundError" ? "micMissing" : "micError";
    finish(current, null, key);
  }
}

language.value = getLocale();
language.addEventListener("change", () => { choseLanguage = true; });
onLocaleChange((locale) => {
  if (!active && !choseLanguage) language.value = locale;
});
setState("idle");
if (!supported) showError("micUnsupported");

record.addEventListener("click", () => {
  if (state === "idle") startRecording();
  else if (state === "recording") stopRecording(active);
});
cancel.addEventListener("click", () => {
  if (active) finish(active, "recordCancelled");
});
tool.addEventListener("toggle", () => {
  if (!tool.open && active) finish(active, "recordCancelled");
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && state === "recording") finish(active, "recordCancelled");
});
window.addEventListener("pagehide", () => {
  if (active) finish(active, "recordCancelled");
});

copy.addEventListener("click", () => copyOutput(text, feedback));
