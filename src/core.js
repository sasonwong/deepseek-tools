// Host-agnostic core: DeepSeek's tool APIs (search, fetch, OCR).
//
// Endpoints: POST {ENDPOINT}/search and {ENDPOINT}/fetch take JSON; {ENDPOINT}/ocr
// takes multipart/form-data. All three are read-only and billed per successful
// request, so every failure path here must leave no partial result behind.

import { readFileSync } from "node:fs";

export const ENDPOINT = "https://api.deepseek.com/v1/tools";
export const TIMEOUT_MS = 60_000;
export const OCR_TIMEOUT_MS = 200_000;
export const OCR_MAX_BYTES = 100 * 1024 * 1024;
export const MAX_CONTENT_CHARS = 2_000;
// Same caps pi's read tool uses, so a fetched page behaves like a read file.
export const MAX_LINES = 2_000;
export const MAX_BYTES = 50 * 1024;

const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504]);

export class DeepSeekError extends Error {
  constructor(message, { status } = {}) {
    super(message);
    this.name = "DeepSeekError";
    this.status = status;
  }
}

/**
 * Read a credential an agent host already stores, e.g. OpenCode's auth.json.
 * `api` entries carry `key`, OAuth entries an `access` token. Missing or
 * malformed files mean "no credential here", never a crash.
 */
export function storedApiKey(file, provider) {
  try {
    const entry = JSON.parse(readFileSync(file, "utf8"))[provider];
    const key = entry?.key ?? entry?.access;
    return typeof key === "string" && key ? key : undefined;
  } catch {
    return undefined;
  }
}

/** Env var first, so a public install never depends on another tool's private files. */
export function resolveKey(env = process.env) {
  const key = env.DEEPSEEK_API_KEY?.trim();
  if (!key) {
    throw new DeepSeekError("No DeepSeek API key: set DEEPSEEK_API_KEY.");
  }
  return key;
}

/** First source that yields a key wins; adapters pass what their host offers. */
export function firstKey(...candidates) {
  for (const candidate of candidates) {
    const key = typeof candidate === "string" ? candidate.trim() : "";
    if (key) return key;
  }
  return undefined;
}

function messageFromBody(text, fallback) {
  try {
    return String(JSON.parse(text)?.error?.message ?? fallback);
  } catch {
    return fallback;
  }
}

