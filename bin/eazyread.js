#!/usr/bin/env node
// eazyread CLI. Zero runtime dependencies. No telemetry.
// The only network call is --share, after --yes or an interactive y.
//
// Mac bundle id (live free app): ai.spork.eazyreader.basic
//   Source: tauri.basic.conf.json identifier (EazyReader 1.0.74).
//   Fallback: ai.spork.eazyreader, the unsuffixed identifier in tauri.conf.json
//   (dev / unsigned builds).
// Windows exe (live NSIS currentUser install):
//   %LOCALAPPDATA%\EazyReader\eazyreader-desktop.exe
//   Source: 1.0.74 installer.nsi
//     INSTALLMODE currentUser
//     INSTDIR "$LOCALAPPDATA\${PRODUCTNAME}"
//     MAINBINARYNAME "eazyreader-desktop"
//   Older installs may still have EazyReader.exe in the same folder
//   (the NSIS script notes the previous MAINBINARYNAME was the product name).

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import zlib from "node:zlib";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"));

export const VERSION = pkg.version;
export const MAC_BUNDLE_IDS = Object.freeze([
  "ai.spork.eazyreader.basic",
  "ai.spork.eazyreader",
]);
export const WIN_INSTALL_DIR_SEGMENTS = Object.freeze(["EazyReader"]);
export const WIN_EXE_NAMES = Object.freeze([
  "eazyreader-desktop.exe",
  "EazyReader.exe",
]);
export const SHARE_MAX_BYTES = 200 * 1024;
export const VIEW_BASE = "https://eazyreader.ai/view";
export const VIEW_MAX_BYTES = 64 * 1024;
export const VIEW_MAX_URL_CHARS = 48 * 1024;
// Windows caps a command line near 32,000 characters, so longer links are not opened directly.
export const WIN_OPEN_MAX_URL_CHARS = 30000;
export const MCP_URL = "https://eazyreader.ai/mcp";
export const MARKER_START = "<!-- eazyreader:start -->";
export const MARKER_END = "<!-- eazyreader:end -->";
export const ALLOWED_EXTS = new Set([".md", ".markdown", ".txt"]);

const DOWNLOAD_URL = "https://eazyreader.ai/#download";
const EXTENSION_URL = "https://eazyreader.ai/extension";
const LINUX_REPO = "https://github.com/Chiadok/eazyreader-linux";
const OPEN_LINK_BASE = "https://eazyreader.ai/open?url=";

const HELP = `eazyread ${VERSION}

Eazyread a Markdown file. Open it in EazyReader, add the eazyread line to a
project, or print an Open in EazyReader link.

Usage:
  eazyread <file.md>              Open a local Markdown file in EazyReader
                                  (no app: opens a private reading view in your
                                  browser, up to 64 KB, nothing is uploaded)
  eazyread <file.md> --link       Print the reading view link instead of opening it
  eazyread <file.md> --share      Upload and print a private reading link (asks first)
  eazyread <file.md> --share --yes
                                  Same, without the prompt
  eazyread init                   Add the eazyread block to AGENTS.md
  eazyread init --claude          Also write CLAUDE.md
  eazyread init --cursor          Also write .cursor/rules/eazyreader.mdc
  eazyread init --gemini          Also write GEMINI.md
  eazyread init --dry-run         Print the diff, write nothing
  eazyread init --remove          Remove the eazyread marker block
  eazyread init --help            Show this help (writes nothing)
  eazyread setup                  Print the one-line skill and MCP installs
  eazyread link <url>             Print an Open in EazyReader link
  eazyread --help                 Show this help
  eazyread --version              Print the version

Flags for open, link or share:
  --json                          Print a machine-readable result on stdout

EazyReader is free for Mac and PC: ${DOWNLOAD_URL}
Browser extensions for Chrome and Firefox (no account needed, Safari coming soon): ${EXTENSION_URL}
`;

const SETUP_TEXT = `npx skills add Chiadok/eazyreader
npx -y add-mcp https://eazyreader.ai/mcp -n eazyreader
`;

const NOT_INSTALLED_LINES = [
  `EazyReader is not installed. Get it free for Mac and PC: ${DOWNLOAD_URL}`,
  `Or open the file with the EazyReader browser extension for Chrome and Firefox. No account needed. Safari coming soon: ${EXTENSION_URL}`,
  "To get a private reading link instead, run: npx eazyread <file> --share",
];

