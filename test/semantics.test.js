"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const sem = require("../extension/src/semantics");

// 3 colors x 2 sizes; "Green" exists only in M.
const model = {
  dimensions: ["color_name", "size_name"],
  values: { color_name: ["Red", "Blue", "Green"], size_name: ["S", "M"] },
  labels: { color_name: "Color", size_name: "Size" },
  variants: {
    RED0000000S: ["Red", "S"],
    RED0000000M: ["Red", "M"],
    BLUE000000S: ["Blue", "S"],
    BLUE000000M: ["Blue", "M"],
    GREEN00000M: ["Green", "M"],
  },
};
const index = sem.indexModel(model);
const statuses = new Map([
  ["RED0000000S", "free"],
  ["RED0000000M", "paid"],
  ["BLUE000000S", "paid"],
  ["BLUE000000M", "paid"],
  ["GREEN00000M", "free"],
]);
const state = (sel, dim, value, st = statuses) => sem.optionState(index, st, sel, dim, value).state;

test("exact combination decides the mark", () => {
  const sel = { color_name: "Red", size_name: "S" };
  assert.equal(state(sel, "color_name", "Red"), "free");
  assert.equal(state(sel, "color_name", "Blue"), "paid");
  assert.equal(state(sel, "size_name", "S"), "free");
});

test("not free here but free in another combination -> partial", () => {
  const sel = { color_name: "Red", size_name: "M" };
  assert.equal(state(sel, "color_name", "Red"), "partial"); // Red/M paid, Red/S free
  assert.equal(state(sel, "size_name", "S"), "free"); // Red/S
  assert.equal(state(sel, "color_name", "Green"), "free"); // Green/M
  const info = sem.optionState(index, statuses, sel, "color_name", "Red");
  assert.equal(info.asin, "RED0000000M");
  assert.deepEqual([info.counts.free, info.counts.total], [1, 2]);
});

test("missing combination aggregates over the option's variants", () => {
  const sel = { color_name: "Red", size_name: "S" };
  // Green/S doesn't exist; Green's only variant (M) is free.
  const info = sem.optionState(index, statuses, sel, "color_name", "Green");
  assert.equal(info.state, "free");
  assert.equal(info.exact, false);
});

test("nothing selected aggregates too", () => {
  const sel = { color_name: null, size_name: null };
  assert.equal(state(sel, "color_name", "Red"), "partial");
  assert.equal(state(sel, "color_name", "Blue"), "paid");
  assert.equal(state(sel, "size_name", "M"), "partial");
});

test("pending, unknown and unshippable", () => {
  const sel = { color_name: "Blue", size_name: "S" };
  assert.equal(state(sel, "color_name", "Blue", new Map()), "pending");
  const st = new Map([["BLUE000000S", "unshippable"], ["BLUE000000M", "unshippable"]]);
  assert.equal(state(sel, "color_name", "Blue", st), "unshippable");
  const st2 = new Map([["BLUE000000S", "unknown"], ["BLUE000000M", "paid"]]);
  assert.equal(state(sel, "color_name", "Blue", st2), "unknown");
  const st3 = new Map([["BLUE000000S", "unknown"], ["BLUE000000M", "free"]]);
  assert.equal(state(sel, "color_name", "Blue", st3), "partial");
  // Aggregate with nothing free yet but some pending stays pending.
  assert.equal(sem.aggregateState({ total: 2, free: 0, paid: 1, unshippable: 0, unknown: 0, pending: 1 }), "pending");
});

test("summary counts", () => {
  const sel = { color_name: "Red", size_name: "S" };
  const s = sem.summarize(index, statuses, sel, ["color_name", "size_name"]);
  assert.deepEqual(s.overall, { total: 5, free: 2, paid: 3, unshippable: 0, unknown: 0, pending: 0 });
  assert.deepEqual(
    s.perDimension.map((d) => [d.label, d.free, d.total]),
    [["Color", 2, 3], ["Size", 1, 2]] // Red/S + Green(aggregate); size S (Red/S)
  );
});

test("lookup order: current, then the picker's visible combinations, then the rest", () => {
  const sel = { color_name: "Blue", size_name: "M" };
  const order = sem.lookupOrder(index, sel, ["color_name", "size_name"]);
  assert.equal(order[0], "BLUE000000M");
  assert.deepEqual(order.slice(1, 4), ["RED0000000M", "GREEN00000M", "BLUE000000S"]);
  assert.equal(order.length, 5);
  assert.equal(new Set(order).size, 5);
});
