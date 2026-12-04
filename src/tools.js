// String-in/string-out tool bodies. Adapters only translate host call shapes,
// so all behaviour worth testing lives here and in core.js.

import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import {
  callJson,
  callOcr,
  formatPages,
  formatResults,
  localPath,
  MAX_BYTES,
  MAX_LINES,
  truncateHead,
} from "./core.js";

function tooLarge(truncation, kind) {
  return `\n\n[${kind} truncated: showing ${truncation.outputLines} of ${truncation.totalLines} lines (${truncation.outputBytes} of ${truncation.totalBytes} bytes). Full content saved to: ${truncation.fullOutputPath}]`;
}

async function spill(kind, name, content) {
  const dir = await mkdtemp(join(tmpdir(), `deepseek-${kind}-`));
  const path = join(dir, name);
  await writeFile(path, content, "utf8");
  return path;
}

export async function search(params, { key, signal, env = process.env } = {}) {
  const body = { query: params.query };
  if (params.count !== undefined) body.count = params.count;
  if (params.need_content) body.need_content = true;
  if (params.ori_question) body.ori_question = params.ori_question;
  if (params.localization) body.localization = params.localization;

  const { results = [] } = await callJson("search", body, { key, signal, env });
  return formatResults(params.query, results, Boolean(params.need_content));
}

export async function fetchPage(params, { key, signal, env = process.env } = {}) {
  const page = await callJson("fetch", { url: params.url }, { key, signal, env });
  const content = page.content ?? "";
  if (!content) {
    throw new Error(`DeepSeek returned no extractable content for ${params.url} (HTTP 200, not billed).`);
  }
  const truncation = truncateHead(content, { maxLines: MAX_LINES, maxBytes: MAX_BYTES });
  let body = truncation.content;
  if (truncation.truncated) {
    // A page with no newlines can exceed the byte limit on line 1, leaving nothing to show.
    if (!body) body = content.slice(0, MAX_BYTES);
    truncation.fullOutputPath = await spill("fetch", "page.md", content);
    body += tooLarge(truncation, "Page");
  }
  return `# ${page.title || params.url}\n\n${body}`;
}

export async function ocr(params, { key, signal, env = process.env, cwd = process.cwd() } = {}) {
  const file = localPath(params.path, cwd, homedir());
  const { size } = await stat(file);
  const data = await readFile(file);
  if (data.length !== size) throw new Error(`Could not read all of ${file}.`);

  const { pages } = await callOcr(data, { key, signal, basename: basename(file), env });
  const text = formatPages(pages);
  if (!text.trim()) {
    throw new Error(`DeepSeek returned no text for ${params.path} (not billed).`);
  }
  const truncation = truncateHead(text, { maxLines: MAX_LINES, maxBytes: MAX_BYTES });
  let body = truncation.content;
  if (truncation.truncated) {
    if (!body) body = text.slice(0, MAX_BYTES);
    truncation.fullOutputPath = await spill("ocr", "text.md", text);
    body += tooLarge(truncation, "OCR result");
  }
  return body;
}
