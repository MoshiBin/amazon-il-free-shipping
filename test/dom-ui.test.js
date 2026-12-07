"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseHTML } = require("linkedom");
const { readFixture, skipUnless } = require("./helpers");
const pageData = require("../extension/src/page-data");
const sem = require("../extension/src/semantics");
const dom = require("../extension/src/dom");
const ui = require("../extension/src/ui");

const docs = new Map();
function load(name) {
  if (!docs.has(name)) {
    const { document } = parseHTML(readFixture(name));
    const model = pageData.parseVariationData(pageData.findVariationScript(dom.scriptTexts(document)));
    docs.set(name, { document, model });
  }
  return docs.get(name);
}

for (const name of ["dp-color-only.html", "dp-color-and-size.html", "dp-many-colors.html"]) {
  test(`${name}: picker options map to the right variant ASINs`, { skip: skipUnless(name) }, () => {
    const { document, model } = load(name);
    const picker = dom.findPicker(document, model);
    assert.ok(picker.root, "found a place for the summary");
    assert.deepEqual(picker.rows.map((r) => r.dim).sort(), model.dimensions.slice().sort());
    const index = sem.indexModel(model);
    const selection = dom.readSelection(picker, model, dom.currentAsin(document, ""));
    assert.deepEqual(selection, model.selected);
    let checked = 0;
    for (const row of picker.rows) {
      assert.equal(row.options.filter((o) => o.selected).length, 1, `${row.dim} has one selected option`);
      for (const option of row.options) {
        // Amazon's own data-asin is the combination of this option with the current selection.
        assert.equal(sem.comboAsin(index, selection, row.dim, option.value), option.el.getAttribute("data-asin"));
        checked++;
      }
    }
    assert.ok(checked >= Object.keys(model.variants).length || model.dimensions.length > 1);
  });
}

test("location and the page's own delivery message", { skip: skipUnless("dp-color-and-size.html", "dp-no-variants.html") }, () => {
  const { document } = load("dp-color-and-size.html");
  assert.deepEqual(dom.readLocation(document), { target: true, label: "Israel", markerDestination: "Israel" });
  const own = dom.readPageDelivery(document);
  assert.equal(own.asin, "B0F1318D7Y");
  assert.equal(own.result.status, "free");
  assert.equal(dom.currentAsin(document, "/dp/B000000000"), "B0F1318D7Y");

  const single = parseHTML(readFixture("dp-no-variants.html")).document;
  assert.equal(dom.readLocation(single).target, true);
  assert.equal(dom.readPageDelivery(single), null);
});

test("location: another country, and can't tell", () => {
  const other = parseHTML('<span id="glow-ingress-line2"> New York 10001 </span>').document;
  assert.equal(dom.readLocation(other).target, false);
  const unknown = parseHTML("<div></div>").document;
  assert.equal(dom.readLocation(unknown).target, null);
  const attrWins = parseHTML(
    '<span id="glow-ingress-line2">ישראל</span><span data-csa-c-content-id="DEXUnifiedCXPDM" data-csa-c-delivery-destination="Israel"></span>'
  ).document;
  assert.equal(dom.readLocation(attrWins).target, true);
});

test("classic #twister layout: swatches and native dropdown", () => {
  const { document } = parseHTML(`
    <div id="twister">
      <div id="variation_color_name"><ul>
        <li id="color_name_0" data-defaultasin="AAAAAAAAA1" class="swatchSelect"><img alt="Red"></li>
        <li id="color_name_1" data-defaultasin="AAAAAAAAA3" class="swatchAvailable"><img alt="Blue"></li>
      </ul></div>
      <select id="native_dropdown_selected_size_name">
        <option value="-1">Select</option>
        <option value="0,AAAAAAAAA1" selected>S</option>
        <option value="1,AAAAAAAAA2">M</option>
      </select>
    </div>`);
  const model = {
    dimensions: ["color_name", "size_name"],
    values: { color_name: ["Red", "Blue"], size_name: ["S", "M"] },
    labels: { color_name: "Color", size_name: "Size" },
    variants: { AAAAAAAAA1: ["Red", "S"], AAAAAAAAA2: ["Red", "M"], AAAAAAAAA3: ["Blue", "S"] },
    selected: { color_name: null, size_name: null },
  };
  const picker = dom.findPicker(document, model);
  assert.equal(picker.root.id, "twister");
  const color = picker.rows.find((r) => r.dim === "color_name");
  const size = picker.rows.find((r) => r.dim === "size_name");
  assert.deepEqual(color.options.map((o) => [o.value, o.selected]), [["Red", true], ["Blue", false]]);
  assert.equal(size.kind, "select");
  assert.deepEqual(size.options.map((o) => o.value), ["S", "M"]);
  assert.deepEqual(dom.readSelection(picker, model, null), { color_name: "Red", size_name: "S" });

  ui.setTranslator((key) => key);
  ui.renderOption(size.options[1], { state: "free", counts: { free: 1, total: 1 }, exact: true }, null);
  assert.match(size.options[1].el.textContent, /^M\s+✓$/);
  ui.clear(document);
  assert.equal(size.options[1].el.textContent, "M");
});

