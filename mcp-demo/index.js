import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const WORKSPACE_ROOT = path.resolve(
  process.env.MCP_WORKSPACE_ROOT || process.cwd(),
);

function resolveSafePath(userPath) {
  const resolved = path.resolve(WORKSPACE_ROOT, userPath);
  const rel = path.relative(WORKSPACE_ROOT, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(
      "Path must stay within the server working directory (workspace root).",
    );
  }
  return resolved;
}

/** Resolve `relativePath` against `baseDir`, both confined to workspace (baseDir under root, result under baseDir). */
function resolveUnderWorkspaceBase(baseDir, relativePath) {
  const baseAbs = resolveSafePath(baseDir);
  const resolved = path.resolve(baseAbs, relativePath);
  const rel = path.relative(baseAbs, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Path must stay within the given base directory.");
  }
  return resolved;
}

const baseDirSchema = z
  .string()
  .describe(
    "Directory relative to workspace root; the primary `path` is resolved relative to this directory (use `.` for workspace root).",
  );

function toolError(message) {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

function createMcpServer() {
  const server = new McpServer({
    name: "mcp-demo",
    version: "1.0.0",
  });

  server.tool(
    "echo",
    "Echo input text back to the caller",
    { text: z.string().describe("Text to echo back") },
    async ({ text }) => ({
      content: [{ type: "text", text }],
    }),
  );

  server.tool(
    "read_file",
    "Read a file as UTF-8 text or base64 (for binary). `path` is relative to `baseDir`.",
    {
      baseDir: baseDirSchema,
      path: z.string().describe("File path relative to baseDir"),
      encoding: z
        .enum(["utf8", "base64"])
        .optional()
        .describe("utf8 (default) or base64"),
    },
    async ({ baseDir, path: filePath, encoding = "utf8" }) => {
      try {
        const abs = resolveUnderWorkspaceBase(baseDir, filePath);
        const buf = await fs.readFile(abs);
        const text =
          encoding === "base64" ? buf.toString("base64") : buf.toString("utf8");
        return {
          content: [
            {
              type: "text",
              text:
                encoding === "base64"
                  ? JSON.stringify({
                      path: filePath,
                      encoding: "base64",
                      data: text,
                    })
                  : text,
            },
          ],
        };
      } catch (e) {
        return toolError(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.tool(
    "write_file",
    "Create or overwrite a file. Optionally create parent directories. `path` is relative to `baseDir`.",
    {
      baseDir: baseDirSchema,
      path: z.string().describe("File path relative to baseDir"),
      content: z
        .string()
        .describe(
          "File contents (UTF-8 text, or base64 if encoding is base64)",
        ),
      encoding: z
        .enum(["utf8", "base64"])
        .optional()
        .describe("utf8 (default) or base64"),
      createDirectories: z
        .boolean()
        .optional()
        .describe("If true, mkdir -p for parent folders first"),
    },
    async ({
      baseDir,
      path: filePath,
      content,
      encoding = "utf8",
      createDirectories = false,
    }) => {
      try {
        const abs = resolveUnderWorkspaceBase(baseDir, filePath);
        if (createDirectories) {
          await fs.mkdir(path.dirname(abs), { recursive: true });
        }
        const data =
          encoding === "base64" ? Buffer.from(content, "base64") : content;
        await fs.writeFile(
          abs,
          data,
          encoding === "base64" ? undefined : "utf8",
        );
        return {
          content: [{ type: "text", text: `Wrote ${abs} (${encoding})` }],
        };
      } catch (e) {
        return toolError(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.tool(
    "list_directory",
    "List entries in a directory (non-recursive). `path` is relative to `baseDir` (default `.` = list baseDir itself).",
    {
      baseDir: baseDirSchema,
      path: z
        .string()
        .optional()
        .describe(
          "Directory path relative to baseDir; default is '.' (i.e. list baseDir)",
        ),
    },
    async ({ baseDir, path: dirPath = "." }) => {
      try {
        console.log("baseDir", baseDir);
        const abs = resolveUnderWorkspaceBase(baseDir, dirPath);
        const names = await fs.readdir(abs, { withFileTypes: true });
        const entries = names.map((d) => ({
          name: d.name,
          isDirectory: d.isDirectory(),
          isFile: d.isFile(),
        }));
        return {
          content: [{ type: "text", text: JSON.stringify(entries, null, 2) }],
        };
      } catch (e) {
        return toolError(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.tool(
    "mkdir",
    "Create a directory. Use recursive=true for nested paths (like mkdir -p). `path` is relative to `baseDir`.",
    {
      baseDir: baseDirSchema,
      path: z.string().describe("Directory path relative to baseDir"),
      recursive: z
        .boolean()
        .optional()
        .describe("Create parent directories as needed"),
    },
    async ({ baseDir, path: dirPath, recursive = false }) => {
      try {
        const abs = resolveUnderWorkspaceBase(baseDir, dirPath);
        await fs.mkdir(abs, { recursive });
        return {
          content: [{ type: "text", text: `Created directory: ${abs}` }],
        };
      } catch (e) {
        return toolError(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.tool(
    "remove_file",
    "Delete a single file (not a directory). `path` is relative to `baseDir`.",
    {
      baseDir: baseDirSchema,
      path: z.string().describe("File path relative to baseDir"),
    },
    async ({ baseDir, path: filePath }) => {
      try {
        const abs = resolveUnderWorkspaceBase(baseDir, filePath);
        const st = await fs.lstat(abs);
        if (st.isDirectory()) {
          return toolError(
            "remove_file only deletes files; use a different tool for directories.",
          );
        }
        await fs.unlink(abs);
        return {
          content: [{ type: "text", text: `Deleted file: ${abs}` }],
        };
      } catch (e) {
        return toolError(e instanceof Error ? e.message : String(e));
      }
    },
  );

  server.tool(
    "stat_path",
    "Return file or directory metadata (size, type, mtime). `path` is relative to `baseDir`.",
    {
      baseDir: baseDirSchema,
      path: z.string().describe("Path relative to baseDir"),
    },
    async ({ baseDir, path: entryPath }) => {
      try {
        const abs = resolveUnderWorkspaceBase(baseDir, entryPath);
        const st = await fs.stat(abs);
        const info = {
          baseDir,
          path: entryPath,
          isFile: st.isFile(),
          isDirectory: st.isDirectory(),
          size: st.size,
          mtimeMs: st.mtimeMs,
        };
        return {
          content: [{ type: "text", text: JSON.stringify(info, null, 2) }],
        };
      } catch (e) {
        return toolError(e instanceof Error ? e.message : String(e));
      }
    },
  );

  return server;
}

const PORT = Number(process.env.MCP_PORT || 3333);
const HOST = process.env.MCP_HOST || "127.0.0.1";

const app = createMcpExpressApp({ host: HOST });

app.post("/mcp", async (req, res) => {
  const mcp = createMcpServer();
  try {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, req.body);
    res.on("close", () => {
      transport.close();
      mcp.close();
    });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Internal server error",
        },
        id: null,
      });
    }
  }
});

app.get("/mcp", async (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed for this stateless server (use POST).",
    },
    id: null,
  });
});

app.delete("/mcp", async (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed for this stateless server.",
    },
    id: null,
  });
});

app.listen(PORT, HOST, (error) => {
  if (error) {
    console.error(error);
    process.exit(1);
  }
  console.error(
    `mcp-demo Streamable HTTP at http://${HOST}:${PORT}/mcp (workspace root: ${WORKSPACE_ROOT})`,
  );
});
