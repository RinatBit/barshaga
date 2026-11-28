import assert from "node:assert/strict";
import test from "node:test";
import { piperTokenIds } from "../public/piper-tokens.js";

const phones = { "^": [1], "_": [0], "$": [2], " ": [3], ".": [10], q: [30], e: [18], "\u0301": [165] };

test("Piper interleaves padding, omits language markers, and uses decomposed IPA", () => {
  assert.deepEqual([...piperTokenIds("q(kk)\n é.", phones)], [1n, 0n, 30n, 0n, 3n, 0n, 18n, 0n, 165n, 0n, 10n, 0n, 2n]);
  assert.deepEqual([...piperTokenIds("(kk)", phones)], []);
});
