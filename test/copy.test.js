import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TEXT_EXT = new Set([
  ".js",
  ".md",
  ".mdc",
  ".json",
  ".txt",
]);
const SKIP_NAMES = new Set(["copy.test.js"]);
// SPEC and BUILD notes may describe the paid-tier rule by name. Lint shipped
// strings, templates, and tests that are not the implementation notes in SPEC.
const SKIP_REL = new Set(["SPEC.md"]);

const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const easyReaderRe = /Easy\s*Reader|EasyReader|Eazy\s+Reader/;
const tierRe = /\b(Plus|Pro|Premium)\b/;

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name.startsWith("eazyread-")) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else {
      const ext = path.extname(ent.name);
      if (TEXT_EXT.has(ext) || ent.name === "LICENSE") out.push(p);
    }
  }
  return out;
}

test("copy rules hold over CLI strings, templates, and package text", () => {
  const files = walk(pkgRoot);
  assert.ok(files.length > 0);
  const fails = [];
  for (const file of files) {
    const rel = path.relative(pkgRoot, file);
    if (SKIP_NAMES.has(path.basename(file)) || SKIP_REL.has(rel)) continue;
    const text = fs.readFileSync(file, "utf8");
    for (const [i, line] of text.split(/\r?\n/).entries()) {
      const loc = `${rel}:${i + 1}`;
      if (line.includes("\u2014") || line.includes("\u2013")) {
        fails.push(`${loc}: em or en dash`);
      }
      const easy = line.match(easyReaderRe);
      if (easy) fails.push(`${loc}: spelling: ${easy[0]}`);
      const tier = line.match(tierRe);
      if (tier) fails.push(`${loc}: paid-tier name: ${tier[0]}`);
      const email = line.match(emailRe);
      if (email) fails.push(`${loc}: email address: ${email[0]}`);
    }
  }
  assert.equal(fails.join("\n"), "", fails.join("\n"));
});
