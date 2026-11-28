import assert from "node:assert/strict";
import test from "node:test";
import { encodeMicrophoneWave, encodeSpeechWave, maxSpeechWaveBytes, speechSampleRate } from "../public/speech-wave.js";
import worker from "./worker-fixture.mjs";

const endpoint = "https://barshaga.example/api/transcribe";
const wave = new Uint8Array(encodeSpeechWave(Float32Array.of(.2, -.2, 0)));

function request(body = wave, language = "kk", headers = {}) {
  return new Request(endpoint + "?language=" + language, {
    method: "POST", headers: { "Content-Type": "audio/wav", ...headers }, body
  });
}

function decodedAudio(...channels) {
  return {
    length: channels[0].length,
    numberOfChannels: channels.length,
    getChannelData: (channel) => channels[channel]
  };
}

test("microphone encoding keeps speech when stereo channels nearly cancel", () => {
  const right = Float32Array.from({ length: speechSampleRate / 2 }, (_, frame) => .2 * Math.sin(frame / 13));
  const left = right.map((sample) => -.94 * sample);
  assert.deepEqual(encodeMicrophoneWave(decodedAudio(left, right)), encodeSpeechWave(right));
});

test("microphone encoding keeps the ordinary mono and stereo mix and short-recording limit", () => {
  const left = new Float32Array(speechSampleRate).fill(.25);
  const right = new Float32Array(speechSampleRate).fill(.125);
  const mixed = new Float32Array(speechSampleRate).fill(.1875);
  assert.deepEqual(encodeMicrophoneWave(decodedAudio(left)), encodeSpeechWave(left));
  assert.deepEqual(encodeMicrophoneWave(decodedAudio(left, right)), encodeSpeechWave(mixed));
  assert.equal(encodeMicrophoneWave(decodedAudio(left.subarray(0, 1600))), null);
});

test("transcription sends a bounded WAV and chosen language and returns only text", async () => {
  const vtt = "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nСәлем!";
  const AI = {
    async run(model, input) {
      assert.match(model, /whisper-large-v3-turbo$/);
      assert.equal(input.language, "kk");
      assert.equal(input.task, "transcribe");
      assert.deepEqual(Buffer.from(input.audio, "base64"), Buffer.from(wave));
      return { text: " Сәлем! ", vtt };
    }
  };
  const response = await worker.fetch(request(), { AI });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { text: "Сәлем!" });
});

test("Kazakh proofing corrects spelling and punctuation regardless of subtitle alignment", async () => {
  const source = "ежелгі мәденеттер сүтке жүнге және терлерге оңай қолы жеткізу үшін мал өсірді";
  const partialCorrection = "Ежелгі мәденеттер сүтке, жүнге және теріге оңай қол жеткізу үшін Мал өсірді.";
  const corrected = "Ежелгі мәдениеттер сүтке, жүнге және терілерге оңай қол жеткізу үшін мал өсірді.";
  const models = [];
  const AI = {
    async run(model, input) {
      models.push(model);
      if (model.endsWith("whisper-large-v3-turbo")) return { text: source, vtt: "WEBVTT\n\n00:01.200 --> 00:02.300\nБасқа мәтін." };
      assert.deepEqual(JSON.parse(input.messages.at(-1).content), { text: source });
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ text: partialCorrection }) } }] };
    }
  };
  const response = await worker.fetch(request(), { AI });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { text: corrected });
  assert.deepEqual(models.map((model) => model.split("/").at(-1)), ["whisper-large-v3-turbo", "gemma-4-26b-a4b-it"]);
});

test("Kazakh proofing retains names, verbs, and exact spoken quantities", async () => {
  const source = "Айгүл 27 қарашада 14:30-да он жеті қағаз алып келеді. Оның есімі нұрлан. Бұл ауруханнасына қатысты.";
  const candidate = "Ақгүл 27 қарашада 14:30-да он алты қағаз алып келмеді. Оның есімі нурлан. Бұл ауруханасына қатысты.";
  const AI = {
    async run(model) {
      if (model.endsWith("whisper-large-v3-turbo")) return { text: source };
      const substitutions = [
        { from: "Айгүл", to: "Ақгүл", context: "Айгүл 27 қарашада" },
        { from: "жеті", to: "алты", context: "он жеті қағаз" },
        { from: "келеді", to: "келмеді", context: "қағаз алып келеді." },
        { from: "нұрлан", to: "нурлан", context: "Оның есімі нұрлан." }
      ];
      return { response: JSON.stringify({ text: candidate, substitutions }) };
    }
  };
  const response = await worker.fetch(request(), { AI });
  assert.deepEqual(await response.json(), { text: source.replace("ауруханнасына", "ауруханасына") });
});

