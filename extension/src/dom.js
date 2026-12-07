"use strict";

/*
 * Reads Amazon's product page DOM: the variant picker rows and options, the current
 * selection, the delivery location and the page's own delivery message.
 * Every function takes the document explicitly so it can be tested with a DOM shim.
 * Selectors prefer ids and data attributes over classes and never rely on English text.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.ILFS = root.ILFS || {};
    root.ILFS.dom = api;
  }
})(globalThis, (root) => {
  const lib = (name) =>
    typeof module === "object" && module.exports ? require("./" + name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())) : root.ILFS[name];

  const OWN_ELEMENTS = ".ilfs-badge, .ilfs-summary, .ilfs-hint";
  const ASIN_IN_PATH = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?#]|$)/i;

  function scriptTexts(doc) {
    return Array.from(doc.querySelectorAll("script:not([src])"), (s) => s.textContent || "");
  }

  function asinFromPath(pathname) {
    const m = ASIN_IN_PATH.exec(String(pathname || ""));
    return m ? m[1].toUpperCase() : null;
  }

  /** The ASIN Amazon currently shows (updated by Amazon's own AJAX on selection changes). */
  function currentAsin(doc, pathname) {
    const input = doc.getElementById("ASIN");
    const value = input && (input.value || input.getAttribute("value"));
    if (value && /^[A-Z0-9]{10}$/.test(value)) return value;
    return asinFromPath(pathname);
  }

  function pageMarkerElement(doc) {
    return doc.querySelector('[data-csa-c-content-id="' + lib("marker").MARKER_ID + '"]');
  }

  /**
   * Where Amazon will deliver: { target: true|false|null, label, markerDestination }.
   * The delivery message's destination attribute wins when present; otherwise the
   * "Deliver to" header. null means "can't tell".
   */
  function readLocation(doc) {
    const { isTargetDestination } = lib("config");
    const glow = doc.getElementById("glow-ingress-line2");
    const label = glow ? glow.textContent.replace(/\s+/g, " ").trim() : "";
    const markerEl = pageMarkerElement(doc);
    const markerDestination = markerEl ? (markerEl.getAttribute("data-csa-c-delivery-destination") || "").trim() : "";
    let target = null;
    if (markerDestination) target = isTargetDestination(markerDestination);
    else if (label) target = isTargetDestination(label);
    return { target, label, markerDestination };
  }

  /** The page's own delivery message, with the ASIN it belongs to (or null). */
  function readPageDelivery(doc) {
    const el = pageMarkerElement(doc);
    if (!el) return null;
    const { classifyAttributes } = lib("marker");
    const attrs = {};
    for (const attr of Array.from(el.attributes)) attrs[attr.name.toLowerCase()] = attr.value.trim();
    const owner = el.closest('[data-csa-c-asin]:not([data-csa-c-asin=""])');
    return { asin: owner ? owner.getAttribute("data-csa-c-asin") : null, result: classifyAttributes(attrs) };
  }

  /** True for elements the extension injected (not Amazon elements we merely tagged). */
  function isOwn(node) {
    return !!(node && node.closest && node.closest(OWN_ELEMENTS));
  }

  function indexFromIds(el, dim) {
    const re = new RegExp("^" + dim.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "_(\\d+)$");
    const candidates = [el, ...Array.from(el.querySelectorAll("[id]"))];
    for (const node of candidates) {
      const m = re.exec(node.id || "");
      if (m) return Number(m[1]);
    }
    return null;
  }

  function textValue(el) {
    const img = el.querySelector("img[alt]");
    if (img && img.getAttribute("alt").trim()) return img.getAttribute("alt").trim();
    const text = el.querySelector(".swatch-title-text-display, .swatch-title-text, .a-button-text");
    return text ? text.textContent.replace(/\s+/g, " ").trim() : "";
  }

  /** Maps a picker element to its dimension value using index attributes, then ids, then text. */
  function optionValue(el, dim, model) {
    const values = model.values[dim] || [];
    if (el.tagName === "OPTION") {
      // Classic dropdown option values look like "3,B0XXXXXXXX": index first.
      const m = /^(\d+),/.exec(el.value || "");
      if (m && values[Number(m[1])] != null) return values[Number(m[1])];
      const label = el.textContent.replace(/\s+/g, " ").trim();
      return values.includes(label) ? label : null;
    }
    const idxAttr = el.getAttribute("data-idxintoggleswatchlist");
    if (idxAttr != null && /^\d+$/.test(idxAttr) && values[Number(idxAttr)] != null) return values[Number(idxAttr)];
    const idx = indexFromIds(el, dim);
    if (idx != null && values[idx] != null) return values[idx];
    const asin = el.getAttribute("data-asin") || el.getAttribute("data-defaultasin") || el.getAttribute("data-csa-c-item-id");
    const dimIndex = model.dimensions.indexOf(dim);
    if (asin && model.variants[asin]) return model.variants[asin][dimIndex];
    const text = textValue(el);
    return values.includes(text) ? text : null;
  }

  function isSelectedSwatch(el) {
    if (el.classList.contains("swatchSelect")) return true;
    if (el.querySelector(".a-button-selected, .swatchSelect")) return true;
    return !!el.querySelector('input[aria-checked="true"]');
  }

  const OPTION_SELECTOR = "li[data-asin], li[data-csa-c-item-id], li[data-defaultasin], li[data-dp-url], li[data-idxintoggleswatchlist], li.inline-twister-swatch";

  function swatchItems(container) {
    return Array.from(container.querySelectorAll(OPTION_SELECTOR)).filter((li) => !li.closest(".a-pagination") && !isOwn(li));
  }

  function makeRow(dim, el, kind, items, model) {
    const options = [];
    for (const item of items) {
      const value = optionValue(item, dim, model);
      if (value == null) continue;
      options.push({ el: item, value, selected: kind === "select" ? item.selected : isSelectedSwatch(item) });
    }
    return options.length ? { dim, el, kind, options } : null;
  }

  /**
   * Finds the variant picker. Returns { root, rows: [{ dim, el, kind, options: [{ el, value, selected }] }] }
   * with rows in display order. Supports the inline "twister-plus" layout and the classic
   * #twister layout (swatch lists and native dropdowns).
   */
  function findPicker(doc, model) {
    const rows = [];
    const seen = new Set();

    for (const rowEl of Array.from(doc.querySelectorAll('[id^="inline-twister-row-"]'))) {
      const dim = rowEl.id.slice("inline-twister-row-".length);
      if (!model.dimensions.includes(dim) || seen.has(dim)) continue;
      const row = makeRow(dim, rowEl, "swatch", swatchItems(rowEl), model);
      if (row) {
        rows.push(row);
        seen.add(dim);
      }
    }

    for (const dim of model.dimensions) {
      if (seen.has(dim)) continue;
      const container = doc.getElementById("variation_" + dim);
      const select = doc.getElementById("native_dropdown_selected_" + dim);
      let row = null;
      if (container) row = makeRow(dim, container, "swatch", swatchItems(container), model);
      if (!row && select && select.tagName === "SELECT") {
        const items = Array.from(select.options).filter((o) => /^\d+,/.test(o.value || ""));
        row = makeRow(dim, select, "select", items, model);
      }
      if (row) {
        rows.push(row);
        seen.add(dim);
      }
    }

    const root =
      doc.getElementById("twister-plus-desktop-twister-container") ||
      doc.getElementById("twister-plus-inline-twister-card") ||
      doc.getElementById("twister") ||
      (rows[0] ? rows[0].el : null);
    return { root, rows };
  }

  /**
   * Current selection per dimension: the picker's selected option, then the values of
   * the ASIN Amazon is showing, then the selection embedded in the page script.
   */
  function readSelection(picker, model, asin) {
    const selection = {};
    const fromAsin = asin && model.variants[asin] ? model.variants[asin] : null;
    model.dimensions.forEach((dim, i) => {
      const row = picker.rows.find((r) => r.dim === dim);
      const picked = row ? row.options.find((o) => o.selected) : null;
      // (The value label above a row is deliberately ignored: Amazon rewrites it on hover.)
      let value = picked ? picked.value : null;
      if (value == null && fromAsin) value = fromAsin[i];
      if (value == null) value = model.selected[dim];
      selection[dim] = value == null ? null : value;
    });
    return selection;
  }

  return { scriptTexts, asinFromPath, currentAsin, readLocation, readPageDelivery, findPicker, readSelection, isOwn, optionValue };
});