async function post(operation, body, { key, signal, headers }) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${ENDPOINT}/${operation}`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, ...headers },
      body,
      signal: requestSignal,
    });
    const text = await response.text();
    if (response.ok) return text;

    const detail = messageFromBody(text, text.slice(0, 300));
    // One retry, and only for statuses that mean "try again", never for a bad request.
    if (attempt === 1 && RETRY_STATUS.has(response.status)) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      continue;
    }
    throw new DeepSeekError(`DeepSeek ${operation} failed: HTTP ${response.status} ${detail}`, {
      status: response.status,
    });
  }
}

/** `operation` is "search" or "fetch"; both take a JSON body. */
export async function callJson(operation, body, { key, signal } = {}) {
  const text = await post(operation, JSON.stringify(body), {
    key: key ?? resolveKey(),
    signal,
    headers: { "content-type": "application/json" },
  });
  try {
    return JSON.parse(text);
  } catch {
    throw new DeepSeekError(`DeepSeek ${operation} returned invalid JSON.`);
  }
}

export function truncate(text, max) {
  return text.length <= max ? text : `${text.slice(0, max)}… (${text.length - max} more chars, use ds_fetch for the full page)`;
}

export function formatResults(query, results, withContent) {
  if (results.length === 0) return `No results for "${query}".`;
  const blocks = results.map((result, index) => {
    const meta = [
      result.site_name,
      result.date?.slice(0, 10),
      result.authority != null && result.authority >= 0 ? `authority ${result.authority}/4` : undefined,
      result.rerank_score != null ? `relevance ${result.rerank_score.toFixed(2)}` : undefined,
    ]
      .filter(Boolean)
      .join(" · ");
    const lines = [`${index + 1}. ${result.title}`, `   ${result.url}`, meta && `   ${meta}`];
    if (result.snippet) lines.push(`   ${result.snippet}`);
    if (result.summary) lines.push(`   ${result.summary}`);
    if (withContent) lines.push(`   content: ${result.content ? truncate(result.content, MAX_CONTENT_CHARS) : "(unavailable)"}`);
    return lines.filter(Boolean).join("\n");
  });
  return `${results.length} result${results.length === 1 ? "" : "s"} for "${query}"\n\n${blocks.join("\n\n")}`;
}

/**
 * Keep whole lines up to both caps. A single line longer than maxBytes still
 * yields something: callers rely on non-empty output for one-line pages.
 */
export function truncateHead(text, { maxLines = MAX_LINES, maxBytes = MAX_BYTES } = {}) {
  const lines = text.split("\n");
  const kept = [];
  let bytes = 0;
  let truncated = false;
  for (const line of lines) {
    const size = Buffer.byteLength(line) + 1;
    if (kept.length >= maxLines || bytes + size > maxBytes) {
      truncated = true;
      break;
    }
    kept.push(line);
    bytes += size;
  }
  if (!truncated && kept.length === lines.length) {
    return { content: text, truncated: false, totalLines: lines.length, outputLines: lines.length };
  }
  let content = kept.join("\n");
  if (!content) {
    // Slice by code unit first, then walk back until the byte cap holds: a
    // multibyte character must never push the fallback over maxBytes.
    content = text.slice(0, maxBytes);
    while (content && Buffer.byteLength(content) > maxBytes) content = content.slice(0, -1);
  }
  return {
    content,
    truncated: true,
    totalLines: lines.length,
    outputLines: kept.length,
    totalBytes: Buffer.byteLength(text),
    outputBytes: Buffer.byteLength(content),
  };
}

/** OCR wraps text in <|ref|>…<|/ref|><|box|>coords<|/box|> tokens; keep the words. */
export function stripLayout(text) {
  return text
    .replace(/<\uFF5Cref\uFF5C>(.*?)<\uFF5C\/ref\uFF5C>(?:<\uFF5Cbox\uFF5C>\[\[[^\]]*\]\]<\uFF5C\/box\uFF5C>)?/g, "$1")
    .replace(/<\uFF5Cbox\uFF5C>[^<]*<\uFF5C\/box\uFF5C>/g, "");
}

/** Local path as the user typed it (absolute, ~/…, or relative to cwd). */
export function localPath(input, cwd, homedir) {
  if (input === "~") return homedir;
  if (input.startsWith("~/")) return `${homedir}/${input.slice(2)}`;
  return input.startsWith("/") ? input : `${cwd}/${input}`;
}

/**
 * Upload one file and return its pages with layout tokens stripped.
 * Text may arrive as a string or as text parts; both shapes are real responses.
 */
export async function callOcr(file, { key, signal, basename } = {}) {
  if (file.length > OCR_MAX_BYTES) {
    throw new DeepSeekError(`File is ${file.length} bytes; DeepSeek OCR accepts at most 100 MiB.`);
  }
  const form = new FormData();
  form.append("purpose", "text_recognition");
  form.append("file", new Blob([file]), basename ?? "upload");

  const timeout = AbortSignal.timeout(OCR_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetch(`${ENDPOINT}/ocr`, {
    method: "POST",
    headers: { authorization: `Bearer ${key ?? resolveKey()}` },
    body: form,
    signal: requestSignal,
  });
  const body = await response.text();
  if (!response.ok) {
    throw new DeepSeekError(`DeepSeek OCR failed: HTTP ${response.status} ${messageFromBody(body, body.slice(0, 300))}`, {
      status: response.status,
    });
  }
  // The service sends keep-alive newlines before the JSON; JSON.parse skips whitespace.
  const parsed = JSON.parse(body);
  if (parsed.error) throw new DeepSeekError(`DeepSeek OCR failed: ${parsed.error.message ?? "unknown error"}`);
  const pages = (parsed.pages ?? []).map((page) => ({
    index: page.index,
    text: stripLayout(page.text ?? ""),
    finish_reason: page.finish_reason,
  }));
  return { pages, pageCount: parsed.page_count ?? pages.length };
}

export function formatPages(pages) {
  return pages.map((page) => `## Page ${(page.index ?? 0) + 1}\n\n${page.text.trim() || "(no text)"}`).join("\n\n");
}
