import assert from "node:assert/strict";
import test from "node:test";
import { encodeSpeechWave, speechSampleRate } from "../public/speech-wave.js";
import worker, { AiBudget } from "../worker/index.mjs";

const origin = "https://barshaga.example";
const wave = encodeSpeechWave(new Float32Array(speechSampleRate * 60));

function budget() {
  const records = new Map();
  const storage = {
    kv: { get: (key) => records.get(key), put: (key, value) => records.set(key, value) },
    transactionSync: (update) => update()
  };
  const instance = new AiBudget({ storage });
  const fetch = (url, init) => instance.fetch(new Request(url, init));
  return {
    binding: { getByName: () => ({ fetch }) },
    reserve: (units) => fetch(origin, { method: "POST", body: String(units) })
  };
}

function transcribe(ip, language = "ru", audio = wave) {
  return new Request(`${origin}/api/transcribe?language=${language}`, {
    method: "POST", headers: { "Content-Type": "audio/wav", "CF-Connecting-IP": ip }, body: audio
  });
}

function rewrite(ip, path = "/api/rewrite") {
  return new Request(origin + path, {
    method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify({ text: "Мәтінді жеңілдету қажет.", mode: "simplify" })
  });
}

test("different IPs and all public AI routes share a single budget before inference", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-28T12:00:00Z") });
  const { binding, reserve } = budget();
  const calls = [];
  const env = { AI_BUDGET: binding, AI: { run: async (model) => {
    calls.push(model);
    return { text: "Пример записи.", response: "Жеңіл мәтін." };
  } } };
  assert.equal((await reserve(875)).status, 204);
  assert.equal((await worker.fetch(transcribe("192.0.2.1"), env)).status, 200);
  assert.equal((await worker.fetch(rewrite("192.0.2.2"), env)).status, 200);
  for (const request of [transcribe("192.0.2.3"), rewrite("192.0.2.4", "/api/simplify-document")]) {
    const response = await worker.fetch(request, env);
    assert.equal(response.status, 429);
    assert.ok(Number(response.headers.get("Retry-After")) > 0);
  }
  assert.equal(calls.length, 2);
});

test("concurrent reservations cannot overdraw the burst budget, and it refills over time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-28T12:00:00Z") });
  const { reserve } = budget();
  const responses = await Promise.all(Array.from({ length: 4 }, () => reserve(300)));
  assert.deepEqual(responses.map((response) => response.status).sort(), [204, 204, 204, 429]);
  t.mock.timers.tick(20 * 60 * 1000);
  assert.equal((await reserve(300)).status, 204);
});

test("the daily allowance stays exhausted after the short budget refills, and resets at UTC midnight", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-28T00:00:00Z") });
  const { reserve } = budget();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    assert.equal((await reserve(1000)).status, 204);
    t.mock.timers.tick(2 * 60 * 60 * 1000);
  }
  assert.equal((await reserve(500)).status, 204);
  const response = await reserve(1);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "43200");
  t.mock.timers.tick(12 * 60 * 60 * 1000);
  assert.equal((await reserve(1000)).status, 204);
});

test("missing budget blocks inference and invalid uploads leave the shared budget available", async () => {
  let calls = 0;
  const AI = { run: async () => { calls += 1; return { response: "Жеңіл мәтін." }; } };
  assert.equal((await worker.fetch(rewrite("192.0.2.1"), { AI })).status, 503);
  const { binding, reserve } = budget();
  const env = { AI, AI_BUDGET: binding };
  assert.equal((await worker.fetch(transcribe("192.0.2.1", "ru", new Uint8Array(1)), env)).status, 400);
  assert.equal((await reserve(1000)).status, 204);
  assert.equal(calls, 0);
});

test("Kazakh transcription remains available when there is budget for Whisper only", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-28T12:00:00Z") });
  const { binding, reserve } = budget();
  const calls = [];
  const text = "Бұл қазақша мәтін.";
  const env = { AI_BUDGET: binding, AI: { run: async (model) => {
    calls.push(model);
    return { text };
  } } };
  assert.equal((await reserve(950)).status, 204);
  const response = await worker.fetch(transcribe("192.0.2.1", "kk"), env);
  assert.deepEqual(await response.json(), { text });
  assert.deepEqual(calls, ["@cf/openai/whisper-large-v3-turbo"]);
});
