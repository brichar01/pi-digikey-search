#!/usr/bin/env node
/**
 * Digi-Key ProductSearch v4 MCP server (stdio).
 *
 * Exposes the agent-neutral tools from lib/tool.mjs to any MCP client, such as
 * Claude Code through this repository's plugin manifest.
 */

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { formatError } from "../lib/digikey.mjs";
import { TOOLS, findTool } from "../lib/tool.mjs";

const SERVER_INFO = { name: "digikey", version: "0.1.0" };

/** @param {object} tool Entry from TOOLS. */
function toMcpTool(tool) {
  return {
    name: tool.name,
    title: tool.title,
    description: `${tool.description}\n\n${tool.guidelines.map((line) => `- ${line}`).join("\n")}`,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema,
    annotations: { title: tool.title, ...tool.annotations },
  };
}

/**
 * Build an MCP server with every Digi-Key tool registered.
 *
 * @param {{fetchImpl?: Function, env?: object}} [options] Passed to the tools, for tests.
 * @returns {Server} An unconnected server.
 */
export function createServer(options = {}) {
  const server = new Server(SERVER_INFO, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map(toMcpTool),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const tool = findTool(request.params.name);
    if (!tool) {
      return {
        content: [{ type: "text", text: `Unknown tool: ${request.params.name}` }],
        isError: true,
      };
    }
    try {
      const { text, result } = await tool.run(request.params.arguments ?? {}, {
        ...options,
        signal: extra.signal,
      });
      return { content: [{ type: "text", text }], structuredContent: result };
    } catch (error) {
      return { content: [{ type: "text", text: formatError(error) }], isError: true };
    }
  });

  return server;
}

// The `digikey-search-mcp` bin is a symlink, so compare resolved paths.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await createServer().connect(new StdioServerTransport());
}
