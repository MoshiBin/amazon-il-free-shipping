"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "extension");
const load = (locale) => JSON.parse(fs.readFileSync(path.join(root, "_locales", locale, "messages.json"), "utf8"));

test("en and he define the same messages and placeholders", () => {
  const en = load("en");
  const he = load("he");
  assert.deepEqual(Object.keys(he).sort(), Object.keys(en).sort());
  for (const key of Object.keys(en)) {
    assert.deepEqual(Object.keys(he[key].placeholders || {}), Object.keys(en[key].placeholders || {}), key);
    for (const msg of [en[key], he[key]]) {
      const used = new Set((msg.message.match(/\$([A-Z_]+)\$/g) || []).map((m) => m.slice(1, -1).toLowerCase()));
      assert.deepEqual([...used].sort(), Object.keys(msg.placeholders || {}).sort(), key);
    }
  }
});

test("every message key used in the code exists", () => {
  const en = load("en");
  const src = ["ui.js", "main.js"].map((f) => fs.readFileSync(path.join(root, "src", f), "utf8")).join("\n");
  const keys = new Set([...src.matchAll(/\bt\("([A-Za-z_]+)"/g)].map((m) => m[1]).filter((k) => !k.endsWith("_")));
  for (const state of ["free", "partial", "paid", "unshippable", "unknown", "pending"]) keys.add("legend_" + state);
  const manifest = fs.readFileSync(path.join(root, "manifest.json"), "utf8");
  for (const m of manifest.matchAll(/__MSG_(\w+)__/g)) keys.add(m[1]);
  assert.ok(keys.size > 20);
  for (const key of keys) assert.ok(en[key], `missing message ${key}`);
});

test("generated locale files are up to date with scripts/messages-source.js", () => {
  const source = require("../scripts/messages-source");
  const en = load("en");
  assert.deepEqual(Object.keys(en), Object.keys(source));
});
