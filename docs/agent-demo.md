# agent-demo

`agent-demo` 是一个**终端多轮对话**小项目：底层用 LangChain 调火山 Ark（OpenAI 兼容 Chat API），可选把 **MCP 暴露的工具**交给模型调用。下面按**功能模块**组织，并采用**渐进叠加**的顺序——每一节在上一节能力之上多一块，便于从「最小可运行」读到「完整 Agent 形态」。

---

## 总览

1. **会话与终端** → 程序如何启停、如何读入一行用户话。
2. **工作区与系统提示** → 给模型的全局约束（尤其文件类 MCP）。
3. **模型层（LLM）** → 用哪个模型、连哪条 API。
4. **提示词编排（Prompt）** → 如何把 system、历史、当前输入拼成一轮消息。
5. **对话历史（History）** → 多轮如何记住、如何注入模板。
6. **工具（Tools）** → MCP 如何加载、连接，工具如何变成模型可识别的函数。
7. **工具调用循环（Tool Loop）** → 多轮 `invoke`、解析 `tool_calls`、写回 `ToolMessage`。
8. **无工具时的流式路径（Stream）** → 没有绑工具时的另一条执行分支。
9. **日志（Logging）** → 请求/响应如何落盘、`mcpTrace` 是什么。

`mcpClient.js` 中的逻辑在 **工具（Tools）** 一节集中说明；`index.js` 其余逻辑按上表对应模块拆开。

---

## 1. 会话与终端（Session / CLI）

**职责：** 进程生命周期与用户 I/O。

- 使用 `node:readline/promises` 循环 `question("\n你: ")`，空行跳过，`exit` / `quit`（不区分大小写）退出。
- `init()` 末尾在 `finally` 里关闭 readline；若曾连接 MCP，则 `mcpSession.disconnect()`。
- MCP 连接**失败**时设置 `process.exitCode = 1` 并提前返回，不进入对话循环。

这是整个程序的「外壳」：其它模块都嵌在这条交互循环里。

---

## 2. 工作区与系统提示（Workspace & System Prompt）

**职责：** 统一「项目根目录」语义，减少模型在 MCP 文件工具里传错路径。

- `PROJECT_WORKDIR`：默认 `index.js` 所在目录；可用环境变量 `PROJECT_WORKDIR` 覆盖（例如与终端 `cwd` 对齐）。
- `buildSystemPrompt(workspaceRoot)` 产出固定 `SYSTEM_PROMPT`：说明助手角色，并规定凡涉及读/写/列目录等 MCP 工具时，必须把该**工作区绝对路径**填入 `root`、`workspace`、`target_directory` 等字段；仅支持相对路径时则相对于该目录解析。

该模块不发起网络请求，只影响**模型行为约束**；与 **History** 独立，在每轮请求里以 system 形式存在（见 **Prompt**）。

---

## 3. 模型层（LLM）

**职责：** 封装可调用的大模型客户端。

- `ChatOpenAI`：`model` 为 `glm-4-7-251222`，`apiKey` 来自 `ARK_API_KEY`，`configuration.baseURL` 为 `https://ark.cn-beijing.volces.com/api/v3`。
- **是否绑工具**：若 MCP 列出工具且转换成功，则 `llmBase.bindTools(openaiTools, { tool_choice: "auto" })`；否则使用未绑工具的 `llmBase`。

后续 **Tool Loop** 使用绑工具后的 `invoke`；**Stream** 使用 `prompt.pipe(llm)`（此时通常无工具）。

---

## 4. 提示词编排（Prompt）

**职责：** 定义单轮「输入」如何变成发给模型的消息列表。

- `ChatPromptTemplate.fromMessages`：`["system", SYSTEM_PROMPT]` + `MessagesPlaceholder("chat_history")` + `["human", "{input}"]`。
- 有工具时，`runTurnWithToolLoop` 内用 `prompt.formatMessages({ input: line, chat_history: chatHistory })` 得到**本轮初始** `messages`。
- 无工具流式路径用 `chain = prompt.pipe(llm)`，再 `chain.stream({ input, chat_history })`。

**History** 占位符的名字与 **History** 模块中的数组变量对应（见下节）。

---

## 5. 对话历史（History）

**职责：** 跨用户轮次保留上下文。

- 内存中维护 `chatHistory: BaseMessage[]`，初始为空。
- 每**成功处理完**用户一句（无论走 Tool Loop 还是 Stream）：`chatHistory.push(new HumanMessage(line))`，再 `push(new AIMessage(assistantText))`。`assistantText` 为一轮结束后的**最终助手可见文本**（工具循环里为最后一轮模型返回的正文，可能伴随此前多轮工具）。
- 写日志时：`messagesForLog` = 现有历史的 payload 形式 + 当前用户一句，用于 `request.json`（见 **Logging**）。

历史**不**直接持久化到磁盘；重启进程即清空。系统提示固定在模板里，不放进 `chatHistory` 数组。

---

## 6. 工具（Tools）

**职责：** 把外部 MCP 能力接到模型侧；文件主要在 `mcpClient.js`，装配在 `index.js` 的 `init()`。

### 6.1 配置加载

- `loadMcpConfig(baseDir)`：若设 `MCP_CONFIG` 则读该文件；否则依次尝试 `mcp.config.json`、`mcp.config.http.json`。都失败返回 `null` → 程序仅警告，以**纯对话**模式运行（无 MCP）。

### 6.2 连接与能力面

