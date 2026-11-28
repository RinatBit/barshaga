const kazakhUnits = ["нөл", "бір", "екі", "үш", "төрт", "бес", "алты", "жеті", "сегіз", "тоғыз"];
const kazakhTens = ["", "он", "жиырма", "отыз", "қырық", "елу", "алпыс", "жетпіс", "сексен", "тоқсан"];
const kazakhMonths = [
  "қаңтар", "ақпан", "наурыз", "сәуір", "мамыр", "маусым", "шілде", "тамыз", "қыркүйек", "қазан", "қараша", "желтоқсан"
];
const russianMonths = [
  "января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"
];
const russianDays = [
  "", "первого", "второго", "третьего", "четвёртого", "пятого", "шестого", "седьмого", "восьмого", "девятого",
  "десятого", "одиннадцатого", "двенадцатого", "тринадцатого", "четырнадцатого", "пятнадцатого", "шестнадцатого",
  "семнадцатого", "восемнадцатого", "девятнадцатого", "двадцатого", "двадцать первого", "двадцать второго",
  "двадцать третьего", "двадцать четвёртого", "двадцать пятого", "двадцать шестого", "двадцать седьмого",
  "двадцать восьмого", "двадцать девятого", "тридцатого", "тридцать первого"
];
const englishMonths = [
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"
];
const englishDays = [
  "", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh",
  "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth",
  "twenty-first", "twenty-second", "twenty-third", "twenty-fourth", "twenty-fifth", "twenty-sixth", "twenty-seventh",
  "twenty-eighth", "twenty-ninth", "thirtieth", "thirty-first"
];

function kazakhNumber(digits) {
  let number = Number(digits);
  if (digits.length > 9 || /^0\d/.test(digits)) {
    return Array.from(digits, (digit) => kazakhUnits[Number(digit)]).join(" ");
  }
  if (!number) return kazakhUnits[0];

  const words = [];
  for (const [amount, unit] of [[1000000, "миллион"], [1000, "мың"], [100, "жүз"]]) {
    const part = Math.floor(number / amount);
    if (!part) continue;
    if (part > 1 || amount === 1000000) words.push(kazakhNumber(String(part)));
    words.push(unit);
    number %= amount;
  }
  if (number >= 10) words.push(kazakhTens[Math.floor(number / 10)]);
  if (number % 10) words.push(kazakhUnits[number % 10]);
  return words.join(" ");
}

function isFrontVowel(word) {
  const vowels = word.match(/[аәеёиіоөұүуыэюя]/giu);
  return word === "елу" || /[әеіиөүэ]/iu.test(vowels?.at(-1) ?? "");
}

function kazakhOrdinal(digits) {
  const words = kazakhNumber(digits);
  const front = isFrontVowel(words.split(" ").at(-1));
  const vowelEnding = /[аәеоөыіұү]$/iu.test(words);
  return words + (vowelEnding ? "" : front ? "і" : "ы") + (front ? "нші" : "ншы");
}

function inflectTime(words, suffix) {
  if (!suffix) return words;
  const front = isFrontVowel(words.split(" ").at(-1));
  const hard = /[пфктсшщхцчқһ]$/iu.test(words);
  if (/^[гғкқ]/iu.test(suffix)) return words + (hard ? (front ? "ке" : "қа") : (front ? "ге" : "ға"));
  if (suffix.length === 2) return words + (hard ? "т" : "д") + (front ? "е" : "а");
  const initial = hard ? "т" : /[мнң]$/iu.test(words) ? "н" : "д";
  return words + initial + (front ? "ен" : "ан");
}

function kazakhTime(hour, minute, suffix) {
  const words = kazakhNumber(String(Number(hour)));
  return inflectTime(minute === "00" ? words : words + " " + kazakhNumber(minute), suffix);
}

