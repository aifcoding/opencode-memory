# opencode-memory

**简体中文** | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Runtime: Bun](https://img.shields.io/badge/runtime-Bun-black.svg)](https://bun.sh/)
[![OpenCode Plugin](https://img.shields.io/badge/OpenCode-plugin-4b32c3.svg)](https://opencode.ai/)

本地优先的通用 AI 记忆内核与适配器集合，OpenCode 是首个适配器。`@aifcoding/memory-core` 提供框架无关的记忆 API；`@aifcoding/opencode-memory` 将其接入 OpenCode。

通过**长期知识、情景摘要、会话工作记忆**三层模型，让 AI 在不同生命周期内保存和检索信息。默认实现将数据保存在本地 SQLite 中，中文检索由 `jieba-wasm` 与 SQLite FTS5 提供，无需数据库服务器、向量服务或外部 API。

![记忆插件演示](docs/assets/memory-demo.gif)

*保存 → 新会话召回 → 固定 → 每轮注入（真实工具输出）*

## 选择使用方式

| 目标 | 使用包 | 状态 |
|---|---|---|
| 给 OpenCode 增加记忆 | `@aifcoding/opencode-memory` | 已实现 |
| 在自己的 Bun/TypeScript 应用中使用 | `@aifcoding/memory-core` | 已实现 |
| 给 Claude Code、Cursor、Hermes 等 MCP 客户端使用 | `@aifcoding/memory-mcp` | 已实现，待发布 |
| 使用 HTTP/SSE 或 CLI 管理记忆 | 后续能力 | 规划中，尚未实现 |

## 三层记忆模型

| 层级 | 数据表 | 生命周期 | 典型内容 | OpenCode 工具 | Core API |
|---|---|---|---|---|---|
| 长期知识 | `memories` | 跨会话持久保存 | 技术偏好、环境事实、架构决策、经验教训、团队约定 | `memory_*` | `storeMemory` / `recallMemories` |
| 情景摘要 | `session_summaries` | 会话压缩后自动归档 | 历史会话的目标、进展、结论和未完成事项 | `recall_summaries` | `archiveSummary` / `recallSummaries` |
| 会话工作记忆 | `session_kv` | 按 `sessionID` 隔离（持久） | 当前需求编号、临时约束、中间状态 | `kv_*` | `setContextValue` / `getContextValue` / `listContextValues` / `deleteContextValue` |

固定记忆不是第四层，而是长期知识的一种使用方式：通过 `memory_pin` 将指定长期记忆设为每轮自动注入。
## 核心特性

- **三层记忆模型**：长期知识、情景摘要、会话工作记忆。
- **本地优先**：SQLite + Bun，无需数据库服务器或外部服务。
- **中文友好检索**：jieba-wasm + SQLite FTS5 BM25，并支持代码标识符。
- **显式 Pin**：full/summary、渲染长度配额和非持久化上下文注入。
- **自动归档**：OpenCode compaction 摘要自动幂等保存并可跨会话检索。
- **可复用 Core**：异步 `MemoryManager` 与可注入 `Tokenizer`。
- **分层召回**：默认返回标题+摘要（L1），字符预算控制长度，超出预算的候选以轻量标题列表导航，按需 `readMemory` 取全文。
- **安全辅助提取（默认关闭）**：从会话生成低信任候选，需显式审批后才成为正式记忆；插件本身不强制用户确认。
- **自动记忆（仅 OpenCode v2）**：默认从规则命中的用户输入写入低信任长期记忆，并自动检索、筛选和注入相关摘要。`hint` 模式仅注入固定检索提示，不执行自动摘要召回。

## 快速开始

### 使用 OpenCode 适配器

推荐用 OpenCode 官方命令安装（自动安装包并写入全局配置，无需手改 `opencode.jsonc`）：

```bash
opencode plugin add @aifcoding/opencode-memory
```

首次加载会自动生成：

- `~/.config/opencode/agent-memory.jsonc`：默认开关（自动采集/召回开启，LLM 提取关闭），可编辑
- `~/.config/opencode/memory-capture.rules.md`：可编辑的提取规则模板
- SQLite 数据库：`~/.local/share/opencode/memory/memory.db`

同一份包同时支持 OpenCode v1 和 v2。手动安装时按宿主版本声明：

**v1（1.18.29+）** 使用 `plugin`：

```jsonc
{
  "plugin": ["@aifcoding/opencode-memory"]
}
```

**v2（2.x）** 使用 `plugins`：

```jsonc
{
  "plugins": [{ "package": "@aifcoding/opencode-memory" }]
}
```

v1 走对象入口的 `server()`，v2 走 `setup(ctx)`；工具、Pin、自动提取和摘要归档在两边都可用。v2 没有 TUI Toast，自动更新提示改写到服务端日志；本地插件路径必须是目录。

OpenCode 启动时会通过 Bun 自动安装并缓存插件。

直接对 OpenCode 说：

```text
记住：这个项目统一使用 Bun，不使用 npm 或 yarn。安装依赖和运行脚本都使用 bun。
```

模型可能调用 `memory_store`，返回类似结果（示例）：

```text
已记住 (id=1) Bun 包管理约定
```

最小配置（可选）写入 `~/.config/opencode/agent-memory.jsonc`；tuple options 优先于文件配置。完整字段说明与可复制 demo 见 [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md#完整配置示例全部字段)：

```jsonc
{ "dbPath": "/Users/you/.local/share/opencode/memory/memory.db", "pinQuota": 8000 }
```

### 使用 Headless Core

```bash
bun add @aifcoding/memory-core
```

```ts
import { createSqliteMemoryManager } from '@aifcoding/memory-core/sqlite';
const manager = createSqliteMemoryManager({ dbPath: '/tmp/memory.db' });
const memory = await manager.storeMemory({ title: '运行约定', content: '项目使用 Bun。', summary: '使用 Bun', type: 'convention' });
console.log((await manager.recallMemories({ query: 'Bun' })).memories);
await manager.pinMemory({ id: memory.id, pinMode: 'summary' });
console.log((await manager.getPinnedContext()).text);
await manager.close();
```

可通过 `options.tokenizer` 注入自定义分词器：

```ts
const tokenizer = { tokenize: (text: string) => text.toLowerCase().split(/\s+/u).join(' ') };
const manager = createSqliteMemoryManager({ dbPath: '/tmp/memory.db', tokenizer });
```

Tokenizer 是数据库索引格式的一部分，更换时请导出数据并用新的空数据库重新导入。
`@aifcoding/memory-core/sqlite` 使用 `bun:sqlite`，仍要求 Bun 运行时。

### 从源码运行

前置条件：OpenCode、Bun 和 Git。

```bash
git clone https://github.com/aifcoding/opencode-memory.git
cd opencode-memory
bun install
bun run build
```

源码构建后，v1 使用 `packages/opencode/dist/plugin.js`；v2 的本地插件配置必须指向 `packages/opencode` 包目录，而不是该 JS 文件。

#### 安全辅助记忆提取（可选）

安全辅助记忆提取默认关闭。启用时配置：

```jsonc
{
  "capture": {
    "enabled": true,
    "onCompaction": true,
    "model": { "provider": "deepseek", "model": "deepseek-flash" },
    "instructionsFile": "/Users/you/.config/opencode/memory-capture.rules.md",
    "maxCandidates": 8
  }
}
```

> `capture` 是 LLM 提取（默认关闭，产出待审候选）；`autoCapture` 是规则采集（独立开关）。`recall` 控制 `memory_recall` 工具预算，`autoRecall` 控制自动召回注入。

首次启用提取时，插件会自动生成可编辑的规则模板 `~/.config/opencode/memory-capture.rules.md`（已存在则不覆盖；`XDG_CONFIG_HOME` 生效时放在 `$XDG_CONFIG_HOME/opencode/`）。规则文件优先级：显式 `capture.instructionsFile` > 自动生成的模板 > 内置默认规则。

提取模型由 `capture.model`（`provider` / `model` / 可选 `variant`）指定；未配置时使用宿主默认模型。配置了但模型不可用会直接失败，不回退。提取规则由 `capture.instructionsFile`（本地绝对路径 md）指定；未配置时使用随包默认规则。旧字段 `capture.agent` 与 `capture.target.kind="agent"` 已弃用（启动报迁移错误），`capture.target.kind="model"` 会自动映射为 `capture.model`。

v1 宿主没有结构化来源，也无法强制工具隔离（SDK 没有 permissions/switchModel），提取按 fail-closed 直接拒绝（`tool_isolation_unsupported`）；`capture.trustRoleAsOrigin` 仅为兼容保留，不改变结果。v2 使用结构化来源，不需要该开关。

支持 compaction 成功归档后触发和用户显式调用 `memory_capture` 两种方式。候选固定为 `origin=agent`、`trust=low`、`status=pending`，必须经过 `memory_candidates`、`memory_candidate_read` 和 `memory_candidate_review` 审批。`suggestedDomain`：`code` 适合在 OpenCode 审批，`user` 建议交个人 Agent 管理，`business` 建议交业务 Agent 管理，`uncertain` 请用户判断归属。提取使用空 Session 防递归，并执行凭据、bidi 和不可见 Unicode 扫描。

提取提示词（`CAPTURE_PROMPT`）与候选校验（`validateCaptureCandidates`）在 core（`@aifcoding/memory-core`），任何宿主适配器复用即可，不要复制；适配器只需提供「材料 + 生成器」，详见 [`docs/ADAPTER-CONTRACT.md`](docs/ADAPTER-CONTRACT.md)。

提取管线（core `ExtractionService`）的安全与幂等行为：逐消息脱敏后对拼接结果**再复扫**凭据（命中即 `credential_residual`，防跨消息重组）；预算**硬上限**（单条超长确定性保留尾部并截断到 `maxInputChars`）；幂等键为**内容 hash**（`sha256` 含 `sourceKind`/`targetFingerprint`/提取版本/最终 instructions 内容 hash/最终材料，不再用长度）；失败只回传**白名单错误码**（完整枚举与含义见 [`docs/ADAPTER-CONTRACT.md`](docs/ADAPTER-CONTRACT.md) §6，例如 `invalid_json` / `tool_call_instead_of_json`），其余折叠为 `generator_failed`。

## OpenCode 适配器配置

配置来自 `~/.config/opencode/agent-memory.jsonc`（或 `.json`），`.jsonc` 优先；旧名 `opencode-memory.jsonc/.json` 仍可读取（兼容，不自动迁移）；插件 tuple options 优先于文件配置并进行严格校验。Core 不读取配置文件、XDG 目录或插件 options，只接收 Adapter 传入的已解析配置。

| 配置项 | 类型 | 默认值 | 说明 |
|---|---|---:|---|
| `dbPath` | `string` | `$HOME/.local/share/opencode/memory/memory.db` | SQLite 路径，必须为绝对路径 |
| `pinQuota` | `number` | `8000` | 固定记忆最终渲染文本总字符上限 |
| `autoUpdate` | `boolean` | `true` | 启动时检查并刷新自身 OpenCode 插件缓存；更新后需重启生效 |
| `capture.enabled` | `boolean` | `false` | 是否启用安全辅助记忆提取 |
| `capture.onCompaction` | `boolean` | `true` | 启用后是否在 compaction 归档成功后触发 |
| `capture.model` | `object` | 无 | `{provider, model, variant?}`；未配置用宿主默认；配置后不可用即失败，不回退 |
| `capture.instructionsFile` | `string` | 无 | 用户规则 md 的本地绝对路径；未配置用随包默认规则；读不到/为空/超限即失败 |
| `capture.target` | `object` | 无 | **已弃用**：`model` 会自动映射为 `capture.model`；`agent` 启动报迁移错误；`host-default` 视为未配置模型 |
| `capture.agent` | `string` | 无 | **已弃用**：启动报迁移错误，改用 `capture.model` |
| `capture.trustRoleAsOrigin` | `boolean` | `false` | 仅 v1 宿主兼容保留：v1 无法强制工具隔离，提取 fail-closed 拒绝；该开关不改变结果 |
| `capture.maxCandidates` | `number` | `8` | 单次最多生成的候选数量（1..20） |
| `autoCapture.enabled` | `boolean` | `true` | 是否自动执行显式保存（`origin=user`、`trust=high`）；C1 纠正只更新既有 `agent/low`，不新建弱信号条目 |
| `autoCapture.mode` | `'on' \| 'shadow'` | `'on'` | `shadow` 生成候选但不写入；仍推进会话游标，无决策记录 |
| `autoCapture.maxWritesPerTurn` | `number` | `3` | 单轮最多写入条数（0..10） |
| `autoRecall.mode` | `'off' \| 'hint' \| 'shadow' \| 'auto'` | `'auto'` | `auto` 检索并注入摘要；`hint` 只注入固定检索规则 |
| `autoRecall.maxItems` | `number` | `3` | 单次最多注入条数（1..10） |
| `autoRecall.maxCharacters` | `number` | `300` | 注入块字符上限（50..1200，含围栏与说明）；仅 `auto` 模式，`hint` 固定提示不受此限制 |

capture 会增加模型调用成本并处理会话内容；默认关闭，候选审批前不会参与召回、Pin 或注入。

`capture` 与 `autoCapture` 是两条独立路径：`capture` 默认关闭，生成待审批的 `memory_candidates`；`autoCapture` 在 v2 默认开启，直接写入 `memories`，无需候选审批：显式保存写 `origin=user`、`trust=high`；C1 纠正只更新既有 `agent/low`，不新建弱信号条目。写入后即可参与检索和自动召回。凭据过滤仅拒绝命中现有规则的输入，不保证识别所有敏感信息；不要输入或保存凭据。使用远程模型时，自动召回的内容可能随请求发送给提供商。

如需关闭自动记忆（不影响独立配置的 `capture`）：

```jsonc
{
  "autoCapture": { "enabled": false },
  "autoRecall": { "mode": "off" }
}
```

`autoCapture` 与 `autoRecall` 按整个对象覆盖，不逐字段合并；对象内缺省字段使用代码默认值。

### MCP 提取配置与 `memory_extract`

MCP 侧通过 `extraction` 配置块启用 LLM 提取，并提供 `memory_extract` 工具：调用方传入文本，服务本地脱敏后交给配置的 openai-compatible 模型，产出待审批候选（只写 `pending`，不直接落正式记忆）。

```jsonc
{
  "extraction": {
    "enabled": true,
    "allowMcpExtract": true,
    "provider": {
      "baseUrl": "https://api.example.com/v1",
      "model": "your-model",
      "apiKeyEnv": "YOUR_API_KEY_ENV"
    },
    "maxCandidates": 8,
    "maxInputChars": 60000,
    "maxOutputTokens": 1024,
    "timeoutMs": 30000
  }
}
```

| 字段 | 类型 | 默认值 | 说明 |
|---|---|---:|---|
| `extraction.enabled` | `boolean` | `false` | 是否启用提取（`memory_extract` 需要它） |
| `extraction.allowMcpExtract` | `boolean` | `false` | 是否注册 `memory_extract` 工具 |
| `extraction.provider.baseUrl` | `string` | 无 | openai-compatible 接口地址 |
| `extraction.provider.model` | `string` | 无 | 模型名 |
| `extraction.provider.apiKeyEnv` | `string` | 无 | 存放 API Key 的环境变量名（值只从环境读取，不写配置/日志） |
| `extraction.maxCandidates` | `number` | `8` | 单次最多候选（1..20） |
| `extraction.maxInputChars` | `number` | `60000` | 材料字符上限（1000..200000） |
| `extraction.maxOutputTokens` | `number` | `1024` | 生成 token 上限（128..8000） |
| `extraction.timeoutMs` | `number` | `30000` | 生成请求超时（1000..120000） |

`memory_extract` 将输入文本作为 `origin='model-report'` 的不可信材料：本地脱敏、经相同安全管线后发送，只写候选。工具的 prompt 与校验同样复用 core（`CAPTURE_PROMPT` / `validateCaptureCandidates`），不在 MCP 侧重复实现。**MCP 真实模型端到端尚未验证**（目前只覆盖单测与工具层测试）。

## 详细文档

- Core API：[`packages/core/README.md`](packages/core/README.md)
- OpenCode 工具与示例：[`packages/opencode/README.md`](packages/opencode/README.md)
- MCP 安装、Profile、工具与客户端配置：[`packages/mcp/README.md`](packages/mcp/README.md)
- 新宿主适配契约：[`docs/ADAPTER-CONTRACT.md`](docs/ADAPTER-CONTRACT.md)
- 架构设计：[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- 未来规划：[`ROADMAP.md`](ROADMAP.md)
- 行为规格：[`openspec/specs/`](openspec/specs/)

## 工作原理

### 文本检索

长期记忆和情景摘要使用相同的本地文本检索管线：

```text
输入查询
  └─ jieba-wasm 中文分词
      └─ SQLite FTS5 OR MATCH
          └─ BM25 相关度排序
              └─ 返回匹配结果
```

特点：

- 中文内容写入前使用 jieba 分词
- 查询使用相同的分词管线
- 中文二字词可以独立召回
- ASCII 标识符按下划线和 CamelCase 处理
- 无匹配结果时返回空
- 当前为单通道 FTS5 文本检索；数据模型预留 embedding 字段，向量检索尚未实现

### 固定记忆注入

固定记忆通过 v1 的 `experimental.chat.messages.transform` 或 v2 的 `session.hook("context")` 附加到消息末尾：

- 仅作为参考信息注入
- 注入块标记为参考数据、提示模型视为参考；该标记是提示性的，不构成对提示注入的机制防护
- 不写入持久化消息历史
- 修改或取消固定后下一轮立即生效
- `summary` 模式注入摘要，`full` 模式注入正文
- 超出配额时拒绝新的固定操作

### 自动记忆（v2）

v2 在每个模型请求前执行一次自动记忆流程：

1. **采集**：只执行**显式记忆指令**，隐式内容不采：
   - **立即直写** `memories`：显式保存写 `origin=user`、`trust=high`，正文为去掉保存指令并脱敏后的内容（保留代码块、缩进和换行；不按问句/长度/字数做质量筛选，上限对齐存储上限），不附加自动元信息或 `auto` 标签；C1 纠正只更新既有 `agent/low`，不新建弱信号条目。显式保存不自动 Pin（可手动 Pin，受配额）。行为规则不再自动写入，需显式保存（如 `记住：以后统一用 Bun`）；明确纠正仅对 `agent/low` 条目 CAS 更新；目标是 `user/high` 时不自动改，提示按 id 使用 `memory_update`；同内容已存在时提示、不重复写入。
   - **不采**：随口说的配置（`probe.port=18093`）、粘贴的日志/JSON/表格、决策句、问答对——规则层不写入也不产候选，交给压缩/手动 LLM 提取。
   - **指代不明**（`记住这个`，上下文没有唯一结构化对象）：不写入、不产候选，提示澄清。
   - **安全边界**：来源必须是可信人工输入（automation/引用中的「记住」不执行）；凭据脱敏，仅凭据时不保存并告知；写入失败明确反馈，不静默转候选；同标题不同正文时尽力生成唯一标题（标题不是身份键），不覆盖既有记忆。
2. **召回**：默认 `auto`，统一使用 `global/default`，走 FTS + 标题关键词准入（英文词边界、泛词过滤），注入摘要块；`hint` 只注入固定检索提示；缓存按「用户问题 + 最近工具结果」区分。未审批候选不在 `memories` 表，召回与 `memory_recall` 都不返回。
3. **隔离**：自动记忆调用有外层异常捕获；采集与召回已分别 try/catch，但 Pin transform 在该捕获之外。注入不落库。

辅助提取（LLM）默认关闭；启用后会把经本地脱敏的会话材料发送给所选模型（缺省用宿主默认模型，可用 `capture.model` 固定模型；未配置时用宿主默认），可能产生费用；脱敏基于正则，不保证识别所有秘密。`capture.autoApprove=true` 时提取结果直接入库（`trust=high`，立即可召回）；默认 `false` 仍走候选审批。首次加载会自动生成 `/memory-list`、`/memory-candidates`、`/memory-review`、`/memory-search` 四个 TUI 命令模板（不会覆盖已有文件）。

限制：显式指令不再受 `maxWritesPerTurn` 截断（该额度保留给 LLM 提取/候选路径）；同一 scope 每日最多 20 条新增待审候选；14 天过期未实现；游标按用户文本 hash 去重，相同文本后续输入会跳过；规则层不再产生隐式候选；规则面向中文，质量未标定；人工记忆与高信任记忆不会被自动改写；同标题不同正文会尽力生成唯一标题条目（标题不是身份键；不覆盖）；凭据命中片段脱敏后继续（整条仅凭据才放弃），正则不保证识别所有秘密；v1 不启用。完整准入规则见 [`admission-rules.md`](openspec/changes/2026-11-24-auto-memory-loop/admission-rules.md)。

### 英文指令

英文用户用带冒号的严格格式保存：

```text
Remember: this project uses Bun for scripts.
Save to memory: the staging API is https://staging.example.com
Please remember: never commit to main.
```

只有这几种严格格式会被规则层捕获；裸 `remember ...`、`note that ...`、`keep in mind ...` 视为普通对话，不写入。英文自然语言纠正不会自动更新，请按 id 用 `memory_update`。

### 会话压缩归档

OpenCode Adapter 在 v1 `session.compacted` / v2 `session.compaction.ended` 后提取摘要，Core 以消息 ID 幂等写入 `session_summaries`。自动采集与自动召回仅在 v2 启用。

### 数据持久化

数据库包含六张普通表：`memories`、`session_summaries`、`session_kv`、`db_migrations`、`memory_capture_runs`、`memory_candidates`，以及正式记忆和情景摘要的 FTS5 虚拟表。候选不进入 FTS。SQLite 使用 WAL、5000 ms busy timeout、busy/locked 重试和事务化迁移。

## 架构与仓库结构

### 包与依赖方向

```text
OpenCode Adapter ─┐
                  ├─→ MemoryManager → MemoryStore → SqliteMemoryStore
MCP Adapter ──────┘
```

依赖方向保持单向：

```text
@aifcoding/opencode-memory → @aifcoding/memory-core
@aifcoding/memory-mcp      → @aifcoding/memory-core
```

Core 不依赖 OpenCode 或 MCP SDK；Core 根入口不加载 `bun:sqlite`，`/sqlite` 入口仍要求 Bun。

MCP Adapter 使用官方 MCP SDK v2，通过 stdio 向外部 Agent 暴露固定 project Scope 内的记忆。默认 readonly Profile 只提供 `memory_search`、`memory_read` 和 `memory_list`。

### 目录结构

```text
packages/core/       # 领域 API、MemoryStore、SQLite、检索与 Capture
packages/opencode/   # OpenCode Adapter
packages/mcp/        # MCP stdio Adapter
examples/            # Core 使用示例
```

### 当前边界

- MCP 首版仅支持 stdio，不支持 Streamable HTTP 或 Legacy SSE；一个进程绑定一个固定 project Scope，不支持客户端动态切换项目。
- MCP readonly 是工具权限只读，不是 SQLite 文件级只读。
- 当前 OpenCode Adapter 仍可能使用 `global/default`；MCP project Scope 不会自动迁移或读取其他 Scope 的记忆。
- 向量检索、TeamKbSource、自动项目身份和 HTTP 远程访问尚未实现；CLI 尚未实现。
- Tokenizer 身份持久化与兼容检测处于规划中，自动索引重建尚未决定。
- Capture 金标集目前只有 20 个样本，并使用确定性提取器，仅是 deterministic pipeline self-test，不代表真实模型质量。

## 数据与隐私

- 记忆内容保存在 `dbPath` 指定的本地 SQLite 文件中
- 插件自身不需要远程数据库或外部检索服务
- 删除数据库文件会清除全部长期记忆、情景摘要和会话 KV
- 建议将数据库纳入本机备份，但不要提交到 Git
- 不建议保存密码、访问令牌、私钥或其他敏感凭据
- 数据库、分词和检索均在本地运行；被召回或固定的记忆会进入模型上下文，若使用远程模型提供商，内容可能随请求发送给该提供商

## 开发与测试

安装依赖：

```bash
bun install
```

类型检查：

```bash
bun run typecheck
```

运行测试：

```bash
bun test
```

测试覆盖 MemoryManager、存储 CRUD、软删除、去重、中文检索、作用域过滤、FTS 同步、会话 KV 和 OpenCode 适配器行为。

## Roadmap

当前能力边界见上文；后续方向见 [`ROADMAP.md`](ROADMAP.md)。

## 贡献

欢迎提交 Issue 和 Pull Request。

本项目采用 OpenSpec 维护行为规格。行为变更应同步更新对应文档：

| 文档 | 职责 |
|---|---|
| OpenCode 工具参数 | [`packages/opencode/src/plugin-v1.ts`](packages/opencode/src/plugin-v1.ts) 的 Zod 定义 |
| Core API | [`packages/core/src/index.ts`](packages/core/src/index.ts) |
| 行为语义 | [`openspec/specs/`](openspec/specs/) |
| 架构取舍 | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) |

推荐贡献流程：

1. Fork 仓库并创建功能分支
2. 为行为变更补充或更新 OpenSpec
3. 完成实现与测试
4. 运行 `bun test`
5. 提交 Pull Request，说明动机、行为变化和验证方式

请保持实现、规格和 README 中的工具参数一致。工具接口以 [`plugin-v1.ts`](packages/opencode/src/plugin-v1.ts) 中的 Zod 定义为准。

## 许可证

本项目采用 [MIT License](LICENSE)。

Copyright © 2026 [aifcoding](https://github.com/aifcoding)
