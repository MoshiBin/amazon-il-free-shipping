# Israel Free Shipping Checker for Amazon.com (Firefox)

amazon.com ships many items to Israel for free on eligible orders over $49 (shown in ILS when your
currency is ILS), but on products with variants (color, size, style…) eligibility differs **per
variant**, and Amazon only tells you about the one currently selected. This Firefox extension checks
every variant for you and marks each option in the variant picker.

> Unofficial. Not affiliated with, endorsed by or sponsored by Amazon. Free-shipping eligibility shown
> here is an estimate based on Amazon's own delivery message for each variant. **Always confirm at
> checkout.**

## What it does

On amazon.com product pages that have variants, when Amazon's **Deliver to** is set to **Israel**:

- every option in the variant picker gets a small mark in its corner,
- a compact summary appears above the picker (e.g. "8 of 13 Color options ship free to Israel"),
  with a **?** button that explains the marks,
- the marks update when you change the selection, and while the remaining variants are being checked.

### What the marks mean

| Mark | Meaning |
|---|---|
| ![free](docs/mark-free.svg) green check | Ships free to Israel |
| ![partial](docs/mark-partial.svg) half green | Not free with your current selection, but free in some other combination (e.g. another size) |
| ![paid](docs/mark-paid.svg) grey dash | Paid shipping to Israel |
| ![unshippable](docs/mark-unshippable.svg) red cross | Can't be shipped to Israel |
| ![unknown](docs/mark-unknown.svg) question mark | Couldn't check (lookup failed) |
| ![pending](docs/mark-pending.svg) spinner | Still checking |

Hover an option for details (e.g. "Ships free to Israel — on eligible orders over ILS 161.83" or
"Paid shipping to Israel (ILS 62.06)").

**Products with several dimensions (e.g. color × size).** An option's mark describes *that option
combined with what you currently have selected in the other dimensions*. With size "Large" selected,
the "Black" swatch shows whether **Black / Large** ships free. If Black / Large isn't free but Black
ships free in some other size, Black gets the half mark. If that exact combination doesn't exist (or
nothing is selected yet), the mark summarizes all variants with that option: all free → check, some
free → half, none free → dash.

The summary headline counts options for single-dimension products ("5 of 12 Color options…"). For
multi-dimension products it counts all variants ("10 of 26 variants…") and adds a line with, per
dimension, how many options are free with your current selection.

If Deliver to isn't Israel, the extension shows only one small, dismissible hint and makes no requests.

## Install

1. **[addons.mozilla.org](https://addons.mozilla.org/firefox/addon/israel-free-shipping-checker-f/)** — the
   recommended option for regular Firefox (pending Mozilla's review; the link works once it's approved).
2. **Firefox / Zen / other Firefox forks: `.xpi` from [GitHub Releases](../../releases/latest).** Download the `.xpi` and open it
   in the browser (or drag it onto `about:addons`). Release builds that aren't signed by Mozilla require
   setting `xpinstall.signatures.required` to `false` in `about:config`. That works in **Zen, Firefox
   Developer Edition, Nightly and ESR**, but **not in regular Firefox release**, which always enforces
   signatures; regular Firefox users should use AMO or a temporary load.
3. **Temporary load (any Firefox):** open `about:debugging#/runtime/this-firefox` → **Load Temporary
   Add-on…** → pick `manifest.json` from the `extension/` folder (or a built `.zip`). It is removed when
   the browser restarts.

Requires Firefox 140 or later.

## Requirements

Set Amazon's **Deliver to** (top-left of amazon.com) to **Israel**. The marks appear only on
`www.amazon.com` product pages (`/dp/…`, `/gp/product/…`) that have variants.

## Privacy

- No data collection, analytics, tracking or remote code.
- The only network requests go to `www.amazon.com` itself — the same "variant details" requests
  Amazon's page makes when you click a swatch — using your existing Amazon session.
- Requests are polite: at most 2 at a time with spacing between them, the visible options first, each
  download is cut off as soon as the delivery message has been read, results are cached for 30 minutes
  in the tab's session storage, and checking pauses (then stops) if Amazon rate-limits or asks for a
  captcha.

## Development

Plain JavaScript, no build step, no runtime dependencies.

```
npm install        # dev tools: web-ext, linkedom (tests only)
npm test           # node --test: parsers, semantics, DOM, lookup queue, end-to-end
npm run lint       # web-ext lint (expects 0 errors, 0 warnings)
npm run build      # zip in web-ext-artifacts/
npm start          # web-ext run: launches a temporary Firefox profile with the extension
npm run icons      # regenerate extension/icons from scripts/icon-shapes.js
npm run locales    # regenerate extension/_locales from scripts/messages-source.js
```

Tests that need saved amazon.com pages read them from the directory in `ILFS_FIXTURES`
(default: `test/fixtures/`, git-ignored) and are skipped if the files aren't there. To capture them, save these
pages from amazon.com with Deliver to set to Israel: `dp-color-only.html`, `dp-color-and-size.html`,
`dp-many-colors.html`, `dp-no-variants.html`, plus the raw `/gp/twister/ajaxv2` responses
`ajaxv2-free.txt` and `ajaxv2-paid.txt` (see the tests for the ASINs used).

Layout of `extension/src/` (loaded in this order as content scripts):

| file | role |
|---|---|
| `config.js` | destination (Israel) and request tuning — the only place the country is defined |
| `page-data.js` | extracts variant data from Amazon's inline twister script |
| `marker.js` | parses the primary delivery message (`DEXUnifiedCXPDM`), incl. a streaming scanner |
| `semantics.js` | decides each option's mark and the summary counts |
| `dom.js` | finds the picker rows/options, selection, delivery location |
| `lookup.js` | request queue: concurrency, spacing, backoff, cache, streamed early cancel |
| `ui.js` | badges, summary, legend, hint (DOM built with `createElement` only) |
| `main.js` | wiring, MutationObserver, navigation handling |

### Releasing

GitHub Actions does the work (`.github/workflows/`); the repo needs the secrets `AMO_JWT_ISSUER` and
`AMO_JWT_SECRET` (API credentials from <https://addons.mozilla.org/developers/addon/api/key/>).

| workflow | trigger | what it does |
|---|---|---|
| Build & Lint | push / PR to `main` | tests, `web-ext lint --warnings-as-errors`, build zip artifact |
| Tag & Release | manual, takes `version` + notes | bumps the version, tags, creates the GitHub release, then runs Publish to AMO |
| Publish to AMO | release published / manual / called | builds that tag and submits it to AMO (listed) for review; the job summary prints the AMO version ID |
| Attach signed XPI | manual, takes tag + AMO version ID | after Mozilla approves, downloads the signed `.xpi` and attaches it to the release |
| Sign (unlisted) | manual | gets an instantly signed `.xpi` (no review) as a workflow artifact, for personal installs |

Typical release: run **Tag & Release** (`gh workflow run tag-release.yml -f version=1.2.3`), wait for
Mozilla's review, then run the `attach-xpi` command from the Publish job's summary.

## License

MIT © MoshiBin
