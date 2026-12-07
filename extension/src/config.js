"use strict";

/*
 * Shared settings. The destination check lives here and only here, so supporting
 * another country later means adding a destination entry, not hunting for strings.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.ILFS = root.ILFS || {};
    root.ILFS.config = api;
  }
})(globalThis, () => {
  const DESTINATION = Object.freeze({
    id: "IL",
    // How Amazon names the country in the "Deliver to" widget and in the
    // data-csa-c-delivery-destination attribute (English and Hebrew UI).
    names: Object.freeze(["israel", "ישראל"]),
  });

  const LOOKUP = Object.freeze({
    defaultPath: "/gp/twister/ajaxv2",
    concurrency: 2,
    // Minimum gap between two request starts, plus random jitter.
    spacingMs: 400,
    jitterMs: 250,
    timeoutMs: 25000,
    // Backoff after HTTP 429/503, a redirect or a captcha page.
    backoffBaseMs: 5000,
    backoffMaxMs: 60000,
    maxBackoffs: 4,
    // Session cache (per tab) for definitive answers.
    cacheTtlMs: 30 * 60 * 1000,
    cachePrefix: "ilfs:v1:",
  });

  function normalize(text) {
    return String(text == null ? "" : text)
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  /** True when `text` (a location label or attribute value) names the target country. */
  function isTargetDestination(text) {
    const value = normalize(text);
    if (!value) return false;
    return DESTINATION.names.some((name) => value === name || value.split(/[\s,]+/).includes(name));
  }

  const PRODUCT_PATH = /\/(?:dp|gp\/product|gp\/aw\/d)\/[A-Z0-9]{10}(?:[/?#]|$)/i;

  function isProductPath(pathname) {
    return PRODUCT_PATH.test(String(pathname || ""));
  }

  return { DESTINATION, LOOKUP, normalize, isTargetDestination, isProductPath };
});
