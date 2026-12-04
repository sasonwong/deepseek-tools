# deepseek-tools

DeepSeek's web search, page fetch and OCR as agent tools, for **pi** and **OpenCode** only. One core, two thin adapters, one JSON Schema source.

| Tool | pi | OpenCode | What it does |
|---|---|---|---|
| `ds_search` | ✅ | ✅ | Ranked web results with URL, summary, date, authority tier, relevance score, optional page body |
| `ds_fetch` | ✅ | — | One page as Markdown, capped like a file read; overflow goes to a temp file |
| `ds_ocr` | ✅ | ✅ | Local PDF / Word / PowerPoint / image → text, page by page |

OpenCode already ships `webfetch`, so its adapter registers only search and OCR.

## Install

Not published to npm (`"private": true`). Clone it and point both hosts at the checkout:

```bash
git clone https://github.com/sasonwong/deepseek-tools
```

**pi** — the package declares `pi.extensions`, so pi needs only the path:

```bash
pi install /path/to/deepseek-tools
```

That writes the path into `settings.json`; a `~`-relative path also resolves.

**OpenCode** — `plugins` accepts a plugin directory:

```json
{
  "plugins": ["/path/to/deepseek-tools"]
}
```

A `git:` spec does not work for OpenCode plugins: its installer resolves npm names and directories, not git URLs.

## Credential

Both adapters reuse a credential the host already has, so nothing extra is needed once the `deepseek` provider is logged in.

| Host | Resolution order |
|---|---|
| pi | pi's `deepseek` provider credential, then `DEEPSEEK_API_KEY` |
| OpenCode | `options.apiKey` in the plugins entry, then `DEEPSEEK_API_KEY`, then the key `opencode auth login deepseek` stored in OpenCode's `auth.json` |

OpenCode does not expose stored credentials to plugins through its API, so the adapter reads the documented auth store file (`$XDG_DATA_HOME/opencode/auth.json`, default `~/.local/share/opencode/auth.json`). A missing or unreadable file just means "ask the other sources".

## Billing

These are DeepSeek's own tool APIs, not a model call. Search and fetch are billed per successful request, OCR per recognised page; failed requests, empty search results and empty OCR output are free. Check the current prices on DeepSeek's site before pointing this at a large job.

## Why the schemas live in one place

pi needs TypeBox schemas and OpenCode takes JSON Schema. TypeBox schemas *are* JSON Schema, so the source of truth is a plain JSON Schema object in `src/schemas.js`; the pi adapter wraps it with `Type.Unsafe()` and OpenCode receives it unchanged. Descriptions, defaults and limits therefore cannot drift between hosts.

## Development

```bash
node --test
```

- `src/core.js` — API calls, retry policy, formatting, byte-accurate truncation. Host-agnostic.
- `src/tools.js` — the three tool bodies, string in / string out. Host-agnostic.
- `src/schemas.js` — parameter schemas and descriptions.
- `src/pi.js`, `src/opencode.js` — adapters only: they translate host call shapes and nothing else.

Adapters cannot be unit-tested outside a host: `@earendil-works/pi-coding-agent`, `typebox` and `@opencode/plugin` are provided by the host process and must stay out of `dependencies`.

## Known host coupling

- pi: `defineTool`, `pi.registerTool`, `ctx.modelRegistry.getApiKeyForProvider`.
- OpenCode 2: `Plugin.define` + `ctx.tool.transform(editor => editor.add(...))`. The OpenCode 1 `server()` + `tool()` shape does not register tools on 2.x.

Both are internal-ish APIs; a host upgrade can break an adapter without breaking the core.

## License

MIT — see [LICENSE](LICENSE).
