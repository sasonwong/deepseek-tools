import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_BYTES,
  DeepSeekError,
  callJson,
  formatPages,
  formatResults,
  localPath,
  resolveKey,
  stripLayout,
  truncate,
  truncateHead,
} from "../src/core.js";

const withFetch = async (impl, fn) => {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
};

test("resolveKey reads DEEPSEEK_API_KEY and refuses to guess", () => {
  assert.equal(resolveKey({ DEEPSEEK_API_KEY: " sk-test " }), "sk-test");
  assert.throws(() => resolveKey({}), DeepSeekError);
});

test("truncate marks what was cut", () => {
  assert.equal(truncate("abc", 5), "abc");
  assert.match(truncate("abcdef", 3), /^abc… \(3 more chars/);
});

test("truncateHead keeps whole lines under both caps", () => {
  const text = "a\nb\nc";
  assert.deepEqual(truncateHead(text, { maxLines: 10, maxBytes: 100 }), {
    content: text,
    truncated: false,
    totalLines: 3,
    outputLines: 3,
  });

  const byLines = truncateHead(text, { maxLines: 2, maxBytes: 100 });
  assert.equal(byLines.content, "a\nb");
  assert.equal(byLines.truncated, true);
  assert.equal(byLines.totalLines, 3);
});

test("truncateHead still returns bytes for a single oversized line", () => {
  const long = "x".repeat(200);
  const result = truncateHead(long, { maxLines: 10, maxBytes: 50 });
  assert.equal(result.truncated, true);
  assert.equal(result.content.length, 50);
  assert.equal(result.totalBytes, 200);
});

test("truncateHead measures bytes, not code units", () => {
  const text = "中".repeat(20); // 60 bytes, no newline: the fallback path
  const result = truncateHead(text, { maxLines: 10, maxBytes: 7 });
  assert.equal(result.truncated, true);
  assert.equal(result.content, "中中");
  assert.equal(result.outputBytes, 6);
});

test("formatResults renders meta and optional content", () => {
  const results = [
    {
      title: "T",
      url: "https://example.com",
      snippet: "S",
      summary: "Sum",
      site_name: "Example",
      date: "2026-01-02T00:00:00Z",
      authority: 3,
      rerank_score: 1.5,
      content: "y".repeat(2_500),
    },
  ];
  const plain = formatResults("q", results, false);
  assert.match(plain, /^1 result for "q"/);
  assert.match(plain, /authority 3\/4 · relevance 1\.50/);
  assert.match(plain, /2026-01-02/);
  assert.doesNotMatch(plain, /content:/);

  const withContent = formatResults("q", results, true);
  assert.match(withContent, /content: y{2000}…/);
});

test("formatResults says so when nothing matched", () => {
  assert.equal(formatResults("q", [], false), 'No results for "q".');
});

test("stripLayout drops geometry but keeps words", () => {
  const wrapped = "<\uFF5Cref\uFF5C>hello<\uFF5C/ref\uFF5C><\uFF5Cbox\uFF5C>[[1,2,3,4]]<\uFF5C/box\uFF5C> world";
  assert.equal(stripLayout(wrapped), "hello world");
});

test("localPath expands ~ and resolves relatives", () => {
  assert.equal(localPath("~", "/cwd", "/home/u"), "/home/u");
  assert.equal(localPath("~/a.pdf", "/cwd", "/home/u"), "/home/u/a.pdf");
  assert.equal(localPath("/abs/a.pdf", "/cwd", "/home/u"), "/abs/a.pdf");
  assert.equal(localPath("a.pdf", "/cwd", "/home/u"), "/cwd/a.pdf");
});

test("formatPages numbers pages and marks empty ones", () => {
  const rendered = formatPages([
    { index: 0, text: "first" },
    { index: 1, text: "  " },
  ]);
  assert.match(rendered, /## Page 1\n\nfirst/);
  assert.match(rendered, /## Page 2\n\n\(no text\)/);
});

test("callJson retries once on a retryable status", async () => {
  let calls = 0;
  const body = await withFetch(
    async () => {
      calls++;
      return calls === 1
        ? new Response(JSON.stringify({ error: { message: "busy" } }), { status: 503 })
        : new Response(JSON.stringify({ results: [] }), { status: 200 });
    },
    () => callJson("search", { query: "q" }, { key: "sk-test" }),
  );
  assert.equal(calls, 2);
  assert.deepEqual(body, { results: [] });
});

test("callJson does not retry a client error and keeps the API message", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      withFetch(
        async () => {
          calls++;
          return new Response(JSON.stringify({ error: { message: "bad query" } }), { status: 400 });
        },
        () => callJson("search", { query: "" }, { key: "sk-test" }),
      ),
    (error) => error instanceof DeepSeekError && error.status === 400 && /bad query/.test(error.message),
  );
  assert.equal(calls, 1);
});

test("callJson rejects a 200 response that is not JSON", async () => {
  await assert.rejects(
    () => withFetch(async () => new Response("<html>", { status: 200 }), () => callJson("fetch", {}, { key: "sk-test" })),
    /invalid JSON/,
  );
});

test("the byte cap matches the documented 50 KiB", () => {
  assert.equal(MAX_BYTES, 50 * 1024);
});

test("storedApiKey reads an api or oauth entry and shrugs off bad files", async () => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { storedApiKey, firstKey } = await import("../src/core.js");

  const dir = await mkdtemp(join(tmpdir(), "ds-auth-"));
  const file = join(dir, "auth.json");
  await writeFile(file, JSON.stringify({ deepseek: { type: "api", key: "sk-from-file" }, oauth: { access: "tok" } }));

  assert.equal(storedApiKey(file, "deepseek"), "sk-from-file");
  assert.equal(storedApiKey(file, "oauth"), "tok");
  assert.equal(storedApiKey(file, "missing"), undefined);
  assert.equal(storedApiKey(join(dir, "nope.json"), "deepseek"), undefined);

  await writeFile(file, "not json");
  assert.equal(storedApiKey(file, "deepseek"), undefined);

  assert.equal(firstKey(undefined, "  ", "sk-env"), "sk-env");
  assert.equal(firstKey(), undefined);
});
