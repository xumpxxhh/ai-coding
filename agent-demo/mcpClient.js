import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

/**
 * @typedef {object} McpConfigStdio
 * @property {"stdio"} transport
 * @property {{ command: string, args?: string[], cwd?: string, env?: Record<string, string> }} stdio
 */

/**
 * @typedef {object} McpConfigHttp
 * @property {"http"} transport
 * @property {{ url: string }} http
 */

/** @param {string} baseDir */
export async function loadMcpConfig(baseDir) {
  if (process.env.MCP_CONFIG) {
    const raw = await readFile(process.env.MCP_CONFIG, "utf8");
    return JSON.parse(raw);
  }
  const candidates = [
    join(baseDir, "mcp.config.json"),
    join(baseDir, "mcp.config.http.json"),
  ];
  for (const configPath of candidates) {
    try {
      const raw = await readFile(configPath, "utf8");
      return JSON.parse(raw);
    } catch (e) {
      if (e && typeof e === "object" && "code" in e && e.code === "ENOENT") continue;
      throw e;
    }
  }
  return null;
}

/**
 * @param {import('@modelcontextprotocol/sdk/types.js').Tool[]} tools
 * @returns {Array<{ type: 'function', function: { name: string, description: string, parameters: object } }>}
 */
export function mcpToolsToOpenAITools(tools) {
  return tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description ?? "",
      parameters:
        t.inputSchema && Object.keys(t.inputSchema).length > 0
          ? t.inputSchema
          : { type: "object", properties: {}, additionalProperties: true },
    },
  }));
}

/**
 * 写入日志用的简化 tools 结构（与 exp / ttt 示例接近）
 * @param {import('@modelcontextprotocol/sdk/types.js').Tool[]} tools
 */
export function mcpToolsToPayloadTools(tools) {
  return tools.map((t) => {
    const schema = t.inputSchema ?? { type: "object", properties: {} };
    const props = schema.properties && typeof schema.properties === "object" ? schema.properties : {};
    /** @type {Record<string, { type?: string, description?: string }>} */
    const parameters = {};
    for (const [key, val] of Object.entries(props)) {
      if (val && typeof val === "object") {
        parameters[key] = {
          type: typeof val.type === "string" ? val.type : undefined,
          description: typeof val.description === "string" ? val.description : undefined,
        };
      }
    }
    return {
      name: t.name,
      description: t.description ?? "",
      parameters,
    };
  });
}

/**
 * @param {import('@modelcontextprotocol/sdk/types.js').CallToolResult} result
 */
export function formatMcpToolResult(result) {
  if (result.isError) {
    const msg =
      result.content
        ?.map((c) => (c.type === "text" ? c.text : JSON.stringify(c)))
        .join("\n") ?? "";
    return msg || JSON.stringify(result);
  }
  return (
    result.content
      ?.map((c) => (c.type === "text" ? c.text : JSON.stringify(c)))
      .join("\n") ?? JSON.stringify(result)
  );
}

/**
 * @param {McpConfigStdio | McpConfigHttp} config
 */
export async function connectMcp(config) {
  const client = new Client({ name: "demo-chat", version: "1.0.0" });
  client.onerror = (err) => {
    console.error("[MCP client]", err);
  };

  let transport;
  if (config.transport === "http") {
    const url = config.http?.url;
    if (!url) throw new Error("mcp.config.json: http.url 必填");
    transport = new StreamableHTTPClientTransport(new URL(url));
  } else {
    const s = config.stdio;
    if (!s?.command) throw new Error("mcp.config.json: stdio.command 必填");
    transport = new StdioClientTransport({
      command: s.command,
      args: s.args ?? [],
      cwd: s.cwd,
      env: s.env ? { ...process.env, ...s.env } : undefined,
      stderr: "inherit",
    });
  }

  await client.connect(transport);
  const { tools } = await client.listTools();

  return {
    client,
    transport,
    /** @type {import('@modelcontextprotocol/sdk/types.js').Tool[]} */
    tools,
    async callTool(name, args) {
      return client.callTool({
        name,
        arguments: args && typeof args === "object" ? args : {},
      });
    },
    async disconnect() {
      await transport.close();
    },
  };
}
