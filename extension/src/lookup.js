"use strict";

/*
 * Polite per-variant lookups against amazon.com's own twister endpoint, using the
 * shopper's session. Limited concurrency, spacing with jitter, a per-tab session cache,
 * streaming with early cancel, and exponential backoff on 429/503/redirect/captcha.
 * The only network destination is the page's own origin (www.amazon.com).
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.ILFS = root.ILFS || {};
    root.ILFS.lookup = api;
  }
})(globalThis, (root) => {
  const lib = (name) => (typeof module === "object" && module.exports ? require("./" + name) : root.ILFS[name]);

  /* ---------- session cache (definitive answers only) ---------- */

  const memoryCache = new Map();

  function cacheKey(asin) {
    const { LOOKUP, DESTINATION } = lib("config");
    return LOOKUP.cachePrefix + DESTINATION.id + ":" + asin;
  }

  function cacheGet(asin) {
    const { LOOKUP } = lib("config");
    const key = cacheKey(asin);
    let entry = memoryCache.get(key);
    if (!entry) {
      try {
        const raw = root.sessionStorage && root.sessionStorage.getItem(key);
        entry = raw ? JSON.parse(raw) : null;
      } catch {
        entry = null;
      }
    }
    if (!entry || typeof entry.t !== "number" || Date.now() - entry.t > LOOKUP.cacheTtlMs) return null;
    memoryCache.set(key, entry);
    return entry.r;
  }

  function cachePut(asin, result) {
    if (!result || !["free", "paid", "unshippable"].includes(result.status)) return;
    const key = cacheKey(asin);
    const entry = { t: Date.now(), r: result };
    memoryCache.set(key, entry);
    try {
      if (root.sessionStorage) root.sessionStorage.setItem(key, JSON.stringify(entry));
    } catch {
      /* storage full or blocked: memory cache still works */
    }
  }

  /* ---------- one request ---------- */

  class ThrottledError extends Error {}

  function buildUrl(origin, path, parentAsin, asin) {
    const url = new URL(path, origin);
    url.search = new URLSearchParams({
      parentAsin: parentAsin || asin,
      asinList: asin,
      id: asin,
      mType: "full",
      psc: "1",
      json: "1",
    }).toString();
    return url.href;
  }

  /** Reads the response body until the marker is found, then cancels the download. */
  async function readMarker(response) {
    const { MarkerScanner, parseDeliveryText } = lib("marker");
    if (!response.body || typeof response.body.getReader !== "function") {
      return parseDeliveryText(await response.text());
    }
    const scanner = new MarkerScanner();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          scanner.push(decoder.decode());
          return scanner.finish();
        }
        const found = scanner.push(decoder.decode(value, { stream: true }));
        if (found) {
          reader.cancel().catch(() => {});
          return found;
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* already released by cancel */
      }
    }
  }

  async function fetchDelivery(options, settings, asin, signal) {
    const url = buildUrl(options.origin, options.path || settings.defaultPath, options.parentAsin, asin);
    const timeout = AbortSignal.timeout(settings.timeoutMs);
    const response = await (options.fetch || fetch)(url, {
      credentials: "include",
      redirect: "manual",
      signal: AbortSignal.any([signal, timeout]),
    });
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      throw new ThrottledError("redirect");
    }
    if (response.status === 429 || response.status === 503) throw new ThrottledError("http " + response.status);
    if (!response.ok) return { status: "unknown", reason: "http " + response.status };
    const result = await readMarker(response);
    if (result.status === "blocked") throw new ThrottledError("captcha");
    return result;
  }

  /* ---------- queue ---------- */

  /**
   * createQueue({ origin, path, parentAsin, onResult(asin, result), onState(state), settings?, fetch? })
   *   (`settings` overrides config.LOOKUP and `fetch` replaces the global; both for tests)
   *   .setOrder(asins)  — the unresolved ASINs, most important first (replaces the queue)
   *   .stop()           — abort everything; no more callbacks
   * state: { phase: "running" | "paused" | "idle" | "gave-up", resumeAt? }
   */
  function createQueue(options) {
    const LOOKUP = Object.assign({}, lib("config").LOOKUP, options.settings);
    const controller = new AbortController();
    const inFlight = new Set();
    let pending = [];
    let stopped = false;
    let pausedUntil = 0;
    let backoffs = 0;
    let lastStart = 0;
    let timer = null;
    let phase = "idle";

    function setPhase(next, extra) {
      if (stopped) return;
      if (next === phase && next !== "paused") return;
      phase = next;
      options.onState(Object.assign({ phase }, extra));
    }

    function schedule(delay) {
      if (timer || stopped) return;
      timer = setTimeout(() => {
        timer = null;
        pump();
      }, Math.max(0, delay));
    }

    function giveUp() {
      const remaining = pending.slice();
      pending = [];
      setPhase("gave-up");
      for (const asin of remaining) options.onResult(asin, { status: "unknown", reason: "rate-limited" });
    }

    function pump() {
      if (stopped) return;
      const now = Date.now();
      if (now < pausedUntil) return schedule(pausedUntil - now);
      if (pending.length === 0) {
        if (inFlight.size === 0 && phase !== "gave-up") setPhase("idle");
        return;
      }
      if (inFlight.size >= LOOKUP.concurrency) return;
      const gap = LOOKUP.spacingMs + Math.random() * LOOKUP.jitterMs;
      if (now - lastStart < gap) return schedule(lastStart + gap - now);
      const asin = pending.shift();
      lastStart = now;
      setPhase("running");
      run(asin);
      pump();
    }

    async function run(asin) {
      inFlight.add(asin);
      let result = null;
      try {
        result = await fetchDelivery(options, LOOKUP, asin, controller.signal);
        backoffs = 0;
      } catch (err) {
        if (stopped) return;
        if (err instanceof ThrottledError) {
          inFlight.delete(asin);
          pending.unshift(asin);
          if (Date.now() >= pausedUntil) {
            backoffs++;
            if (backoffs > LOOKUP.maxBackoffs) return giveUp();
            const delay = Math.min(LOOKUP.backoffMaxMs, LOOKUP.backoffBaseMs * 2 ** (backoffs - 1));
            pausedUntil = Date.now() + delay;
            setPhase("paused", { resumeAt: pausedUntil });
          }
          return schedule(pausedUntil - Date.now());
        }
        result = { status: "unknown", reason: err && err.name === "TimeoutError" ? "timeout" : "network" };
      } finally {
        inFlight.delete(asin);
      }
      if (stopped) return;
      options.onResult(asin, result);
      pump();
    }

    return {
      setOrder(asins) {
        if (stopped || phase === "gave-up") return;
        pending = asins.filter((a) => !inFlight.has(a));
        pump();
      },
      stop() {
        stopped = true;
        pending = [];
        clearTimeout(timer);
        controller.abort();
      },
      get phase() {
        return phase;
      },
    };
  }

  return { createQueue, cacheGet, cachePut, buildUrl, readMarker };
});
