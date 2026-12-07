"use strict";

/*
 * Everything the extension draws: per-option badges, the summary box with its legend,
 * and the "set Deliver to Israel" hint. DOM is built with createElement/textContent only.
 * All classes are prefixed "ilfs-". Strings come from a translator set via setTranslator().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.ILFS = root.ILFS || {};
    root.ILFS.ui = api;
  }
})(globalThis, () => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const LEGEND_STATES = ["free", "partial", "paid", "unshippable", "unknown", "pending"];

  let translate = (key) => key;
  let direction = "ltr";

  function setTranslator(fn, dir) {
    translate = fn;
    direction = dir === "rtl" ? "rtl" : "ltr";
  }

  function t(key, subs) {
    const text = translate(key, subs == null ? undefined : subs.map(String));
    return text || key;
  }

  /* ---------- icons ---------- */

  // Each state is a list of [tag, attributes]; drawn in a 16x16 box.
  const ICONS = {
    free: [
      ["circle", { cx: 8, cy: 8, r: 7, class: "ilfs-i-fill-free" }],
      ["path", { d: "M4.6 8.3 7 10.6 11.4 5.7", class: "ilfs-i-stroke-light" }],
    ],
    partial: [
      ["circle", { cx: 8, cy: 8, r: 6.4, class: "ilfs-i-ring-free" }],
      ["path", { d: "M8 1.6a6.4 6.4 0 0 1 0 12.8z", class: "ilfs-i-fill-free" }],
    ],
    paid: [
      ["circle", { cx: 8, cy: 8, r: 6.4, class: "ilfs-i-ring-muted" }],
      ["path", { d: "M5 8h6", class: "ilfs-i-stroke-muted" }],
    ],
    unshippable: [
      ["circle", { cx: 8, cy: 8, r: 7, class: "ilfs-i-fill-bad" }],
      ["path", { d: "M5.6 5.6l4.8 4.8m0-4.8-4.8 4.8", class: "ilfs-i-stroke-light" }],
    ],
    unknown: [
      ["circle", { cx: 8, cy: 8, r: 6.4, class: "ilfs-i-ring-faint" }],
      ["path", { d: "M6.3 6.4a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.7-.9 1.3", class: "ilfs-i-stroke-muted ilfs-i-thin" }],
      ["circle", { cx: 8, cy: 11.4, r: 0.9, class: "ilfs-i-dot-muted" }],
    ],
    pending: [
      ["circle", { cx: 8, cy: 8, r: 6.4, class: "ilfs-i-ring-faint" }],
      ["path", { d: "M8 1.6a6.4 6.4 0 0 1 6.4 6.4", class: "ilfs-i-arc" }],
    ],
  };

  function icon(doc, state) {
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "ilfs-icon ilfs-icon--" + state);
    for (const [tag, attrs] of ICONS[state] || ICONS.unknown) {
      const node = doc.createElementNS(SVG_NS, tag);
      for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
      svg.appendChild(node);
    }
    return svg;
  }

  function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /* ---------- option badges ---------- */

  /** Tooltip text for an option's indicator. */
  function describe(info, result) {
    const { state, counts, exact } = info;
    if (state === "free") {
      const condition = exact && result && result.condition;
      return condition ? t("tipFreeWithCondition", [condition]) : t("stateFree");
    }
    if (state === "partial") {
      return exact
        ? t("tipPartialExact", [counts.free, counts.total])
        : t("tipPartialAggregate", [counts.free, counts.total]);
    }
    if (state === "paid") {
      const price = exact && result && result.price;
      return price ? t("tipPaidWithPrice", [price]) : t("statePaid");
    }
    if (state === "unshippable") return t("stateUnshippable");
    if (state === "pending") return t("statePending");
    return t("stateUnknown");
  }

  /**
   * Where the badge goes. Image swatches: inside the visible button frame (top-end corner).
   * Text swatches: on the list item, overlapping the button's corner, because the button
   * clips its overflow and its label would otherwise sit under the badge.
   */
  function badgeHost(optionEl) {
    if (!optionEl.querySelector("img")) return optionEl;
    const buttons = Array.from(optionEl.querySelectorAll(".a-button"));
    return buttons.find((b) => !b.classList.contains("aok-hidden")) || optionEl;
  }

  /**
   * Shows `info.state` on one picker option. Idempotent: touches the DOM only when the
   * state or tooltip changed, so it is safe to call on every refresh.
   */
  function renderOption(option, info, result) {
    const tip = describe(info, result);
    if (option.el.tagName === "OPTION") return renderSelectOption(option.el, info.state, tip);

    const doc = option.el.ownerDocument;
    const host = badgeHost(option.el);
    let badge = null;
    for (const child of Array.from(host.children)) {
      if (child.classList.contains("ilfs-badge")) badge = child;
    }
    // Amazon may move things around; drop stray badges elsewhere in this option.
    for (const stray of Array.from(option.el.querySelectorAll(".ilfs-badge"))) {
      if (stray !== badge) stray.remove();
    }
    if (!host.classList.contains("ilfs-host")) host.classList.add("ilfs-host");
    if (!option.el.querySelector("img") && !host.classList.contains("ilfs-host--text")) host.classList.add("ilfs-host--text");

    if (!badge) {
      badge = el(doc, "span", "ilfs-badge");
      host.appendChild(badge);
    }
    if (badge.getAttribute("data-ilfs-state") !== info.state) {
      badge.setAttribute("data-ilfs-state", info.state);
      badge.className = "ilfs-badge ilfs-badge--" + info.state;
      badge.replaceChildren(icon(doc, info.state));
    }
    if (badge.getAttribute("data-ilfs-tip") !== tip) {
      badge.setAttribute("data-ilfs-tip", tip);
      // Native tooltip on the whole option, unless Amazon set its own title.
      const owned = option.el.hasAttribute("data-ilfs-title");
      if (owned || !option.el.hasAttribute("title")) {
        option.el.setAttribute("title", tip);
        option.el.setAttribute("data-ilfs-title", "");
      }
      // Screen readers: a hidden text node next to the (aria-hidden) icon.
      let sr = badge.querySelector(".ilfs-sr");
      if (!sr) {
        sr = el(doc, "span", "ilfs-sr");
        badge.appendChild(sr);
      }
      sr.textContent = tip;
    } else if (!badge.querySelector(".ilfs-sr")) {
      badge.appendChild(el(doc, "span", "ilfs-sr", tip));
    }
  }

  const SELECT_MARKS = { free: "✓", partial: "◐", paid: "–", unshippable: "✕", unknown: "?", pending: "…" };

  /** Native <select> options can only carry text: append a short mark. */
  function renderSelectOption(option, state, tip) {
    if (!option.hasAttribute("data-ilfs-orig")) option.setAttribute("data-ilfs-orig", option.textContent);
    const text = option.getAttribute("data-ilfs-orig").trim() + "  " + SELECT_MARKS[state];
    if (option.textContent !== text) option.textContent = text;
    if (option.title !== tip) option.title = tip;
  }

  /* ---------- summary ---------- */

  function legend(doc) {
    const box = el(doc, "div", "ilfs-legend");
    box.id = "ilfs-legend";
    box.hidden = true;
    const list = el(doc, "ul", "ilfs-legend-list");
    for (const state of LEGEND_STATES) {
      const item = el(doc, "li", "ilfs-legend-item");
      const mark = el(doc, "span", "ilfs-badge ilfs-badge--inline ilfs-badge--" + state);
      mark.appendChild(icon(doc, state));
      item.append(mark, el(doc, "span", null, t("legend_" + state)));
      list.appendChild(item);
    }
    box.append(list, el(doc, "p", "ilfs-legend-note", t("legendNote")));
    return box;
  }

  function createSummary(doc) {
    const box = el(doc, "div", "ilfs-summary");
    box.setAttribute("dir", direction);
    box.setAttribute("lang", t("@@ui_locale").replace("_", "-"));

    const head = el(doc, "div", "ilfs-summary-head");
    const mark = el(doc, "span", "ilfs-badge ilfs-badge--inline ilfs-summary-mark");
    const text = el(doc, "span", "ilfs-summary-text");
    const help = el(doc, "button", "ilfs-help", "?");
    help.type = "button";
    help.setAttribute("aria-expanded", "false");
    help.setAttribute("aria-controls", "ilfs-legend");
    help.setAttribute("aria-label", t("legendToggle"));
    help.title = t("legendToggle");
    head.append(mark, text, help);

    const sub = el(doc, "div", "ilfs-summary-sub");
    const status = el(doc, "div", "ilfs-summary-sub ilfs-summary-status");
    const lg = legend(doc);
    help.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      lg.hidden = !lg.hidden;
      help.setAttribute("aria-expanded", String(!lg.hidden));
    });
    box.append(head, sub, status, lg);
    return box;
  }

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  /**
   * Inserts or updates the summary box before `anchor`.
   * view: { overall, perDimension, phase, singleDimension }
   */
  function renderSummary(doc, anchor, view) {
    let box = doc.querySelector(".ilfs-summary");
    if (!box) box = createSummary(doc);
    if (anchor && anchor.parentNode && box.nextSibling !== anchor) anchor.parentNode.insertBefore(box, anchor);

    const { overall, perDimension, phase } = view;
    const main = perDimension.length === 1 ? perDimension[0] : null;
    const headline = main
      ? t("summaryDimension", [main.free, main.total, main.label])
      : t("summaryOverall", [overall.free, overall.total]);
    setText(box.querySelector(".ilfs-summary-text"), headline);

    const headState = overall.pending > 0 ? "pending" : overall.free > 0 ? "free" : overall.unknown === overall.total ? "unknown" : "paid";
    const mark = box.querySelector(".ilfs-summary-mark");
    if (mark.getAttribute("data-ilfs-state") !== headState) {
      mark.setAttribute("data-ilfs-state", headState);
      mark.className = "ilfs-badge ilfs-badge--inline ilfs-summary-mark ilfs-badge--" + headState;
      mark.replaceChildren(icon(doc, headState));
    }

    const selectionText =
      !main && perDimension.length > 1
        ? t("subSelection", [perDimension.map((d) => t("dimCount", [d.label, d.free, d.total])).join(" · ")])
        : "";
    const selectionLine = box.querySelector(".ilfs-summary-sub:not(.ilfs-summary-status)");
    setText(selectionLine, selectionText);
    selectionLine.hidden = !selectionText;

    const parts = [];
    if (overall.pending > 0) {
      parts.push(phase === "paused" ? t("statusPaused") : t("statusProgress", [overall.total - overall.pending, overall.total]));
    }
    if (phase === "gave-up") parts.push(t("statusGaveUp"));
    if (phase === "wrong-destination") parts.push(t("statusWrongDestination"));
    if (overall.unshippable > 0) parts.push(t("countUnshippable", [overall.unshippable]));
    if (overall.unknown > 0 && phase !== "gave-up") parts.push(t("countUnknown", [overall.unknown]));
    const statusLine = box.querySelector(".ilfs-summary-status");
    setText(statusLine, parts.join(" · "));
    statusLine.hidden = parts.length === 0;
    return box;
  }

  /* ---------- hint for other delivery locations ---------- */

  const HINT_DISMISS_KEY = "ilfs:hint-dismissed";

  function hintDismissed(storage) {
    try {
      return storage && storage.getItem(HINT_DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  }

  function renderHint(doc, anchor, storage) {
    if (hintDismissed(storage) || doc.querySelector(".ilfs-hint")) return;
    if (!anchor || !anchor.parentNode) return;
    const box = el(doc, "div", "ilfs-hint");
    box.setAttribute("dir", direction);
    const text = el(doc, "span", "ilfs-hint-text", t("hintNotTarget"));
    const close = el(doc, "button", "ilfs-hint-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", t("hintDismiss"));
    close.title = t("hintDismiss");
    close.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      try {
        if (storage) storage.setItem(HINT_DISMISS_KEY, "1");
      } catch {
        /* ignore */
      }
      box.remove();
    });
    box.append(text, close);
    anchor.parentNode.insertBefore(box, anchor);
  }

  /* ---------- cleanup ---------- */

  function removeHint(doc) {
    for (const node of Array.from(doc.querySelectorAll(".ilfs-hint"))) node.remove();
  }

  /** Removes everything the extension added (optionally keeping the location hint). */
  function clear(doc, options) {
    const selector = options && options.keepHint ? ".ilfs-badge, .ilfs-summary" : ".ilfs-badge, .ilfs-summary, .ilfs-hint";
    for (const node of Array.from(doc.querySelectorAll(selector))) node.remove();
    for (const node of Array.from(doc.querySelectorAll(".ilfs-host"))) node.classList.remove("ilfs-host", "ilfs-host--text");
    for (const node of Array.from(doc.querySelectorAll("[data-ilfs-title]"))) {
      node.removeAttribute("title");
      node.removeAttribute("data-ilfs-title");
    }
    for (const node of Array.from(doc.querySelectorAll("option[data-ilfs-orig]"))) {
      node.textContent = node.getAttribute("data-ilfs-orig");
      node.removeAttribute("data-ilfs-orig");
      node.removeAttribute("title");
    }
  }

  return { setTranslator, renderOption, renderSummary, renderHint, removeHint, clear, describe, icon };
});
