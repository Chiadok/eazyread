import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyMarkerBlock,
  loadAgentsBlock,
  loadCursorRule,
  removeMarkerBlock,
  run,
} from "../bin/eazyread.js";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function harness(cwd) {
  let stdout = "";
  let stderr = "";
  return {
    io: {
      stdout: { write(s) { stdout += s; return true; } },
      stderr: { write(s) { stderr += s; return true; } },
      cwd,
      platform: "linux",
    },
    get stdout() { return stdout; },
    get stderr() { return stderr; },
  };
}

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-init-"));
}

test("init on an empty folder creates AGENTS.md with the marker block", async () => {
  const dir = tmp();
  const h = harness(dir);
  assert.equal(await run(["init"], h.io), 0);
  const written = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
  const block = loadAgentsBlock();
  assert.equal(written, applyMarkerBlock(null, block));
  assert.match(written, /<!-- eazyreader:start -->/);
  assert.match(written, /<!-- eazyreader:end -->/);
  assert.ok(!fs.existsSync(path.join(dir, "AGENTS.md.bak")));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("second init is byte-identical and writes no bak", async () => {
  const dir = tmp();
  const h1 = harness(dir);
  const h2 = harness(dir);
  assert.equal(await run(["init"], h1.io), 0);
  const first = fs.readFileSync(path.join(dir, "AGENTS.md"));
  const mtime1 = fs.statSync(path.join(dir, "AGENTS.md")).mtimeMs;
  assert.equal(await run(["init"], h2.io), 0);
  const second = fs.readFileSync(path.join(dir, "AGENTS.md"));
  assert.deepEqual(second, first);
  assert.ok(!fs.existsSync(path.join(dir, "AGENTS.md.bak")));
  assert.equal(fs.statSync(path.join(dir, "AGENTS.md")).mtimeMs, mtime1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init keeps existing content and writes a .bak", async () => {
  const dir = tmp();
  const original = "# My project\n\nNotes for humans.\n";
  fs.writeFileSync(path.join(dir, "AGENTS.md"), original);
  const h = harness(dir);
  assert.equal(await run(["init"], h.io), 0);
  const bak = fs.readFileSync(path.join(dir, "AGENTS.md.bak"), "utf8");
  assert.equal(bak, original);
  const next = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
  assert.ok(next.startsWith("# My project"));
  assert.match(next, /<!-- eazyreader:start -->/);
  assert.match(next, /Notes for humans/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init --remove restores the file to its content before init", async () => {
  const dir = tmp();
  const original = "# My project\n\nNotes for humans.\n";
  fs.writeFileSync(path.join(dir, "AGENTS.md"), original);
  assert.equal(await run(["init"], harness(dir).io), 0);
  assert.equal(await run(["init", "--remove"], harness(dir).io), 0);
  const restored = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
  assert.equal(restored, original);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init --remove is idempotent and leaves a file with no block alone", async () => {
  const dir = tmp();
  const original = "# Only mine\n";
  fs.writeFileSync(path.join(dir, "AGENTS.md"), original);
  const before = fs.readFileSync(path.join(dir, "AGENTS.md"));
  assert.equal(await run(["init", "--remove"], harness(dir).io), 0);
  assert.deepEqual(fs.readFileSync(path.join(dir, "AGENTS.md")), before);
  assert.ok(!fs.existsSync(path.join(dir, "AGENTS.md.bak")));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init --remove on a file that only had the block deletes the file", async () => {
  const dir = tmp();
  assert.equal(await run(["init"], harness(dir).io), 0);
  assert.ok(fs.existsSync(path.join(dir, "AGENTS.md")));
  assert.equal(await run(["init", "--remove"], harness(dir).io), 0);
  assert.ok(!fs.existsSync(path.join(dir, "AGENTS.md")));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init --dry-run writes nothing and prints a diff", async () => {
  const dir = tmp();
  const original = "# Stay\n";
  fs.writeFileSync(path.join(dir, "AGENTS.md"), original);
  const h = harness(dir);
  assert.equal(await run(["init", "--dry-run"], h.io), 0);
  assert.equal(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8"), original);
  assert.ok(!fs.existsSync(path.join(dir, "AGENTS.md.bak")));
  assert.match(h.stdout, /^--- AGENTS\.md/m);
  assert.match(h.stdout, /^\+\+\+ AGENTS\.md/m);
  assert.match(h.stdout, /\+<!-- eazyreader:start -->/);
  const listing = fs.readdirSync(dir);
  assert.deepEqual(listing.sort(), ["AGENTS.md"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init --remove --dry-run writes nothing", async () => {
  const dir = tmp();
  assert.equal(await run(["init"], harness(dir).io), 0);
  const before = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
  const h = harness(dir);
  assert.equal(await run(["init", "--remove", "--dry-run"], h.io), 0);
  assert.equal(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8"), before);
  assert.match(h.stdout, /<!-- eazyreader:start -->/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init --claude, --cursor, and --gemini write their files", async () => {
  const dir = tmp();
  const h = harness(dir);
  assert.equal(await run(["init", "--claude", "--cursor", "--gemini"], h.io), 0);
  const block = fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8");
  assert.equal(fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8"), block);
  assert.equal(fs.readFileSync(path.join(dir, "GEMINI.md"), "utf8"), block);
  const rule = fs.readFileSync(path.join(dir, ".cursor", "rules", "eazyreader.mdc"), "utf8");
  assert.equal(rule, loadCursorRule());
  assert.match(rule, /alwaysApply: true/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init --remove --cursor removes the Cursor rule file", async () => {
  const dir = tmp();
  assert.equal(await run(["init", "--cursor"], harness(dir).io), 0);
  assert.ok(fs.existsSync(path.join(dir, ".cursor", "rules", "eazyreader.mdc")));
  assert.equal(await run(["init", "--cursor", "--remove"], harness(dir).io), 0);
  assert.ok(!fs.existsSync(path.join(dir, "AGENTS.md")));
  assert.ok(!fs.existsSync(path.join(dir, ".cursor", "rules", "eazyreader.mdc")));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("applyMarkerBlock replaces only the marked region", () => {
  const before = "alpha\n<!-- eazyreader:start -->\nold\n<!-- eazyreader:end -->\nomega\n";
  const next = applyMarkerBlock(before, loadAgentsBlock());
  assert.ok(next.startsWith("alpha\n"));
  assert.ok(next.includes("omega\n"));
  assert.doesNotMatch(next, /old/);
  assert.equal((next.match(/<!-- eazyreader:start -->/g) || []).length, 1);
});

test("removeMarkerBlock is a no-op without markers", () => {
  const text = "hello\n";
  const r = removeMarkerBlock(text);
  assert.equal(r.changed, false);
  assert.equal(r.content, text);
});

test("the init block tells the agent to run npx eazyread <file> for local files", () => {
  const block = loadAgentsBlock();
  assert.match(block, /npx eazyread <file>/);
  assert.match(block, /local file with no public URL/);
  assert.match(block, /64 KB/);
  assert.match(block, /without the person's yes/);
  const rule = fs.readFileSync(new URL("../templates/eazyreader.mdc", import.meta.url), "utf8");
  assert.match(rule, /npx eazyread <file>/);
});

function listWritten(dir) {
  const names = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    names.push(ent.name);
  }
  return names.sort();
}

test("init --help prints usage, exits 0, and writes nothing", async () => {
  const dir = tmp();
  const h = harness(dir);
  assert.equal(await run(["init", "--help"], h.io), 0);
  assert.match(h.stdout, /Usage:/);
  assert.match(h.stdout, /eazyread init/);
  assert.match(h.stdout, /--dry-run/);
  assert.equal(h.stderr, "");
  assert.deepEqual(listWritten(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init -h prints usage, exits 0, and writes nothing", async () => {
  const dir = tmp();
  const h = harness(dir);
  assert.equal(await run(["init", "-h"], h.io), 0);
  assert.match(h.stdout, /Usage:/);
  assert.deepEqual(listWritten(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("--help, -h, and help print usage and write nothing in an empty folder", async () => {
  for (const argv of [["--help"], ["-h"], ["help"], ["--help", "init"]]) {
    const dir = tmp();
    const h = harness(dir);
    assert.equal(await run(argv, h.io), 0, argv.join(" "));
    assert.match(h.stdout, /Usage:/, argv.join(" "));
    assert.deepEqual(listWritten(dir), [], argv.join(" "));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("init --help leaves an existing AGENTS.md unchanged", async () => {
  const dir = tmp();
  const existing = "# Keep me\n";
  fs.writeFileSync(path.join(dir, "AGENTS.md"), existing);
  const h = harness(dir);
  assert.equal(await run(["init", "--help"], h.io), 0);
  assert.match(h.stdout, /Usage:/);
  assert.equal(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8"), existing);
  assert.ok(!fs.existsSync(path.join(dir, "AGENTS.md.bak")));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("init with an unknown flag exits 1, prints an error and usage, and writes nothing", async () => {
  const dir = tmp();
  const h = harness(dir);
  assert.equal(await run(["init", "--nope"], h.io), 1);
  assert.match(h.stderr, /Unknown option: --nope/);
  assert.match(h.stderr, /Usage:/);
  assert.equal(h.stdout, "");
  assert.deepEqual(listWritten(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