export function loadAgentsBlock() {
  return fs.readFileSync(path.join(pkgRoot, "templates", "AGENTS.block.md"), "utf8");
}

export function loadCursorRule() {
  return fs.readFileSync(path.join(pkgRoot, "templates", "eazyreader.mdc"), "utf8");
}

export function windowsExeCandidates(env = process.env) {
  const local = env.LOCALAPPDATA;
  if (!local) return [];
  const dir = path.join(local, ...WIN_INSTALL_DIR_SEGMENTS);
  return WIN_EXE_NAMES.map((name) => path.join(dir, name));
}

export function findWindowsExe(opts = {}) {
  const exists = opts.existsSync || fs.existsSync;
  for (const candidate of windowsExeCandidates(opts.env || process.env)) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

function readPlistIdentifier(plistPath) {
  try {
    const text = fs.readFileSync(plistPath, "utf8");
    const m = text.match(
      /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/,
    );
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

export function findMacBundleId(opts = {}) {
  const exists = opts.existsSync || fs.existsSync;
  const home = opts.home || os.homedir();
  const appDirs = ["/Applications", path.join(home, "Applications")];
  const known = new Set(MAC_BUNDLE_IDS);
  for (const dir of appDirs) {
    const app = path.join(dir, "EazyReader.app");
    const plist = path.join(app, "Contents", "Info.plist");
    if (!exists(plist)) continue;
    const id = opts.readPlist ? opts.readPlist(plist) : readPlistIdentifier(plist);
    if (id && known.has(id)) return id;
    if (exists(app)) return MAC_BUNDLE_IDS[0];
  }
  const mdfind = opts.mdfind || defaultMdfind;
  for (const id of MAC_BUNDLE_IDS) {
    if (mdfind(id)) return id;
  }
  return null;
}

function defaultMdfind(bundleId) {
  try {
    const r = spawnSync(
      "mdfind",
      [`kMDItemCFBundleIdentifier == "${bundleId}"`],
      { encoding: "utf8", timeout: 5000 },
    );
    return r.status === 0 && Boolean(r.stdout && r.stdout.trim());
  } catch {
    return false;
  }
}

function defaultOpenMac(bundleId, filePath) {
  const r = spawnSync("open", ["-b", bundleId, filePath], { stdio: "inherit" });
  return r.status === 0;
}

function defaultOpenWindows(exePath, filePath) {
  const r = spawnSync(exePath, [filePath], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  if (r.error) return false;
  return r.status === 0 || r.status === null;
}

export function buildViewUrl(markdown, base = VIEW_BASE) {
  const bytes = Buffer.from(markdown, "utf8");
  if (bytes.length > VIEW_MAX_BYTES) return { error: "too_large", bytes: bytes.length };
  const packed = zlib
    .deflateRawSync(bytes, { level: 9 })
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const url = `${base}#md=${packed}`;
  if (url.length > VIEW_MAX_URL_CHARS) return { error: "too_large", bytes: bytes.length };
  return { url, bytes: bytes.length };
}

function defaultOpenBrowser(url, platform, env = process.env) {
  try {
    let r;
    if (platform === "darwin") {
      r = spawnSync("open", [url], { stdio: "ignore", timeout: 10000 });
    } else if (platform === "win32") {
      if (url.length > WIN_OPEN_MAX_URL_CHARS) return false;
      r = spawnSync("rundll32", ["url.dll,FileProtocolHandler", url], {
        stdio: "ignore",
        timeout: 10000,
        windowsHide: true,
      });
    } else {
      if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return false;
      r = spawnSync("xdg-open", [url], { stdio: "ignore", timeout: 10000 });
    }
    return !r.error && r.status === 0;
  } catch {
    return false;
  }
}

export function fileExtensionAllowed(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ALLOWED_EXTS.has(ext);
}

export function openLinkFor(url) {
  return OPEN_LINK_BASE + encodeURIComponent(url);
}

export function eolOf(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

export function withEol(text, eol) {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\n/g, eol);
  return normalized.endsWith(eol) ? normalized : normalized + eol;
}

const BLOCK_RE = /<!-- eazyreader:start -->[\s\S]*?<!-- eazyreader:end -->/;

export function applyMarkerBlock(existing, block) {
  const eol = existing ? eolOf(existing) : "\n";
  const piece = withEol(block.trim(), eol).trimEnd();
  if (!existing) return piece + eol;
  if (BLOCK_RE.test(existing)) {
    return existing.replace(BLOCK_RE, piece);
  }
  const body = existing.replace(/(?:\r?\n)*$/, "");
  if (body.length === 0) return piece + eol;
  return body + eol + eol + piece + eol;
}

export function removeMarkerBlock(existing) {
  if (existing == null) return { content: null, changed: false };
  if (!BLOCK_RE.test(existing)) return { content: existing, changed: false };
  const eol = eolOf(existing);
  let content = existing.replace(
    /(?:\r?\n)*<!-- eazyreader:start -->[\s\S]*?<!-- eazyreader:end -->(?:\r?\n)*/,
    (match, offset) => (offset === 0 ? "" : eol),
  );
  if (content.trim().length === 0) content = "";
  else if (!content.endsWith(eol)) content += eol;
  return { content, changed: content !== existing };
}

export function unifiedDiff(filename, before, after) {
  const a = before == null ? null : before;
  const b = after == null ? null : after;
  if (a === b) return "";
  const aLines = a == null ? [] : a.split("\n");
  const bLines = b == null ? [] : b.split("\n");
  // Keep a trailing empty entry only when the text ends with a newline, which
  // split already does. Drop the final empty line so the hunk length is honest.
  const trimSplit = (lines, text) => {
    if (text != null && text.endsWith("\n") && lines[lines.length - 1] === "") {
      return lines.slice(0, -1);
    }
    return lines;
  };
  const left = a == null ? [] : trimSplit(aLines, a);
  const right = b == null ? [] : trimSplit(bLines, b);
  const lines = [`--- ${filename}`, `+++ ${filename}`];
  lines.push(`@@ -${a == null ? 0 : 1},${left.length} +${b == null ? 0 : 1},${right.length} @@`);
  for (const line of left) lines.push(`-${line}`);
  for (const line of right) lines.push(`+${line}`);
  return lines.join("\n") + "\n";
}

function parseArgs(argv) {
  const args = { flags: new Set(), positional: [], unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      args.positional.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("-")) {
      const known = new Set([
        "--help",
        "-h",
        "--version",
        "-v",
        "--share",
        "--yes",
        "-y",
        "--json",
        "--link",
        "--claude",
        "--cursor",
        "--gemini",
        "--dry-run",
        "--remove",
      ]);
      if (known.has(a)) args.flags.add(a === "-y" ? "--yes" : a === "-h" ? "--help" : a === "-v" ? "--version" : a);
      else args.unknown.push(a);
    } else {
      args.positional.push(a);
    }
  }
  return args;
}

function out(io, text) {
  const s = text.endsWith("\n") ? text : text + "\n";
  if (io.stdoutWrite) io.stdoutWrite(s);
  else io.stdout.write(s);
}

function err(io, text) {
  const s = text.endsWith("\n") ? text : text + "\n";
  if (io.stderrWrite) io.stderrWrite(s);
  else io.stderr.write(s);
}

function printJson(io, value) {
  out(io, JSON.stringify(value));
}

function notInstalledMessage(platform, opts = {}) {
  const lines = NOT_INSTALLED_LINES.slice(0, 2);
  if (opts.tooLargeKb) {
    lines.unshift(
      `This file is ${opts.tooLargeKb} KB, which is over the 64 KB limit for the browser reading view.`,
    );
  }
  if (opts.canShare !== false) lines.push(NOT_INSTALLED_LINES[2]);
  else lines.push("To read it in a browser, split it into parts under 64 KB and run npx eazyread on each part.");
  if (opts.linkHint) lines.push("To get the browser reading link, run: npx eazyread <file> --link");
  if (platform === "linux") {
    lines.push(`On Linux, see ${LINUX_REPO}`);
  }
  return lines.join("\n") + "\n";
}

async function confirmShare(io, fileLabel) {
  const prompt =
    `This will upload ${fileLabel} to eazyreader.ai and create a private, unlisted reading link that expires after 30 days (default). Anyone with the link can read it. Do not publish secrets or personal data.\n`;
  err(io, prompt.trimEnd());
  const isTTY = io.isTTY != null ? io.isTTY : Boolean(io.stdin && io.stdin.isTTY);
  if (!isTTY) {
    err(io, "Pass --yes to confirm. No upload was made.");
    return false;
  }
  if (io.ask) {
    const answer = String(await io.ask("Upload now? [y/N] ")).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  }
  const rl = readline.createInterface({ input: io.stdin, output: io.stderr });
  try {
    const answer = String(await rl.question("Upload now? [y/N] ")).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

function parseSseOrJson(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("data:")) {
    const dataLines = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());
    const payload = dataLines.join("");
    return payload ? JSON.parse(payload) : null;
  }
  return JSON.parse(trimmed);
}

function toolTextPayload(rpc) {
  if (!rpc || typeof rpc !== "object") return null;
  if (rpc.error) {
    const msg = rpc.error.message || JSON.stringify(rpc.error);
    throw new Error(msg);
  }
  const result = rpc.result;
  if (!result) return null;
  if (result.isError) {
    const t = (result.content || [])
      .map((c) => c.text)
      .filter(Boolean)
      .join("\n");
    throw new Error(t || "publish_markdown returned an error");
  }
  if (result.structuredContent) return result.structuredContent;
  const text = (result.content || [])
    .map((c) => c.text)
    .filter(Boolean)
    .join("\n");
  if (text) {
    try {
      return JSON.parse(text);
    } catch {
      return { read_url: text };
    }
  }
  return result;
}

export async function publishMarkdownViaMcp({ markdown, title, expires_in_days, fetchImpl }) {
  const fetchFn = fetchImpl || fetch;
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-03-26",
  };
  const initRes = await fetchFn(MCP_URL, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "eazyread", version: VERSION },
      },
    }),
  });
  if (!initRes.ok) {
    throw new Error(`MCP initialize failed (${initRes.status})`);
  }
  const sessionId = initRes.headers.get("mcp-session-id") || initRes.headers.get("Mcp-Session-Id");
  const h2 = { ...headers };
  if (sessionId) h2["Mcp-Session-Id"] = sessionId;
  await fetchFn(MCP_URL, {
    method: "POST",
    headers: h2,
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }),
  });
  const callRes = await fetchFn(MCP_URL, {
    method: "POST",
    headers: h2,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "publish_markdown",
        arguments: { markdown, title, ...(expires_in_days ? { expires_in_days } : {}) },
      },
    }),
  });
  const body = await callRes.text();
  if (!callRes.ok) {
    throw new Error(`publish_markdown failed (${callRes.status})`);
  }
  return toolTextPayload(parseSseOrJson(body));
}

