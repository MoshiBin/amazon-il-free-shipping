"use strict";
// Runs the real content scripts (in manifest order) against a fixture page in a VM,
// with a fake `browser.i18n` and a mocked `fetch`, then simulates a selection change.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseHTML } = require("linkedom");
const { readFixture, skipUnless } = require("./helpers");

const EXT = path.join(__dirname, "..", "extension");
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
const messages = JSON.parse(fs.readFileSync(path.join(EXT, "_locales", "en", "messages.json"), "utf8"));

function getMessage(key, subs) {
  if (key === "@@bidi_dir") return "ltr";
  if (key === "@@ui_locale") return "en";
  const entry = messages[key];
  if (!entry) return "";
  return entry.message.replace(/\$([A-Z_]+)\$/g, (_, name) => {
    const content = entry.placeholders[name.toLowerCase()].content;
    return (subs || [])[Number(content.slice(1)) - 1];
  });
}

const tick = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await tick(20);
  }
  return false;
}

function boot(html, url, fetchImpl) {
  const { window, document } = parseHTML(html);
  const loc = new URL(url);
  const context = {
    window,
    document,
    location: loc,
    browser: { i18n: { getMessage } },
    fetch: fetchImpl,
    MutationObserver: window.MutationObserver,
    addEventListener() {},
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    AbortController,
    AbortSignal,
    TextDecoder,
    Response,
  };
  context.globalThis = context;
  context.ILFS = { lookupSettings: { spacingMs: 5, jitterMs: 0 } };
  vm.createContext(context);
  for (const file of manifest.content_scripts[0].js) {
    vm.runInContext(fs.readFileSync(path.join(EXT, file), "utf8"), context, { filename: file });
  }
  return { document, context };
}

function badgeStates(document, dim) {
  const row = document.getElementById("inline-twister-row-" + dim);
  return Array.from(row.querySelectorAll("li[data-asin]"), (li) => {
    const badge = li.querySelector(".ilfs-badge");
    const img = li.querySelector("img");
    const label = img ? img.getAttribute("alt") : li.querySelector(".swatch-title-text-display").textContent.trim();
    return [label, badge && badge.getAttribute("data-ilfs-state")];
  });
}

test("color x size page end to end", { skip: skipUnless("dp-color-and-size.html", "ajaxv2-free.txt", "ajaxv2-paid.txt") }, async () => {
  const free = readFixture("ajaxv2-free.txt");
  const paid = readFixture("ajaxv2-paid.txt");
  // Make every Large variant free except Dark Grey; Medium variants paid except Purple.
  const html = readFixture("dp-color-and-size.html");
  const requested = [];
  const fetchImpl = async (url, init) => {
    assert.equal(init.credentials, "include");
    const id = new URL(url).searchParams.get("id");
    requested.push(id);
    const vals = modelVariants[id];
    const isFree = vals[1] === "Large" ? vals[0] !== "Dark Grey" : vals[0] === "Purple";
    return new Response(isFree ? free : paid);
  };
  const pageData = require("../extension/src/page-data");
  const helpers = require("./helpers");
  const modelVariants = pageData.parseVariationData(pageData.findVariationScript(helpers.scriptTexts(html))).variants;

  const { document } = boot(html, "https://www.amazon.com/dp/B0F1318D7Y?th=1", fetchImpl);

  assert.ok(await until(() => document.querySelector(".ilfs-summary")), "summary rendered");
  assert.ok(await until(() => requested.length >= 25), `lookups made: ${requested.length}`);
  assert.ok(await until(() => !document.querySelector('.ilfs-badge[data-ilfs-state="pending"]')), "all resolved");

  // The landing variant (Black/Large) came from the page itself, not the network.
  assert.ok(!requested.includes("B0F1318D7Y"));
  assert.equal(new Set(requested).size, requested.length, "no duplicate requests");
  // Priority: the first requests are the combinations visible for the current selection.
  const largeColors = Object.entries(modelVariants).filter(([, v]) => v[1] === "Large").map(([a]) => a);
  assert.ok(requested.slice(0, 12).every((a) => largeColors.includes(a) || a === "B0FHP7L142"));

  const colors = Object.fromEntries(badgeStates(document, "color_name"));
  assert.equal(colors.Anchor, "free");
  assert.equal(colors["Dark Grey"], "paid");
  assert.equal(colors.Black, "free");
  const sizes = Object.fromEntries(badgeStates(document, "size_name"));
  // Black/Medium is paid, but Purple/Medium is free -> "partial".
  assert.deepEqual(sizes, { Medium: "partial", Large: "free" });
  const summary = document.querySelector(".ilfs-summary");
  assert.equal(summary.querySelector(".ilfs-summary-text").textContent, "13 of 26 variants ship free to Israel");
  assert.match(summary.querySelector(".ilfs-summary-sub").textContent, /Color 12 of 13 · Size 1 of 2/);

  // User picks "Medium": Amazon toggles the selected button classes.
  const sizeRow = document.getElementById("inline-twister-row-size_name");
  for (const btn of sizeRow.querySelectorAll(".a-button-selected")) btn.classList.remove("a-button-selected");
  for (const input of sizeRow.querySelectorAll('input[aria-checked="true"]')) input.setAttribute("aria-checked", "false");
  document.getElementById("size_name_0").classList.add("a-button-selected");
  assert.ok(
    await until(() => Object.fromEntries(badgeStates(document, "color_name")).Purple === "free" && Object.fromEntries(badgeStates(document, "color_name")).Anchor === "partial"),
    "color badges follow the new size"
  );
  const after = Object.fromEntries(badgeStates(document, "color_name"));
  assert.equal(after["Dark Grey"], "paid", "Dark Grey is paid in both sizes");
  assert.match(document.querySelector(".ilfs-summary-sub").textContent, /Color 1 of 13/);
});

test("not delivering to Israel: only a hint, no requests", { skip: skipUnless("dp-color-only.html") }, async () => {
  const html = readFixture("dp-color-only.html")
    .replace(/(id="glow-ingress-line2"[^>]*>)\s*Israel\s*</, "$1 New York 10001 <")
    .replace(/data-csa-c-delivery-destination="Israel"/g, 'data-csa-c-delivery-destination="United States"');
  let calls = 0;
  const { document } = boot(html, "https://www.amazon.com/dp/B0H6HMPGS8", async () => {
    calls++;
    return new Response("");
  });
  assert.ok(await until(() => document.querySelector(".ilfs-hint")), "hint shown");
  await tick(200);
  assert.equal(calls, 0);
  assert.equal(document.querySelectorAll(".ilfs-badge, .ilfs-summary").length, 0);
});

test("single product page: nothing at all", { skip: skipUnless("dp-no-variants.html") }, async () => {
  let calls = 0;
  const { document } = boot(readFixture("dp-no-variants.html"), "https://www.amazon.com/dp/B07ZPKBL9V", async () => {
    calls++;
    return new Response("");
  });
  await tick(300);
  assert.equal(calls, 0);
  assert.equal(document.querySelectorAll("[class*='ilfs-']").length, 0);
});
