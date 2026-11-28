import * as ort from "./vendor/neural-kk/ort/ort.wasm.min.mjs";
import { mmsTokenIds, readMmsVocabulary } from "./mms-tokenizer.js";
import { piperTokenIds } from "./piper-tokens.js";
import { trimSpeechSilence } from "./speech-wave.js";

const runtime = new URL("./vendor/neural-kk/ort/", import.meta.url);
ort.env.wasm.wasmPaths = runtime.href;
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
let engine;
let engineReady = false;
let continueSpeech;

async function asset(assets, name, priority) {
  const response = await fetch(new URL(name, assets), { priority });
  if (!response.ok) throw new Error("Voice asset unavailable");
  return response;
}

async function downloadModel(assets, parts, priority) {
  const model = new Uint8Array(parts.reduce((total, bytes) => total + bytes, 0));
  let downloaded = 0;
  let lastPercent = 0;
  let start = 0;
  const downloads = parts.map((bytes, index) => {
    const begin = start;
    start += bytes;
    return copyPart(index, begin, bytes);
  });
  await Promise.all(downloads);
  return model;

  function reportProgress(bytes) {
    downloaded += bytes;
    const percent = Math.floor(downloaded * 10 / model.length) * 10;
    if (percent > lastPercent) {
      lastPercent = percent;
      self.postMessage({ phase: "download", percent });
    }
  }

  async function copyPart(index, offset, bytes) {
    const response = await asset(assets, "model-" + (index + 1) + ".bin", priority);
    const end = offset + bytes;
    const reader = response.body?.getReader();
    if (reader) {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (offset + value.length > end) throw new Error("Incorrect voice asset size");
          model.set(value, offset);
          offset += value.length;
          reportProgress(value.length);
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      const buffer = new Uint8Array(await response.arrayBuffer());
      if (buffer.length !== bytes) throw new Error("Incorrect voice asset size");
      model.set(buffer, offset);
      offset += buffer.length;
      reportProgress(buffer.length);
    }
    if (offset !== end) throw new Error("Incomplete voice asset");
  }
}

async function loadEngine(piper, language, priority) {
  const assets = new URL(piper ? `./vendor/neural-${language}/piper-v1/` : "./vendor/neural-kk/v1/", import.meta.url);
  const [manifest, frontend] = await Promise.all([
    asset(assets, "model.json").then((response) => response.json()),
    piper ? asset(assets, "piper.json").then((response) => response.json()) :
      asset(assets, "tokens.txt").then((response) => response.text()).then(readMmsVocabulary)
  ]);
  const [model, binary] = await Promise.all([
    downloadModel(assets, manifest.parts, priority),
    asset(runtime, "ort-wasm-simd-threaded.wasm", priority).then((response) => response.arrayBuffer())
  ]);
  ort.env.wasm.wasmBinary = binary;
  self.postMessage({ phase: "synthesis" });
  try {
    const session = await ort.InferenceSession.create(model, {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "basic",
      enableCpuMemArena: false
    });
    engineReady = true;
    return { session, frontend, manifest };
  } finally {
    delete ort.env.wasm.wasmBinary;
  }
}

const scalar = (value) => new ort.Tensor("float32", Float32Array.of(value), [1]);
const integer = (value) => new ort.Tensor("int64", BigInt64Array.of(BigInt(value)), [1]);

function phonemize(segments, language) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./vendor/speech/worker.js", import.meta.url), { type: "module" });
    const fail = () => {
      worker.terminate();
      reject(new Error("Voice phonemes unavailable"));
    };
    worker.onmessage = ({ data }) => {
      if (!Array.isArray(data.phonemes)) {
        fail();
        return;
      }
      worker.terminate();
      resolve(data.phonemes);
    };
    worker.onerror = (error) => {
      error.preventDefault();
      fail();
    };
    worker.postMessage({ mode: "phonemes", language, segments });
  });
}

self.addEventListener("message", async ({ data }) => {
  if (data.continueSpeech) {
    continueSpeech?.();
    return;
  }
  const preview = data.preview ? new Promise((resolve) => { continueSpeech = resolve; }) : null;
  try {
    const piper = data.model !== "mms";
    const language = data.language === "ru" || data.language === "en" ? data.language : "kk";
    engine ??= loadEngine(piper, language, data.preload ? "low" : "auto");
    if (data.preload) {
      await engine;
      return;
    }
    if (engineReady) self.postMessage({ phase: "synthesis" });
    const [current, segments] = await Promise.all([
      engine,
      piper ? phonemize(data.segments, language) : data.segments
    ]);
    const { session, frontend, manifest } = current;
    const scales = piper ? new ort.Tensor("float32", Float32Array.of(
      frontend.inference.noise_scale, language === "kk" ? 1.03 : frontend.inference.length_scale, frontend.inference.noise_w
    ), [3]) : {
      noise_scale: scalar(.57),
      length_scale: scalar(1.08),
      noise_scale_w: scalar(.67)
    };
    const speaker = data.speaker === "iseke" ? "ISSAI_KazakhTTS_M1_Iseke" : "ISSAI_KazakhTTS_F1_Raya";
    const sid = piper && session.inputNames.includes("sid") ? integer(frontend.speaker_id_map?.[speaker] ?? 0) : null;
    const voiceOutput = piper ? "output" : "y";
    let spoken = false;
    for (const [index, text] of segments.entries()) {
      const ids = piper ? piperTokenIds(text, frontend.phoneme_id_map) :
        mmsTokenIds(text, frontend, manifest.addBlank);
      if (!ids.length) continue;
      const input = new ort.Tensor("int64", ids, [1, ids.length]);
      const length = integer(ids.length);
      const feeds = piper ? {
        input, input_lengths: length, scales
      } : { x: input, x_length: length, ...scales };
      if (sid) feeds.sid = sid;
      const result = await session.run(feeds, [voiceOutput]);
      const wave = result[voiceOutput].data;
      if (!wave.length) throw new Error("No speech in segment");
      const pause = /[.!?…]$/u.test(data.segments[index]) ? .075 : .035;
      const samples = trimSpeechSilence(wave, manifest.sampleRate, index + 1 < segments.length ? pause : 0);
      spoken = true;
      self.postMessage({ index, samples, sampleRate: manifest.sampleRate }, [samples.buffer]);
      if (preview && index === 1 && index + 1 < segments.length) {
        self.postMessage({ waiting: true });
        await preview;
      }
    }
    if (!spoken) throw new Error("No speech generated");
    self.postMessage({ done: true });
  } catch {
    self.postMessage({ error: true, preload: Boolean(data.preload) });
  } finally {
    if (preview) continueSpeech = undefined;
  }
});
