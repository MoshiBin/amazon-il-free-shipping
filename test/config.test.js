"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../extension/src/config");

test("destination check", () => {
  for (const v of ["Israel", " israel ", "ISRAEL", "ישראל", "Tel Aviv, Israel"]) assert.ok(config.isTargetDestination(v), v);
  for (const v of ["", null, "United States", "Israeli Embassy", "New York 10001"]) assert.ok(!config.isTargetDestination(v), String(v));
});

test("product paths", () => {
  for (const p of ["/dp/B0F134HR2S", "/Tote-Bag/dp/B0F134HR2S/ref=x", "/gp/product/B0F134HR2S?th=1", "/gp/aw/d/B0F134HR2S"]) {
    assert.ok(config.isProductPath(p), p);
  }
  for (const p of ["/s?k=tote", "/", "/gp/cart/view.html", "/dp/short"]) assert.ok(!config.isProductPath(p), p);
});
