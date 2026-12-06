# 0056 对话契约：找目录里的文件、列命令

> **状态：** 已完成
> **分支：** `feat/composer-lookups`

## 背景

对话卡的输入框要能打 `@` 选目录里的文件、打 `/` 选命令和 skill（需求 0049 把它们划在「要补接口的」那一段），现在的契约两样都没有。

这一份补后台这一半：契约、内部引擎的翻译、测试用的假后台。界面（什么时候弹、怎么过滤和高亮、选中以后写进什么）是对话界面那条线的事。附件另写一份。

行为照内部引擎 0.19.1，它不给的数据不编。

## 用户场景

1. 在输入框打 `@app`，列出这个目录里名字对得上的文件和文件夹；刚打完 `@` 时列出目录的第一层。
2. 在一个对话里打 `/`，列出它的 CLI 能用的命令和 skill。
3. 还没发第一条的草稿，打 `/` 按选好的 CLI、模型和目录列；没选目录也能列。

## 验收标准

### 找文件

- [x] `workspaces.searchFiles({ workspaceId, query, limit? })` 在这个目录里找文件和文件夹，回 `{ items: [{ path, kind: 'dir' | 'file' }] }`。`path` 是相对这个目录的路径，最匹配的在前。不给 `limit` 时最多 50 条，上限 100。
- [x] `query` 为空时给目录的第一层；`.gitignore` 忽略的、目录范围之外的不给。
- [x] 没有这个目录回 `NOT_FOUND`。

### 列命令

- [x] `agents.listCommands({ agentId })` 列这个对话能用的命令，回 `{ commands: [{ name, description, argumentHint, kind }] }`。`name` 不带斜杠；没有参数提示时 `argumentHint` 是 `null`；`kind` 是 `command` 或 `skill`。
- [x] 对话不存在回 `NOT_FOUND`；已归档回 `CONFLICT`，不为它起 CLI。
- [x] `agents.listDraftCommands({ provider, model?, modeId?, thinkingOptionId?, workspaceId? })` 在还没有对话时按选择列。没选模型用这个提供方的默认模型；没选目录时在私有目录的根里列，列完不多出目录和对话。
- [x] 没有这个提供方、没有这个目录回 `NOT_FOUND`；提供方现在不能用（没装、没登录、还在加载）回 `UNAVAILABLE`。
- [x] 内部引擎没列成回 `UNAVAILABLE`，它给的原因只进 host 的日志。

### 测试

- [x] 契约、会话方法的单测；测试用的假后台答新方法。
- [x] 引擎契约测试（真引擎、脚本化的假模型）：claude、codex 各列一次（对话、草稿），目录里自己写的 skill 在里面；找文件的几种情况。
- [x] 主链路无头验收带上新接口。
- [x] `pnpm check:merge` 通过。

## 已定的默认

维护者睡了，今晚不问，按推荐定；有不同意见直接改：

- **命令不带来源**（全局、目录、CLI 自己的）：内部引擎不给，claude 自己给的也是一张不分来源的表。
- **`kind` 是粗分的**：claude 的表里只有清空、压缩这类管会话的算 `command`，其余（包括它自带的）都算 `skill`。内部引擎拿它区分「只能写在消息开头」和「写在句子中间也行」，界面不要把 `skill` 显示成「用户装的」。
- **找文件不给命中的位置**：内部引擎不给，高亮由界面自己算。
- **草稿列命令要临时起一次 CLI**，比在已有的对话里列慢；host 不缓存，界面按选择缓存（内部引擎的客户端缓存 10 分钟）。
- **草稿没选目录时在私有目录的根里列**：发第一条时才建这个对话自己的私有目录，列命令不该先把它建出来。根目录是空的，列出来的就是全局的和 CLI 自己的。

## 设计

### 契约

```ts
const agentCommandSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  argumentHint: z.string().nullable(),
  kind: z.enum(['command', 'skill']),
});

// agents 多两个方法：
listCommands: defineRpc({ input: { agentId }, output: { commands }, risk: 'read' }),
listDraftCommands: defineRpc({
  input: providerChoiceSchema.extend({ workspaceId: workspaceIdSchema.optional() }),
  output: { commands },
  risk: 'read',
}),

// workspaces 多一个方法：
searchFiles: defineRpc({
  input: { workspaceId, query: z.string(), limit: z.number().int().min(1).max(100).optional() },
  output: { items: z.array(z.object({ path: z.string().min(1), kind: fsKindSchema })) },
  risk: 'read',
}),
```

- **找文件放在 `workspaces`，不给 `fs.suggest` 加参数**：要找的是「这个目录里」的，草稿和已有的对话都有 `workspaceId`；过滤要照 `.gitignore`，这一套内部引擎已经有。`fs.suggest` 是给文件选择器在整台电脑上找目录用的，规则不一样。
- **列命令分成两个方法**，不做成一个带两种入参的：一个问已有的对话，一个照选择临时起一次 CLI，代价和会出的错都不一样。

### 引擎插件

- 找文件：`directory_suggestions_request` 带 `cwd`，文件和文件夹都要。
- 列命令：`list_commands_request`；草稿带 `draftConfig`。没有模型时内部引擎直接回空表，所以先从提供方快照里取默认模型。

### 怎么验证

见验收标准「测试」。

## 验收记录

| 验收标准           | 怎么验的                                                                                                                                                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 找文件             | `packages/protocol/src/agents.test.ts`（形状、条数上限）；`plugins/engine/src/host/agents/engine-session.test.ts`「找目录里的文件」；引擎契约测试「找目录里的文件」：按名字、按相对路径、没写字给第一层、`.gitignore` 忽略的和目录外面的不给                                |
| 列命令：已有的对话 | `engine-session.test.ts`「列命令」：没有参数提示给 `null`、不存在回 `NOT_FOUND`、归档回 `CONFLICT` 而且不问引擎、没列成回 `UNAVAILABLE` 而且引擎的文字只进日志；引擎契约测试「列命令」：claude、codex 的对话列出来的跟同样选择的草稿逐条相同，归档以后回 `CONFLICT`         |
| 列命令：草稿       | `engine-session.test.ts`「列命令」：没选模型用默认的、没选目录在私有目录的根里列、没有的提供方和目录回 `NOT_FOUND`、提供方不能用回 `UNAVAILABLE`；引擎契约测试「列命令」：claude、codex 都有自带的 compact 和全局的 skill，选了目录多出目录里的 skill，列完不多出对话和目录 |
| 假后台             | `packages/testkit/src/node/fake-agents-host.test.ts`「列命令」「searchFiles」两条                                                                                                                                                                                           |
| 主链路无头验收     | `tests/chain/conversation-chain.test.ts`：还没有对话时 B 找得到文件、列得出命令；有了对话以后 B 列得出它的命令                                                                                                                                                              |
| `pnpm check:merge` | 合并前在本分支的 worktree 里跑                                                                                                                                                                                                                                              |
