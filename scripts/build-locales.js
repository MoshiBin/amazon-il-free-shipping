"use strict";
// Generates extension/_locales/{en,he}/messages.json from scripts/messages-source.js.
const fs = require("node:fs");
const path = require("node:path");
const source = require("./messages-source");

for (const locale of ["en", "he"]) {
  const out = {};
  for (const [key, entry] of Object.entries(source)) {
    let message = entry[locale];
    if (typeof message !== "string") throw new Error(`missing ${locale} text for ${key}`);
    const item = { message: "", description: entry.description };
    if (entry.names.length) {
      item.placeholders = {};
      entry.names.forEach((name, i) => {
        item.placeholders[name] = { content: "$" + (i + 1) };
        message = message.split("$" + (i + 1)).join("$" + name.toUpperCase() + "$");
      });
    }
    item.message = message;
    out[key] = item;
  }
  const file = path.join(__dirname, "..", "extension", "_locales", locale, "messages.json");
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
  console.log("wrote", path.relative(process.cwd(), file));
}
