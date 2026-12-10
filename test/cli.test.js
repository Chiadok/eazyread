import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import {
  VERSION,
  openLinkFor,
  buildViewUrl,
  run,
  windowsExeCandidates,
} from "../bin/eazyread.js";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function ioHarness(opts = {}) {
  let stdout = "";
  let stderr = "";
  const io = {
    stdout: { write(s) { stdout += s; return true; } },
    stderr: { write(s) { stderr += s; return true; } },
    cwd: opts.cwd || process.cwd(),
    platform: opts.platform || "linux",
    env: opts.env || {},
    stdin: { isTTY: Boolean(opts.isTTY) },
    isTTY: Boolean(opts.isTTY),
    existsSync: opts.existsSync,
    statSync: opts.statSync,
    readFileSync: opts.readFileSync,
    writeFileSync: opts.writeFileSync,
    mkdirSync: opts.mkdirSync,
    unlinkSync: opts.unlinkSync,
    publishMarkdown: opts.publishMarkdown,
    findMacBundleId: opts.findMacBundleId,
    findWindowsExe: opts.findWindowsExe,
    openMac: opts.openMac,
    openWindows: opts.openWindows,
    openBrowser: opts.openBrowser || (() => false),
    ask: opts.ask,
    fetch: opts.fetch,
    home: opts.home,
  };
  return {
    io,
    get stdout() { return stdout; },
    get stderr() { return stderr; },
  };
}

test("--help prints usage and copy phrases", async () => {
  const h = ioHarness();
  const code = await run(["--help"], h.io);
  assert.equal(code, 0);
  assert.match(h.stdout, /Usage:/);
  assert.match(h.stdout, /eazyread init/);
  assert.match(h.stdout, /--gemini/);
  assert.match(h.stdout, /Free for Mac and PC/i);
  assert.match(h.stdout, /no account needed/i);
  assert.doesNotMatch(h.stdout, /\u2014|\u2013/);
});

test("--version prints package version", async () => {
  const h = ioHarness();
  const code = await run(["--version"], h.io);
  assert.equal(code, 0);
  assert.equal(h.stdout.trim(), VERSION);
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"));
  assert.equal(VERSION, pkg.version);
});

test("-h and -v aliases work", async () => {
  const help = ioHarness();
  assert.equal(await run(["-h"], help.io), 0);
  assert.match(help.stdout, /Usage:/);
  const ver = ioHarness();
  assert.equal(await run(["-v"], ver.io), 0);
  assert.equal(ver.stdout.trim(), VERSION);
});

test("setup prints the two install lines and nothing else required", async () => {
  const h = ioHarness();
  const code = await run(["setup"], h.io);
  assert.equal(code, 0);
  assert.equal(
    h.stdout,
    "npx skills add Chiadok/eazyreader\nnpx -y add-mcp https://eazyreader.ai/mcp -n eazyreader\n",
  );
});

test("link encodes the URL and decodes back", async () => {
  const url = "https://example.com/docs/plan.md?x=1&y=two";
  const h = ioHarness();
  const code = await run(["link", url], h.io);
  assert.equal(code, 0);
  const link = h.stdout.trim();
  assert.equal(link, openLinkFor(url));
  assert.ok(link.startsWith("https://eazyreader.ai/open?url="));
  const encoded = link.slice("https://eazyreader.ai/open?url=".length);
  assert.equal(decodeURIComponent(encoded), url);
});

test("link without a URL exits 1", async () => {
  const h = ioHarness();
  assert.equal(await run(["link"], h.io), 1);
  assert.match(h.stderr, /Usage: eazyread link/);
});

test("unknown option exits 1", async () => {
  const h = ioHarness();
  assert.equal(await run(["--nope"], h.io), 1);
  assert.match(h.stderr, /Unknown option/);
});

test("missing file exits 1", async () => {
  const h = ioHarness({ existsSync: () => false });
  assert.equal(await run(["missing.md"], h.io), 1);
  assert.match(h.stderr, /File not found/);
});

test("wrong extension exits 1", async () => {
  const h = ioHarness({ existsSync: () => true });
  assert.equal(await run(["notes.pdf"], h.io), 1);
  assert.match(h.stderr, /\.md, \.markdown, or \.txt/);
});

