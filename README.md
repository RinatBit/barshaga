# Баршаға · Barshaga

**Digital accessibility for documents, photos, and speech.**

«Баршаға» құжаттағы мәтінді оқуға, түсінуге және тыңдауға көмектеседі. Сайт мүгедектігі бар адамдарға цифрлық ақпаратты қолжетімді ету үшін жасалды.

[Open the live application](https://barshaga-qoljetim.adebi-lab.workers.dev/)

## What you can do

| Tool | How it helps |
| --- | --- |
| Read a scan or photo | Open a PDF or image up to 20 MB, or take a photo with your camera. The app extracts text from the selected page. |
| Simplify text | Get a plain-language version in the source language, with access to the original. The app detects Kazakh, Russian, and English independently of the interface language. |
| Listen to the result | Play, pause, or resume speech in Kazakh, Russian, or English. Playback adapts the pronunciation of dates, times, and room numbers. |
| Dictate with a microphone | Record up to two minutes of Kazakh or Russian speech and copy the transcription. |

The interface is available in Kazakh and Russian. It supports keyboard navigation, screen-reader status announcements, larger text, high contrast, and reduced motion.

## How it works

| Layer | Technologies |
| --- | --- |
| Browser | HTML, CSS, JavaScript, PDF.js, Tesseract.js, Piper, ONNX Runtime Web |
| Backend | Cloudflare Workers and Workers AI, with a Durable Object for the shared request budget |
| Language models | Gemma 4 for language detection and simplification, Whisper for dictation, and Gemma 4 for optional Kazakh proofreading |

OCR and speech playback run on the device. For the AI features, the Worker receives the extracted text or microphone recording. It calls Workers AI through a server-side binding. The browser has no Workers AI API key. The public AI endpoints are subject to per-IP limits and a shared workload budget. The Durable Object stores budget counters, without storing submitted text or audio.

## Run locally

Requires Node.js 22 or later. The Worker uses Wrangler for local development and deployment. On Windows PowerShell use `npm.cmd` if PowerShell blocks the `npm` script.

```sh
npm test
npm run dev -- --ip 127.0.0.1 --port 8789
```

Open [localhost:8789](http://127.0.0.1:8789). The AI features need authorization to use Workers AI from the Cloudflare account. Use `npx wrangler@4.168.0 login` to authorize Wrangler.

```sh
npm run deploy
```

## Source layout

- [`public/`](public/) contains the interface, browser processing, sample PDFs, and model assets.
- [`worker/`](worker/) contains the AI routes, Kazakh transcript processing, and shared budget.
- [`tests/`](tests/) covers language handling, speech processing, API validation, and rate limits.
- [`scripts/`](scripts/) contains the tools for preparing the voice models.

## Sources and licenses

The bundled libraries and voices have their own license terms. See the model notices for [Kazakh](public/vendor/neural-kk/SOURCE.txt), [Russian](public/vendor/neural-ru/SOURCE.txt), and [English](public/vendor/neural-en/SOURCE.txt), and the [speech engine provenance](public/vendor/speech/SOURCE.txt). The Kazakh MMS fallback is licensed for non-commercial use. The hero image was created with ImageGen. The Onest and Golos Text fonts have license files in [`public/media/`](public/media/).

Accessibility references include [OCR in PDFs](https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF7), [clear content](https://www.w3.org/WAI/WCAG2/supplemental/objectives/o3-clear-content/), and the [WCAG quick reference](https://www.w3.org/WAI/WCAG22/quickref/).
