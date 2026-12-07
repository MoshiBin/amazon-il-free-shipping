"use strict";

/*
 * Decides what each option in the variant picker should show, and the summary counts.
 * Pure functions over the parsed variant model and per-ASIN lookup statuses.
 *
 * Per-variant status: "pending" | "free" | "paid" | "unshippable" | "unknown".
 *
 * Option indicator for value V of dimension D (see README "What the marks mean"):
 *  - When the other dimensions are all selected and the combination (V + current
 *    selection) exists, the option shows that variant's status, except that a variant
 *    that is not free (or failed) is shown as "partial" when V ships free in at least
 *    one other combination ("free in another size").
 *  - Otherwise (nothing selected yet, or that combination doesn't exist) the option
 *    aggregates every variant with value V: all free -> "free", some free -> "partial",
 *    still loading -> "pending", all unshippable -> "unshippable", any paid -> "paid".
 * Single-dimension products therefore simply show each variant's own status.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.ILFS = root.ILFS || {};
    root.ILFS.semantics = api;
  }
})(globalThis, () => {
  const STATES = ["free", "partial", "paid", "unshippable", "unknown", "pending"];

  function comboKey(values) {
    return JSON.stringify(values);
  }

  /** Builds lookup indexes over a parsed model (see page-data.js). */
  function indexModel(model) {
    const byCombo = new Map();
    const byValue = {};
    for (const dim of model.dimensions) byValue[dim] = new Map();
    for (const [asin, vals] of Object.entries(model.variants)) {
      byCombo.set(comboKey(vals), asin);
      model.dimensions.forEach((dim, i) => {
        const list = byValue[dim].get(vals[i]);
        if (list) list.push(asin);
        else byValue[dim].set(vals[i], [asin]);
      });
    }
    return { model, byCombo, byValue };
  }

  function statusOf(statuses, asin) {
    const s = statuses instanceof Map ? statuses.get(asin) : statuses[asin];
    return s || "pending";
  }

  /** The ASIN for `value` in `dim` combined with the current selection of the other dimensions. */
  function comboAsin(index, selection, dim, value) {
    const vals = index.model.dimensions.map((d) => (d === dim ? value : selection[d]));
    if (vals.some((v) => v == null)) return null;
    return index.byCombo.get(comboKey(vals)) || null;
  }

  function tally(asins, statuses) {
    const counts = { total: 0, free: 0, paid: 0, unshippable: 0, unknown: 0, pending: 0 };
    for (const asin of asins) {
      counts.total++;
      counts[statusOf(statuses, asin)]++;
    }
    return counts;
  }

  function aggregateState(counts) {
    if (counts.total === 0) return "unknown";
    if (counts.free === counts.total) return "free";
    if (counts.free > 0) return "partial";
    if (counts.pending > 0) return "pending";
    if (counts.unshippable === counts.total) return "unshippable";
    if (counts.paid > 0) return "paid";
    if (counts.unshippable > 0) return "unshippable";
    return "unknown";
  }

  /**
   * Indicator for one option. Returns
   *   { state, asin (exact combination or null), counts (all variants with this value), exact: boolean }
   */
  function optionState(index, statuses, selection, dim, value) {
    const members = index.byValue[dim] ? index.byValue[dim].get(value) || [] : [];
    const counts = tally(members, statuses);
    const asin = comboAsin(index, selection, dim, value);
    if (!asin) return { state: aggregateState(counts), asin: null, counts, exact: false };

    const own = statusOf(statuses, asin);
    if (own === "free" || own === "pending") return { state: own, asin, counts, exact: true };
    if (counts.free > 0) return { state: "partial", asin, counts, exact: true };
    return { state: own, asin, counts, exact: true };
  }

  /**
   * Priority order for lookups: the current variant first, then the combinations shown
   * in the picker for the current selection (dimensions in display order), then the rest,
   * closest to the current selection first.
   */
  function lookupOrder(index, selection, dimOrder) {
    const { model } = index;
    const order = [];
    const seen = new Set();
    const add = (asin) => {
      if (asin && !seen.has(asin)) {
        seen.add(asin);
        order.push(asin);
      }
    };
    add(index.byCombo.get(comboKey(model.dimensions.map((d) => selection[d]))));
    const dims = (dimOrder && dimOrder.length ? dimOrder : model.dimensions).filter((d) => model.dimensions.includes(d));
    for (const dim of dims) {
      for (const value of model.values[dim] || []) add(comboAsin(index, selection, dim, value));
    }
    const rest = Object.keys(model.variants).filter((a) => !seen.has(a));
    const distance = (asin) =>
      model.dimensions.reduce((n, d, i) => n + (model.variants[asin][i] === selection[d] ? 0 : 1), 0);
    rest.sort((a, b) => distance(a) - distance(b));
    rest.forEach(add);
    return order;
  }

  /**
   * Summary numbers:
   *   overall: tally over every variant
   *   perDimension: [{ dim, label, free, total }] where `free` counts options whose
   *     indicator is "free" (i.e. free with the current selection of the other dimensions)
   */
  function summarize(index, statuses, selection, dimOrder) {
    const { model } = index;
    const overall = tally(Object.keys(model.variants), statuses);
    const dims = (dimOrder && dimOrder.length ? dimOrder : model.dimensions).filter((d) => model.dimensions.includes(d));
    const perDimension = dims.map((dim) => {
      const vals = (model.values[dim] || []).filter((v) => index.byValue[dim].has(v));
      let free = 0;
      for (const value of vals) if (optionState(index, statuses, selection, dim, value).state === "free") free++;
      return { dim, label: model.labels[dim] || dim, free, total: vals.length };
    });
    return { overall, perDimension };
  }

  return { STATES, indexModel, optionState, comboAsin, aggregateState, tally, lookupOrder, summarize };
});
