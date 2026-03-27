import * as readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { ChatOpenAI } from "@langchain/openai";
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from "@langchain/core/prompts";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";

import {
  connectMcp,
  formatMcpToolResult,
  loadMcpConfig,
  mcpToolsToOpenAITools,
  mcpToolsToPayloadTools,
} from "./mcpClient.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * 项目工作目录：默认为本文件所在目录；可通过环境变量 PROJECT_WORKDIR 覆盖（便于与终端 cwd 对齐）。
 * MCP 文件类工具调用时应在系统提示中知会模型使用该路径。
 */
const PROJECT_WORKDIR = resolve(
  process.env.PROJECT_WORKDIR?.trim() || __dirname,
);

const MODEL_ID = "glm-4-7-251222";

function buildSystemPrompt(workspaceRoot) {
  return [
    "你是一个精通 LangChain 开发的助手。",
    "",
    "【项目工作目录与 MCP 文件操作】",
    "当通过 MCP 调用与本地文件相关的工具（读/写文件、列目录、搜索文件、在指定根目录下访问资源等）时，必须把下面给出的「工作区绝对路径」传给工具：",
    "- 若工具参数中有 root、workspace、workspace_root、target_directory、allowed_directory、project_root 或服务器文档要求的「根目录 / 工作区」等字段，应填入该路径；",
    "- 若工具只接受相对路径，则一律相对于该目录解释，不要改写成其他盘符或父级目录；",
    "- 不要把该路径截断或省略，按原样传递（含 Windows 反斜杠亦可）。",
    "",
    `工作区绝对路径：${workspaceRoot}`,
  ].join("\n");
}

const SYSTEM_PROMPT = buildSystemPrompt(PROJECT_WORKDIR);
const MAX_TOOL_ROUNDS = 8;

const LOG_DIR = join(__dirname, "logs");
const REQUEST_LOG_PATH = join(LOG_DIR, "request.json");
const RESPONSE_LOG_PATH = join(LOG_DIR, "response.json");

async function ensureLogDir() {
  await mkdir(LOG_DIR, { recursive: true });
}

/**
 * @param {import("@langchain/core/messages").BaseMessage} msg
 */
function baseMessageToPayloadMessage(msg) {
  const type =
    typeof msg.getType === "function"
      ? msg.getType()
      : (msg._getType?.() ?? "unknown");
  const role =
    type === "human"
      ? "user"
      : type === "ai"
        ? "assistant"
        : type === "system"
          ? "system"
          : type;
  const content = chunkContentToText(msg.content);
  return { role, content };
}

function chunkContentToText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === "string" ? p : (p?.text ?? "")))
      .join("");
  }
  return "";
}

/** @param {Array<{role: string, content: string}>} messages @param {unknown[]} toolsForPayload */
async function writeRequestPayload(messages, toolsForPayload) {
  const payload = {
    model: MODEL_ID,
    system: SYSTEM_PROMPT,
    tools: toolsForPayload,
    messages,
  };
  await ensureLogDir();
  await writeFile(REQUEST_LOG_PATH, JSON.stringify(payload, null, 2), "utf8");
}

/**
 * mcpTrace：无工具或纯流式时为 []；有 MCP 时按轮次记录模型 tool_calls 与每次 tools/call 的结果。
 * @param {{ content: string, mcpTrace?: unknown[] }} body
 */
async function writeResponsePayload(body) {
  const payload = {
    model: MODEL_ID,
    message: {
      role: "assistant",
      content: body.content,
    },
    mcpTrace: body.mcpTrace ?? [],
    createdAt: new Date().toISOString(),
  };
  await ensureLogDir();
  await writeFile(RESPONSE_LOG_PATH, JSON.stringify(payload, null, 2), "utf8");
}

/**
 * @param {object} p
 * @param {import("@langchain/core/prompts").ChatPromptTemplate} p.prompt
 * @param {import("@langchain/openai").ChatOpenAI} p.llm
 * @param {string} p.line
 * @param {import("@langchain/core/messages").BaseMessage[]} p.chatHistory
 * @param {Awaited<ReturnType<typeof connectMcp>> | null} p.mcpSession
 */
/**
 * @returns {Promise<{ content: string, mcpTrace: unknown[] }>}
 */
