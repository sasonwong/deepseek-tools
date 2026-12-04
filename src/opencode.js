// OpenCode adapter. OpenCode 2 registers tools through the v2 plugin API
// (Plugin.define + ctx.tool.transform); the v1 `server()` hooks no longer
// register tools. ds_fetch is omitted here: OpenCode ships a webfetch tool.

import { homedir } from "node:os";
import { join } from "node:path";
import { Plugin } from "@opencode/plugin";
import { firstKey, storedApiKey } from "./core.js";
import { ocrDescription, ocrSchema, searchDescription, searchSchema } from "./schemas.js";
import { ocr, search } from "./tools.js";

// OpenCode never hands stored credentials to plugins through its API, but its
// auth store is a documented file; reuse the key `opencode auth login` saved.
const dataDir = process.env.XDG_DATA_HOME
  ? join(process.env.XDG_DATA_HOME, "opencode")
  : join(homedir(), ".local", "share", "opencode");

function credential(options) {
  const key = firstKey(options?.apiKey, process.env.DEEPSEEK_API_KEY, storedApiKey(join(dataDir, "auth.json"), "deepseek"));
  if (!key) {
    throw new Error(
      "No DeepSeek credential: run `opencode auth login deepseek`, set DEEPSEEK_API_KEY, or pass options.apiKey in the plugins entry.",
    );
  }
  return key;
}

async function run(action) {
  try {
    return { content: await action() };
  } catch (error) {
    return { content: `Error: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export default Plugin.define({
  id: "deepseek-tools",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.add({
        name: "ds_search",
        description: searchDescription,
        input: searchSchema,
        options: { codemode: false },
        execute: (input, toolContext) =>
          run(() => search(input, { key: credential(ctx.options), signal: toolContext?.abort })),
      });

      editor.add({
        name: "ds_ocr",
        description: ocrDescription,
        input: ocrSchema,
        options: { codemode: false },
        execute: (input, toolContext) =>
          run(() =>
            ocr(input, {
              key: credential(ctx.options),
              signal: toolContext?.abort,
              cwd: toolContext?.directory ?? process.cwd(),
            }),
          ),
      });
    });
  },
});
