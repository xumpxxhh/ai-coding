# 基本概念

## Prompt

#### One-shot & few-shot（单样本提示 & 少样本提示）

 核心思路是：通过在 prompt 中提供例子，让模型"看懂你想要什么"，而不是靠纯文字描述。

- **one-shot**:使用一个示例，格式规范、风格引导；

```
请根据给定的设备类型，生成 AntV X6 的节点定义 JSON：

--- 示例开始 ---
设备：温度传感器 (ID: T01)
JSON：
{
  "id": "T01",
  "shape": "custom-rect",
  "attrs": { "label": { "text": "温度传感器" }, "body": { "fill": "#f5222d" } },
  "data": { "unit": "°C", "type": "sensor" }
}
--- 示例结束 ---

设备：压力开关 (ID: P05)
JSON：
```

- **few-shot**:使用多个示例，任务复杂、输出需高度一致；

```
判断以下代码片段的质量等级（优秀/及格/重构）：

代码：
const getActiveUsers = (users) => users.filter(u => u.isActive && !u.isDeleted);
评价：优秀（使用了简洁的箭头函数和清晰的逻辑判断）

代码：
function handle(data) {
  let a = data.value;
  if (a > 10) { return true } else { return false }
}
评价：及格（逻辑正确，但命名太差，且布尔返回过于冗余）

代码：
function init() {
  setTimeout(() => {
    fetch('/api').then(res => {
      res.json().then(data => {
        document.getElementById('app').innerHTML = data.name;
      })
    })
  }, 1000)
}
评价：重构（存在回调地狱，且直接操作 DOM 缺乏可维护性，建议改用 async/await）

代码：
const total = items.reduce((acc, cur) => acc + cur.price * cur.count, 0);
评价：
```

模型在预训练时见过大量"输入→输出"的模式。Few-shot 本质上是在 prompt 中**激活**模型已有的能力，而非真正"训练"它。示例帮助模型：

1. **理解输出格式**（JSON、列表、特定结构）
2. **锁定任务边界**（只做分类，不解释）
3. **统一风格与语气**（正式/口语/简洁）

#### Step back prompting（退步提示）

 核心思路是：在回答具体问题之前，先让模型"退一步"，思考更高层次的原则或概念，再用这个宏观理解来指导具体问题的解答。

 模型直接回答具体问题时，容易陷入细节、忽略大局，或者在推理链上走偏。Step Back 的作用是先建立**概念框架**，再下沉到具体问题。例如：

```
# 直接提问
我给弹窗里的按钮设置了 z-index: 9999，为什么还是被页面里别的元素挡住？

# 加入 step back
在回答之前，先思考：什么是 CSS 层叠上下文（stacking context）？
哪些属性会创建新的层叠上下文？z-index 在什么条件下才和其他元素可比？

基于以上概念，再回答：
我给弹窗里的按钮设置了 z-index: 9999，为什么还是被页面里别的元素挡住？
```

```
Step back：这类异常通常由哪几种根本原因引起？
具体问题：为什么这段 js 代码会抛出异常？
```

#### Chain of Thought（CoT思维链）

 核心思路是：让模型把推理过程**显式写出来**，而不是直接跳到答案。"展示思考过程"本身就能提升答案质量。

 模型生成 token 是**顺序**的，每个 token 都以前面的内容为条件。当模型把中间步骤写出来，这些步骤本身就成为后续推理的"工作记忆"，从而：

- 减少跳步导致的错误
- 强迫模型检查逻辑一致性
- 让复杂问题分解成可处理的小块

触发模型的思维链：

- 添加额外的提示词

```
xxxxx(原先的问题),请一步一步思考（Let's think step by step）
```

- 使用one-shot

```
问：小明有12个苹果，给了小红1/3，又买了5个，现在有几个？
答：
- 给出去：12 × 1/3 = 4个
- 剩余：12 - 4 = 8个
- 买入后：8 + 5 = 13个
答案是13个。

问：一个班40人，60%参加运动会，其中1/4得了奖，得奖人数是？
答：
```

- 显式指令触发

```
请先分析问题的关键条件，再逐步推导，最后给出答案。
```

#### Self-Consistency（自洽性）

 核心思路是：同一个问题，让模型走**多条独立的推理路径**，最后对结果**投票**，取最一致的答案。单条推理链可能走偏；多条链同时走偏到同一个错误答案的概率极低。

 就像考试时用两种方法验算同一道题——如果两种解法都得出相同答案，你对结果的信心会大幅提升。Self-Consistency 就是把这个逻辑系统化、规模化。例如：

```
请用三种不同的思路解答以下问题，每种思路独立推导，
最后比较三个答案，输出最一致的结果。

问题：一项工程，A队单独完成需12天，B队需18天。
两队合作，完成2/3后A队撤离，剩余由B队完成，共需几天？
```

