// SPDX-License-Identifier: GPL-3.0-or-later
import { createEspeak, toFloat32 } from "./dist/browser.js";

const voices = { kk: "kk", ru: "ru", en: "en-us" };

function clausePhonemes(engine, sentence, voice) {
  const clauses = sentence.split(/([,.;:!?…]+)/u);
  const prepared = [];
  for (let index = 0; index < clauses.length; index += 2) {
    const text = clauses[index].trim();
    if (!text) continue;
    const phonemes = engine.phonemes(text, { voice }).trim();
    const punctuation = clauses[index + 1]?.at(-1) ?? "";
    prepared.push(phonemes + (punctuation === "…" ? "." : punctuation));
  }
  return prepared.join(" ");
}

self.addEventListener("message", async ({ data }) => {
  try {
    const language = Object.hasOwn(voices, data.language) ? data.language : "kk";
    const engine = await createEspeak({
      dataUrl: new URL("./espeak-ng-data/", import.meta.url),
      languages: [language]
    });
    if (data.mode === "phonemes") {
      const voice = language === "en" ? "en" : voices[language];
      const phonemes = data.segments.map((text) => clausePhonemes(engine, text, voice));
      engine.dispose();
      self.postMessage({ phonemes });
      return;
    }
    const speech = engine.synthesize(data.text, {
      voice: voices[language],
      rate: 155
    });
    const samples = toFloat32(speech.samples);
    if (!samples.length) throw new Error("No audio was generated");
    self.postMessage({ samples, sampleRate: speech.sampleRate }, [samples.buffer]);
  } catch {
    self.postMessage({ error: true });
  }
});
