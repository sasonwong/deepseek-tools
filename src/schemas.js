// Tool parameter schemas: one JSON Schema source, shared by both adapters.
// pi wraps it with Type.Unsafe(), OpenCode takes it as `input` verbatim.

export const searchSchema = {
  type: "object",
  properties: {
    query: {
      type: "string",
      minLength: 1,
      maxLength: 128,
      description:
        'Search query, 1-128 characters. Supports operators: site:github.com, OR, -site:example.com, -word, -"exact phrase", "exact phrase", lang:zh,en, after:2025 or after:2025-01-01, before:2026 or before:2026-06-01.',
    },
    count: {
      type: "integer",
      minimum: 1,
      maximum: 50,
      description: "Results to return, 1-50. Default 10.",
    },
    need_content: {
      type: "boolean",
      description:
        "Also return each result's page body, capped at 2000 chars; use ds_fetch for the full page. Larger, and not always available.",
    },
    ori_question: {
      type: "string",
      maxLength: 128,
      description: "The user's original question that led to this search, up to 128 characters. Improves query understanding.",
    },
    localization: {
      type: "string",
      description: "An IP address used to localize results.",
    },
  },
  required: ["query"],
  additionalProperties: false,
};

export const fetchSchema = {
  type: "object",
  properties: {
    url: {
      type: "string",
      maxLength: 8192,
      description: "HTTP(S) page URL, up to 8192 characters. No credentials in the URL.",
    },
  },
  required: ["url"],
  additionalProperties: false,
};

export const ocrSchema = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description:
        "Local file: absolute, ~/…, or relative to the cwd. PDF, Word (DOC/DOCX), PowerPoint (PPT/PPTX) or image (PNG/JPEG/WebP/GIF/BMP/TIFF), up to 100 MiB and 1,000 pages; the format is detected from the file content.",
    },
  },
  required: ["path"],
  additionalProperties: false,
};

export const searchDescription =
  "Search the live web with DeepSeek's search engine and get ranked results with URLs, summaries, optional page content, publication dates and authority tiers. Each result shows authority (0-4, -1 hidden as unknown) and relevance (rerank score 0-3); authority >=3 and relevance >=1.5 mark high-quality sources. No chat model is called.";

export const fetchDescription =
  "Fetch a web page through DeepSeek and return its title and Markdown body. Output is capped at 2000 lines / 50.0KB; longer pages are saved to a temp file. Fails on blocked, unreachable, content-type-unsupported or content-less URLs; fall back to curl then.";

export const ocrDescription =
  "Extract text from a local PDF, Word, PowerPoint or image file with DeepSeek OCR, page by page. Billed per recognized page ($0.225/1,000; failures are free), so prefer the built-in read or pdftotext for plain-text files. Output is capped at 2000 lines / 50.0KB; longer results are saved to a temp file.";
