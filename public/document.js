import { bindCamera } from "./camera.js";
import { documentType, drawPage, loadPdf, recognizePage } from "./document-engine.js";
import { getLocale, onLocaleChange, setMessage, translate } from "./i18n.js";
import { copyOutput, downloadOutput } from "./result-actions.js";
import { bindReadAloud, warmReadAloud } from "./read-aloud.js";
import { requestRewrite } from "./rewrite-api.js";

const form = document.querySelector("#document-form");
const fileInput = document.querySelector("#doc-file");
const pickButton = document.querySelector("#doc-pick");
const cameraButton = document.querySelector("#doc-camera");
const exampleButton = document.querySelector("#doc-example");
const fileName = document.querySelector("#doc-file-name");
const fields = document.querySelector("#doc-fields");
const language = document.querySelector("#doc-language");
const pagination = document.querySelector("#doc-pagination");
const pageInput = document.querySelector("#doc-page");
const pageCount = document.querySelector("#doc-page-count");
const fileError = document.querySelector("#doc-error");
const readButton = document.querySelector("#doc-read");
const preview = document.querySelector("#doc-preview");
const canvas = document.querySelector("#doc-canvas");
const result = document.querySelector("#doc-result");
const resultTitle = document.querySelector("#doc-result-title");
const resultPage = document.querySelector("#doc-result-page");
const resultBody = document.querySelector("#doc-result-body");
const resultMessage = document.querySelector("#doc-result-message");
const output = document.querySelector("#doc-text");
const original = document.querySelector("#doc-original");
const originalText = document.querySelector("#doc-original-text");
const retrySimplification = document.querySelector("#doc-retry-ai");
const controls = document.querySelector("#doc-controls");
const unclear = document.querySelector("#doc-unclear");
const status = document.querySelector("#doc-status");
const actionMessage = document.querySelector("#doc-action-message");
const pickLabel = pickButton.querySelector(".button-label");
const reader = bindReadAloud(document.querySelector("#doc-listen"), output, actionMessage);

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ocrLanguages = { auto: ["kaz", "rus", "eng"], kk: "kaz", ru: "rus", en: "eng" };
const languageLabels = { kk: "kazakh", ru: "russian", en: "english" };
const exampleByLocale = { kk: "/media/sample-scan.pdf", ru: "/media/sample-scan-ru.pdf" };
let source = null;
let working = false;
let recognizedPage;
let pendingSimplification;

function updateResultMetadata() {
  const items = [];
  if (recognizedPage?.language) items.push(translate(languageLabels[recognizedPage.language]));
  if (recognizedPage && source.pdf?.numPages > 1) {
    items.push(translate("resultPage", { page: recognizedPage.page, total: source.pdf.numPages }));
  }
  resultPage.hidden = !items.length;
  resultPage.textContent = items.join(" · ");
}

function setResult(state, message, text = "") {
  reader.stop();
  const ready = state === "ready";
  const hasOriginal = Boolean(recognizedPage);
  result.hidden = state === "empty";
  result.dataset.state = state;
  resultBody.setAttribute("aria-busy", String(state === "busy"));
  controls.hidden = !ready;
  resultMessage.hidden = ready;
  setMessage(resultMessage, message);
  updateResultMetadata();
  output.hidden = !ready;
  output.lang = recognizedPage?.language ?? "";
  originalText.lang = output.lang;
  output.textContent = text;
  original.hidden = !hasOriginal;
  unclear.hidden = !hasOriginal || recognizedPage.confidence >= 75;
  retrySimplification.hidden = state !== "fallback" || ["docTextTooLong", "docLanguageUnknown"].includes(message);
  setMessage(actionMessage);
  setMessage(status, message);
  if (ready) reader.prepare();
}

function showError(message, params) {
  setMessage(fileError, message, params);
  fileError.hidden = !message;
}

function setWorking(value) {
  working = value;
  pickButton.setAttribute("aria-disabled", String(value));
  cameraButton.setAttribute("aria-disabled", String(value));
  exampleButton.setAttribute("aria-disabled", String(value));
  language.disabled = value;
  pageInput.disabled = value;
  readButton.disabled = value;
}

function clearPage() {
  pendingSimplification?.abort();
  pendingSimplification = undefined;
  recognizedPage = undefined;
  original.open = false;
  originalText.textContent = "";
  preview.open = false;
  canvas.width = 1;
  canvas.height = 1;
  pageInput.removeAttribute("aria-invalid");
  pageInput.setAttribute("aria-describedby", "doc-page-count");
  showError();
  setResult("empty");
}

function updateSource() {
  fields.hidden = !source;
  exampleButton.hidden = Boolean(source);
  setMessage(pickLabel, source ? "changeFile" : "chooseFile");
  fileName.textContent = source?.file.name ?? translate("fileName");
  pagination.hidden = !source?.pdf || source.pdf.numPages < 2;
  pageInput.value = "1";
  pageInput.max = source?.pdf?.numPages ?? 1;
  setMessage(pageCount, source?.pdf ? "pageCount" : null, { total: source?.pdf?.numPages });
  readButton.hidden = true;
}

function focusResult(trigger) {
  if (document.activeElement !== document.body && document.activeElement !== trigger) return;
  if (recognizedPage) {
    resultTitle.focus({ preventScroll: true });
    const top = resultTitle.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * .6) result.scrollIntoView({ block: "start" });
  } else if (trigger.hidden) {
    pickButton.focus();
  }
}

