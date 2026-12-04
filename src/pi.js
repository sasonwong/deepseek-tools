// pi adapter: TypeBox is required by defineTool, so the shared JSON Schema is
// wrapped by Type.Unsafe(). The credential comes from pi's own provider store,
// falling back to DEEPSEEK_API_KEY for CI.

import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  fetchDescription,
  fetchSchema,
  ocrDescription,
  ocrSchema,
  searchDescription,
  searchSchema,
} from "./schemas.js";
import { fetchPage, ocr, search } from "./tools.js";

const schema = (jsonSchema) => Type.Unsafe(jsonSchema);

function failure(error) {
  return {
    content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
    details: {},
    isError: true,
  };
}

async function deepseekKey(ctx) {
  try {
    const key = await ctx?.modelRegistry?.getApiKeyForProvider?.("deepseek");
    if (key) return key;
  } catch {
    // fall through to the environment
  }
  return undefined;
}

export const searchTool = defineTool({
  name: "ds_search",
  label: "Web Search",
  description: searchDescription,
  parameters: schema(searchSchema),
  async execute(_toolCallId, params, signal, _onUpdate, ctx) {
    try {
      const text = await search(params, { key: await deepseekKey(ctx), signal });
      return { content: [{ type: "text", text }], details: { query: params.query } };
    } catch (error) {
      return failure(error);
    }
  },
});

export const fetchTool = defineTool({
  name: "ds_fetch",
  label: "Web Fetch",
  description: fetchDescription,
  parameters: schema(fetchSchema),
  async execute(_toolCallId, params, signal, _onUpdate, ctx) {
    try {
      const text = await fetchPage(params, { key: await deepseekKey(ctx), signal });
      return { content: [{ type: "text", text }], details: { url: params.url } };
    } catch (error) {
      return failure(error);
    }
  },
});

export const ocrTool = defineTool({
  name: "ds_ocr",
  label: "OCR",
  description: ocrDescription,
  parameters: schema(ocrSchema),
  async execute(_toolCallId, params, signal, _onUpdate, ctx) {
    try {
      const text = await ocr(params, {
        key: await deepseekKey(ctx),
        signal,
        cwd: ctx?.cwd ?? process.cwd(),
      });
      return { content: [{ type: "text", text }], details: { path: params.path } };
    } catch (error) {
      return failure(error);
    }
  },
});

export default function deepseekTools(pi) {
  pi.registerTool(searchTool);
  pi.registerTool(fetchTool);
  pi.registerTool(ocrTool);
}
