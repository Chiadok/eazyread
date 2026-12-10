# eazyread

[![npm](https://img.shields.io/npm/v/eazyread)](https://www.npmjs.com/package/eazyread) [![license](https://img.shields.io/npm/l/eazyread)](LICENSE) [![node](https://img.shields.io/node/v/eazyread)](package.json)

Make your coding agent hand you readable Markdown, not raw `#` and `*` in a terminal.

```bash
npx eazyread init
```

One command adds a short block to AGENTS.md. After that, Claude Code, Cursor, Codex and Gemini CLI save long plans and specs as `.md` and open them in [EazyReader](https://eazyreader.ai). Preview the change first with `--dry-run`. Undo it with `--remove`. No telemetry, no runtime dependencies, Node 18 or later.

![EazyReader reading a Markdown document in a calm reading view](https://raw.githubusercontent.com/Chiadok/eazyreader/main/docs/screenshots/app-window.png)

Try it with nothing installed: `npx eazyread plan.md --link` prints a private reading link for any file up to 64 KB. The file is packed into the link after the `#`, which browsers never send to a server.

<details><summary>What init writes</summary>

```
<!-- eazyreader:start -->
## Eazyread long docs for people
   - Run `npx eazyread <file>`. It works for a local file with no public URL.
<!-- eazyreader:end -->
```

Add `--claude`, `--cursor` or `--gemini` to write those files too.

</details>

## What it tells your agent

- Save long human-facing docs as Markdown.
- Run `npx eazyread <file>` to open them in EazyReader, including local files with no public URL.
- Do not do this for short replies, diffs, or code-only answers.
- Never upload a document without your yes.

## Open a file

```bash
npx eazyread plan.md        # open plan.md in EazyReader
npx eazyread plan.md --link # print the browser reading link instead of opening it
npx eazyread setup          # print the one-line installs for skills and MCP
npx eazyread link <url>     # print an Open in EazyReader link
```

Building an app on the Vercel AI SDK? See [@eazyreader/ai-sdk](https://www.npmjs.com/package/@eazyreader/ai-sdk).

If the EazyReader app is installed, `npx eazyread plan.md` opens the local file there. If not, it opens a private reading view at eazyreader.ai/view in your browser for files up to 64 KB. The document is packed into the link itself, and browsers never send that part of a link to a server, so nothing is uploaded. Longer files print how to get the app instead. This package has no usage tracking.

`npx eazyread plan.md --share` uploads the file to eazyreader.ai and prints a private, unlisted reading link that expires. It asks first. Nothing else in this package uses the network.

EazyReader is free for Mac and PC: https://eazyreader.ai/#download. Browser extensions for Chrome and Firefox: https://eazyreader.ai/extension. Safari is coming soon.

- Site: https://eazyreader.ai
- Agent setup: https://eazyreader.ai/agents
- Source: https://github.com/Chiadok/eazyread
- Issues: https://github.com/Chiadok/eazyread/issues

MIT. EazyReader is a trademark of Dataholm LLC.
