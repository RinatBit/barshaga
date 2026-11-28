// MMS inserts token 0 during inference, even when the vocabulary assigns "_" elsewhere.
const blankId = 0;
const latin = {
  a: "а", b: "б", c: "с", d: "д", e: "е", f: "ф", g: "г", h: "һ", i: "и", j: "ж",
  k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "қ", r: "р", s: "с", t: "т", u: "у",
  v: "в", w: "у", x: "кс", y: "й", z: "з"
};

export function readMmsVocabulary(vocabulary) {
  return new Map(vocabulary.trimEnd().split(/\r?\n/).map((line) => {
    const separator = line.lastIndexOf(" ");
    return [line.slice(0, separator), Number(line.slice(separator + 1))];
  }));
}

export function mmsTokenIds(text, vocab, addBlank) {
  const spoken = text.toLowerCase()
    .replace(/\bpdf\b/g, "пи ди эф")
    .replace(/[a-z]/g, (letter) => latin[letter])
    .replace(/ё/g, "е")
    .replace(/[_\s,;:()[\]{}"«»]+/gu, " ")
    .trim();
  const tokens = [];
  for (const character of spoken) {
    const id = vocab.get(character);
    if (id === undefined) continue;
    if (addBlank) tokens.push(blankId);
    tokens.push(id);
  }
  if (tokens.length && addBlank) tokens.push(blankId);
  return BigInt64Array.from(tokens, BigInt);
}