- `connectMcp(config)`：按 `transport` 选择 **stdio**（`StdioClientTransport`，需 `stdio.command`，可选 `args` / `cwd` / `env`）或 **http**（`StreamableHTTPClientTransport`，需 `http.url`）。连接后 `listTools()`，得到工具列表与会话对象：`callTool(name, args)`、`disconnect()`（关闭 transport）。

### 6.3 两套工具表示（为什么要有两个）

| 函数                     | 用途                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| `mcpToolsToOpenAITools`  | 转成 LangChain / OpenAI 函数调用格式，供 `bindTools` 真正参与推理。                              |
| `mcpToolsToPayloadTools` | 简化 name / description / parameters，仅用于写入 `logs/request.json`，便于人读或与实验格式对齐。 |

### 6.4 工具执行结果

- `formatMcpToolResult(result)`：把 MCP `CallToolResult` 的 `content` 数组合成一段字符串，作为 `ToolMessage.content` 回给模型。

**与 Tool Loop 的边界：** 本节只负责「有哪些工具、如何调用」；**何时**循环调用、如何组 `messages` 见下一节。

---

## 7. 工具调用循环（Tool Loop）

**职责：** 在已 `bindTools` 的前提下，实现「模型要工具 → 执行 MCP → 把结果塞回上下文 → 再问模型」直到模型不再请求工具或触达上限。

- 入口：`runTurnWithToolLoop({ prompt, llm, line, chatHistory, mcpSession })`。
- 循环上限：`MAX_TOOL_ROUNDS`（当前为 8）。每轮：
  1. `llm.invoke(messages)`。
  2. 若无 `tool_calls`：把最终文本写到终端，返回 `{ content, mcpTrace }`。
  3. 若有 `tool_calls` 但 `mcpSession` 为空：报错，trace 记原因，返回空 `content`。
  4. 否则：`messages` 推入本轮 `AIMessage`；对每个 call 执行 `mcpSession.callTool`，再推入对应 `ToolMessage`（`tool_call_id` 对齐）；同步把本步摘要记入 `mcpTrace`（轮次、助手片段、各工具入参/出参文本、`isError`）。
- 若 8 轮后仍在要工具：打印超轮次错误，`mcpTrace` 记错误，返回空 `content`。

该模块是 **Agent 行为**的核心：**History** 只存「用户句 + 最终助手句」，不存中间 tool 消息；中间状态仅存在于当轮 `messages` 与 `mcpTrace` 中。

---

## 8. 无工具时的流式路径（Stream）

**职责：** 在未绑定任何 OpenAI 工具时，提供逐 token/chunk 的打字机体验。

- 条件：`openaiTools.length === 0`。
- 使用 `chain.stream({ input, chat_history })`，对 chunk 做 `chunkContentToText` 后追加到终端与 `assistantText`。
- 此路径无 `tool_calls`，`mcpTrace` 固定为 `[]`。

与 **Tool Loop** 互斥分支，由 `init()` 主循环根据是否有工具二选一。

---

## 9. 日志（Logging）

**职责：** 每轮用户输入后快照「近似请求」与「最终结果」，便于对照实验或排障。

- **目录：** `agent-demo/logs/`（自动 `mkdir`）。
- **`request.json`：** `writeRequestPayload` — `model`、`system`（完整 `SYSTEM_PROMPT`）、`tools`（`mcpToolsToPayloadTools` 简化表）、`messages`（历史 + 当前用户，经 `baseMessageToPayloadMessage` / `chunkContentToText` 转成 `{ role, content }`）。
- **`response.json`：** `writeResponsePayload` — 助手 `content`、`mcpTrace`（无工具或流式为空数组）、`createdAt`（ISO 时间）。

**内容序列化辅助：** `baseMessageToPayloadMessage` 把 LangChain 消息类型映射为 API 常见 `role`；`chunkContentToText` 统一字符串或多段 content。

---

## 10. 环境变量与运行

| 变量              | 模块关联                      |
| ----------------- | ----------------------------- |
| `ARK_API_KEY`     | **LLM**                       |
| `PROJECT_WORKDIR` | **Workspace & System Prompt** |
| `MCP_CONFIG`      | **Tools**（配置加载）         |

运行：`agent-demo` 目录 `npm install`，设置 `ARK_API_KEY`，按需准备 `mcp.config.json`，执行 `node index.js`。

---

## 附录：模块与场景速查

| 场景                     | 涉及模块                                                                         |
| ------------------------ | -------------------------------------------------------------------------------- |
| 仅聊天、无 MCP           | CLI → Workspace → LLM → Prompt → History → **Stream** → Logging                  |
| 有 MCP 且模型使用工具    | 在上一行基础上增加 **Tools** + **Tool Loop**；执行路径以 **invoke** 为主，非流式 |
| MCP 连接失败             | **Session**：进程退出码 1，不进入对话                                            |
| 模型请求工具但未连接 MCP | **Tool Loop**：终端报错，trace 记录，`content` 为空                              |

---

## 文件索引

| 文件                                               | 主要模块                                                         |
| -------------------------------------------------- | ---------------------------------------------------------------- |
| `index.js`                                         | CLI、Workspace、LLM、Prompt、History、Tool Loop、Stream、Logging |
| `mcpClient.js`                                     | Tools（配置、连接、schema、结果格式化）                          |
| `mcp.config.example.json` / `mcp.config.http.json` | Tools（配置示例）                                                |

---

_若实现变更，请按模块同步更新本节。_
