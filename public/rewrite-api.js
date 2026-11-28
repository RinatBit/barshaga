export async function requestRewrite(endpoint, { text, mode, language }, signal) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, mode, language }),
    signal
  });
  if (response.status === 429) return { error: "rewriteRate" };
  if (response.status === 400 || response.status === 413) return { error: "lengthLimit" };
  if (response.status === 422) return { error: "sourceLanguageUnknown" };
  if (!response.ok) return { error: "rewriteUnavailable" };
  const data = await response.json();
  const rewritten = typeof data?.text === "string" ? data.text.trim() : "";
  const sourceLanguage = language === "auto" ? data?.language : language;
  return rewritten && ["kk", "ru", "en"].includes(sourceLanguage) ?
    { text: rewritten, language: sourceLanguage } : { error: "rewriteUnavailable" };
}