async function simplifyPage() {
  const { text, ocrLanguage, page } = recognizedPage;
  const key = `${page}:${ocrLanguage}`;
  const results = source.simplifiedPages;
  const cached = results.get(key);
  if (cached?.original === text) {
    recognizedPage.language = cached.language;
    setResult("ready", "docSimplified", cached.text);
    return;
  }
  const controller = new AbortController();
  pendingSimplification = controller;
  const timeout = setTimeout(() => controller.abort(), 40000);
  setResult("busy", "docSimplifying");
  try {
    const rewritten = await requestRewrite("/api/simplify-document", { text, mode: "simplify", language: "auto" }, controller.signal);
    if (pendingSimplification !== controller) return;
    if (rewritten.error) {
      const messages = { lengthLimit: "docTextTooLong", rewriteRate: "rewriteRate", sourceLanguageUnknown: "docLanguageUnknown" };
      setResult("fallback", messages[rewritten.error] ?? "docSimplifyFailed");
    } else {
      recognizedPage.language = rewritten.language;
      results.set(key, { original: text, text: rewritten.text, language: rewritten.language });
      setResult("ready", "docSimplified", rewritten.text);
    }
  } catch {
    if (pendingSimplification === controller) setResult("fallback", "docSimplifyFailed");
  } finally {
    clearTimeout(timeout);
    if (pendingSimplification === controller) pendingSimplification = undefined;
  }
}

async function readCurrentPage() {
  const { file, pdf } = source;
  const page = pdf ? pageInput.valueAsNumber : 1;
  const lang = language.value;
  clearPage();
  readButton.hidden = true;
  setResult("busy", "scanning");
  warmReadAloud(source.simplifiedPages.get(`${page}:${lang}`)?.language ?? lang);

  try {
    const recognized = await recognizePage(canvas, ocrLanguages[lang], () => drawPage(canvas, file, pdf, page));
    if (!recognized.text) {
      setResult("error", "noText");
      readButton.hidden = false;
      return;
    }
    recognizedPage = { ...recognized, page, ocrLanguage: lang, language: lang === "auto" ? null : lang };
    originalText.textContent = recognized.text;
    void simplifyPage();
  } catch (error) {
    const message = error.name === "TimeoutError" ? "scanningTimeout" : "scanningError";
    setResult("error", message);
    readButton.hidden = false;
  }
}

async function openDocument(file, trigger) {
  if (working) return;
  const example = !file;
  const locale = getLocale();
  const exampleName = example ? translate("exampleName") : null;
  const previous = source;

  setWorking(true);
  source = null;
  language.value = "auto";
  updateSource();
  clearPage();
  setResult("busy", "opening");

  try {
    if (previous?.pdf) await previous.pdf.destroy().catch(() => {});
    if (example) {
      const response = await fetch(exampleByLocale[locale]);
      if (!response.ok) throw new Error("example");
      file = new File([await response.blob()], exampleName, { type: "application/pdf" });
    }
    if (!file.size || file.size > MAX_FILE_BYTES) throw new Error("size");
    const format = await documentType(file);
    if (!format) throw new Error("format");

    const pdf = format === "pdf" ? await loadPdf(file) : null;
    source = { file, pdf, simplifiedPages: new Map() };
    updateSource();
    await readCurrentPage();
  } catch (error) {
    let message = "openError";
    if (error.message === "size") message = "fileSizeError";
    if (error.message === "format") message = "formatError";
    if (error.name === "PasswordException") message = "lockedPdf";
    if (example) message = "exampleError";
    setResult("empty");
    showError(message);
  } finally {
    setWorking(false);
    focusResult(trigger);
  }
}

fileName.textContent = translate("fileName");
onLocaleChange(() => {
  if (!source) fileName.textContent = translate("fileName");
  updateResultMetadata();
});

pickButton.disabled = false;
cameraButton.disabled = false;
exampleButton.disabled = false;
bindCamera(cameraButton, openDocument);

pickButton.addEventListener("click", () => {
  if (!working) fileInput.click();
});

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  fileInput.value = "";
  if (file) openDocument(file, pickButton);
});

exampleButton.addEventListener("click", () => openDocument(null, exampleButton));

function updateSelection() {
  clearPage();
  readButton.hidden = false;
}

pageInput.addEventListener("input", updateSelection);
language.addEventListener("change", updateSelection);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (working || !source || readButton.hidden) return;

  const { pdf } = source;
  const page = pageInput.valueAsNumber;
  if (pdf && (!Number.isInteger(page) || page < 1 || page > pdf.numPages)) {
    showError("invalidPage", { total: pdf.numPages });
    pageInput.setAttribute("aria-invalid", "true");
    pageInput.setAttribute("aria-describedby", "doc-page-count doc-error");
    pageInput.focus();
    return;
  }

  const trigger = document.activeElement;
  setWorking(true);
  try {
    await readCurrentPage();
  } finally {
    setWorking(false);
    focusResult(trigger);
  }
});

document.querySelector("#doc-copy").addEventListener("click", () => copyOutput(output, actionMessage));
document.querySelector("#doc-copy-original").addEventListener("click", () => copyOutput(originalText, actionMessage));
retrySimplification.addEventListener("click", () => {
  if (recognizedPage && !pendingSimplification) {
    resultTitle.focus();
    void simplifyPage();
  }
});
document.querySelector("#doc-download").addEventListener("click", () => {
  const text = output.textContent;
  if (!text) return;
  const filename = source?.pdf ? "barshaga-" + pageInput.valueAsNumber + "-bet.txt" : "barshaga-matin.txt";
  downloadOutput("\ufeff" + text + "\n", "text/plain;charset=utf-8", filename);
  setMessage(actionMessage, "fileReady");
});