test("Linux without the app prints the fallback lines and the Linux repo, exit 0", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-open-"));
  const file = path.join(dir, "plan.md");
  fs.writeFileSync(file, "# Plan\n");
  const h = ioHarness({ cwd: dir, platform: "linux" });
  const code = await run(["plan.md"], h.io);
  assert.equal(code, 0);
  assert.match(h.stdout, /EazyReader is not installed\. Get it free for Mac and PC: https:\/\/eazyreader\.ai\/#download/);
  assert.match(h.stdout, /Or open the file with the EazyReader browser extension for Chrome and Firefox\. No account needed\. Safari coming soon: https:\/\/eazyreader\.ai\/extension/);
  assert.match(h.stdout, /npx eazyread <file> --share/);
  assert.match(h.stdout, /https:\/\/github\.com\/Chiadok\/eazyreader-linux/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("macOS opens with the Basic bundle id when the app is present", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-mac-"));
  const file = path.join(dir, "plan.md");
  fs.writeFileSync(file, "# Plan\n");
  const opens = [];
  const h = ioHarness({
    cwd: dir,
    platform: "darwin",
    findMacBundleId: () => "ai.spork.eazyreader.basic",
    openMac: (id, f) => {
      opens.push({ id, f });
      return true;
    },
  });
  const code = await run(["plan.md", "--json"], h.io);
  assert.equal(code, 0);
  const result = JSON.parse(h.stdout);
  assert.deepEqual(result, {
    opened: true,
    method: "app",
    bundleId: "ai.spork.eazyreader.basic",
  });
  assert.equal(opens.length, 1);
  assert.equal(opens[0].id, "ai.spork.eazyreader.basic");
  assert.equal(opens[0].f, file);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("Windows opens with the NSIS currentUser exe path when present", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-win-"));
  const file = path.join(dir, "plan.md");
  fs.writeFileSync(file, "# Plan\n");
  const exe = "C:\\\\Users\\\\chad\\\\AppData\\\\Local\\\\EazyReader\\\\eazyreader-desktop.exe";
  const opens = [];
  const h = ioHarness({
    cwd: dir,
    platform: "win32",
    findWindowsExe: () => exe,
    openWindows: (p, f) => {
      opens.push({ p, f });
      return true;
    },
  });
  const code = await run(["plan.md", "--json"], h.io);
  assert.equal(code, 0);
  const result = JSON.parse(h.stdout);
  assert.equal(result.opened, true);
  assert.equal(result.method, "app");
  assert.equal(result.exe, exe);
  assert.equal(opens[0].f, file);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("windowsExeCandidates uses LOCALAPPDATA/EazyReader/eazyreader-desktop.exe", () => {
  const env = { LOCALAPPDATA: path.join("C:", "Users", "chad", "AppData", "Local") };
  const list = windowsExeCandidates(env);
  assert.equal(
    list[0],
    path.join(env.LOCALAPPDATA, "EazyReader", "eazyreader-desktop.exe"),
  );
  assert.equal(
    list[1],
    path.join(env.LOCALAPPDATA, "EazyReader", "EazyReader.exe"),
  );
});

test("macOS without the app prints the three fallback lines, exit 0", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-mac2-"));
  const file = path.join(dir, "plan.md");
  fs.writeFileSync(file, "# Plan\n");
  const h = ioHarness({
    cwd: dir,
    platform: "darwin",
    findMacBundleId: () => null,
  });
  const code = await run(["plan.md"], h.io);
  assert.equal(code, 0);
  assert.match(h.stdout, /EazyReader is not installed/);
  assert.match(h.stdout, /browser extension/);
  assert.match(h.stdout, /--share/);
  assert.doesNotMatch(h.stdout, /eazyreader-linux/);
  fs.rmSync(dir, { recursive: true, force: true });
});

function tmpFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-view-"));
  fs.writeFileSync(path.join(dir, name), content);
  return dir;
}

function decodeFragment(url) {
  const md = new URLSearchParams(url.split("#")[1]).get("md");
  const b64 = md.replace(/-/g, "+").replace(/_/g, "/");
  return zlib.inflateRawSync(Buffer.from(b64, "base64")).toString("utf8");
}

test("no app: a small file opens the /view link in the browser and uploads nothing", async () => {
  const text = "# Plan\n\nCaf\u00e9 notes, \u2713 done.\n";
  const dir = tmpFile("plan.md", text);
  const opened = [];
  let fetched = 0;
  const h = ioHarness({
    cwd: dir,
    platform: "darwin",
    findMacBundleId: () => null,
    openBrowser: (u) => (opened.push(u), true),
    fetch: () => { fetched++; throw new Error("no network"); },
  });
  assert.equal(await run(["plan.md"], h.io), 0);
  assert.equal(opened.length, 1);
  assert.ok(opened[0].startsWith("https://eazyreader.ai/view#md="));
  assert.equal(decodeFragment(opened[0]), text);
  assert.match(h.stdout, /Nothing was uploaded/);
  assert.match(h.stdout, /Free for Mac and PC/);
  assert.doesNotMatch(h.stdout, /view#md=/);
  assert.equal(fetched, 0);
  assert.doesNotMatch(h.stdout, /\u2014|\u2013/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("no app, --json: reports method browser and does not echo the link or path", async () => {
  const dir = tmpFile("plan.md", "# Plan\n");
  const h = ioHarness({ cwd: dir, platform: "linux", openBrowser: () => true });
  assert.equal(await run(["plan.md", "--json"], h.io), 0);
  assert.deepEqual(JSON.parse(h.stdout), { opened: true, method: "browser" });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("--link prints the view link and opens nothing, even when the app is installed", async () => {
  const dir = tmpFile("plan.md", "# Plan\n");
  const opens = [];
  const h = ioHarness({
    cwd: dir,
    platform: "darwin",
    findMacBundleId: () => "ai.spork.eazyreader.basic",
    openMac: () => (opens.push(1), true),
    openBrowser: () => (opens.push(2), true),
  });
  assert.equal(await run(["plan.md", "--link"], h.io), 0);
  assert.equal(opens.length, 0);
  assert.ok(h.stdout.trim().startsWith("https://eazyreader.ai/view#md="));
  assert.equal(decodeFragment(h.stdout.trim()), "# Plan\n");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("no app and no browser: prints the fallback lines plus the --link hint", async () => {
  const dir = tmpFile("plan.md", "# Plan\n");
  const h = ioHarness({ cwd: dir, platform: "linux", openBrowser: () => false });
  assert.equal(await run(["plan.md"], h.io), 0);
  assert.match(h.stdout, /EazyReader is not installed/);
  assert.match(h.stdout, /npx eazyread <file> --link/);
  assert.match(h.stdout, /--share/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("no app, file over 64 KB (under 200 KB): no browser attempt, says so, offers --share", async () => {
  const dir = tmpFile("big.md", "# Big\n" + "word ".repeat(20000));
  let tried = 0;
  const h = ioHarness({ cwd: dir, platform: "darwin", findMacBundleId: () => null, openBrowser: () => (tried++, true) });
  assert.equal(await run(["big.md"], h.io), 0);
  assert.equal(tried, 0);
  assert.match(h.stdout, /over the 64 KB limit/);
  assert.match(h.stdout, /EazyReader is not installed/);
  assert.match(h.stdout, /--share/);
  const j = ioHarness({ cwd: dir, platform: "darwin", findMacBundleId: () => null });
  assert.equal(await run(["big.md", "--json"], j.io), 0);
  assert.deepEqual(JSON.parse(j.stdout), { opened: false, method: "not_installed", error: "too_large_for_view" });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("no app, file over 200 KB: no --share offer, suggests splitting", async () => {
  const dir = tmpFile("huge.md", "x".repeat(210 * 1024));
  const h = ioHarness({ cwd: dir, platform: "linux" });
  assert.equal(await run(["huge.md"], h.io), 0);
  assert.match(h.stdout, /split it into parts under 64 KB/);
  assert.doesNotMatch(h.stdout, /--share/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("no app, under 64 KB but the link would be over 48 Ki characters: treated as too large", async () => {
  // Random-looking text barely compresses.
  const crypto = await import("node:crypto");
  const text = Array.from(crypto.randomBytes(30000), (b, i) => String.fromCharCode(0x100 + b * 4 + (i % 4))).join("");
  assert.ok(Buffer.byteLength(text) < 64 * 1024);
  const dir = tmpFile("noise.md", text);
  const h = ioHarness({ cwd: dir, platform: "linux", openBrowser: () => true });
  assert.equal(await run(["noise.md"], h.io), 0);
  assert.match(h.stdout, /over the 64 KB limit/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("buildViewUrl round-trips UTF-8 and refuses over 64 KB", () => {
  const text = "# Title\n\n\u00fcber \ud83d\ude80\n";
  assert.equal(decodeFragment(buildViewUrl(text).url), text);
  assert.equal(buildViewUrl("a".repeat(64 * 1024 + 1)).error, "too_large");
});

test("the CLI source has no tracking or analytics calls", () => {
  const src = fs.readFileSync(path.join(pkgRoot, "bin", "eazyread.js"), "utf8");
  assert.doesNotMatch(src, /analytics|telemetry\(|beacon|plausible|posthog/i);
  const fetches = src.match(/fetchFn\(/g) || [];
  assert.equal(fetches.length, 3); // initialize, initialized, publish_markdown: all inside --share
});
