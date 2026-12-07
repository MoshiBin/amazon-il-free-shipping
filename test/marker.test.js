"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFixture, skipUnless } = require("./helpers");
const marker = require("../extension/src/marker");

function scanInChunks(text, size) {
  const scanner = new marker.MarkerScanner();
  for (let i = 0; i < text.length; i += size) {
    const found = scanner.push(text.slice(i, i + size));
    if (found) return { result: found, consumed: Math.min(text.length, i + size) };
  }
  return { result: scanner.finish(), consumed: text.length };
}

test("ajaxv2 response for a free variant", { skip: skipUnless("ajaxv2-free.txt") }, () => {
  const r = marker.parseDeliveryText(readFixture("ajaxv2-free.txt"));
  assert.equal(r.status, "free");
  assert.equal(r.price, "FREE");
  assert.equal(r.destination, "Israel");
  assert.match(r.condition, /^on eligible orders over ILS \d/);
});

test("ajaxv2 response for a paid variant", { skip: skipUnless("ajaxv2-paid.txt") }, () => {
  const r = marker.parseDeliveryText(readFixture("ajaxv2-paid.txt"));
  assert.equal(r.status, "paid");
  assert.match(r.price, /^ILS \d+\.\d\d$/);
  assert.equal(r.condition, "");
  assert.equal(r.destination, "Israel");
});

test("streaming scanner stops early and agrees with the full parse", { skip: skipUnless("ajaxv2-free.txt", "ajaxv2-paid.txt") }, () => {
  for (const name of ["ajaxv2-free.txt", "ajaxv2-paid.txt"]) {
    const text = readFixture(name);
    const full = marker.parseDeliveryText(text);
    for (const size of [16384, 65536, 997]) {
      const { result, consumed } = scanInChunks(text, size);
      assert.deepEqual(result, full, `${name} @${size}`);
      assert.ok(consumed < text.length * 0.4, `${name}: read ${consumed} of ${text.length} bytes`);
    }
  }
});

test("scanner handles the marker split across tiny chunks", { skip: skipUnless("ajaxv2-paid.txt") }, () => {
  const text = readFixture("ajaxv2-paid.txt");
  const at = text.indexOf(marker.MARKER_ID);
  const slice = text.slice(at - 3000, at + 3000);
  assert.deepEqual(scanInChunks(slice, 7).result, marker.parseDeliveryText(slice));
  assert.deepEqual(scanInChunks(slice, 1).result.status, "paid");
});

test("product pages carry the marker for the landing variant", { skip: skipUnless("dp-color-and-size.html", "dp-color-only.html", "dp-many-colors.html") }, () => {
  for (const name of ["dp-color-and-size.html", "dp-color-only.html", "dp-many-colors.html"]) {
    const r = marker.parseDeliveryText(readFixture(name));
    assert.equal(r.status, "free", name);
    assert.equal(r.destination, "Israel", name);
  }
});

test("item that can't ship to Israel", { skip: skipUnless("dp-no-variants.html") }, () => {
  const text = readFixture("dp-no-variants.html");
  assert.equal(marker.parseDeliveryText(text).status, "unshippable");
  assert.equal(scanInChunks(text, 65536).result.status, "unshippable");
});

test("synthetic markers: USD price, entities, secondary message ignored", () => {
  const sdm = '<span data-csa-c-content-id="DEXUnifiedCXSDM" data-csa-c-delivery-price="FREE">';
  const usd = sdm + '<span data-csa-c-content-id="DEXUnifiedCXPDM" data-csa-c-delivery-price="$12.34" data-csa-c-delivery-destination="Israel" data-csa-c-delivery-condition="">';
  assert.equal(marker.parseDeliveryText(usd).status, "paid");
  assert.equal(marker.parseDeliveryText(usd).price, "$12.34");

  const escaped = '{"x":"<span data-csa-c-delivery-price=\\"FREE\\" data-csa-c-content-id=\\"DEXUnifiedCXPDM\\" data-csa-c-delivery-destination=\\"Israel\\" data-csa-c-delivery-condition=\\"on eligible orders over $49 &amp; more\\">"}';
  const r = marker.parseDeliveryText(escaped);
  assert.equal(r.status, "free");
  assert.equal(r.condition, "on eligible orders over $49 & more");

  const hebrew = '<span data-csa-c-content-id="DEXUnifiedCXPDM" data-csa-c-delivery-price="חינם" data-csa-c-mir-sub-type="CONDITIONALLY_FREE" data-csa-c-delivery-destination="ישראל">';
  assert.equal(marker.parseDeliveryText(hebrew).status, "free");

  assert.equal(marker.parseDeliveryText('<span data-csa-c-content-id="DEXUnifiedCXPDM" data-csa-c-delivery-price="">').status, "unknown");
  assert.deepEqual(marker.parseDeliveryText("<html>nothing here</html>"), { status: "unknown", reason: "no-marker" });
});

test("captcha page is reported as blocked", () => {
  const page = '<form method="get" action="/errors/validateCaptcha"><input name="amzn"></form>';
  assert.equal(marker.parseDeliveryText(page).status, "blocked");
  const scanner = new marker.MarkerScanner();
  assert.equal(scanner.push(page), null);
  assert.equal(scanner.finish().status, "blocked");
});
