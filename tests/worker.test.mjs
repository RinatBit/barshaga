import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker-fixture.mjs";

const endpoint = "https://barshaga.example/api/rewrite";
const original = "Қалалық кітапхана 15 желтоқсанда сағат 10:00-де ашылады.";

function request(body, headers = {}) {
  return new Request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
}

test("both modes send the original to Gemma with different instructions", async () => {
  const instructions = [];
  const AI = {
    async run(model, args) {
      assert.match(model, /gemma-4/);
      assert.equal(JSON.parse(args.messages[1].content).text, original);
      instructions.push(args.messages[0].content);
      return { response: "<think>Draft</think>Кітапхана 15 желтоқсанда 10:00-де ашылады." };
    }
  };

  for (const mode of ["simplify", "summary"]) {
    const response = await worker.fetch(request({ text: original, mode }), { AI });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const result = await response.json();
    assert.equal(result.model, "Gemma 4");
    assert.equal(result.text, "Кітапхана 15 желтоқсанда 10:00-де ашылады.");
  }
  assert.notEqual(instructions[0], instructions[1]);
});

test("Russian interface requests Russian output with the same protected details", async () => {
  const text = "Приём документов 4 декабря в 14:30, кабинет № 214.";
  const AI = {
    async run(model, args) {
      assert.match(args.messages[0].content, /естественным русским языком/);
      assert.match(args.messages[0].content, /Сохраняй даты, время, числа/);
      assert.equal(JSON.parse(args.messages[1].content).text, text);
      return { response: text };
    }
  };
  const response = await worker.fetch(request({ text, mode: "simplify", language: "ru" }), { AI });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, text);
});

test("document simplification accepts a full English page and keeps important details in the prompt", async () => {
  const text = "Visitors must submit the signed form in room 214 at 14:30. ".repeat(45).trim();
  const input = new Request("https://barshaga.example/api/simplify-document", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, mode: "simplify", language: "en" })
  });
  const result = await worker.fetch(input, { AI: {
    async run(model, args) {
      assert.match(model, /gemma-4/);
      assert.match(args.messages[0].content, /English/);
      assert.match(args.messages[0].content, /room numbers/);
      assert.equal(JSON.parse(args.messages[1].content).text, text);
      return { response: "Sign the form and hand it in at room 214 at 14:30." };
    }
  } });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { text: "Sign the form and hand it in at room 214 at 14:30.", model: "Gemma 4" });
});

test("automatic simplification detects the source language and returns it with the rewritten text", async () => {
  const cases = [
    ["kk", "Өтініштерді 14:30-да 214-бөлмеге тапсырыңыз.", "Өтінішті 14:30-да 214-бөлмеге әкеліңіз."],
    ["ru", "Предъявление удостоверения в кабинете 214 является обязательным.", "Покажите удостоверение в кабинете 214."],
    ["en", "Applications must be submitted in room 214 by 14:30.", "Take your application to room 214 by 14:30."]
  ];
  for (const [language, text, simplified] of cases) {
    const AI = {
      async run(model, args) {
        assert.match(args.messages[0].content, /same language/i);
        assert.deepEqual(args.response_format, { type: "json_object" });
        assert.deepEqual(JSON.parse(args.messages[1].content), { text });
        return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ language, text: simplified }) } }] };
      }
    };
    const source = new Request("https://barshaga.example/api/simplify-document", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, mode: "simplify", language: "auto" })
    });
    const response = await worker.fetch(source, { AI });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { text: simplified, language, model: "Gemma 4" });
  }
});

test("automatic rewriting reports an unsupported language instead of returning a translation", async () => {
  const AI = { async run() { return { response: '{"language":"und","text":""}' }; } };
  const response = await worker.fetch(request({ text: "Veuillez apporter votre dossier.", mode: "simplify", language: "auto" }), { AI });
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: "unsupported_language" });
});

test("simplification removes empty lines and indentation from the request and result", async () => {
  const response = await worker.fetch(request({ text: "  Қабылдау\n \n\t14:30.  ", mode: "simplify" }), { AI: {
    async run(model, args) {
      assert.equal(JSON.parse(args.messages[1].content).text, "Қабылдау\n14:30.");
      return { response: "  Қабылдау сағат   14:30-да.\r\n\r\n   214-бөлмеге барыңыз.  " };
    }
  } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, "Қабылдау сағат 14:30-да.\n214-бөлмеге барыңыз.");
});

test("invalid, oversized, and cross-origin requests stay outside the model", async () => {
  const brokenJson = new Request(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{"
  });
  const cases = [
    [new Request(endpoint), 405],
    [request({ text: "  ", mode: "simplify" }), 400],
    [request({ text: original, mode: "toString" }), 400],
    [request({ text: original, mode: ["simplify"] }), 400],
    [request({ text: original, mode: { toString: null } }), 400],
    [request({ text: original, mode: "simplify", language: "en" }), 400],
    [request({ text: "Ә".repeat(2201), mode: "simplify" }), 400],
    [brokenJson, 400],
    [request({ text: "Ә".repeat(18000), mode: "simplify" }), 413],
    [request({ text: original, mode: "simplify" }, { Origin: "https://elsewhere.example" }), 403]
  ];
  let calls = 0;
  const AI = { run() { calls += 1; } };
  for (const [input, status] of cases) {
    const result = await worker.fetch(input, { AI });
    assert.equal(result.status, status);
  }
  assert.equal(calls, 0);
});

test("a rate limit, failed inference, or empty model reply returns a real error", async () => {
  const input = { text: original, mode: "simplify" };
  let calls = 0;
  const AI = { run() { calls += 1; throw new Error("Upstream error"); } };
  const REWRITE_RATE = { limit: async () => ({ success: false }) };
  const limited = await worker.fetch(request(input), { AI, REWRITE_RATE });
  assert.equal(limited.status, 429);
  assert.equal(calls, 0);
  const failed = await worker.fetch(request(input), { AI });
  assert.equal(failed.status, 503);
  assert.equal(calls, 1);
  const empty = await worker.fetch(request(input), { AI: { run: async () => ({ response: " " }) } });
  assert.equal(empty.status, 503);
});