function titleFromFile(filePath) {
  const base = path.basename(filePath, path.extname(filePath));
  return base.slice(0, 120) || "Untitled";
}

function resolveTargets(cwd, flags) {
  const targets = [];
  targets.push({
    kind: "block",
    rel: "AGENTS.md",
    abs: path.join(cwd, "AGENTS.md"),
  });
  if (flags.has("--claude")) {
    targets.push({
      kind: "block",
      rel: "CLAUDE.md",
      abs: path.join(cwd, "CLAUDE.md"),
    });
  }
  if (flags.has("--gemini")) {
    targets.push({
      kind: "block",
      rel: "GEMINI.md",
      abs: path.join(cwd, "GEMINI.md"),
    });
  }
  if (flags.has("--cursor")) {
    targets.push({
      kind: "cursor",
      rel: path.join(".cursor", "rules", "eazyreader.mdc"),
      abs: path.join(cwd, ".cursor", "rules", "eazyreader.mdc"),
    });
  }
  return targets;
}

function planInit(targets, { remove, block, cursorRule, readFile, exists }) {
  const plans = [];
  for (const t of targets) {
    const existed = exists(t.abs);
    const before = existed ? readFile(t.abs) : null;
    let after;
    if (t.kind === "cursor") {
      if (remove) after = null;
      else after = withEol(cursorRule.replace(/\r\n/g, "\n"), "\n");
    } else if (remove) {
      if (!existed) after = null;
      else {
        const removed = removeMarkerBlock(before);
        after = removed.content === "" ? null : removed.content;
      }
    } else {
      after = applyMarkerBlock(before, block);
    }
    const changed = before !== after;
    plans.push({ ...t, before, after, existed, changed });
  }
  return plans;
}

