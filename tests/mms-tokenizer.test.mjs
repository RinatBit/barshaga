import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mmsTokenIds, readMmsVocabulary } from "../public/mms-tokenizer.js";

const vocabulary = readMmsVocabulary(readFileSync(new URL("../public/vendor/neural-kk/v1/tokens.txt", import.meta.url), "utf8"));

test("the Kazakh MMS checkpoint inserts ID zero before, after, and between characters", () => {
  assert.equal(vocabulary.get("_"), 13);
  assert.equal(vocabulary.get("р"), 0);
  assert.deepEqual([...mmsTokenIds("Әр!", vocabulary, true)], [0n, 22n, 0n, 0n, 0n]);
  assert.deepEqual([...mmsTokenIds("Әр!", vocabulary, false)], [22n, 0n]);
});

test("word boundaries survive the MMS tokenizer", () => {
  assert.deepEqual([...mmsTokenIds("Бір   үй.", vocabulary, false)], [3n, 34n, 0n, 38n, 4n, 11n]);
  assert.deepEqual([...mmsTokenIds("…", vocabulary, true)], []);
});