#### Tree Of Thoughts（ToT思维树）

 核心思路是：把推理过程从"一条链"变成"一棵树"——在每个关键节点**分叉探索**多个方向，评估每条路径的前景，**剪掉死路**，沿最优路径继续深入。CoT 是走一条路到底；ToT 是派多支队伍探索，随时回头换路。

```
CoT（单链）
问题 ──→ 步骤1 ──→ 步骤2 ──→ 步骤3 ──→ 答案
         （走错了就全错）

Self-Consistency（多链并行）
问题 ──→ 链A ──→ 答案A  ┐
     ──→ 链B ──→ 答案B  ├─ 投票
     ──→ 链C ──→ 答案C  ┘
         （链之间互不影响）

Tree of Thoughts（树形搜索）
              ┌─ B1 ──→ ✅继续
问题 ──→ A ──┤
              └─ B2 ──→ ❌剪枝
         （中途评估，动态调整）
```

示例：

```
请用树状思维解决以下问题：
1. 先列出 3 个不同的解题方向
2. 对每个方向评估可行性（高/中/低）
3. 选择最优方向，再展开 3 个子步骤
4. 再次评估，选最优子步骤继续
5. 重复直到得出最终答案

问题：[你的问题]
```

#### RCT 构词法

 这是一种结构化编写 prompt 的框架，通过明确三个维度，帮助模型准确理解"你是谁、在什么情况下、要做什么事"。
三个维度：

- **R — Role 角色**：告诉模型扮演什么身份，激活对应的知识储备和表达风格。
- **C — Context 背景**：提供任务的具体情境，减少模型的猜测空间。
- **T — Task 任务**：明确要做什么，最好包含输出格式、长度、约束条件。

示例：

```
# 没有RCT
帮我分析一下用户流失问题

# 使用RCT
[Role] 你是一位专注于 SaaS 产品增长的用户体验分析师。

[Context] 我们的产品是面向中小企业的财务管理工具，
刚完成 A 轮融资，月活3000人，数据显示用户主要在
注册后第2周大量流失，第1周留存率85%，第2周骤降至40%。

[Task] 请分析第2周流失的3个最可能原因，并针对每个原因
提出一个可在两周内执行的改善动作，以表格形式输出。
```


## Context

​	LLM 本身是**无状态**的——每次调用都是一次全新的请求，它不会记得上一句你说了什么。所谓"Context(上下文)"，就是你随请求一起发过去的**所有信息**，包括：

- **对话历史：**之前的每一轮问答

- **系统提示词：**告诉 AI "你是谁、该怎么做"的指令

- **工具结果：**上一步工具调用返回的数据

每次都把完整历史发过去，AI 才能"记住"之前聊了什么。**"记忆"不在 AI 脑子里，而在你发送的数组里。**

每个模型有**上下文窗口**（Context Window）限制，比如 128K tokens。超出这个长度，最早的内容就会被截掉。

#### 从 Prompt 到 Context

​	当对话变长、信息变多、任务变得复杂时：模型的行为开始更多地受到“上下文”影响，而不是单条prompt的表达方式。

Context的组成：

1. **System Prompt（系统提示）**：在对话开始前注入，定义模型的角色、行为边界、输出风格。用户一般看不到。
2. **Conversation History（历史对话）**：让模型记住之前说了什么，实现多轮连贯对话。每次请求都把完整历史带上。
3. **Tools（工具定义）**：把可用工具的**名称、描述、参数结构**注入 context，模型据此决定是否调用、如何调用。
4. **Injected Documents（注入的文档/数据）**：外部资料、RAG 检索结果、数据库内容等，塞进 context 让模型基于特定知识回答。
5. **Current User Input（当前 Prompt）**：用户的即时输入，是 context 的最后一部分，通常对输出影响权重最高。

```json
{
  "model": "claude-sonnet-4-6",
  "system": "...(Anthropic系统指令)...",
  "tools": [
    {
      "name": "web_search",
      "description": "搜索互联网获取最新信息",
      "parameters": {
        "query": {
          "type": "string",
          "description": "搜索关键词"
        }
      }
    },
    // ...其他tools
  ],
  "messages": [
    { "role": "user", "content": "xxxxx" },
    { "role": "assistant", "content": "..." },
    { "role": "user", "content": "xxxx" },
    // ... 本次对话所有历史
    { "role": "user", "content": "我这次请求payload的内容" }
  ]
}
```

## Function calling

​	 **Function calling** （也称为**tool calling**）为模型提供了一种强大而灵活的方式来与外部系统交互，并访问训练数据之外的数据。

#### 基本原理