test("badges and summary render idempotently and clean up", { skip: skipUnless("dp-color-and-size.html") }, () => {
  const { document, model } = load("dp-color-and-size.html");
  ui.setTranslator((key, subs) => (subs ? `${key}(${subs.join("|")})` : key));
  const index = sem.indexModel(model);
  const statuses = new Map([["B0F134HR2S", "free"], ["B0F134HR2V", "paid"]]);
  const results = new Map([["B0F134HR2S", { status: "free", condition: "on eligible orders over ILS 161.83" }]]);
  const picker = dom.findPicker(document, model);
  const selection = dom.readSelection(picker, model, null);

  const paint = () => {
    for (const row of picker.rows) {
      for (const option of row.options) {
        const info = sem.optionState(index, statuses, selection, row.dim, option.value);
        ui.renderOption(option, info, info.asin ? results.get(info.asin) : null);
      }
    }
    ui.renderSummary(document, picker.root, Object.assign({ phase: "running" }, sem.summarize(index, statuses, selection, ["color_name", "size_name"])));
  };
  paint();
  paint();

  const badges = document.querySelectorAll(".ilfs-badge:not(.ilfs-badge--inline)");
  assert.equal(badges.length, 15, "13 colors + 2 sizes, no duplicates after repaint");
  // Tagging Amazon's elements must not hide them from the next scan.
  const again = dom.findPicker(document, model);
  assert.deepEqual(again.rows.map((r) => r.options.length), [13, 2]);
  const anchor = picker.rows[0].options.find((o) => o.value === "Anchor");
  const badge = anchor.el.querySelector(".ilfs-badge");
  assert.equal(badge.getAttribute("data-ilfs-state"), "free");
  assert.equal(anchor.el.getAttribute("title"), "tipFreeWithCondition(on eligible orders over ILS 161.83)");
  const grey = picker.rows[0].options.find((o) => o.value === "Dark Grey");
  assert.equal(grey.el.querySelector(".ilfs-badge").getAttribute("data-ilfs-state"), "paid");
  assert.equal(picker.rows[0].options.find((o) => o.value === "Pink").el.querySelector(".ilfs-badge").getAttribute("data-ilfs-state"), "pending");

  assert.equal(document.querySelectorAll(".ilfs-summary").length, 1);
  const summary = document.querySelector(".ilfs-summary");
  assert.equal(summary.nextElementSibling, picker.root);
  assert.equal(summary.querySelector(".ilfs-summary-text").textContent, "summaryOverall(1|26)");
  assert.match(summary.querySelector(".ilfs-summary-status").textContent, /statusProgress\(2\|26\)/);
  assert.equal(summary.querySelectorAll(".ilfs-legend-item").length, 6);

  ui.clear(document);
  assert.equal(document.querySelectorAll("[class*='ilfs-'], [data-ilfs-title]").length, 0);
});

test("hint is shown once, before the picker", () => {
  const { document } = parseHTML('<div id="wrap"><div id="twister"></div></div>');
  ui.setTranslator((key) => key);
  const root = document.getElementById("twister");
  ui.renderHint(document, root, null);
  ui.renderHint(document, root, null);
  assert.equal(document.querySelectorAll(".ilfs-hint").length, 1);
  assert.equal(document.querySelector(".ilfs-hint").nextElementSibling, root);
  const dismissed = { getItem: () => "1", setItem() {} };
  ui.removeHint(document);
  ui.renderHint(document, root, dismissed);
  assert.equal(document.querySelectorAll(".ilfs-hint").length, 0);
});
