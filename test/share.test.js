import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { SHARE_MAX_BYTES, run } from "../bin/eazyread.js";

function harness(cwd, extra = {}) {
  let stdout = "";
  let stderr = "";
  return {
    io: {
      stdout: { write(s) { stdout += s; return true; } },
      stderr: { write(s) { stderr += s; return true; } },
      cwd,
      platform: "linux",
      isTTY: false,
      stdin: { isTTY: false },
      ...extra,
    },
    get stdout() { return stdout; },
    get stderr() { return stderr; },
  };
}

test("--share without --yes in a non-interactive shell exits 1 and uploads nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-share-"));
  fs.writeFileSync(path.join(dir, "plan.md"), "# Plan\n");
  let calls = 0;
  const fetchCalls = [];
  const h = harness(dir, {
    publishMarkdown: async () => {
      calls += 1;
      return { read_url: "https://eazyreader.ai/r/should-not-happen" };
    },
    fetch: async (url) => {
      fetchCalls.push(url);
      throw new Error("network should not be used");
    },
  });
  const code = await run(["plan.md", "--share"], h.io);
  assert.equal(code, 1);
  assert.equal(calls, 0);
  assert.equal(fetchCalls.length, 0);
  assert.match(h.stderr, /Pass --yes to confirm/);
  assert.match(h.stderr, /private, unlisted reading link/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("--share --yes calls the publisher and prints the reading link", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-share-"));
  fs.writeFileSync(path.join(dir, "plan.md"), "# Plan\n");
  const calls = [];
  const h = harness(dir, {
    publishMarkdown: async (args) => {
      calls.push(args);
      return {
        read_url: "https://eazyreader.ai/r/abc",
        delete_token: "del_test",
      };
    },
  });
  const code = await run(["plan.md", "--share", "--yes"], h.io);
  assert.equal(code, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].markdown, "# Plan\n");
  assert.equal(calls[0].title, "plan");
  assert.match(h.stdout, /https:\/\/eazyreader\.ai\/r\/abc/);
  assert.match(h.stdout, /Delete token \(shown once\): del_test/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("--share refuses files over 200 KB and uploads nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-share-"));
  const big = path.join(dir, "big.md");
  fs.writeFileSync(big, "x".repeat(SHARE_MAX_BYTES + 1));
  let calls = 0;
  const h = harness(dir, {
    publishMarkdown: async () => {
      calls += 1;
      return {};
    },
  });
  const code = await run(["big.md", "--share", "--yes"], h.io);
  assert.equal(code, 1);
  assert.equal(calls, 0);
  assert.match(h.stderr, /larger than 200 KB/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("--share on a TTY accepts an interactive y", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-share-"));
  fs.writeFileSync(path.join(dir, "plan.md"), "# Plan\n");
  let calls = 0;
  const h = harness(dir, {
    isTTY: true,
    stdin: { isTTY: true },
    ask: async () => "y",
    publishMarkdown: async () => {
      calls += 1;
      return { read_url: "https://eazyreader.ai/r/ok" };
    },
  });
  const code = await run(["plan.md", "--share"], h.io);
  assert.equal(code, 0);
  assert.equal(calls, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("--share on a TTY treats n as a refusal and uploads nothing", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eazyread-share-"));
  fs.writeFileSync(path.join(dir, "plan.md"), "# Plan\n");
  let calls = 0;
  const h = harness(dir, {
    isTTY: true,
    stdin: { isTTY: true },
    ask: async () => "n",
    publishMarkdown: async () => {
      calls += 1;
      return {};
    },
  });
  const code = await run(["plan.md", "--share"], h.io);
  assert.equal(code, 1);
  assert.equal(calls, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