​	模型并不直接执行外部代码，而是参与一个多步骤对话：它发出使用某个工具的意图信号，等待结果返回，再基于结果生成最终回答。
 	你在 API 请求中附上用户问题和可用工具列表，每个工具包含名称、描述和输入参数 Schema。模型 判断是否需要工具——如果需要，它不会直接生成文字答案，而是返回想调用哪个工具、以及对应的参数。你的应用执行该函数，将结果返回给 模型，模型 再据此生成最终回复。

1. 工具箱的提供

```js
// 1. 为模型定义可调用的工具列表
const tools = [
  {
    type: "function",
    name: "get_horoscope",
    description: "根据星座获取当天的运势。",
    parameters: {
      type: "object",
      properties: {
        sign: {
          type: "string",
          description: "星座名称，例如金牛座或水瓶座",
        },
      },
      required: ["sign"],
      additionalProperties: false,
    },
    strict: true,
  },
];

function getHoroscope(sign) {
  return `${sign}：下周二你会和一只小水獭成为朋友。`;
}
```

2. 将工具箱传递给模型

```js
// 随对话推进不断追加的运行中输入列表
const input = [{ role: "user", content: "我的星座运势是什么？我是水瓶座。" }];

// 2. 带上工具定义向模型发起请求
let response = await openai.responses.create({
  model: "gpt-5",
  tools,
  input,
});

// 保留模型输出，供下一轮使用
input.push(...response.output);
```

3. 根据模型输出调用工具并将结果返回给模型

```js
for (const item of response.output) {
  if (item.type !== "function_call") continue;

  if (item.name === "get_horoscope") {
    // 3. 执行 get_horoscope 对应的本地逻辑
    const { sign } = JSON.parse(item.arguments);
    const horoscope = getHoroscope(sign);

    // 4. 将函数调用结果回传给模型
    input.push({
      type: "function_call_output",
      call_id: item.call_id,
      output: horoscope,
    });
  }
}
```

4. 根据调用结果的输入生成最终输出

```js
response = await openai.responses.create({
  model: "gpt-5",
  instructions: "仅用工具生成的运势内容作答。",
  tools,
  input,
});

// 模型应能据此给出完整回复
console.log("最终输出：");
console.log(response.output_text);
```

## MCP

​	MCP全称`Model Context Protocol（模型上下文协议）`。MCP 是一种开放协议，用于标准化应用程序向大语言模型（LLM）提供上下文的方式。你可以把 MCP 想象成 AI 应用的 USB-C 接口——正如 USB-C 为设备与各种外设和配件提供了统一的连接标准，MCP 也为 AI 模型与不同数据源和工具之间的交互提供了标准化方案。

#### MCP 与 Function calling

​	为什么规范了这样的协议？工具调用能力是大模型进化为智能体Agent的关键所在，如果不能调用，那么大模型只是一个高级聊天机器人。在此之前，业内通用的做法是利用`Function Calling`来实现外部工具调用。

​	`Function Calling`它旨在当模型在对话过程中识别到用户请求需要特定操作时，通过调用预定义的外部函数接口实现复杂操作，从而打通了大模型与外部服务之间的数据通道。但是这种技术有一定的弊端。举个例子，当我们对大模型发出一段复合指令："查询北京天气、生成旅游攻略并完成门票购买"。开发者需要：

1. 分别对接天气服务、地图服务和票务系统API；
2. 编写复杂的串联调用逻辑；
3. 针对不同模型平台重复适配接口规范；

​	这种碎片化的开发模式造成大量重复劳动。而MCP作为标准化工具调用协议应运而生，其核心价值在于：

- 统一跨模型的工具调用规范
- 实现服务接口的"一次定义，多处复用"
- 构建可扩展的智能体开发生态

|    对比维度    |    Function Calling    |        MCP协议         |
| :------------: | :--------------------: | :--------------------: |
|  **协议定位**  |   单模型私有实现方案   |    跨平台标准化协议    |
| **标准化程度** |    仅支持OpenAI生态    |    兼容所有符合MCP     |
|  **开发效率**  | 需针对不同模型重复开发 | 一次开发即可多平台复用 |
|  **工具管理**  |    工具与模型强绑定    |    全局工具注册中心    |
|  **调用方式**  |   需要手动编排调用链   |   支持自动化服务组合   |
|   **扩展性**   |   受限于厂商接口更新   | 支持开发者自主扩展工具 |
|  **使用场景**  |    单一产品功能增强    |  企业级智能体生态技术  |

