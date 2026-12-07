"use strict";

/*
 * Extracts variant ("twister") data from the inline script Amazon embeds on product pages.
 * The data is a JS object literal, not a JSON blob, so we locate individual keys and
 * slice out their values with a small bracket matcher, then JSON-parse each value.
 * Pure string processing: no DOM access, testable in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.ILFS = root.ILFS || {};
    root.ILFS.pageData = api;
  }
})(globalThis, () => {
  const ASIN_RE = /^[A-Z0-9]{10}$/;
  const ANCHOR_KEYS = ['"dimensionValuesDisplayData"', '"dimensionToAsinMap"'];

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /** Returns the source text of the JS value starting at `start`, or null. */
  function sliceValue(text, start) {
    const first = text[start];
    if (first === "{" || first === "[") {
      let depth = 0;
      let quote = "";
      for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (quote) {
          if (c === "\\") i++;
          else if (c === quote) quote = "";
          continue;
        }
        if (c === '"' || c === "'") quote = c;
        else if (c === "{" || c === "[") depth++;
        else if (c === "}" || c === "]") {
          depth--;
          if (depth === 0) return text.slice(start, i + 1);
        }
      }
      return null;
    }
    if (first === '"') {
      for (let i = start + 1; i < text.length; i++) {
        if (text[i] === "\\") i++;
        else if (text[i] === '"') return text.slice(start, i + 1);
      }
      return null;
    }
    const m = /^[^,}\]\r\n]+/.exec(text.slice(start, start + 100));
    return m ? m[0].trim() : null;
  }

  function parseLoose(raw) {
    try {
      return JSON.parse(raw);
    } catch {
      try {
        // Amazon's literals sometimes carry trailing commas: ["a","b",]
        return JSON.parse(raw.replace(/,\s*([}\]])/g, "$1"));
      } catch {
        return undefined;
      }
    }
  }

  /**
   * Finds `"key" : <value>` in `text` and returns the parsed value.
   * `opener` ("{", "[" or '"') restricts matches to values of that kind.
   */
  function extractValue(text, key, opener) {
    const re = new RegExp('"' + escapeRegExp(key) + '"\\s*:\\s*', "g");
    let m;
    while ((m = re.exec(text))) {
      const start = m.index + m[0].length;
      if (opener && text[start] !== opener) continue;
      const raw = sliceValue(text, start);
      if (raw == null) continue;
      const value = parseLoose(raw);
      if (value !== undefined) return value;
    }
    return undefined;
  }

  /** Picks the inline script that holds the twister data from a list of script texts. */
  function findVariationScript(scriptTexts) {
    for (const text of scriptTexts) {
      if (typeof text === "string" && ANCHOR_KEYS.some((key) => text.includes(key))) return text;
    }
    return null;
  }

  function isStringArray(value) {
    return Array.isArray(value) && value.every((v) => typeof v === "string");
  }

  function validAsin(value) {
    return typeof value === "string" && ASIN_RE.test(value) ? value : null;
  }

  /**
   * Parses the twister script text. Returns null when the page has no usable variant data.
   * Result:
   *   parentAsin, currentAsin, dimensions: ["color_name", ...],
   *   values: { dim: [value, ...] }, labels: { dim: "Color" },
   *   variants: { ASIN: [value per dimension] }, selected: { dim: value|null },
   *   urlPath: "/gp/twister/ajaxv2" (or null)
   */
  function parseVariationData(text) {
    if (typeof text !== "string" || !text) return null;

    const dimensions = extractValue(text, "dimensions", "[");
    if (!isStringArray(dimensions) || dimensions.length === 0) return null;

    const rawValues = extractValue(text, "variationValues", "{") || {};
    const values = {};
    for (const dim of dimensions) values[dim] = isStringArray(rawValues[dim]) ? rawValues[dim].slice() : [];

    const variants = {};
    const display = extractValue(text, "dimensionValuesDisplayData", "{");
    if (display && typeof display === "object") {
      for (const [asin, vals] of Object.entries(display)) {
        if (validAsin(asin) && isStringArray(vals) && vals.length === dimensions.length) variants[asin] = vals.slice();
      }
    }
    if (Object.keys(variants).length === 0) {
      // Fallback: "colorIdx_sizeIdx" -> ASIN, indices in `dimensions` order.
      const byIndex = extractValue(text, "dimensionToAsinMap", "{");
      if (byIndex && typeof byIndex === "object") {
        for (const [key, asin] of Object.entries(byIndex)) {
          const idx = key.split("_").map(Number);
          if (!validAsin(asin) || idx.length !== dimensions.length) continue;
          const vals = idx.map((n, i) => values[dimensions[i]][n]);
          if (vals.every((v) => typeof v === "string")) variants[asin] = vals;
        }
      }
    }
    if (Object.keys(variants).length === 0) return null;

    // Make sure every value used by a variant is listed, in first-seen order.
    dimensions.forEach((dim, i) => {
      for (const vals of Object.values(variants)) {
        if (!values[dim].includes(vals[i])) values[dim].push(vals[i]);
      }
    });

    const rawLabels = extractValue(text, "variationDisplayLabels", "{") || {};
    const labels = {};
    for (const dim of dimensions) labels[dim] = typeof rawLabels[dim] === "string" ? rawLabels[dim] : dim;

    const rawSelected = extractValue(text, "selectedVariationValues", "{") || {};
    const selected = {};
    for (const dim of dimensions) {
      const idx = rawSelected[dim];
      selected[dim] = Number.isInteger(idx) && idx >= 0 && idx < values[dim].length ? values[dim][idx] : null;
    }

    const currentAsin = validAsin(extractValue(text, "currentAsin", '"')) || validAsin(extractValue(text, "landingAsin", '"'));
    const parentAsin = validAsin(extractValue(text, "parentAsin", '"'));

    // Fill unselected dimensions from the current ASIN when it is a real variant.
    if (currentAsin && variants[currentAsin]) {
      dimensions.forEach((dim, i) => {
        if (selected[dim] == null) selected[dim] = variants[currentAsin][i];
      });
    }

    let urlPath = null;
    const urlInfo = extractValue(text, "twisterUpdateURLInfo", "{");
    if (urlInfo && typeof urlInfo.immutableURLPrefix === "string" && /^\/gp\/twister\/[\w/]+$/.test(urlInfo.immutableURLPrefix)) {
      urlPath = urlInfo.immutableURLPrefix;
    }

    return { parentAsin, currentAsin, dimensions, values, labels, variants, selected, urlPath };
  }

  return { extractValue, sliceValue, findVariationScript, parseVariationData };
});
