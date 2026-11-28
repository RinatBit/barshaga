import assert from "node:assert/strict";
import test from "node:test";
import { normalizeForSpeech, speechChunks } from "../public/speech-normalize.js";
import * as speechWave from "../public/speech-wave.js";

test("Kazakh dates, times and room numbers use spoken case endings", () => {
  const input = "Қабылдау 4 желтоқсан күні сағат 14:30-да басталады. Өтінішті 16:00-ге дейін 214-бөлмеге тапсырыңыз.";
  assert.equal(normalizeForSpeech(input, "kk"),
    "Қабылдау төртінші желтоқсан күні сағат он төрт отызда басталады. Өтінішті сағат он алтыға дейін екі жүз он төрт нөмірлі бөлмеге тапсырыңыз.");
  assert.equal(normalizeForSpeech("Кеңес 05.12.2026 күні 10:05-те № 105 кабинетте өтеді.", "kk"),
    "Кеңес екі мың жиырма алтыншы жылғы бесінші желтоқсан күні сағат он нөл бесте жүз бес нөмірлі кабинетте өтеді.");
  assert.equal(normalizeForSpeech("Сағат 14:30–16:00. 2028-02-29. Бөлме № 008.", "kk"),
    "Сағат он төрт отыздан он алтыға дейін. екі мың жиырма сегізінші жылғы жиырма тоғызыншы ақпан. Бөлме нөмірі нөл нөл сегіз.");
});

test("Russian dates and times are read with month names and units", () => {
  assert.equal(
    normalizeForSpeech("Приём 4 декабря в 14:30, кабинет № 214. Консультация 05.12.2026 в 10:01.", "ru"),
    "Приём четвёртого декабря в 14 часов 30 минут, кабинет номер 214. Консультация пятого декабря 2026 года в 10 часов одну минуту."
  );
});

test("English notices speak dates, times and room numbers naturally", () => {
  assert.equal(
    normalizeForSpeech("Bring your form on 4 December at 14:30 to room No. 214. The office opens at 9:05.", "en"),
    "Bring your form on December fourth at 2 30 p m to room number 214. The office opens at 9 oh 5."
  );
  assert.equal(
    normalizeForSpeech("The meeting is on December 1, 2026 at 7:45am. Check the reference 14:75.", "en"),
    "The meeting is on December first, 2026 at 7 45 a m. Check the reference 14:75."
  );
});

test("invalid numeric dates are not changed into month names, and long passages are split without dropping words", () => {
  assert.doesNotMatch(normalizeForSpeech("31.02.2026, 25:80, 214.", "kk"), /ақпан|сағат/);
  const passage = "бірінші жол.\n" + "сөз ".repeat(140) + "Екінші жол!";
  const pieces = speechChunks(passage);
  assert.ok(pieces.every((piece) => piece.length <= 180));
  assert.equal(pieces.join(" "), passage.replace(/\s+/g, " ").trim());
});

test("streaming can start with a short fragment without losing subsequent words", () => {
  const passage = "Құжат қабылдау орны туралы хабарландыру " + "өтініш ".repeat(70) + "дайын.";
  const pieces = speechChunks(passage, 80);
  assert.ok(pieces[0].length <= 80);
  assert.ok(pieces[1].length > 80 && pieces[1].length <= 180);
  assert.equal(pieces.join(" "), passage);
});

test("speech starts with one short phrase and groups the next short sentences", () => {
  const passage = "Хабарландыру. Қабылдау ашық. Құжат әкеліңіз. Кеңсеге барыңыз.";
  assert.deepEqual(speechChunks(passage, 80), ["Хабарландыру.", "Қабылдау ашық. Құжат әкеліңіз. Кеңсеге барыңыз."]);
});

test("neural clips trim quiet starts and ends without dropping soft speech", () => {
  const wave = new Float32Array(1000);
  wave.fill(.001, 200, 800);
  wave[400] = .1;
  assert.equal(typeof speechWave.trimSpeechSilence, "function");
  const clip = speechWave.trimSpeechSilence(wave, 1000, .1);
  assert.equal(clip.length, 740);
  assert.equal(clip[20], wave[200]);
  assert.equal(clip[619], wave[799]);
  assert.ok(clip.slice(-120).every((value) => value === 0));
});

test("long silent gaps shrink while short pauses and quiet syllables survive", () => {
  const wave = new Float32Array(1000);
  wave.fill(.05, 0, 150);
  wave.fill(.002, 650, 750);
  wave.fill(.05, 820, 1000);
  const clip = speechWave.trimSpeechSilence(wave, 1000, .05);
  assert.equal(clip.length, 660);
  assert.equal(clip[260], wave[650]);
  assert.equal(clip[429], 0);
  assert.equal(clip[430], wave[820]);
});