function writePlans(plans, { dryRun, io, mkdir, writeFile, unlink, bakWrite }) {
  let anyChange = false;
  for (const p of plans) {
    if (dryRun) {
      const diff = unifiedDiff(p.rel, p.before, p.after);
      if (diff) out(io, diff);
      else out(io, `No change: ${p.rel}\n`);
      continue;
    }
    if (!p.changed) continue;
    anyChange = true;
    if (p.existed && p.before != null && bakWrite) {
      bakWrite(p.abs + ".bak", p.before);
    }
    if (p.after == null) {
      if (p.existed && unlink) unlink(p.abs);
      continue;
    }
    mkdir(path.dirname(p.abs), { recursive: true });
    writeFile(p.abs, p.after);
  }
  return anyChange;
}

async function cmdInit(args, io) {
  const cwd = io.cwd || process.cwd();
  const block = io.agentsBlock || loadAgentsBlock();
  const cursorRule = io.cursorRule || loadCursorRule();
  const exists = io.existsSync || fs.existsSync;
  const readFile = (p) => (io.readFileSync || fs.readFileSync)(p, "utf8");
  const targets = resolveTargets(cwd, args.flags);
  const plans = planInit(targets, {
    remove: args.flags.has("--remove"),
    block,
    cursorRule,
    readFile,
    exists,
  });
  writePlans(plans, {
    dryRun: args.flags.has("--dry-run"),
    io,
    mkdir: io.mkdirSync || fs.mkdirSync,
    writeFile: (p, data) => (io.writeFileSync || fs.writeFileSync)(p, data, "utf8"),
    unlink: io.unlinkSync || fs.unlinkSync,
    bakWrite: (p, data) => (io.writeFileSync || fs.writeFileSync)(p, data, "utf8"),
  });
  return 0;
}

