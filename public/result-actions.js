import { setMessage } from "./i18n.js";

export async function copyOutput(source, feedback) {
  try {
    await navigator.clipboard.writeText(source.textContent);
    setMessage(feedback, "copied");
  } catch {
    const textRange = document.createRange();
    textRange.selectNodeContents(source);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(textRange);
    setMessage(feedback, "selected");
  }
}

export function downloadOutput(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
