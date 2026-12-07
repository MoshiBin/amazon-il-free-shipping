"use strict";

/*
 * Reads Amazon's primary delivery message ("PDM") element:
 *   <span data-csa-c-content-id="DEXUnifiedCXPDM" data-csa-c-delivery-price="FREE"
 *         data-csa-c-delivery-destination="Israel" data-csa-c-delivery-condition="..." ...>
 * It appears unescaped in product-page HTML and with \"-escaped quotes inside the
 * JSON chunks of /gp/twister/ajaxv2 responses. Pure string processing, testable in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.ILFS = root.ILFS || {};
    root.ILFS.marker = api;
  }
})(globalThis, () => {
  const MARKER_ID = "DEXUnifiedCXPDM";
  // Shown instead of a delivery message when the item can't ship to the chosen location.
  // English only: Amazon exposes no attribute for this case, so in the Hebrew UI such
  // items end up as "unknown" rather than risk a false match.
  const UNSHIPPABLE_RE = /cannot be shipped to your selected delivery location/i;
  // Bot check served instead of the expected response.
  const BLOCKED_RE = /\/errors\/validateCaptcha|api-services-support@amazon\.com/i;
  // Bytes of tail kept by the streaming scanner while no marker has been seen.
  const KEEP = 4096;

  const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

  function decodeEntities(text) {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
      if (name[0] === "#") {
        const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      const decoded = ENTITIES[name.toLowerCase()];
      return decoded === undefined ? whole : decoded;
    });
  }

  /** Undo JSON string escaping in an HTML fragment taken from a JSON chunk. */
  function unescapeFragment(text) {
    return text.replace(/\\u([0-9a-f]{4})|\\(["/\\])|\\[nrt]/gi, (whole, hex, ch) => {
      if (hex) return String.fromCharCode(parseInt(hex, 16));
      if (ch) return ch;
      return " ";
    });
  }

  /**
   * Locates the opening tag of the marker element.
   * Returns { state: "none" } | { state: "partial", start } | { state: "complete", start, end, tag }.
   */
  function findMarkerTag(text, from) {
    const idx = text.indexOf(MARKER_ID, from || 0);
    if (idx < 0) return { state: "none" };
    const start = text.lastIndexOf("<", idx);
    if (start < 0) return { state: "none" };
    const end = text.indexOf(">", idx);
    if (end < 0) return { state: "partial", start };
    return { state: "complete", start, end, tag: text.slice(start, end + 1) };
  }

  function parseAttributes(tag) {
    const clean = unescapeFragment(tag);
    const attrs = {};
    const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
    let m;
    while ((m = re.exec(clean))) attrs[m[1].toLowerCase()] = decodeEntities(m[2]).replace(/\s+/g, " ").trim(); // incl. no-break spaces
    return attrs;
  }

  /**
   * Turns marker attributes into a result:
   *   { status: "free" | "paid" | "unknown", price, condition, destination, deliveryTime }
   */
  function classifyAttributes(attrs) {
    const price = attrs["data-csa-c-delivery-price"] || "";
    const subType = attrs["data-csa-c-mir-sub-type"] || "";
    const result = {
      price,
      condition: attrs["data-csa-c-delivery-condition"] || "",
      destination: attrs["data-csa-c-delivery-destination"] || "",
      deliveryTime: attrs["data-csa-c-delivery-time"] || "",
    };
    if (/^free$/i.test(price) || /(^|_)FREE$/i.test(subType)) result.status = "free";
    else if (/\d/.test(price)) result.status = "paid";
    else result.status = "unknown";
    return result;
  }

  function resultFromTag(tag) {
    return classifyAttributes(parseAttributes(tag));
  }

  /** Parses a complete document (page HTML or full ajaxv2 body). */
  function parseDeliveryText(text) {
    const found = findMarkerTag(text);
    if (found.state === "complete") return resultFromTag(found.tag);
    if (BLOCKED_RE.test(text) && !text.includes("&&&")) return { status: "blocked" };
    if (UNSHIPPABLE_RE.test(text)) return { status: "unshippable" };
    return { status: "unknown", reason: "no-marker" };
  }

  /**
   * Incremental scanner for a streamed response. Call push() with each decoded chunk;
   * it returns a result as soon as the marker's opening tag is complete (the caller can
   * then cancel the download), otherwise null. Call finish() at end of stream.
   * Memory stays bounded: only a short tail is kept while nothing relevant has been seen.
   */
  class MarkerScanner {
    constructor() {
      this.buffer = "";
      this.result = null;
      this.unshippable = false;
      this.blocked = false;
      this.sawChunkSeparator = false;
      this.bytesSeen = 0;
    }

    push(chunk) {
      if (this.result) return this.result;
      this.bytesSeen += chunk.length;
      this.buffer += chunk;
      if (!this.unshippable && UNSHIPPABLE_RE.test(this.buffer)) this.unshippable = true;
      if (!this.sawChunkSeparator && this.buffer.includes("&&&")) this.sawChunkSeparator = true;
      if (!this.blocked && BLOCKED_RE.test(this.buffer)) this.blocked = true;

      const found = findMarkerTag(this.buffer);
      if (found.state === "complete") {
        this.result = resultFromTag(found.tag);
        this.buffer = "";
        return this.result;
      }
      if (found.state === "partial") {
        if (found.start > 0) this.buffer = this.buffer.slice(found.start);
      } else if (this.buffer.length > KEEP * 2) {
        this.buffer = this.buffer.slice(-KEEP);
      }
      return null;
    }

    finish() {
      if (this.result) return this.result;
      if (this.blocked && !this.sawChunkSeparator) return { status: "blocked" };
      if (this.unshippable) return { status: "unshippable" };
      return { status: "unknown", reason: "no-marker" };
    }
  }

  return {
    MARKER_ID,
    findMarkerTag,
    parseAttributes,
    classifyAttributes,
    parseDeliveryText,
    unescapeFragment,
    decodeEntities,
    MarkerScanner,
  };
});