async function cmdSetup(io) {
  out(io, SETUP_TEXT);
  return 0;
}

async function cmdLink(args, io) {
  const url = args.positional[1] || args.positional[0];
  if (!url || url === "link") {
    err(io, "Usage: eazyread link <url>");
    return 1;
  }
  const link = openLinkFor(url);
  if (args.flags.has("--json")) printJson(io, { link, url });
  else out(io, link);
  return 0;
}

async function cmdOpenOrShare(fileArg, args, io) {
  const cwd = io.cwd || process.cwd();
  const filePath = path.resolve(cwd, fileArg);
  const exists = io.existsSync || fs.existsSync;
  if (!exists(filePath)) {
    err(io, `File not found: ${fileArg}`);
    return 1;
  }
  if (!fileExtensionAllowed(filePath)) {
    err(io, "Please pass a .md, .markdown, or .txt file.");
    return 1;
  }
  if (args.flags.has("--share")) {
    return cmdShare(filePath, fileArg, args, io);
  }
  return cmdOpen(filePath, args, io);
}

async function cmdShare(filePath, fileLabel, args, io) {
  const stat = (io.statSync || fs.statSync)(filePath);
  if (stat.size > SHARE_MAX_BYTES) {
    err(io, "This file is larger than 200 KB, so it cannot be uploaded.");
    if (args.flags.has("--json")) {
      printJson(io, { opened: false, method: "share", error: "too_large" });
    }
    return 1;
  }
  const yes = args.flags.has("--yes");
  if (!yes) {
    const ok = await confirmShare(io, path.basename(filePath));
    if (!ok) {
      if (args.flags.has("--json")) {
        printJson(io, { opened: false, method: "share", error: "not_confirmed" });
      }
      return 1;
    }
  }
  const markdown = (io.readFileSync || fs.readFileSync)(filePath, "utf8");
  const title = titleFromFile(filePath);
  const publish = io.publishMarkdown || publishMarkdownViaMcp;
  let result;
  try {
    result = await publish({
      markdown,
      title,
      fetchImpl: io.fetch,
    });
  } catch (e) {
    err(io, `Upload failed: ${e.message || e}`);
    if (args.flags.has("--json")) {
      printJson(io, { opened: false, method: "share", error: "upload_failed" });
    }
    return 1;
  }
  const url = result && (result.read_url || result.url || result.open_link);
  if (args.flags.has("--json")) {
    printJson(io, { opened: false, method: "share", url, result });
  } else {
    out(io, `Private reading link (unlisted, expires): ${url || ""}`.trim());
    if (result && result.delete_token) {
      out(io, `Delete token (shown once): ${result.delete_token}`);
    }
  }
  return 0;
}

