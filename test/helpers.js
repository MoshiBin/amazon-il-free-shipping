"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Saved amazon.com pages (not committed). See test/fixtures/README.md.
const DEFAULT_FIXTURES = path.join(__dirname, "fixtures");

const FIXTURES = process.env.ILFS_FIXTURES || DEFAULT_FIXTURES;

function fixturePath(name) {
  return path.join(FIXTURES, name);
}

function hasFixture(name) {
  try {
    return fs.statSync(fixturePath(name)).isFile();
  } catch {
    return false;
  }
}

function readFixture(name) {
  return fs.readFileSync(fixturePath(name), "utf8");
}

/** `skip` option for node:test: false when present, otherwise a reason string. */
function skipUnless(...names) {
  const missing = names.filter((n) => !hasFixture(n));
  return missing.length ? `fixture(s) not found in ${FIXTURES}: ${missing.join(", ")} (set ILFS_FIXTURES)` : false;
}

/** Text content of every <script> element, like document.scripts would give. */
function scriptTexts(html) {
  const out = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
}

module.exports = { FIXTURES, fixturePath, hasFixture, readFixture, skipUnless, scriptTexts };