async function runTurnWithToolLoop({ prompt, llm, line, chatHistory, mcpSession }) {
  let messages = await prompt.formatMessages({
    input: line,
    chat_history: chatHistory,
  });

  /** @type {unknown[]} */
  const mcpTrace = [];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const ai = await llm.invoke(messages);
    const calls = ai.tool_calls ?? [];
    if (!calls.length) {
      const text = chunkContentToText(ai.content);
      output.write(text);
      return { content: text, mcpTrace };
    }
    if (!mcpSession) {
      output.write("[错误] 模型请求工具但当前未连接 MCP。\n");
      mcpTrace.push({
        round,
        error: "模型请求工具但当前未连接 MCP",
        assistant: {
          content: chunkContentToText(ai.content) || null,
          tool_calls: calls.map((tc) => ({
            id: tc.id,
            name: tc.name,
            arguments: tc.args && typeof tc.args === "object" ? tc.args : {},
          })),
        },
      });
      return { content: "", mcpTrace };
    }

    const step = {
      round,
      assistant: {
        content: chunkContentToText(ai.content) || null,
        tool_calls: calls.map((tc) => ({
          id: tc.id,
          name: tc.name,
          arguments: tc.args && typeof tc.args === "object" ? tc.args : {},
        })),
      },
      toolResults: [],
    };

    messages.push(ai);
    for (const tc of calls) {
      const args =
        tc.args && typeof tc.args === "object"
          ? tc.args
          : {};
      const res = await mcpSession.callTool(tc.name, args);
      const content = formatMcpToolResult(res);
      step.toolResults.push({
        toolCallId: tc.id,
        name: tc.name,
        arguments: args,
        resultText: content,
        isError: Boolean(res.isError),
      });
      messages.push(
        new ToolMessage({
          content,
          tool_call_id: tc.id,
        }),
      );
    }
    mcpTrace.push(step);
  }
  output.write("[错误] 工具调用轮数超过上限。\n");
  mcpTrace.push({
    round: MAX_TOOL_ROUNDS,
    error: "工具调用轮数超过上限",
  });
  return { content: "", mcpTrace };
}

async function init() {
  /** @type {Awaited<ReturnType<typeof connectMcp>> | null} */
  let mcpSession = null;
  /** @type {ReturnType<typeof mcpToolsToPayloadTools>} */
  let toolsForPayload = [];

  const mcpJson = await loadMcpConfig(__dirname);
  if (mcpJson) {
    try {
      mcpSession = await connectMcp(mcpJson);
      toolsForPayload = mcpToolsToPayloadTools(mcpSession.tools);
      console.error(
        `[MCP] 已连接，${mcpSession.tools.length} 个工具: ${mcpSession.tools.map((t) => t.name).join(", ") || "(无)"}`,
      );
    } catch (e) {
      console.error("[MCP] 连接失败:", e);
      process.exitCode = 1;
      return;
    }
  } else {
    console.error(
      "[MCP] 未找到 mcp.config.json（可用 MCP_CONFIG 指定路径）。复制 mcp.config.example.json 后修改；未配置则仅对话、无 MCP 工具。",
    );
  }

  const llmBase = new ChatOpenAI({
    model: MODEL_ID,
    apiKey: process.env.ARK_API_KEY,
    configuration: {
      baseURL: "https://ark.cn-beijing.volces.com/api/v3",
    },
  });

  const openaiTools = mcpSession
    ? mcpToolsToOpenAITools(mcpSession.tools)
    : [];
  const llm =
    openaiTools.length > 0
      ? llmBase.bindTools(openaiTools, { tool_choice: "auto" })
      : llmBase;

  const prompt = ChatPromptTemplate.fromMessages([
    ["system", SYSTEM_PROMPT],
    new MessagesPlaceholder("chat_history"),
    ["human", "{input}"],
  ]);

  const chain = prompt.pipe(llm);

  /** @type {import("@langchain/core/messages").BaseMessage[]} */
  const chatHistory = [];

  const rl = readline.createInterface({ input, output, terminal: true });
  output.write("多轮对话（输入 exit 或 quit 退出）\n");

  try {
    while (true) {
      const line = (await rl.question("\n你: ")).trim();
      if (!line) continue;
      if (/^(exit|quit)$/i.test(line)) break;

      const messagesForLog = [
        ...chatHistory.map(baseMessageToPayloadMessage),
        { role: "user", content: line },
      ];
      await writeRequestPayload(messagesForLog, toolsForPayload);

      output.write("助手: ");
      let assistantText = "";
      /** @type {unknown[]} */
      let mcpTrace = [];

      if (openaiTools.length > 0) {
        const out = await runTurnWithToolLoop({
          prompt,
          llm,
          line,
          chatHistory,
          mcpSession,
        });
        assistantText = out.content;
        mcpTrace = out.mcpTrace;
      } else {
        const stream = await chain.stream({
          input: line,
          chat_history: chatHistory,
        });
        for await (const chunk of stream) {
          const text = chunkContentToText(chunk.content);
          if (text) {
            assistantText += text;
            output.write(text);
          }
        }
        mcpTrace = [];
      }
      output.write("\n");

      await writeResponsePayload({ content: assistantText, mcpTrace });

      chatHistory.push(new HumanMessage(line));
      chatHistory.push(new AIMessage(assistantText));
    }
  } finally {
    rl.close();
    if (mcpSession) {
      await mcpSession.disconnect();
      console.error("[MCP] 已断开");
    }
  }
}

init().catch(console.error);