async function cmdOpen(filePath, args, io) {
  const platform = io.platform || process.platform;
  const json = args.flags.has("--json");
  if (args.flags.has("--link")) {
    return openViewerFallback(filePath, platform, args, io);
  }
  if (platform === "darwin") {
    const bundleId =
      (io.findMacBundleId || findMacBundleId)({
        existsSync: io.existsSync,
        home: io.home,
        mdfind: io.mdfind,
        readPlist: io.readPlist,
      }) || null;
    if (bundleId) {
      const ok = (io.openMac || defaultOpenMac)(bundleId, filePath);
      if (ok) {
        if (json) printJson(io, { opened: true, method: "app", bundleId });
        return 0;
      }
    }
  } else if (platform === "win32") {
    const exe = (io.findWindowsExe || findWindowsExe)({
      env: io.env || process.env,
      existsSync: io.existsSync,
    });
    if (exe) {
      const ok = (io.openWindows || defaultOpenWindows)(exe, filePath);
      if (ok) {
        if (json) printJson(io, { opened: true, method: "app", exe });
        return 0;
      }
    }
  }
  return openViewerFallback(filePath, platform, args, io);
}

async function openViewerFallback(filePath, platform, args, io) {
  const json = args.flags.has("--json");
  const readFile = io.readFileSync || fs.readFileSync;
  const stat = (io.statSync || fs.statSync)(filePath);
  const sizeKb = Math.ceil(stat.size / 1024);
  const finish = (msg, result) => {
    if (json) {
      err(io, msg.trimEnd());
      printJson(io, result);
    } else {
      out(io, msg);
    }
    return 0;
  };
  let built = null;
  if (stat.size <= VIEW_MAX_BYTES) {
    const text = readFile(filePath, "utf8");
    if (text.trim()) built = buildViewUrl(text, io.viewBase || VIEW_BASE);
  }
  if (built && built.url) {
    if (args.flags.has("--link")) {
      if (json) printJson(io, { opened: false, method: "view_link", url: built.url });
      else out(io, built.url);
      return 0;
    }
    const ok = (io.openBrowser || ((u) => defaultOpenBrowser(u, platform, io.env || process.env)))(built.url);
    if (ok) {
      if (json) printJson(io, { opened: true, method: "browser" });
      else {
        out(
          io,
          [
            "EazyReader is not installed, so this opened as a private reading view in your browser.",
            "Nothing was uploaded: the document stays in the link, and browsers do not send it to a server.",
            `For the full reader: EazyReader. Free for Mac and PC: ${DOWNLOAD_URL}`,
          ].join("\n") + "\n",
        );
      }
      return 0;
    }
    return finish(notInstalledMessage(platform, { linkHint: true }), {
      opened: false,
      method: "not_installed",
    });
  }
  const tooLarge = stat.size > VIEW_MAX_BYTES || (built && built.error === "too_large");
  return finish(
    notInstalledMessage(platform, {
      tooLargeKb: tooLarge ? sizeKb : 0,
      canShare: stat.size <= SHARE_MAX_BYTES,
    }),
    { opened: false, method: "not_installed", ...(tooLarge ? { error: "too_large_for_view" } : {}) },
  );
}

export async function run(argv, ioIn = {}) {
  const io = {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    ...ioIn,
  };
  const args = parseArgs(argv);
  if (args.unknown.length) {
    err(io, `Unknown option: ${args.unknown[0]}`);
    err(io, HELP);
    return 1;
  }
  // --help / -h always prints usage and writes nothing, including after a
  // subcommand such as `init --help`.
  if (args.flags.has("--help")) {
    out(io, HELP);
    return 0;
  }
  if (args.flags.has("--version") && args.positional.length === 0) {
    out(io, VERSION);
    return 0;
  }
  const cmd = args.positional[0];
  if (!cmd) {
    out(io, HELP);
    return 0;
  }
  if (cmd === "help") {
    out(io, HELP);
    return 0;
  }
  if (cmd === "init") return cmdInit(args, io);
  if (cmd === "setup") return cmdSetup(io);
  if (cmd === "link") return cmdLink(args, io);
  if (cmd === "--help" || cmd === "--version") {
    // already handled
    return 0;
  }
  return cmdOpenOrShare(cmd, args, io);
}

async function main() {
  try {
    const code = await run(process.argv.slice(2));
    process.exitCode = code;
  } catch (e) {
    process.stderr.write(`eazyread: ${e.message || e}\n`);
    process.exitCode = 1;
  }
}

function launchedAsCli() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const self = fs.realpathSync(fileURLToPath(import.meta.url));
    const given = fs.realpathSync(entry);
    return self === given;
  } catch {
    try {
      return import.meta.url === pathToFileURL(path.resolve(entry)).href;
    } catch {
      return false;
    }
  }
}

if (launchedAsCli()) {
  await main();
}
