// Talks to the Gemini API. This is the only file that sends the key, and only in a request header.

const BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";

export const redact = (text, key) => (key ? String(text).split(key).join("[key removed]") : String(text));

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(new DOMException("Stopped", "AbortError"));
    };
    if (signal?.aborted) return reject(new DOMException("Stopped", "AbortError"));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

function explain(status, message, model) {
  if (/api key not valid|api_key_invalid/i.test(message) || status === 401) return "Google rejected the API key. Check it in Settings.";
  if (status === 403) return `Google refused this key: ${message}`;
  if (status === 404) return `Google does not offer a model named "${model}". Change it in Settings.`;
  if (status === 429) return `You reached the Gemini usage limit for this key: ${message}`;
  return `Gemini returned error ${status}: ${message}`;
}

/** Send one request. Waits and retries when Gemini is busy or the per-minute limit is hit. */
export async function generate({ key, model, body, signal, onWait = () => {} }) {
  const url = `${BASE}${encodeURIComponent(model)}:generateContent`;
  for (let attempt = 1; ; attempt++) {
    const timeout = AbortSignal.timeout(180000);
    let res;
    let json;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      json = await res.json().catch(() => ({}));
    } catch (error) {
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
      if (error.name === "TimeoutError") throw new Error("Gemini did not answer within 3 minutes.");
      throw new Error("Could not reach Gemini. Check your internet connection.");
    }
    if (res.ok) return { json, url, attempts: attempt };

    const message = redact(json.error?.message || res.statusText, key);
    const details = json.error?.details || [];
    const daily = JSON.stringify(details).includes("PerDay");
    const retryable = [429, 500, 502, 503, 504].includes(res.status) && !daily;
    if (!retryable || attempt >= 4) {
      const error = new Error(explain(res.status, message, model));
      error.response = JSON.parse(redact(JSON.stringify(json), key));
      throw error;
    }
    const asked = parseFloat(details.find((d) => d.retryDelay)?.retryDelay) || 0;
    const seconds = Math.min(Math.max(asked + 1, 4 * attempt), 65);
    onWait(Math.round(seconds));
    await wait(seconds * 1000, signal);
  }
}

/** Used by the Test key button. Checks the key and the model with one tiny request. */
export async function testKey(key, model) {
  await generate({ key, model, body: { contents: [{ role: "user", parts: [{ text: "Reply with OK." }] }] } });
}
