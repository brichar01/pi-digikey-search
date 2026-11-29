/**
 * Digi-Key ProductSearch v4 pi extension.
 *
 * Registers the agent-neutral tool definitions from lib/tool.mjs, which the MCP
 * server (mcp/server.mjs) exposes to other hosts. Both tools are normal direct
 * tools and are also callable from codemode scripts as `tools.digikey_search`
 * and `tools.digikey_part`.
 *
 * The companion skill is advertised through `resources_discover`, so installing
 * this extension is enough to make the workflow available.
 */

import { fileURLToPath } from "node:url";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { formatError } from "../lib/digikey.mjs";
import { NAMESPACE, PART_TOOL, SEARCH_TOOL } from "../lib/tool.mjs";

const SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));

type SearchParameters = {
  keywords: string;
  specs?: Record<string, string | string[]>;
  manufacturer?: string;
  sort?: "stock" | "price" | "relevance";
  limit?: number;
};

type PartParameters = { number: string; manufacturer?: string };

const digikeySearchTool = defineTool({
  name: SEARCH_TOOL.name,
  label: SEARCH_TOOL.title,
  description: SEARCH_TOOL.description,
  promptSnippet: SEARCH_TOOL.promptSnippet,
  promptGuidelines: SEARCH_TOOL.guidelines,
  exposure: "direct",
  namespace: NAMESPACE,
  annotations: { ...SEARCH_TOOL.annotations },
  parameters: Type.Unsafe<SearchParameters>(SEARCH_TOOL.inputSchema),
  // Declaring an output schema makes codemode resolve tool calls to the
  // structuredContent object instead of the compact text summary.
  outputSchema: Type.Unsafe(SEARCH_TOOL.outputSchema),

  async execute(_toolCallId, params, signal) {
    try {
      const { text, result } = await SEARCH_TOOL.run(params, { signal });
      return {
        content: [{ type: "text", text }],
        details: result,
        structuredContent: result,
      };
    } catch (error) {
      throw new Error(formatError(error));
    }
  },

  renderResult(result, _options, theme) {
    const details = result.details as
      | {
          query: string;
          returnedProductCount: number;
          apiProductsCount: number;
          warning?: string[];
          warnings?: string[];
          diagnosis?: { excluded?: unknown[] };
        }
      | undefined;
    if (!details) {
      const first = result.content[0];
      return new Text(first?.type === "text" ? first.text : "", 0, 0);
    }
    const warningText =
      details.warnings && details.warnings.length > 0
        ? ` · ${theme.fg("muted", `${details.warnings.length} warning(s)`)}`
        : "";
    const diagnosisText = details.diagnosis
      ? theme.fg("muted", ` · ${details.diagnosis.excluded?.length ?? 0} excluded`)
      : "";
    return new Text(
      theme.fg("toolTitle", theme.bold(`Digi-Key: ${details.query}`)) +
        theme.fg(
          "muted",
          ` — ${details.returnedProductCount}/${details.apiProductsCount} shown${warningText}${diagnosisText}`,
        ),
      0,
      0,
    );
  },
});

const digikeyPartTool = defineTool({
  name: PART_TOOL.name,
  label: PART_TOOL.title,
  description: PART_TOOL.description,
  promptSnippet: PART_TOOL.promptSnippet,
  promptGuidelines: PART_TOOL.guidelines,
  exposure: "direct",
  namespace: NAMESPACE,
  annotations: { ...PART_TOOL.annotations },
  parameters: Type.Unsafe<PartParameters>(PART_TOOL.inputSchema),
  outputSchema: Type.Unsafe(PART_TOOL.outputSchema),

  async execute(_toolCallId, params, signal) {
    try {
      const { text, result } = await PART_TOOL.run(params, { signal });
      return {
        content: [{ type: "text", text }],
        details: result,
        structuredContent: result,
      };
    } catch (error) {
      throw new Error(formatError(error));
    }
  },

  renderResult(result, _options, theme) {
    const details = result.details as
      | { number: string; found: boolean; exclusion: string | null }
      | undefined;
    if (!details) {
      const first = result.content[0];
      return new Text(first?.type === "text" ? first.text : "", 0, 0);
    }
    const verdict = !details.found ? "not in the catalogue" : details.exclusion ?? "in stock";
    return new Text(
      theme.fg("toolTitle", theme.bold(`Digi-Key: ${details.number}`)) +
        theme.fg("muted", ` — ${verdict}`),
      0,
      0,
    );
  },
});

export default function (pi: ExtensionAPI) {
  pi.registerTool(digikeySearchTool);
  pi.registerTool(digikeyPartTool);

  // Make the skill available whenever the extension is loaded, including when
  // it is symlinked into ~/.pi/agent/extensions by install.sh.
  pi.on("resources_discover", () => ({ skillPaths: [SKILLS_DIR] }));
}