function datedNumbers(text, language) {
  return text.replace(
    /(^|[^\p{L}\d])(\d{1,4})([./-])(\d{1,2})\3(\d{1,4})(?!\d|[./-]\d)/gu,
    (original, before, first, separator, middle, last) => {
      const iso = first.length === 4;
      const day = Number(iso ? last : first);
      const month = Number(middle);
      const year = Number(iso ? first : last);
      if ((iso ? last : first).length > 2 || (iso ? first : last).length !== 4 || year < 1000 ||
          month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) {
        return original;
      }
      if (language === "en") {
        return iso && separator === "-" ? before + englishMonths[month - 1] + " " + englishDays[day] + ", " + year : original;
      }
      const date = language === "kk"
        ? kazakhOrdinal(String(year)) + " жылғы " + kazakhOrdinal(String(day)) + " " + kazakhMonths[month - 1]
        : russianDays[day] + " " + russianMonths[month - 1] + " " + year + " года";
      return before + date;
    }
  );
}

const kazakhWrittenDate = new RegExp(
  "(^|[^\\p{L}\\d])([1-9]|[12][0-9]|3[01])(?:[-‐‑](?:ші|шы))?\\s+(" +
  kazakhMonths.join("|") + "\\p{L}*)(?!\\p{L})", "giu"
);
const russianWrittenDate = new RegExp(
  "(^|[^\\p{L}\\d])([1-9]|[12][0-9]|3[01])\\s+(" + russianMonths.join("|") + ")(?!\\p{L})", "giu"
);

function normalizeKazakh(text) {
  return datedNumbers(text, "kk")
    .replace(kazakhWrittenDate, (_, before, day, month) => before + kazakhOrdinal(day) + " " + month)
    .replace(/(^|[^\p{L}\d])([12]\d{3})[-‐‑\s]+(жыл\p{L}*)(?!\p{L})/giu,
      (_, before, year, suffix) => before + kazakhOrdinal(year) + " " + suffix)
    .replace(
      /(^|[^\p{L}\d:])(?:(сағат|сағ\.)\s+)?([01]?\d|2[0-3])[:：]([0-5]\d)(?:[ \t]*[–—-][ \t]*([01]?\d|2[0-3])[:：]([0-5]\d))?(?![\d:])(?:[-‐‑–](да|де|та|те|ға|ге|қа|ке|дан|ден|тан|тен|нан|нен)(?!\p{L}))?/giu,
      (_, before, prefix, hour, minute, endHour, endMinute, suffix) => {
        const clock = prefix?.startsWith("С") ? "Сағат " : "сағат ";
        if (endHour) return before + clock + kazakhTime(hour, minute, "дан") + " " +
          kazakhTime(endHour, endMinute, "ға") + " дейін";
        return before + clock + kazakhTime(hour, minute, suffix);
      }
    )
    .replace(/(^|[^\p{L}\d])(?:№\s*)?(\d+)(?:[ \t]*[-‐‑–][ \t]*|[ \t]+)((?:бөлме|кабинет|аудитория)\p{L}*)/giu,
      (_, before, room, noun) => before + kazakhNumber(room) + " нөмірлі " + noun)
    .replace(/№\s*(\d+)/gu, (_, number) => "нөмірі " + kazakhNumber(number))
    .replace(/(\d+)([.,:/])(?=\d)/gu, (_, number, sign) =>
      kazakhNumber(number) + " " + ({ ".": "нүкте", ",": "үтір", ":": "қос нүкте", "/": "қиғаш сызық" })[sign] + " ")
    .replace(/\d+/gu, kazakhNumber);
}

function russianUnit(number, forms) {
  if (number % 100 >= 11 && number % 100 <= 14) return forms[2];
  if (number % 10 === 1) return forms[0];
  if (number % 10 >= 2 && number % 10 <= 4) return forms[1];
  return forms[2];
}

