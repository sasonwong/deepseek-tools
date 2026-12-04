import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fetchPage, ocr, search } from "../src/tools.js";

/** Capture what the adapter sent, then answer with `body`. */
const mockFetch = (body, { status = 200 } = {}) => {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  impl.calls = calls;
  return impl;
};

const withFetch = async (impl, fn) => {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
};

test("search forwards only the params the caller set", async () => {
  const impl = mockFetch({ results: [] });
  const text = await withFetch(impl, () => search({ query: "rust", count: 3 }, { key: "sk-test" }));
  assert.equal(text, 'No results for "rust".');
  const sent = JSON.parse(impl.calls[0].init.body);
  assert.deepEqual(sent, { query: "rust", count: 3 });
  assert.equal(impl.calls[0].url, "https://api.deepseek.com/v1/tools/search");
  assert.equal(impl.calls[0].init.headers.authorization, "Bearer sk-test");
});

test("search passes need_content and ori_question through", async () => {
  const impl = mockFetch({ results: [{ title: "T", url: "https://e", content: "body" }] });
  const text = await withFetch(impl, () =>
    search({ query: "q", need_content: true, ori_question: "why" }, { key: "sk-test" }),
  );
  const sent = JSON.parse(impl.calls[0].init.body);
  assert.equal(sent.need_content, true);
  assert.equal(sent.ori_question, "why");
  assert.match(text, /content: body/);
});

test("fetchPage titles the page and spills overflow to a temp file", async () => {
  const page = "line\n".repeat(3_000); // over the 2000-line cap
  const impl = mockFetch({ title: "Title", content: page });
  const text = await withFetch(impl, () => fetchPage({ url: "https://e" }, { key: "sk-test" }));
  assert.match(text, /^# Title\n\n/);
  assert.match(text, /Full content saved to: \/tmp\/deepseek-fetch-/);
});

test("fetchPage fails loudly on an empty page", async () => {
  const impl = mockFetch({ title: "T", content: "" });
  await assert.rejects(() => withFetch(impl, () => fetchPage({ url: "https://e" }, { key: "sk-test" })), /no extractable content/);
});

test("ocr uploads the file and strips layout tokens", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ds-ocr-test-"));
  const file = join(dir, "page.png");
  await writeFile(file, "not-really-a-png");

  const impl = mockFetch({
    page_count: 1,
    pages: [{ index: 0, text: "<\uFF5Cref\uFF5C>Hello<\uFF5C/ref\uFF5C><\uFF5Cbox\uFF5C>[[1,2,3,4]]<\uFF5C/box\uFF5C>" }],
  });
  const text = await withFetch(impl, () => ocr({ path: file }, { key: "sk-test" }));

  assert.match(text, /## Page 1\n\nHello/);
  const form = impl.calls[0].init.body;
  assert.ok(form instanceof FormData);
  assert.equal(form.get("purpose"), "text_recognition");
  assert.equal(impl.calls[0].url, "https://api.deepseek.com/v1/tools/ocr");
});

test("ocr reports an API-level error object", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ds-ocr-test-"));
  const file = join(dir, "page.png");
  await writeFile(file, "x");
  const impl = mockFetch({ error: { message: "unsupported format" } });
  await assert.rejects(() => withFetch(impl, () => ocr({ path: file }, { key: "sk-test" })), /unsupported format/);
});

test("ocr rejects a missing file before spending a request", async () => {
  const impl = mockFetch({ pages: [] });
  await assert.rejects(() => withFetch(impl, () => ocr({ path: "/nope/none.png" }, { key: "sk-test" })), /ENOENT/);
  assert.equal(impl.calls.length, 0);
});
