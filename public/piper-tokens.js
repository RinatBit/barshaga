// Piper expects BOS/PAD, an interleaved phone/PAD sequence, then EOS.
export function piperTokenIds(ipa, map) {
  const text = ipa.replace(/\([a-z]+(?:-[a-z0-9]+)*\)/gi, "")
    .normalize("NFD")
    .replace(/\s+/gu, " ")
    .trim();
  const pad = map._;
  const ids = [...map["^"], ...pad];
  const start = ids.length;
  for (const phone of text) {
    if (Object.hasOwn(map, phone)) ids.push(...map[phone], ...pad);
  }
  if (ids.length === start) return new BigInt64Array();
  ids.push(...map["$"]);
  return BigInt64Array.from(ids, BigInt);
}
