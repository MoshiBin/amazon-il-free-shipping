"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readFixture, skipUnless, scriptTexts } = require("./helpers");
const pageData = require("../extension/src/page-data");

function modelOf(name) {
  return pageData.parseVariationData(pageData.findVariationScript(scriptTexts(readFixture(name))));
}

test("color x size page: dimensions, variants, selection", { skip: skipUnless("dp-color-and-size.html") }, () => {
  const m = modelOf("dp-color-and-size.html");
  assert.equal(m.parentAsin, "B0F927DY1G");
  assert.equal(m.currentAsin, "B0F1318D7Y");
  assert.deepEqual(m.dimensions, ["color_name", "size_name"]);
  assert.equal(Object.keys(m.variants).length, 26);
  assert.deepEqual(m.variants.B0F134HR2S, ["Anchor", "Large"]);
  assert.deepEqual(m.variants.B0F134HR2V, ["Dark Grey", "Large"]);
  assert.deepEqual(m.values.size_name, ["Medium", "Large"]);
  assert.equal(m.values.color_name.length, 13);
  assert.deepEqual(m.labels, { color_name: "Color", size_name: "Size" });
  assert.deepEqual(m.selected, { color_name: "Black", size_name: "Large" });
  assert.equal(m.urlPath, "/gp/twister/ajaxv2");
});

test("color-only page", { skip: skipUnless("dp-color-only.html") }, () => {
  const m = modelOf("dp-color-only.html");
  assert.equal(m.parentAsin, "B0HQYX6JDJ");
  assert.deepEqual(m.dimensions, ["color_name"]);
  assert.equal(Object.keys(m.variants).length, 2);
  assert.ok(m.variants[m.currentAsin], "current ASIN is one of the variants");
});

test("many-colors page has 34 variants", { skip: skipUnless("dp-many-colors.html") }, () => {
  const m = modelOf("dp-many-colors.html");
  assert.equal(Object.keys(m.variants).length, 34);
  assert.equal(m.values.color_name.length, 34);
  for (const vals of Object.values(m.variants)) assert.equal(vals.length, 1);
});

test("single product page has no variant data", { skip: skipUnless("dp-no-variants.html") }, () => {
  const text = pageData.findVariationScript(scriptTexts(readFixture("dp-no-variants.html")));
  assert.equal(text ? pageData.parseVariationData(text) : null, null);
});

test("falls back to dimensionToAsinMap when display data is missing", () => {
  const text = `var x = {
    "parentAsin" : "PARENT0001",
    "dimensionToAsinMap" : {"0_0":"AAAAAAAAA1","1_0":"AAAAAAAAA2","1_1":"AAAAAAAAA3"},
    "variationValues" : {"size_name":["S","M"],"color_name":["Red","Blue"]},
    "selectedVariationValues" : {"color_name":-1,"size_name":-1},
    "dimensions" : ["color_name","size_name"],
    "dimensionsDisplayType" : ["swatch","dropdown",],
  };`;
  const m = pageData.parseVariationData(text);
  assert.deepEqual(m.variants, { AAAAAAAAA1: ["Red", "S"], AAAAAAAAA2: ["Blue", "S"], AAAAAAAAA3: ["Blue", "M"] });
  assert.deepEqual(m.selected, { color_name: null, size_name: null });
  assert.equal(m.urlPath, null);
});

test("extractValue copes with strings containing brackets and trailing commas", () => {
  const text = `"a" : {"x":"}]{[","y":[1,2,]} , "b": "B012345678"`;
  assert.deepEqual(pageData.extractValue(text, "a", "{"), { x: "}]{[", y: [1, 2] });
  assert.equal(pageData.extractValue(text, "b", '"'), "B012345678");
  assert.equal(pageData.extractValue(text, "missing"), undefined);
});

test("rejects garbage", () => {
  assert.equal(pageData.parseVariationData(""), null);
  assert.equal(pageData.parseVariationData('"dimensions" : "nope"'), null);
  assert.equal(pageData.parseVariationData('"dimensions" : ["color_name"], "dimensionValuesDisplayData" : {"bad":["x"]}'), null);
});
