import { copyOutput } from "./result-actions.js";
import { getLocale, setMessage, translate } from "./i18n.js";
import { bindReadAloud } from "./read-aloud.js";
import { requestRewrite } from "./rewrite-api.js";

const root = document.documentElement;
const accessMenu = document.querySelector("#access-menu");
const typeSize = document.querySelector("#type-size");
const contrast = document.querySelector("#contrast");
const kazakhVoice = document.querySelector("#kazakh-voice");
const preferencesKey = "barshaga-display";

try {
  const saved = JSON.parse(localStorage.getItem(preferencesKey)) ?? {};
  if (["standard", "large", "larger"].includes(saved.size)) typeSize.value = saved.size;
  contrast.checked = saved.highContrast === true;
  if (["raya", "iseke"].includes(saved.kazakhVoice)) kazakhVoice.value = saved.kazakhVoice;
} catch {
  // Display controls remain usable when browser storage is blocked.
}

function applyDisplay() {
  root.dataset.typeSize = typeSize.value;
  root.dataset.contrast = contrast.checked ? "high" : "standard";
}

function saveDisplay() {
  applyDisplay();
  try {
    localStorage.setItem(preferencesKey, JSON.stringify({
      size: typeSize.value,
      highContrast: contrast.checked,
      kazakhVoice: kazakhVoice.value
    }));
  } catch {
    // Settings still apply to this page.
  }
}

applyDisplay();
typeSize.addEventListener("change", saveDisplay);
contrast.addEventListener("change", saveDisplay);
kazakhVoice.addEventListener("change", saveDisplay);
accessMenu.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && accessMenu.open) {
    accessMenu.open = false;
    accessMenu.querySelector("summary").focus();
  }
});
document.addEventListener("click", (event) => {
  if (accessMenu.open && !accessMenu.contains(event.target)) accessMenu.open = false;
});

const optionalTool = document.querySelector("#assistant");
const transcriptTool = document.querySelector("#transcript");

function revealLinkedSection() {
  if (location.hash === "#assistant" || location.hash === "#transcript") {
    const tool = location.hash === "#assistant" ? optionalTool : transcriptTool;
    tool.open = true;
    tool.scrollIntoView();
  }
}

revealLinkedSection();
window.addEventListener("hashchange", revealLinkedSection);

const form = document.querySelector("#rewrite-form");
const input = document.querySelector("#source-text");
const inputError = document.querySelector("#input-error");
const counter = document.querySelector("#counter");
const modePicker = document.querySelector("#mode-picker");
const exampleButtons = document.querySelectorAll("[data-example]");
const exampleButton = document.querySelector("#example-button");
const clearButton = document.querySelector("#clear-button");
const rewriteButton = document.querySelector("#rewrite-button");
const result = document.querySelector("#result");
const resultTitle = document.querySelector("#result-title");
const resultBody = document.querySelector("#result-body");
const resultPlaceholder = document.querySelector("#result-placeholder");
const resultMessage = document.querySelector("#result-message");
const resultText = document.querySelector("#result-text");
const resultControls = document.querySelector("#result-controls");
const requestStatus = document.querySelector("#request-status");
const actionMessage = document.querySelector("#action-message");
const copyButton = document.querySelector("#copy-button");
const speakButton = document.querySelector("#speak-button");
const reader = bindReadAloud(speakButton, resultText, actionMessage);

const inputDescription = input.getAttribute("aria-describedby");
let sending = false;

function showResult(state, message, text = "", language = getLocale()) {
  reader.stop();
  const ready = state === "ready";
  result.dataset.state = state;
  result.hidden = state === "empty";
  resultBody.setAttribute("aria-busy", String(state === "busy"));
  resultPlaceholder.hidden = ready;
  resultControls.hidden = !ready;
  resultText.hidden = !ready;
  setMessage(resultMessage, message);
  resultText.textContent = text;
  resultText.lang = language;
  setMessage(actionMessage);
  setMessage(requestStatus, state === "empty" ? null : message);
  if (ready) reader.prepare();
}

function showInputError(message) {
  setMessage(inputError, message);
  inputError.hidden = !message;
  if (message) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", inputDescription + " input-error");
    input.focus();
  } else {
    input.removeAttribute("aria-invalid");
    input.setAttribute("aria-describedby", inputDescription);
  }
}

function refreshEditor() {
  counter.textContent = input.value.length + " / " + input.maxLength;
  clearButton.hidden = !input.value;
  setMessage(exampleButton, input.value ? "replaceExample" : "putExample");
  showInputError("");
  if (result.dataset.state !== "empty") showResult("empty");
}

function replaceInput(text) {
  input.value = text;
  refreshEditor();
  input.focus();
  input.setSelectionRange(0, 0);
}

input.addEventListener("input", refreshEditor);
modePicker.addEventListener("change", () => {
  if (result.dataset.state !== "empty") showResult("empty");
});
exampleButtons.forEach((button) => button.addEventListener("click", () => replaceInput(translate("rewriteExample"))));
clearButton.addEventListener("click", () => replaceInput(""));

function setSending(value) {
  sending = value;
  input.readOnly = value;
  modePicker.disabled = value;
  clearButton.disabled = value;
  rewriteButton.disabled = value;
  setMessage(rewriteButton, value ? "rewritingButton" : "rewrite");
  exampleButtons.forEach((button) => { button.disabled = value; });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (sending) return;
  const text = input.value.trim();
  if (!text) {
    showInputError("rewriteRequired");
    return;
  }
  if (text.length > input.maxLength) {
    showInputError("lengthLimit");
    return;
  }

  showInputError("");
  const mode = form.elements.mode.value;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 55000);
  setSending(true);
  showResult("busy", "rewriting");

  try {
    const rewritten = await requestRewrite("/api/rewrite", { text, mode, language: "auto" }, controller.signal);
    if (rewritten.error) showResult("error", rewritten.error);
    else showResult("ready", "rewriteReady", rewritten.text, rewritten.language);
  } catch (error) {
    const message = error.name === "AbortError" ? "rewriteTimeout" : "connectionError";
    showResult("error", message);
  } finally {
    clearTimeout(timeout);
    setSending(false);
    if (document.activeElement === document.body || document.activeElement === rewriteButton) {
      if (result.dataset.state === "ready") resultTitle.focus();
      else rewriteButton.focus();
    }
  }
});

copyButton.addEventListener("click", () => copyOutput(resultText, actionMessage));

refreshEditor();