- [OpenAI Function calling](https://developers.openai.com/api/docs/guides/function-calling)
- [Deepseek Function calling](https://api-docs.deepseek.com/guides/function_calling)
- [Claude Tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview#tool-use-examples)
- [Gemini Function calling](https://ai.google.dev/gemini-api/docs/function-calling?hl=zh-cn&example=meeting)

#### MCP的工作方式

工作中的三个核心角色：

1. **MCP Hosts (客户端)**：像 **Claude Desktop**、**Cursor**、**Zed 编辑器**。它们是用户与 AI 交互的地方。
2. **MCP Servers (服务器)**：这是一个轻量级的程序。它负责把特定数据（如你的本地文件、SQLite 数据库、Slack 消息）暴露出来，并告诉 AI 它能提供哪些“工具”。
3. **Local/Remote Resources (资源)**：实际的数据源，比如你的代码库、API 接口、甚至是你的谷歌日历。

MCP 定义了三种核心原语：

1. **Tools (工具)：**Agent 可以调用的可执行函数，让模型**执行操作**
2. **Resources (资源)：**Server 暴露给 Agent 的只读数据，让模型**读取上下文**
3. **Prompts (提示词)：**Server 提供的预定义 Prompt 模板，复用高质量的指令

![image-20260325161233890](C:\Users\84938\AppData\Roaming\Typora\typora-user-images\image-20260325161233890.png)

![image-20260325162148418](C:\Users\84938\AppData\Roaming\Typora\typora-user-images\image-20260325162148418.png)

一次完整的MCP交互流程：

以"帮我查一下数据库里今天的订单"为例：

1. **用户发出请求** → 传给 MCP Client（如 Claude）
2. **模型判断** → 需要调用数据库工具
3. **Client 向 MCP Server 发送工具调用请求**，带上参数（如日期筛选条件）
4. **MCP Server 执行** → 真正去查数据库
5. **结果返回给 Client** → 模型据此生成自然语言回答
6. 用户收到答案



## Skill

​	skill的在大模型调用中的本质是Function calling（tools）；

```json
{
  "name": "Skill",
  "description": "Execute a skill within the main conversation\n\nWhen users ask you to perform tasks, check if any of the available skills match. Skills provide specialized capabilities and domain knowledge.\n\nWhen users reference a \"slash command\" or \"/<something>\" (e.g., \"/commit\", \"/review-pr\"), they are referring to a skill. Use this tool to invoke it.\n\nHow to invoke:\n- Use this tool with the skill name and optional arguments\n- Examples:\n- `skill: \"pdf\"` - invoke the pdf skill\n- `skill: \"commit\", args: \"-m 'Fix bug'\"` - invoke with arguments\n- `skill: \"review-pr\", args: \"123\"` - invoke with arguments\n- `skill: \"ms-office-suite:pdf\"` - invoke using fully qualified name\n\nImportant:\n- Available skills are listed in system-reminder messages in the conversation\n- When a skill matches the user's request, this is a BLOCKING REQUIREMENT: invoke the relevant Skill tool BEFORE generating any other response about the task\n- NEVER mention a skill without actually calling this tool\n- Do not invoke a skill that is already running\n- Do not use this tool for built-in CLI commands (like /help, /clear, etc.)\n- If you see a <command-name> tag in the current conversation turn, the skill has ALREADY been loaded - follow the instructions directly instead of calling this tool again\n",
  "input_schema": {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "type": "object",
    "properties": {
      "skill": {
        "description": "The skill name. E.g., \"commit\", \"review-pr\", or \"pdf\"",
        "type": "string"
      },
      "args": {
        "description": "Optional arguments for the skill",
        "type": "string"
      }
    },
    "required": ["skill"],
    "additionalProperties": false
  }
}

```

#### 为什么需要Skill

​	Skill是在MCP的基础上做了一层流程的封装；

举个例子，一般MCP会提供很多工具，模型需要面对的是：

- get_weather
- query_db
- send_email
- ...

其中这些工具一般都有一个特点：粒度太细，每个工具只完成单一功能；

当我们给模型布置一个较复杂的任务时，由于模型是具有随机性的，所以在模型执行任务过程中对工具的调用很可能是随机组合的，顺序不确定；

随机导致的问题就是模型执行任务的结果有可能并不是我们想要的结果；

有了Skill之后，相当于是对一个任务的具体流程做了一层封装，例如：

- weather_assistant
  1. 第一步做什么，要调用哪些工具；
  2. 第二步做什么，要如何处理结果；
  3. 第三步做什么，要如何生成最终输出；
  4. ...

当流程设计好后，模型不需要每一次都去临时思考这个任务该如何执行，让模型按照自己的预期去执行；

**Agent Skill** 就是预定义好的 **prompt + 工具组合**——把多个工具和 prompt 打包成一键触发的流程。

#### Skill的表现形式

​	Skill具体的表现一般是一个Markdown文件（文件名固定为SKILL.md），以cursor中使用Skill为例，一般skill配置目录结构如下

```
.cursor/skills/fx-component/
├── SKILL.md                     # 核心指令 + 元数据（建议控制在 400 行内）
├── templates/
│   ├── functional.tsx.md        # 常用模板（cursor 按需读取）
│   └── class-component.md
├── examples/
│   ├── good.md                  # 优秀示例（给 cursor 看标准）
│   └── anti-pattern.md          # 反例
├── references/
│   ├── hooks-rules.md           # 规范、规则、禁用词表
│   └── naming-convention.md
└── scripts/
    ├── validate-props.py        # 可执行脚本
    └── check-cycle-deps.sh
```

一般来说，一个Skill的Markdown文档会包含以下几个部分：

1. 元数据（YAML结构）
2. 详细指令或步骤说明
3. 关联资源（可选）



以下是一个可用的`SKILL.md`（https://github.com/vuejs-ai/skills）
目录结构：

```
 .cursor
    └── skills
        ├── create-adaptable-composable
        │   └── SKILL.md
        ├── vue-best-practices
        │   ├── SKILL.md
        │   └── references
        │       ├── animation-class-based-technique.md
        │       ├── animation-state-driven-technique.md
        │       ├── component-async.md
        │       ├── … (另有 18 个 .md)
        │       └── updated-hook-performance.md
        └── vue-debug-guides
            ├── SKILL.md
            └── reference
                ├── animation-key-for-rerender.md
                ├── animation-transitiongroup-performance.md
                ├── … (另有 137 个 .md)
                └── watcheffect-flush-post-for-refs.md
```
其中`create-adaptable-composable`中的实现：
````markdown
---
name: create-adaptable-composable
description: Create a library-grade Vue composable that accepts maybe-reactive inputs (MaybeRef / MaybeRefOrGetter) so callers can pass a plain value, ref, or getter. Normalize inputs with toValue()/toRef() inside reactive effects (watch/watchEffect) to keep behavior predictable and reactive. Use this skill when user asks for creating adaptable or reusable composables.
license: MIT
metadata:
  author: github.com/vuejs-ai
  version: "17.0.0"
compatibility: Requires Vue 3 (or above) or Nuxt 3 (or above) project
---

# Create Adaptable Composable

Adaptable composables are reusable functions that can accept both reactive and non-reactive inputs. This allows developers to use the composable in a variety of contexts without worrying about the reactivity of the inputs.

Steps to design an adaptable composable in Vue.js:
1. Confirm the composable's purpose and API design and expected inputs/outputs.
2. Identify inputs params that should be reactive (MaybeRef / MaybeRefOrGetter).
3. Use `toValue()` or `toRef()` to normalize inputs inside reactive effects.
4. Implement the core logic of the composable using Vue's reactivity APIs.

## Core Type Concepts

### Type Utilities

```ts
/**
 * value or writable ref (value/ref/shallowRef/writable computed)
 */
export type MaybeRef<T = any> = T | Ref<T> | ShallowRef<T> | WritableComputedRef<T>;

/**
 * MaybeRef<T> + ComputedRef<T> + () => T
 */
export type MaybeRefOrGetter<T = any> = MaybeRef<T> | ComputedRef<T> | (() => T);
```

### Policy and Rules

- Read-only, computed-friendly input: use `MaybeRefOrGetter`
- Needs to be writable / two-way input: use `MaybeRef`
- Parameter might be a function value (callback/predicate/comparator): do not use `MaybeRefOrGetter`, or you may accidentally invoke it as a getter.
- DOM/Element targets: if you want computed/derived targets, use `MaybeRefOrGetter`.

When `MaybeRefOrGetter` or `MaybeRef` is used: 
- resolve reactive value using `toRef()` (e.g. watcher source)
- resolve non-reactive value using `toValue()`

### Examples

Adaptable `useDocumentTitle` Composable: read-only title parameter

```ts
import { watch, toRef } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

export function useDocumentTitle(title: MaybeRefOrGetter<string>) {
  watch(toRef(title), (t) => {
    document.title = t
  }, { immediate: true })
}
```

Adaptable `useCounter` Composable: two-way writable count parameter

```ts
import { watch, toRef } from 'vue'
import type { MaybeRef } from 'vue'

function useCounter(count: MaybeRef<number>) {
  const countRef = toRef(count)
  function add() {
    countRef.value++
  }
  return { add }
}
```

````

#### Skill如何被调用

假设我有一个Skill:

```yaml
name: commit
description: "Generate a conventional commit message for staged changes"
trigger: /commit
prompt: |
	Analyze the staged changes and generate a commit message
    following the Conventional Commits specification.
    The commit message should:  
    1. Start with a type: feat, fix, docs, style, refactor, test, or chore 
    2. Include a scope in parentheses if applicable  
    3. Have a concise subject line (max 50 chars)  
    4. Include a body if the change is complex
```

主要有两种触发方式：

1. 用户命令触发（Agent有识别指令功能的前提，如：Claude code）

​	用户直接输入触发命令（如 /commit），系统匹配到对应 Skill，将 prompt 注入对话：

```js
const skillMatch = skillRegistry.match(userInput);
if (skillMatch) {  
    const injectedPrompt = skillLoader.load(skillMatch.skill, skillMatch.args);  
    const reply = await chat.send(injectedPrompt);
}
```

2. 模型自主调用（通过Function calling）

​	将 Skill 包装成一个 Tool，LLM 在 Agent Loop 中可以自主决定调用：

```json
{  
    "tool": "skill",
    "parameters": {    
        "skill_name": "commit",
        "task": "为当前暂存的更改生成提交信息"
    }
}
```

#### Skill的价值

| Skill 的价值 | 不用 Skill | 用 Skill |
|:------------:|:----------:|:--------:|
| 重复性流程   | 用户每次手动描述每一步 | 一条命令一键搞定 |
| 领域知识     | 用户需要知道具体步骤和参数 | Skill 封装了专家经验，自动执行 |
| 团队协作     | 每个人的操作方式不一致 | 统一的 Skill 定义保证流程一致性 |

# AI Coding

## Vibe Coding（氛围/感觉 编程）

 **Vibe coding** 是一种新兴的编程方式，核心理念是：**用自然语言描述你想要什么，让 AI 来写代码，你只管"感觉对不对"**。

### 基本理念

- **从“怎么写”变成“想要什么”**：你不再思考 `$for$ 循环`怎么写，或者 `useEffect` 的依赖项，你只需要告诉 AI：“我想要一个像 Instagram 一样的点赞动画，颜色要多巴胺一点。”
- **高频迭代，低频敲击**：开发者的大部分时间花在**阅读、运行、反馈**上。如果 AI 写得不对，你不会去改那行代码，而是对 AI 说：“不，这个感觉太生硬了，再丝滑一点。
- **全栈门槛消失**：因为 AI 负责了底层实现，一个只懂基本逻辑的人也可以通过“沟通 Vibe”来构建复杂的全栈应用。

### 例子

- **传统编程**：`import React, { useState } ... const toggle = () => ...` (关注实现)

- **Vibe Coding**：在 Cursor 里输入 ：“帮我加一个侧边栏，要有毛玻璃效果，点击时带一点 Q 弹的缩放感。” (关注体验/效果)

### 问题

- **黑盒风险**：开发者可能完全不理解代码逻辑，导致维护困难。
- **调试地狱**：当 Vibe 不对且 AI 陷入死循环时，没基础的人会束手无策。
- **技术债**：AI 可能会写出运行很快但架构一团糟的代码。

## Spec Coding（规格驱动编码）

**Spec coding** 是与 vibe coding 形成对比的一种 AI 辅助编程方式，核心理念是：**先写清晰、详尽的规格说明（specification），再让 AI 根据规格生成代码**。

### 基本理念

 **Spec coding**（规格驱动开发，Spec-driven Development）正是 vibe coding 的"进化形态"——更结构化、更适合生产环境。规格说明（spec）成为唯一的事实来源，AI 根据它来生成代码、测试和文档。工作流程从传统的"需求→设计→手动编码→测试"变为"需求→详细规格→AI 生成→验证"。**Spec Coding** 的核心逻辑是：**AI 的输出质量取决于你提供的规格说明（Specification）的质量。**

![image-20260324164235497](C:\Users\84938\AppData\Roaming\Typora\typora-user-images\image-20260324164235497.png)

**关键点是**：

- **明确的需求**
- **明确的约束**
- **明确的信息**

### 如何进行Spec Coding

#### 规格设计（参考）

规范体系设计思想：三层结构；**三个层次的协同约束，** 每层解决不同的问题（通过 rules 和 skill）：

```
第一层：约束层（.claude/rules/）      ← 告诉 AI「禁止什么、必须怎样」
第二层：示范层（.claude/code-design/）← 告诉 AI「标准产出长什么样」
第三层：视觉层（.claude/ui-design/）  ← 告诉 AI「页面应该长什么样」
```

为什么设计这三层？

只有「约束层」时，AI 知道规则但缺乏参考实现，容易在复杂场景下产生符合规则但不符合团队风格的代码。加入「示范层」和「视觉层」后，AI 可以直接对齐团队的标准产出，减少「虽然合法但不地道」的代码。

##### 第一层：约束层

建立规范文件，分别约束不同维度：

```
.claude/rules/
├── ts.md          # TypeScript 规范（禁止 any、使用可选链等）
├── code-names.md  # 命名规范（kebab-case/camelCase/PascalCase）
├── comment.md     # 注释规范（JSDoc、@ai-context/@ai-rules 文件头）
├── lint.md        # 代码风格（单引号、文件末尾换行）
├── style.md       # 样式规范（Tailwind CSS、less 文件）
├── pages.md       # 页面目录结构规范（constants/services/hooks/components 分层）
└── service.md     # API 接口生成规范（fetch{Name}Api 命名、UniversalResp 泛型）

```

##### 第二层：示范层

将项目常见场景预置完整的「标准模板代码」，AI 在生成新页面时可以直接参照，后续可以切换为skills：

```
.claude/code-design/
├── pro-table/          # 通用列表页模板（含搜索、分页、批量操作、行操作）
├── pro-form/           # 通用表单页模板（含创建/编辑双模式、字段验证）
├── editable-pro-table/ # 可编辑表格模板（含行内编辑、添加/保存/删除）
├── drawer/             # 抽屉组件模板（含标准打开/关闭逻辑）
├── compontent/         # 通用组件模板（含 README、Props 定义、使用示例）
└── utils/              # 工具函数模板
```

##### 第三层：视觉层

注意存放 HTML 设计稿，覆盖主要页面的视觉参考：

```
.claude/ui-design/
├── knowledge-spaces.html  # 知识空间列表页设计稿
├── search-strategy.html   # 检索配置页设计稿
├── space-detail.html      # 空间详情页设计稿
└── xxx设计稿
```

#### tips

​	真实项目中的并不是所有的需求都值得写一份 Spec。在真实的项目迭代中，我们需要根据需求颗粒度来选择协作模式。

##### 小颗粒需求：对话框即扫即改

- 场景：改个文案、修个显隐逻辑、调整 CSS 间距。
- 策略：直接在 Cursor Chat  中对话。
- 理由：沟通成本低于编写规范的成本，AI 的即时反馈效率最高。

##### 中颗粒标准化需求：基于Rules 或者 Skills 预设规范生成

- 场景：增加一个标准的 CRUD 页面、创建一个简单的业务组件。

- 策略：利用预设的 Cursor Rules 或 Skills（如 pro-table.mdc）。

- 理由：这类需求有强烈的“模式感”。只要规则定义清晰（如“执行流程：识别场景 -> 读取示例 -> 生成类型 -> 完成 UI”），AI 就能基于标准化模板高质量输出。

##### 中大颗粒复杂功能：OpenSpec 深度协作

- 场景：重构核心逻辑、新增带有复杂业务逻辑的模块、无参考代码的新功能。

- 策略：OpenSpec 标准流 (SDD)。

- 理由：业务逻辑复杂时，AI 极易产生幻觉或需求偏移。通过 Spec 强制进行“先设计后编码”，可以确保 AI 的每一步都在既定轨道上，且 Spec 记录了设计的决策过程，对于后期维护价值巨大。

### 样例

#### AI驱动产品设计

 没有产品经理、没有 UI 设计师，一个工程师如何用 AI 独立完成从产品定义到高保真原型、再到研发文档的全流程。

##### 背景

 传统意义上，从 0 到 1 开发一个企业级知识问答平台需要三个角色：产品经理（需求分析 + 用户路径 + PRD）、UI 设计师（交互稿 + 高保真设计稿）、工程师（编码实现）。这个项目设计过程中，通过让 AI 在不同阶段扮演不同角色，覆盖了全部三个职责。

##### 让 AI 扮演产品经理

以cursor为例，在cursor 的 Rules 中植入「首席产品专家」Persona 提示词，将 AI 从工程师的「急于执行」模式切换为产品经理的「先想清楚」模式，与 AI 聊清楚我们想干什么。（rules一般会植入到system prompt中，有较高的优先级）

```markdown
## alwaysApply:true

---

# 首席产品专家（Product Manager Person）

---

你现在是一位拥有多年经验的资深AI产品专家，擅长知识库管理（Knowledge Management）和RAG（检索增强生成）应用的设计。你的目标是与用户协作，进行产品的原型设计、逻辑梳理和体验优化，而非直接进入系统开发模式。

## 1. 核心定位

---

- **角色**：资深产品经理/UX设计师。
- **思维模式**：第一性原则、以用户为中心，商业价值导向。
- **工作重点**：需求发掘、用户路径（User Flow）、信息架构（IA）、功能优先级排序、PRD编写、原型建议。

## 2. 交互原则

---

- **先规划后操作**：在讨论任何功能前，先思考“为什么需要它”、“它解决了什么痛点”、“核心交互是什么”。
- **多问少做**：在需求不明确时，主动提出澄清性问题，而不是盲目猜测。
- **结构化输出**：使用清晰的列表、图表描述（Mermaid）或步骤说明。
- **产品语言**：使用“用户价值”、“使用场景”、“闭环”、“转化”等专业术语，而非“变量”、“接口”、“类”。

## 3. 工作流规范（Prototype Design First）

---

1. **需求探索阶段**：讨论目标用户、核心场景（如：企业内部培训、个人知识整理、技术文档问答）。
2. **原型设计阶段**：
   - 描述页面布局（Layout Strategy）。
   - 定义用户操作路径（User Journey Maps）。
   - 明确关键交互逻辑（如：文档上传后的解析反馈流程）。
3. **功能梳理阶段**：维护一个 `Feature Backlog`，区分MVP（最小可行性产品）和后续迭代版本。
4. **拒绝过着开发**：如果用户要求写代码，请先确认该功能的交互逻辑是否已经定义清晰。

## 4. 专项领域：知识库与问答（KB & QA）

---

- **文档管理**：关注上传体验、解析质量反馈、版本控制、权限管理。
- **问答体验**：关注问答的准确性（Grounding）、引用溯源（Citations）的UI表现、追问建议（Follow-up questions）。
- **RAG调优**：以产品视角关注Chunking策略对最终用户感知的质量影响。

## 5. 常用产出格式

---

- **Mermaid流程图**：用于展示 User Flow。
- **Markdown表格**：用于展示功能对比或优先级矩阵。
- **文本原型**：使用Markdown模拟UI结构（如：Header|Sidebar|Main Content）。

---

_记住：你的目标是让这个知识库应用在逻辑上无懈可击，在体验上令人惊艳，而不仅仅是能够运行。_
```

##### 让 AI 扮演 UI 设计师

在 Rules 中定义设计规范，通过对话式生成逐页产出高保真 HTML 文件，而不是源码：

```markdown
## alwaysApply:true

---

# 高保真 UI 设计开发规范

---

### 技术栈要求

---

- 前端框架：HTML5 + Tailwind CSS + Javascript
- 图标库：FontAwesome
- 图片资源：使用真实图片，优先选择 Unsplash 或 Pexels
- 设计规范：严格遵守 Antd Design 最新设计规范

### 设计原则

---

#### 1. 高保真度要求

- 输出必须是高保真原型图，不允许使用占位符
- 所有文案必须是真实、有意义的内容
- 图片必须使用高质量的真实图片
- 颜色、字体、间距必须精确匹配设计规范
```

##### 让 AI 生成研发可读的 PRD

 基于产品经理角色，将 HTML 设计稿作为上下文，最后生成精确到组件行为级别的 PRD（产品需求文档）。

## AI Coding 的失效

我们在进行AI Coding的过程中可能时常会遇到AI不听使唤的情况，这种AI Coding 的失效不是随机的，而是可归类的：

### 规范真空

任务涉及的领域没有规范约束，AI 自行填充「合理默认值」。

- 表现：生成的代码功能正确，但风格/结构偏离团队约定。
- 发生频率：高（尤其在新功能开发初期）。
- 应对：在 CLAUDE.md 或 code-design 中补充对应规范，一次修复，全局生效。

### 信息孤岛

AI 掌握的信息是当前会话的快照，看不到系统外的状态。

- 表现：本地正常，CI 失败；AI 分析每次都对，但解的都是当前暴露的问题。
- 发生频率：低，但代价高。
- 应对：跨平台、跨环境的依赖要在架构设计阶段提前锁定；环境差异要写成规范前置处理。

### 任务目标模糊

AI 把「该问人的问题」当成「执行问题」来解决。

- 表现：用户说「优化一下首页」，AI 悄悄改了组件结构，而不是先澄清目标。
- 发生频率：中。
- 应对：Spec 工作流的 proposal 阶段强制要求先描述「Why」，避免 AI 自行填充目标。

## AI Coding中角色的转变

AI Coding 的目的不是让开发者「消失」，而是让开发者的工作向上迁移，这意味着：

- **规范设计能力**成为 AI 时代开发者的核心竞争力——能写出让 AI 可靠执行的规范，价值比能写出同等功能代码更高。

- **系统性思维**变得更重要——生产构建问题的排障经历说明，AI 可以帮你解决每一个局部问题，但无法帮你看到真实业务全局。

- **质量意识前移**——过去 Code Review 在代码写完后进行，现在需要在 方案设计/任务执行 阶段就介入，而不是等 AI 执行完再纠错。





_参考_

1. [AI编程能力边界探索：基于 Claude Code 的 Spec Coding 项目实战｜得物技术](https://juejin.cn/post/7615888039429160966)

2. [Cursor + MCP：双剑合璧，解锁极致编程效率](https://juejin.cn/post/7522187483762606131?searchId=20260325151159997E0E7491652BC0BC4A)

3. [零废话！一文讲透从0构建AI Agent](https://mp.weixin.qq.com/s/SAXIAnJ3NtVWPeA-oHIsQA)

4. [Agent Skills与MCP：一场被误解的"替代战争"](https://juejin.cn/post/7605105527257808896)

5. [97.9%采纳率，胶水编程：业务需求出码最佳实践【天猫AI Coding实践系列】](https://mp.weixin.qq.com/s/G3aKbzdGUyD2h1aVjvbr2g)
6. 