function normalizeRussian(text) {
  return datedNumbers(text, "ru")
    .replace(russianWrittenDate, (_, before, day, month) => before + russianDays[Number(day)] + " " + month)
    .replace(/(^|[^\p{L}\d:])(?:(в|на)\s+)?([01]?\d|2[0-3])[:：]([0-5]\d)(?![\d:])/giu,
      (_, before, preposition, hourText, minuteText) => {
        const hour = Number(hourText);
        const minute = Number(minuteText);
        const hours = hour + " " + russianUnit(hour, ["час", "часа", "часов"]);
        const prefix = before + (preposition ? preposition + " " : "");
        if (!minute) return prefix + hours;
        const unit = russianUnit(minute, [preposition ? "минуту" : "минута", "минуты", "минут"]);
        let minutes = String(minute);
        if (unit === "минуту" || unit === "минута") {
          const tens = minute >= 10 ? (minute - 1) + " " : "";
          minutes = tens + (preposition ? "одну" : "одна");
        }
        return prefix + hours + " " + minutes + " " + unit;
      })
    .replace(/№\s*(?=\d)/gu, "номер ");
}

const englishMonthPattern = "(" + englishMonths.join("|") + ")";
const englishDayPattern = "([1-9]|[12][0-9]|3[01])(?:st|nd|rd|th)?";
const englishDayFirst = new RegExp(`(^|[^\\p{L}\\d])${englishDayPattern}[ \\t]+${englishMonthPattern}(?!\\p{L})`, "giu");
const englishMonthFirst = new RegExp(`(^|[^\\p{L}\\d])${englishMonthPattern}[ \\t]+${englishDayPattern}(?![\\p{L}\\d])`, "giu");
const englishClock = "([01]?\\d|2[0-3])[:：]([0-5]\\d)(?![\\d:])(?:[ \\t]*([ap])\\.?m\\b)?";
const englishTimes = new RegExp(`(^|[^\\p{L}\\d:])${englishClock}(?:[ \\t]*[–—-][ \\t]*${englishClock})?`, "giu");

function englishTime(hourText, minuteText, meridiem) {
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const period = meridiem?.toLowerCase() ?? (hour > 12 ? "p" : hour === 0 ? "a" : "");
  const minutes = minute ? " " + (minute < 10 ? "oh " : "") + minute : period ? "" : " o'clock";
  return (hour % 12 || 12) + minutes + (period ? " " + period + " m" : "");
}

function normalizeEnglish(text) {
  return datedNumbers(text, "en")
    .replace(englishDayFirst, (_, before, day, month) => before + month + " " + englishDays[Number(day)])
    .replace(englishMonthFirst, (_, before, month, day) => before + month + " " + englishDays[Number(day)])
    .replace(englishTimes, (original, before, hour, minute, period, endHour, endMinute, endPeriod) => {
      if ((period && Number(hour) > 12) || (endPeriod && Number(endHour) > 12)) return original;
      const start = before + englishTime(hour, minute, period);
      return endHour ? start + " to " + englishTime(endHour, endMinute, endPeriod) : start;
    })
    .replace(/\b(room|suite|office)[ \t]+no\.[ \t]*(?=\d)/giu, "$1 number ")
    .replace(/№[ \t]*(?=\d)/gu, "number ");
}

export function normalizeForSpeech(text, language) {
  const input = text.normalize("NFC").trim();
  if (language === "kk") return normalizeKazakh(input);
  if (language === "ru") return normalizeRussian(input);
  if (language === "en") return normalizeEnglish(input);
  return input;
}

export function speechChunks(text, firstLimit = 180) {
  const limit = 180;
  const mergeLimit = 90;
  const secondLimit = 100;
  const lines = text.replace(/([.!?…]+)[ \t]+/g, "$1\n").split(/\n+/);
  const chunks = [];
  for (const line of lines) {
    let rest = line.trim();
    let chunkLimit = chunks.length === 0 ? firstLimit : chunks.length === 1 ? secondLimit : limit;
    while (rest.length > chunkLimit) {
      const space = rest.lastIndexOf(" ", chunkLimit);
      const cut = space > 0 ? space : chunkLimit;
      chunks.push(rest.slice(0, cut));
      rest = rest.slice(cut).trimStart();
      chunkLimit = chunks.length === 1 ? secondLimit : limit;
    }
    if (!rest) continue;
    const previous = chunks.at(-1);
    if (chunks.length > 1 && previous.length + rest.length + 1 <= mergeLimit) {
      chunks[chunks.length - 1] = previous + " " + rest;
    } else chunks.push(rest);
  }
  return chunks;
}
