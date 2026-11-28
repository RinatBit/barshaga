const BURST_CAPACITY = 1000;
const REFILL_PER_MILLISECOND = 600 / (60 * 60 * 1000);
const DAILY_CAPACITY = 6500;
const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
const encoder = new TextEncoder();

export function gemmaBudgetUnits({ messages, max_tokens }) {
  // Reserve for the full possible output. UTF-8 bytes plus chat framing
  // are a conservative estimate of input tokens for the supported text.
  const inputBytes = messages.reduce((total, { content }) => total + encoder.encode(content).length, 256);
  return Math.ceil(inputBytes * 0.01 + max_tokens * 0.03);
}

export function whisperBudgetUnits(seconds) {
  return Math.max(10, Math.ceil(seconds / 60 * 50));
}

export class AiBudget {
  constructor(context) {
    this.storage = context.storage;
  }

  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const units = Number(await request.text());
    if (!Number.isSafeInteger(units) || units < 1 || units > BURST_CAPACITY) {
      return new Response(null, { status: 400 });
    }

    // A single named object serializes admissions across all Cloudflare locations.
    const wait = this.storage.transactionSync(() => {
      const previous = this.storage.kv.get("budget");
      const now = Math.max(Date.now(), previous?.updatedAt ?? 0);
      const day = Math.floor(now / DAY_MILLISECONDS);
      const used = previous?.day === day ? previous.used : 0;
      const available = previous ? Math.min(BURST_CAPACITY,
        previous.available + (now - previous.updatedAt) * REFILL_PER_MILLISECOND) : BURST_CAPACITY;
      const burstWait = units > available ? (units - available) / REFILL_PER_MILLISECOND : 0;
      const dailyWait = used + units > DAILY_CAPACITY ? (day + 1) * DAY_MILLISECONDS - now : 0;
      if (burstWait || dailyWait) return Math.ceil(Math.max(burstWait, dailyWait) / 1000);

      this.storage.kv.put("budget", { day, used: used + units, available: available - units, updatedAt: now });
      return 0;
    });

    return wait ? new Response(null, { status: 429, headers: { "Retry-After": String(wait) } }) :
      new Response(null, { status: 204 });
  }
}
