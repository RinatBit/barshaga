const MAX_EDGE = 2300;
const pdfAssets = new URL("/vendor/pdf/", location.href).href;
const ocrAssets = new URL("/vendor/ocr/", location.href).href;

export async function documentType(file) {
  const bytes = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const header = new TextDecoder("ascii").decode(bytes);
  if (header.includes("%PDF-")) return "pdf";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image";
  if (bytes[0] === 0x89 && header.slice(1, 8) === "PNG\r\n\x1a\n") return "image";
  if (header.slice(0, 4) === "RIFF" && header.slice(8, 12) === "WEBP") return "image";
  if (header.slice(4, 8) === "ftyp" && /\b(?:heic|heix|hevc|hevx|mif1|msf1)\b/.test(header.slice(8, 48))) return "image";
  return null;
}

export async function loadPdf(file) {
  const pdfjs = await import("/vendor/pdf/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = pdfAssets + "pdf.worker.min.mjs";
  const loading = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    enableXfa: false,
    cMapUrl: pdfAssets + "cmaps/",
    iccUrl: pdfAssets + "iccs/",
    standardFontDataUrl: pdfAssets + "standard_fonts/",
    wasmUrl: pdfAssets + "wasm/",
    maxImageSize: 36_000_000
  });
  try {
    return await loading.promise;
  } catch (error) {
    await loading.destroy().catch(() => {});
    throw error;
  }
}

export async function drawPage(canvas, file, pdf, pageNumber) {
  if (pdf) {
    const page = await pdf.getPage(pageNumber);
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: MAX_EDGE / Math.max(natural.width, natural.height) });
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    try {
      await page.render({ canvas, viewport, background: "#fff" }).promise;
    } finally {
      page.cleanup();
    }
    return;
  }

  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
}

export async function recognizePage(canvas, language, draw) {
  const rendered = draw().then(() => null, (error) => ({ error }));
  let worker;
  let expired = false;
  let timeout;

  async function run() {
    const { default: tesseract } = await import("/vendor/ocr/tesseract.esm.min.js");
    const ready = await tesseract.createWorker(language, tesseract.OEM.LSTM_ONLY, {
      workerPath: ocrAssets + "worker.min.js",
      corePath: ocrAssets,
      langPath: ocrAssets + "lang",
      cachePath: "barshaga-tessdata-fast-4.1.0",
      workerBlobURL: false
    });
    if (expired) {
      await ready.terminate();
      return;
    }
    worker = ready;
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.AUTO });
    const renderError = await rendered;
    if (renderError) throw renderError.error;
    if (expired) return;
    const { data } = await worker.recognize(canvas);
    return { text: data.text.trim(), confidence: data.confidence };
  }

  try {
    const deadline = new Promise((_, reject) => {
      timeout = setTimeout(() => {
        expired = true;
        reject(new DOMException("OCR timed out", "TimeoutError"));
      }, 90000);
    });
    return await Promise.race([run(), deadline]);
  } finally {
    clearTimeout(timeout);
    if (worker) await worker.terminate();
    await rendered;
  }
}