test("Kazakh proofing replaces a similar-sounding word only in its cited context", async () => {
  const first = "Бұл дүние жүзіндегі ең шағым тәуелсіз ел.";
  const second = "Мен жазбаша шағым бердім.";
  const source = first + " " + second;
  const AI = {
    async run(model) {
      if (model.endsWith("whisper-large-v3-turbo")) return { text: source };
      return { response: JSON.stringify({
        text: source.replaceAll("шағым", "шағын"),
        substitutions: [{ from: "шағым", to: "шағын", context: "ең шағым тәуелсіз ел." }]
      }) };
    }
  };
  const response = await worker.fetch(request(), { AI });
  assert.deepEqual(await response.json(), {
    text: source.replace("шағым", "шағын")
  });
});

test("Kazakh proofing uses supported word changes without applying a merged-word suggestion", async () => {
  const source = "Тауарлардың үлкен мүлшерлерін мұхиттарда жыл жытудың жолы.";
  const AI = {
    async run(model) {
      if (model.endsWith("whisper-large-v3-turbo")) return { text: source };
      return { response: JSON.stringify({
        text: "Тауарлардың үлкен мөлшерлерін мұхиттарда жылжытудың жолы.",
        substitutions: [
          { from: "мүлшерлерін", to: "мөлшерлерін", context: "үлкен мүлшерлерін мұхиттарда" },
          { from: "жыл жытудың", to: "жылжытудың", context: "мұхиттарда жыл жытудың жолы." }
        ]
      }) };
    }
  };
  const response = await worker.fetch(request(), { AI });
  assert.deepEqual(await response.json(), { text: source.replace("мүлшерлерін", "мөлшерлерін") });
});

test("Kazakh phrase corrections stay within the surrounding phrase", async () => {
  const source = "Оның қолы. Жеткізу ертең басталады. Сүтке жүнге қарады. Ол терлерге тоқталды.";
  const AI = {
    async run(model) {
      if (model.endsWith("whisper-large-v3-turbo")) return { text: source };
      return { response: JSON.stringify({ text: source }) };
    }
  };
  const response = await worker.fetch(request(), { AI });
  assert.deepEqual(await response.json(), { text: source });
});

test("Kazakh proofing uses the original for unsafe candidates and failed models", async () => {
  const source = "Айгүл 14:30-да қағаз алып келді. Бұл коғамдық шара.";
  for (const alternate of [
    { response: JSON.stringify({ text: source.replace("14:30", "14:40") }) },
    { response: "Not a correction" },
    { response: JSON.stringify({ text: "Міне, өңделген мәтін. " + source }) },
    new Error("Model is unavailable")
  ]) {
    const AI = {
      async run(model) {
        if (model.endsWith("whisper-large-v3-turbo")) return { text: source };
        if (alternate instanceof Error) throw alternate;
        return alternate;
      }
    };
    const response = await worker.fetch(request(), { AI });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { text: source });
  }
});

test("Kazakh spelling rules are applied even when the proofreader is unavailable", async () => {
  const source = "Алдымен ол ауруханнасына түсті.";
  const corrected = "Алдымен ол ауруханасына түсті.";
  const AI = {
    async run(model) {
      if (model.endsWith("whisper-large-v3-turbo")) return { text: source };
      throw new Error("Model is unavailable");
    }
  };
  const response = await worker.fetch(request(), { AI });
  assert.deepEqual(await response.json(), { text: corrected });
});

test("Russian transcriptions go directly from Whisper to the response", async () => {
  let runCount = 0;
  const text = "Орфографию русского текста сохраняем.";
  const AI = {
    async run(model, input) {
      runCount++;
      assert.match(model, /whisper-large-v3-turbo$/);
      assert.equal(input.language, "ru");
      return { text };
    }
  };
  const response = await worker.fetch(request(wave, "ru"), { AI });
  assert.deepEqual(await response.json(), { text });
  assert.equal(runCount, 1);
});

test("unsupported, foreign, malformed, and overlong uploads never reach transcription", async () => {
  const malformed = wave.slice();
  new DataView(malformed.buffer).setUint32(24, 1000, true);
  const cases = [
    [new Request(endpoint), 405],
    [request(wave, "ru", { Origin: "https://elsewhere.example" }), 403],
    [request(wave, "en"), 400],
    [request(malformed), 400],
    [request(wave, "ru", { "Content-Type": "audio/mpeg" }), 415],
    [request(new Uint8Array(maxSpeechWaveBytes + 2)), 413]
  ];
  const AI = { run() { throw new Error("Invalid request reached model"); } };
  for (const [input, status] of cases) {
    assert.equal((await worker.fetch(input, { AI })).status, status);
  }
});

test("rate limits and silent audio have usable responses", async () => {
  const blocked = { limit: async () => ({ success: false }) };
  const AI = { run: async () => ({ text: "", vtt: "WEBVTT\n" }) };
  const limited = await worker.fetch(request(), { AI, TRANSCRIBE_RATE: blocked });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  const silent = await worker.fetch(request(wave, "ru"), { AI });
  assert.deepEqual(await silent.json(), { text: "" });
});
