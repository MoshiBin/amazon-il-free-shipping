"use strict";

/*
 * Orchestrates the content script: detects the product and delivery location, runs the
 * lookups, and keeps the indicators in sync while Amazon rewrites the page.
 */
(function () {
  const ILFS = globalThis.ILFS;
  if (!ILFS || ILFS.started) return;
  ILFS.started = true;

  const { config, pageData, semantics, dom, lookup, ui } = ILFS;

  ui.setTranslator((key, subs) => browser.i18n.getMessage(key, subs), browser.i18n.getMessage("@@bidi_dir"));

  let session = null;
  let checkedHref = null;
  let refreshTimer = null;
  let firstSession = true;

  function scheduleRefresh(delay) {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      try {
        refresh();
      } catch (err) {
        console.warn("[ilfs] refresh failed", err);
      }
    }, delay == null ? 150 : delay);
  }

  function loadModel() {
    const text = pageData.findVariationScript(dom.scriptTexts(document));
    const model = text ? pageData.parseVariationData(text) : null;
    return model && Object.keys(model.variants).length >= 2 ? model : null;
  }

  function endSession() {
    if (session && session.queue) session.queue.stop();
    session = null;
    ui.clear(document);
  }

  function sameProduct(a, b) {
    if (a.parentAsin && b.parentAsin) return a.parentAsin === b.parentAsin;
    const ka = Object.keys(a.variants).sort().join();
    return ka === Object.keys(b.variants).sort().join();
  }

  function newSession(model) {
    const s = {
      model,
      index: semantics.indexModel(model),
      statuses: new Map(),
      results: new Map(),
      queue: null,
      phase: "idle",
      orderKey: null,
      lastAsin: null,
    };
    for (const asin of Object.keys(model.variants)) {
      const cached = lookup.cacheGet(asin);
      if (cached) record(s, asin, cached);
    }
    // The page already shows the landing variant's delivery message: use it for free.
    if (firstSession) {
      const own = dom.readPageDelivery(document);
      if (
        own &&
        own.asin === model.currentAsin &&
        model.variants[own.asin] &&
        own.result.status !== "unknown" &&
        config.isTargetDestination(own.result.destination)
      ) {
        record(s, own.asin, own.result);
        lookup.cachePut(own.asin, own.result);
      }
    }
    firstSession = false;
    return s;
  }

  function record(s, asin, result) {
    s.results.set(asin, result);
    s.statuses.set(asin, ["free", "paid", "unshippable"].includes(result.status) ? result.status : "unknown");
  }

  function startQueue(s) {
    if (s.queue) return;
    s.queue = lookup.createQueue({
      origin: location.origin,
      path: s.model.urlPath,
      parentAsin: s.model.parentAsin,
      settings: ILFS.lookupSettings, // undefined in the extension; tests speed up timing
      onResult(asin, result) {
        if (session !== s) return;
        if (result.destination && !config.isTargetDestination(result.destination)) {
          // Delivery location changed under us (e.g. in another tab): stop and say so.
          s.phase = "wrong-destination";
          s.queue.stop();
          record(s, asin, { status: "unknown", reason: "destination" });
        } else {
          record(s, asin, result);
          lookup.cachePut(asin, result);
        }
        scheduleRefresh(60);
      },
      onState(state) {
        if (session !== s || s.phase === "wrong-destination") return;
        s.phase = state.phase;
        scheduleRefresh(60);
      },
    });
  }

  function refresh() {
    if (!config.isProductPath(location.pathname)) {
      endSession();
      return;
    }

    const asin = dom.currentAsin(document, location.pathname);
    const hrefChanged = location.href !== checkedHref;
    const unknownAsin = session && asin && !session.model.variants[asin] && asin !== session.lastAsin;
    if (!session || hrefChanged || unknownAsin) {
      checkedHref = location.href;
      const model = loadModel();
      if (!model) {
        endSession();
        return;
      }
      if (!session || !sameProduct(session.model, model)) {
        endSession();
        session = newSession(model);
      }
    }
    const s = session;
    s.lastAsin = asin;

    const picker = dom.findPicker(document, s.model);
    if (!picker.root) return;

    const location_ = dom.readLocation(document);
    if (location_.target !== true) {
      if (s.queue) s.queue.stop();
      s.queue = null;
      s.orderKey = null;
      ui.clear(document, { keepHint: true });
      // Only when we positively know it's another country; "can't tell" stays silent.
      if (location_.target === false) ui.renderHint(document, picker.root, safeLocalStorage());
      return;
    }

    ui.removeHint(document);
    const selection = dom.readSelection(picker, s.model, asin);
    const dimOrder = picker.rows.map((r) => r.dim);

    for (const row of picker.rows) {
      for (const option of row.options) {
        const info = semantics.optionState(s.index, s.statuses, selection, row.dim, option.value);
        ui.renderOption(option, info, info.asin ? s.results.get(info.asin) : null);
      }
    }
    const summary = semantics.summarize(s.index, s.statuses, selection, dimOrder);
    ui.renderSummary(document, picker.root, Object.assign({ phase: s.phase }, summary));

    if (s.phase === "wrong-destination") return;
    startQueue(s);
    const order = semantics.lookupOrder(s.index, selection, dimOrder).filter((a) => !s.statuses.has(a));
    const orderKey = order.join();
    if (orderKey !== s.orderKey) {
      s.orderKey = orderKey;
      s.queue.setOrder(order);
    }
  }

  function safeLocalStorage() {
    try {
      return globalThis.localStorage;
    } catch {
      return null;
    }
  }

  function isOwnNode(node) {
    if (!node) return false;
    const elem = node.nodeType === 1 ? node : node.parentElement;
    return !!(elem && elem.closest && elem.closest(".ilfs-summary, .ilfs-badge, .ilfs-hint"));
  }

  function classDiffIsOwn(record) {
    const split = (value) => new Set(String(value || "").split(/\s+/).filter(Boolean));
    const before = split(record.oldValue);
    const after = split(record.target.getAttribute("class"));
    const changed = [...before].filter((c) => !after.has(c)).concat([...after].filter((c) => !before.has(c)));
    return changed.every((c) => c.startsWith("ilfs-"));
  }

  function isOwnMutation(record) {
    if (record.type === "attributes") {
      if (isOwnNode(record.target)) return true;
      // Our own marker classes being added to Amazon's swatch buttons.
      return record.attributeName === "class" && classDiffIsOwn(record);
    }
    if (isOwnNode(record.target)) return true;
    const changed = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
    return changed.length > 0 && changed.every((n) => n.nodeType === 1 && /(^|\s)ilfs-/.test(n.getAttribute("class") || ""));
  }

  const observer = new MutationObserver((records) => {
    if (records.some((r) => !isOwnMutation(r))) scheduleRefresh();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ["class", "aria-checked", "value", "data-asin"],
  });
  globalThis.addEventListener("popstate", () => scheduleRefresh(0));
  globalThis.addEventListener("pageshow", () => scheduleRefresh(0));

  scheduleRefresh(0);
})();
