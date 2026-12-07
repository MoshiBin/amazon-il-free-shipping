"use strict";
// Writes docs/mark-<state>.svg (README legend) from the same icon definitions ui.js draws,
// with the stylesheet's colors inlined.
const fs = require("node:fs");
const path = require("node:path");
const { parseHTML } = require("linkedom");
const ui = require("../extension/src/ui");

const css = fs.readFileSync(path.join(__dirname, "..", "extension", "styles", "content.css"), "utf8");
const vars = Object.fromEntries([...css.matchAll(/(--ilfs-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const rules = {};
for (const m of css.matchAll(/\.(ilfs-i-[\w-]+)\s*\{([^}]*)\}/g)) {
  rules[m[1]] = m[2].replace(/var\((--ilfs-[\w-]+)\)/g, (_, v) => vars[v]).trim();
}
const shared = "fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;";

const { document } = parseHTML("<!doctype html><html><body></body></html>");
for (const state of ["free", "partial", "paid", "unshippable", "unknown", "pending"]) {
  const svg = ui.icon(document, state);
  svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  svg.setAttribute("width", "16");
  svg.setAttribute("height", "16");
  svg.removeAttribute("class");
  svg.removeAttribute("aria-hidden");
  svg.removeAttribute("focusable");
  for (const node of Array.from(svg.children)) {
    const classes = (node.getAttribute("class") || "").split(/\s+/).filter(Boolean);
    const stroked = classes.some((c) => /stroke|arc/.test(c));
    node.setAttribute("style", ((stroked ? shared + " " : "") + classes.map((c) => rules[c] || "").join(" ")).replace(/\s+/g, " ").trim());
    node.removeAttribute("class");
  }
  fs.writeFileSync(path.join(__dirname, "..", "docs", `mark-${state}.svg`), svg.outerHTML + "\n");
}
console.log("wrote docs/mark-*.svg");
