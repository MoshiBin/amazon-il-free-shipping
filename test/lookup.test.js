"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFixture, skipUnless } = require("./helpers");
const lookup = require("../extension/src/lookup");

const FAST = { spacingMs: 1, jitterMs: 0, backoffBaseMs: 5, backoffMaxMs: 20, maxBackoffs: 3, timeoutMs: 2000 };

function streamOf(text, chunkSize, stats) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + chunkSize));
      offset += chunkSize;
      stats.pulled = offset;
    },
    cancel() {
      stats.cancelled = true;
    },
  });
}

function marker(price) {
  return `junk&&&{"x":"<span data-csa-c-content-id=\\"DEXUnifiedCXPDM\\" data-csa-c-delivery-price=\\"${price}\\" data-csa-c-delivery-destination=\\"Israel\\">"}&&&tail`;
}

function runQueue(asins, fetchImpl, settings = FAST) {
  return new Promise((resolve) => {
    const results = new Map();
    const phases = [];
    const queue = lookup.createQueue({
      origin: "https://www.amazon.com",
      path: "/gp/twister/ajaxv2",
      parentAsin: "PARENT0001",
      settings,
      fetch: fetchImpl,
      onResult(asin, result) {
        results.set(asin, result);
        if (results.size === asins.length) setTimeout(() => resolve({ results, phases }), 5);
      },
      onState(state) {
        phases.push(state.phase);
        if (state.phase === "gave-up") setTimeout(() => resolve({ results, phases }), 5);
      },
    });
    queue.setOrder(asins);
  });
}

test("streamed read cancels as soon as the marker is complete", { skip: skipUnless("ajaxv2-free.txt") }, async () => {
  const text = readFixture("ajaxv2-free.txt");
  const stats = {};
  const result = await lookup.readMarker(new Response(streamOf(text, 32768, stats)));
  assert.equal(result.status, "free");
  assert.ok(stats.cancelled, "download cancelled");
  assert.ok(stats.pulled < text.length * 0.4, `pulled ${stats.pulled} of ${text.length}`);
});

test("request URL and options", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(marker("FREE"));
  };
  const { results } = await runQueue(["AAAAAAAAA1"], fetchImpl);
  assert.equal(results.get("AAAAAAAAA1").status, "free");
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, "https://www.amazon.com/gp/twister/ajaxv2");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    parentAsin: "PARENT0001",
    asinList: "AAAAAAAAA1",
    id: "AAAAAAAAA1",
    mType: "full",
    psc: "1",
    json: "1",
  });
  assert.equal(calls[0].init.credentials, "include");
  assert.equal(calls[0].init.redirect, "manual");
});

test("limited concurrency, in priority order", async () => {
  const asins = Array.from({ length: 8 }, (_, i) => `AAAAAAAAA${i}`);
  let active = 0;
  let peak = 0;
  const started = [];
  const fetchImpl = async (url) => {
    started.push(new URL(url).searchParams.get("id"));
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 15));
    active--;
    return new Response(marker(started.length % 2 ? "FREE" : "ILS 10.00"));
  };
  const { results } = await runQueue(asins, fetchImpl, Object.assign({}, FAST, { concurrency: 2 }));
  assert.equal(results.size, 8);
  assert.ok(peak <= 2, `peak concurrency ${peak}`);
  assert.deepEqual(started, asins);
});

test("backs off on 429/503/redirect/captcha and retries", async () => {
  const replies = [
    () => new Response("", { status: 429 }),
    () => ({ type: "opaqueredirect", status: 0, ok: false }),
    () => new Response('<form action="/errors/validateCaptcha"></form>'),
    () => new Response(marker("FREE")),
  ];
  let n = 0;
  const { results, phases } = await runQueue(["AAAAAAAAA1"], async () => replies[Math.min(n++, replies.length - 1)]());
  assert.equal(results.get("AAAAAAAAA1").status, "free");
  assert.equal(n, 4);
  assert.ok(phases.includes("paused"));
});

test("gives up after repeated throttling and marks the rest unknown", async () => {
  let n = 0;
  const { results, phases } = await runQueue(["AAAAAAAAA1", "AAAAAAAAA2"], async () => {
    n++;
    return new Response("", { status: 503 });
  });
  assert.equal(phases[phases.length - 1], "gave-up");
  // Two requests run in parallel, so a backoff round may see one or two attempts.
  assert.ok(n >= FAST.maxBackoffs + 1 && n <= 2 * (FAST.maxBackoffs + 1), `attempts: ${n}`);
  assert.equal(results.get("AAAAAAAAA1").reason, "rate-limited");
  assert.equal(results.get("AAAAAAAAA2").status, "unknown");
});

test("HTTP errors and network failures become unknown without backoff", async () => {
  let n = 0;
  const { results, phases } = await runQueue(["AAAAAAAAA1", "AAAAAAAAA2"], async () => {
    n++;
    if (n === 1) return new Response("", { status: 404 });
    throw new TypeError("NetworkError");
  });
  assert.deepEqual([...results.values()].map((r) => r.status), ["unknown", "unknown"]);
  assert.ok(!phases.includes("paused"));
});

test("session cache keeps only definitive answers", () => {
  lookup.cachePut("CACHE00001", { status: "free", price: "FREE" });
  lookup.cachePut("CACHE00002", { status: "unknown" });
  assert.deepEqual(lookup.cacheGet("CACHE00001"), { status: "free", price: "FREE" });
  assert.equal(lookup.cacheGet("CACHE00002"), null);
});
