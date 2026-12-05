# 0016 协议骨架和对话契约

> **状态：** 已完成
> **分支：** `feat/contract-core`

## 背景

OpenAtelier 的客户端（Mac 窗口、浏览器页面、以后的手机）都只经我们自己的协议连每台电脑上的后台服务 host，agent 由 host 里的内部引擎跑。现在 `protocol` 包是空的，host、客户端连接、对话服务都没法开工。

这一份先把对话主链路要用的协议定下来：帧、错误码、声明服务的写法，以及目录和对话两组服务契约，加上插件后台半在 `sdk` 里的写法。界面不在这里，文件、配置、供应商、配对这几组契约以后各自写需求。

维护者 2026-12-04 定：对话、排队、停止、待处理请求、换提供方这些行为，先跟内部引擎（0.19.1）的实际做法保持一致；字段名和语义对齐引擎的协议定义，比它多出来的规则这次不做。所以这份契约里每个类型都对照引擎的协议写，只做三类改动：去掉跟主链路无关的字段；按白名单收窄（引擎内部的标签、元数据、带引擎名字的字段不往外露）；名字照本仓库的规范（条目类型写成 `<大类>.<小类>`，服务命令写成 `<服务名>.<命令>`）。

## 用户场景

这一份没有界面，用户场景就是后面几份需求怎么用它：

1. host 骨架按帧的定义收发、校验，按服务契约把请求交给实现、把订阅的推送分发给各个客户端。
2. 内部引擎插件的后台半经 `sdk` 拿到契约，在 `ctx.remote` 上提供 `workspaces`、`agents` 两个服务的实现。
3. 客户端连接按同一份契约生成调用代理，在 Node 里也能当无头客户端用。
4. 一段对话从头到尾：打开目录 → 新建对话并发第一条消息 → 订阅条目流收流式回复 → 收到权限请求并回答 → 运行中插话或排队 → 停止 → 中途换提供方 → 断线后带游标续订。

## 验收标准

- [x] `@openatelier/protocol` 导出协议帧的 schema：客户端发的 `hello`、`req`、`sub`、`unsub`、`ping`，host 发的 `welcome`、`hello.rejected`、`res`、`sub.open`、`sub.event`、`sub.reset`、`sub.closed`、`pong`；每种帧都有合法和非法的样例测试。
- [x] 错误码 `NOT_FOUND`、`CONFLICT`、`UNAVAILABLE`、`INVALID_INPUT`、`PERMISSION_DENIED`、`UNKNOWN_OUTCOME`、`TIMEOUT`、`INTERNAL` 和带错误码的异常 `RemoteError`：两端都能把它跟帧里的错误互相转换。
- [x] `defineService`、`defineRpc`、`defineTopic`：声明出来的方法带入参、出参、风险等级和说明，话题带参数、开场数据、增量和序号来源；方法和话题在线上的名字是 `<服务名>.<名字>`；名字不合规则时声明就报错。
- [x] `host` 服务：`status` 话题给出各服务可不可用。
- [x] `workspaces` 服务：`open` 按路径打开目录，`list` 话题按 id 列目录并推增量。
- [x] `agents` 服务：`get`、`create`、`send`、`switchProvider`、`cancel`、`respond`、`archive`、`fetchTimeline`、`listProviders` 九个方法，`list`、`timeline`、`queue` 三个话题；每个入参、出参、事件都有合法和非法样例。
- [x] 条目类型：消息、思考、各类工具调用、待办、错误、通知、压缩、换提供方，每一类的 `data` 都有样例测试；不认识的条目类型校验失败。
- [x] 每个对外的类型都在设计一节写明对照的引擎定义（文件和行号）以及删了、改了什么。
- [x] `@openatelier/sdk` 给插件后台半用的写法：`ctx.remote.provide(契约, 实现)` 的类型，方法实现和话题实现的签名；插件只依赖 `sdk` 就能拿到全部契约。一个示例的服务实现能通过类型检查，并在测试里经一个最简的 `remote` 跑通一次调用和一次订阅。
- [x] `protocol`、`sdk` 的行覆盖率不低于 90%；`pnpm check:merge` 通过。

## 设计

### 要解决的问题

host、客户端、内部引擎插件三方要说同一种话，而且这套话以后要冻结。它要满足：

- 一份 schema，两端都校验（zod，写在 `protocol` 里）。
- 形状对齐引擎：引擎的行为照搬过来时，不用在中间再发明一层语义。
- 订阅「一次请求拿开场数据并建立订阅」，推送带序号，客户端断线后带游标续订；条目流能跨 host 重启续上。

### 帧

传输是 WebSocket，每帧一条 JSON，用字段 `t` 区分种类。

| 帧               | 方向          | 内容                                                                                                                                   |
| ---------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `hello`          | 客户端 → host | 第一帧，5 秒内必须到：协议版本 `protocol`、凭据 `credential`、`clientId`、客户端种类和版本                                             |
| `welcome`        | host → 客户端 | `hostId`、这次启动的编号 `hostEpoch`、`hostVersion`、由凭据定的角色、各服务可不可用                                                    |
| `hello.rejected` | host → 客户端 | 凭据不对、协议版本不一致；带 host 的协议版本，然后断开                                                                                 |
| `req` / `res`    | 双向          | 请求带客户端生成的 `id`、`method`（`<服务名>.<方法>`）、`input`；回复带同一个 `id` 和 `{ ok: true, output }` 或 `{ ok: false, error }` |
| `sub` / `unsub`  | 客户端 → host | 订阅带 `id`、`topic`、`args`，可带游标 `cursor: { epoch, seq }`                                                                        |
| `sub.open`       | host → 客户端 | 开场：`epoch`、`seq`、`mode`（`snapshot` 整份，或 `changes` 只补游标之后缺的那段）、不是 `changes` 时的原因、`data`                    |
| `sub.event`      | host → 客户端 | 增量：`epoch`、`prevSeq`、`seq`、`data`；`prevSeq` 对不上客户端手里的 `seq`，客户端就带自己的游标重订                                  |
| `sub.reset`      | host → 客户端 | 这条订阅没法接着推了（积压超限、来源换了 `epoch`）：客户端带自己的游标重订                                                             |
| `sub.closed`     | host → 客户端 | 订阅结束，出错时带错误                                                                                                                 |
| `ping` / `pong`  | 双向          | 心跳                                                                                                                                   |

照引擎：握手带客户端身份和协议版本、回复带 host 身份和能力（引擎 `packages/protocol/src/messages.ts` 的 `hello` 和 `server_info`，0.19.1 第 8998～9061 行一带）；订阅照它的同步集合，一个请求拿开场数据并建立订阅、推送带 `seq`（`packages/protocol/src/sync/schemas.ts`）。

这次**没有**的帧：配对（`pair` / `paired`）、在线客户端状态（`client.update`）、host 请客户端做事（`ui.req` / `ui.res`）、取消请求（`cancel`）。它们都是加法，不改现有的帧，到要用的需求里再加。也没有「真实用户操作」标记：只有一种窗口凭据时没有要区分的调用者，风险检查跟凭据的种类一起做。

### 错误

`ProtocolError` 是 `{ code, message, details? }`，`code` 是上面八个之一（技术方案第 8.2 节那一套里主链路用得到的）。`RemoteError` 是带这三个字段的异常：host 的服务实现抛它，host 原样转成 `res` 里的错误；客户端的代理把 `res` 里的错误再变回 `RemoteError` 抛给调用方。实现抛出别的异常时 host 回 `INTERNAL`，不把异常文字往外送。

### 声明服务

```ts
export const agentsContract = defineService('agents', {
  methods: {
    get: defineRpc({ input: z.object({ agentId: agentIdSchema }), output: agentSchema,
                     risk: 'read', describe: '取一个对话的详情' }),
    …
  },
  topics: {
    timeline: defineTopic({ args: z.object({ agentId: agentIdSchema }), snapshot: timelinePageSchema,
                            event: timelineEventSchema, sequence: 'source', describe: '对话的条目流' }),
    …
  },
});
```

- **风险等级** `read | safe | destructive | privileged` 归 `protocol`（`sdk` 的模型命令也用它，从这里转导出，不再各写一份）。这次只声明，不检查：只有窗口凭据一种调用者。
- **话题的序号来源** `sequence`：`host` 的由 host 自己编号（`epoch` 用 host 这次启动的编号），重订一律回整份；`source` 的由实现给出 `epoch` 和 `seq`（条目流用引擎的游标，所以能跨 host 重启续），实现按游标决定回整份还是只补缺的。
- **名字**：服务名、方法名、话题名都是小驼峰，线上是 `<服务名>.<名字>`（`agents.create`、`agents.timeline`）。

### 插件后台半的写法（`sdk`）

插件只能依赖 `sdk`，所以 `sdk` 整个转导出 `protocol`，再加上后台半要的类型：

```ts
ctx.remote.provide(agentsContract, {
  methods: { get: async ({ agentId }, call) => …, … },
  topics: {
    timeline: async ({ agentId }, { cursor }, sink) => {
      // 先建好来源那一侧的订阅，再取开场数据；sink.push 的事件按 seq 去重由 host 做
      return { opening: { mode, reason, data, position: { epoch, seq } }, dispose };
    },
  },
});
```

- `ctx.remote` 是 host 的服务调用入口，由 `host-core` 实现，`sdk` 只放接口；`provide` 返回撤销函数，插件卸载时自动撤掉。
- 方法实现拿到校验过的入参，返回出参（host 再按出参的 schema 校验一遍）；要报业务错误就抛 `RemoteError`。
- 话题实现拿到参数和客户端带来的游标，返回开场数据和撤销函数；之后经 `sink.push(event, position?)` 推增量，来源没法续时 `sink.reset()`。开场数据回来之前推的事件 host 先攒着，开场之后按 `seq` 丢掉不比开场新的那些：「先订阅来源、再取开场数据、按 seq 去重」只在 host 里写一次，每个话题的实现不用各写一遍。

### 目录：`workspaces`

| 线上名字                  | 入参 → 出参                                                                                                    | 风险 | 说明                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------- |
| `workspaces.open`         | `{ path }` → `Workspace`                                                                                       | safe | 按路径打开，没有就建，同一个路径只有一个目录；子目录是另一个目录。路径不存在或不是目录回 `NOT_FOUND` |
| `workspaces.list`（话题） | `{ ids? }` → `{ items: Workspace[] }`，增量 `{ kind: 'upsert', workspace } \| { kind: 'remove', workspaceId }` | read | 序号来源 `host`                                                                                      |

`Workspace` 是 `{ id, path, name }`。对照引擎的 `open_project_request`（0.19.1 `messages.ts:3153`）和工作区描述：只留 id、目录、显示名，去掉项目、git、脚本、归档这些主链路用不到的字段。

### 对话：`agents`

| 线上名字                  | 入参 → 出参                                                                                                                                                                          | 风险       | 对照引擎                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agents.get`              | `{ agentId }` → `Agent`                                                                                                                                                              | read       | `fetch_agent_request`                                                                                                                                 |
| `agents.create`           | `{ agentId, workspaceId, provider, model?, thinkingOptionId?, modeId?, message }` → `Agent`                                                                                          | privileged | `agent.create.request`：`agentId` 是客户端生成的 UUID，重放同一个 id 不会建出第二个；`message.messageId` 当引擎的 `clientMessageId`                   |
| `agents.send`             | `{ agentId, message, activeTurnBehavior }` → `{ deliveryStatus: 'sent' \| 'queued', queuedMessageId? }`                                                                              | privileged | `send_agent_message_request`；`activeTurnBehavior` 必填，host 每次都显式交给引擎                                                                      |
| `agents.switchProvider`   | `{ agentId, provider, model?, thinkingOptionId?, modeId?, message, activeTurnBehavior? }` → `{ deliveryStatus: 'switched', agent } \| { deliveryStatus: 'queued', queuedMessageId }` | privileged | `agent.provider.switch.request`；运行中只能带 `activeTurnBehavior: 'queue'`                                                                           |
| `agents.cancel`           | `{ agentId }` → `{}`                                                                                                                                                                 | safe       | `cancel_agent_request`                                                                                                                                |
| `agents.respond`          | `{ agentId, requestId, response }` → `{}`                                                                                                                                            | privileged | `agent_permission_response`；引擎这条消息没有回执，host 按对话串行、对照待处理请求：已经不在了回 `CONFLICT`，转发后 10 秒内没消失回 `UNKNOWN_OUTCOME` |
| `agents.archive`          | `{ agentId }` → `{ archivedAt }`                                                                                                                                                     | safe       | `archive_agent_request`                                                                                                                               |
| `agents.fetchTimeline`    | `{ agentId, direction, cursor?, limit? }` → `TimelinePage`                                                                                                                           | read       | `fetch_agent_timeline_request`（按整回合取）                                                                                                          |
| `agents.listProviders`    | `{}` → `{ providers: ProviderInfo[] }`                                                                                                                                               | read       | `get_providers_snapshot_request`；第一版只有 claude、codex                                                                                            |
| `agents.list`（话题）     | `{ filter?: { workspaceIds?, agentIds?, includeArchived? } }` → `{ items: Agent[] }`，增量 `{ kind: 'upsert', agent } \| { kind: 'remove', agentId }`                                | read       | `fetch_agents_request` 带订阅加 `agent_update`；引擎不能按目录过滤，由 host 过滤                                                                      |
| `agents.timeline`（话题） | `{ agentId }` → `TimelinePage`，增量 `{ kind: 'item', item }`                                                                                                                        | read       | `fetch_agent_timeline_request` 加 `agent_stream`；序号来源 `source`，用引擎的 `{ epoch, seq }`                                                        |
| `agents.queue`（话题）    | `{ agentId }` → `QueueState`，增量是新的整份 `QueueState`                                                                                                                            | read       | 引擎的排队同步集合；序号来源 `host`                                                                                                                   |

**`Agent`** 对照引擎的 `AgentSnapshotPayloadSchema`（0.19.1 `messages.ts:1033`）：

- 留下：`id`、`workspaceId`、`cwd`、`provider`、`model`、`thinkingOptionId`、`currentModeId`、`availableModes`、`status`（`initializing | idle | running | error | closed`）、`title`、`createdAt`、`updatedAt`、`lastUserMessageAt`、`archivedAt`、`requiresAttention`、`attentionReason`、`attentionTimestamp`、`pendingPermissions`、`lastError`。
- 改了：`workspaceId` 必有（我们建的对话一律带目录）；可选字段在我们这里一律给出，没有就是 `null` 或空数组，客户端不用再分「没给」和「给了空」。
- 去掉：`labels`、`metadata`（我们自己的标签不往外露）、`features`、`options`、`controls`、`capabilities`、`persistence`、`runtimeInfo`、`usageScopeKey`、`lastUsage`、`sessionMetrics`、`backgroundWork`、`activeTurn`、`internal`、`background`、`providerUnavailable`、`effectiveThinkingOptionId`。用量、控件、能力这些等界面需要时再加。

**`AgentMode`** 是 `{ id, label, description? }`，对照 `agent-types.ts` 的 `AgentMode`，去掉图标和颜色档。

**`PermissionRequest`** 对照 `AgentPermissionRequest`（`agent-types.ts`）：`id`、`provider`、`name`、`kind`（`tool | plan | question | mode | other`）、`title?`、`description?`、`input?`、`detail?`（跟工具调用条目同一套）、`actions?`（`{ id, label, behavior, variant?, intent? }`）。去掉 `suggestions`、`metadata`。

**`PermissionResponse`** 对照 `AgentPermissionResponse`：`{ behavior: 'allow', selectedActionId?, updatedInput? }` 或 `{ behavior: 'deny', selectedActionId?, message?, interrupt? }`。去掉 `updatedPermissions`（它要配合上面去掉的 `suggestions`）。

**`UserMessageInput`** 是 `{ messageId, text, images? }`，图片是 `{ data, mimeType }`（base64），对照 `ImageAttachmentSchema`。`messageId` 由客户端生成：网络重试用同一个，引擎按它去重，回声的条目上带着它。

**`QueueState`** 是 `{ held, items }`，每一项对照 `QueuedAgentMessagePayloadSchema`（0.19.1 `messages.ts:2299`）：`id`、`enqueuedAt`、`text`、`held`、`state`（`queued | dispatching`）、`providerSwitch?`（`{ provider, model?, modeId?, thinkingOptionId? }`）。去掉 `sender`（我们只有用户自己发）、`seq`、`attachments`。

**`ProviderInfo`** 对照 `ProviderSnapshotEntry` 和 `AgentModelDefinition`（`agent-types.ts`）：`{ id, label, status, error?, defaultModeId, modes, models }`，模型是 `{ id, label, isDefault, thinkingOptions, defaultThinkingOptionId }`。

### 条目流

**条目** `ChatItem`：

```ts
{
  id: string;          // 稳定：seq:<seqStart>（callId 在不同回合里可能重复，不用它）
  kind: ChatItemKind;  // 下表
  provider: string;    // 这一条出自哪个提供方
  turnId: string | null;
  at: string;          // 最后一次更新的时间（照引擎，合并时取后来那段的）
  position: { epoch: string; seqStart: number; seqEnd: number };
  data: …;             // 按 kind
}
```

- 对照 `AgentTimelineEntryPayloadSchema`（0.19.1 `messages.ts:5459`）：`seqStart`、`seqEnd` 就是它的同名字段，按 `seqStart` 排序。流式回复和思考在线上是一段一段追加的，host 把同一条的几段合成一条、原地替换（`id` 不变，`seqEnd` 变大），客户端拿到的永远是合好的整条，跟拉回来的历史一样。
- `kind` 和 `data`：

| `kind`                                                                                                                                                             | 对照引擎的条目                                                                                                                                       | `data`                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `message.user`                                                                                                                                                     | `user_message`                                                                                                                                       | `{ text, messageId }`（`messageId` 是发的时候给的那个，没有为 `null`）                                            |
| `message.assistant`                                                                                                                                                | `assistant_message`                                                                                                                                  | `{ text }`                                                                                                        |
| `reasoning`                                                                                                                                                        | `reasoning`                                                                                                                                          | `{ text }`                                                                                                        |
| `tool.shell`、`tool.read`、`tool.edit`、`tool.write`、`tool.search`、`tool.fetch`、`tool.subAgent`、`tool.worktreeSetup`、`tool.text`、`tool.plan`、`tool.unknown` | `tool_call`，按 `detail.type`（`shell`、`read`、`edit`、`write`、`search`、`fetch`、`sub_agent`、`worktree_setup`、`plain_text`、`plan`、`unknown`） | `{ callId, name, status, error, detail }`；`status` 是 `running                                                   | completed | failed | canceled`，`detail`是引擎那一类的字段原样（去掉`type`） |
| `todo`                                                                                                                                                             | `todo`                                                                                                                                               | `{ items: { text, completed, id?, status?, activeForm? }[] }`                                                     |
| `error`                                                                                                                                                            | `error`                                                                                                                                              | `{ message }`                                                                                                     |
| `notification`                                                                                                                                                     | `notification`                                                                                                                                       | `{ level, message }`                                                                                              |
| `compaction`                                                                                                                                                       | `compaction`                                                                                                                                         | `{ status, trigger?, preTokens? }`                                                                                |
| `providerSwitch`                                                                                                                                                   | `provider_switch`                                                                                                                                    | `{ fromProvider, toProvider, fromModel, toModel, context: { includedItems, truncated, charCount, budgetChars } }` |

- 引擎的 `plugin` 条目（引擎插件贡献的）不接：我们没开引擎的外部插件。工具调用上的 `metadata`、`agentMessage`，换提供方条目上的会话 id 不往外露。
- 回合开始、结束、失败、取消在引擎里是流事件、不是条目，反映在 `Agent.status` 和 `lastError` 上；失败的那一回合引擎会在时间线里留一条 `error`。

**`TimelinePage`** 对照 `fetch_agent_timeline_response`（0.19.1 `messages.ts:5486`）：`{ epoch, items, start, end, hasOlder, hasNewer, reset }`。`start`、`end` 是这一页两头的游标（空页为 `null`）；`reset` 为真表示带来的游标对不上（epoch 换了或者太旧），这一页是最后一页、要整段替换。

**拉历史** `agents.fetchTimeline`：`direction` 是 `tail`（开场）、`before`（往上翻，带 `start`）、`after`（追赶，带 `end`）；`limit` 1～200，默认由 host 定。

**订阅** `agents.timeline`：不带游标时开场是最后一页（`mode: 'snapshot'`）；带游标且接得上时开场只有游标之后的条目（`mode: 'changes'`）；接不上时回最后一页并写明原因。之后每条增量 `{ kind: 'item', item }` 是新增或原地替换一条，`sub.event` 的 `seq` 就是这条的 `seqEnd`。

### 为什么这样定、没选的做法

- **字段名用引擎的，不用设计稿里改过的名字**（`provider` 而不是 `cli` 加 `supplier`、`activeTurnBehavior` 而不是 `whileRunning`、`cancel` 而不是 `interrupt`、`pendingPermissions` 而不是 `pending`）。维护者定了先跟引擎保持一致；供应商是以后的需求，到时候在 `provider` 之外加字段，不用改现有的。
- **一个 `agents.list` 话题直接给完整的 `Agent`**，不分「列表项」和「详情」两层：引擎的列表订阅给的就是完整快照（含待处理请求），分两层是设计稿多出来的。对话多了以后要瘦身时，再加一个只给摘要的话题。
- **没有发消息时的 `mutationId` 帧字段**：照引擎，幂等键是入参里的 `messageId`（新建对话还有 `agentId`），协议帧不用为它多一个字段。
- **排队的增量直接给整份**：一个对话最多排 100 条，整份推比逐项增删简单，也不会对不上。
- **这次不做**：置顶、未读清除、重命名、恢复归档、改模型和模式、撤回和提前排队的消息、对话配置、供应商、文件，以及凭据之外的风险检查。它们都是加方法或加字段，不改这里定的东西。

### 怎么验证

浏览器单测（`protocol`、`sdk` 在浏览器项目里）：每种帧、每个服务的入参、出参、事件各有合法和非法样例；`defineService` 的名字检查；`RemoteError` 跟帧里的错误来回转换；`sdk` 里用测试文件自带的一个最简 `remote` 跑通一个示例服务的一次调用和一次订阅。开场前推的事件按 `seq` 去重、积压和重订是 `host-core` 的事，在 host 骨架那份需求里测。类型层面：示例实现写错入参或出参时类型检查报错（`@ts-expect-error`）。

## 验收记录

| 验收标准                                                             | 怎么验的                                                                                                                                                              |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 协议帧的 schema，每种帧合法和非法样例                                | `packages/protocol/src/frames.test.ts`：「客户端发的帧」「host 发的帧」两组，每种帧至少一个合法、一个不合法                                                           |
| 错误码和 `RemoteError` 来回转换                                      | `packages/protocol/src/errors.test.ts`                                                                                                                                |
| `defineService` 等：带风险、说明、序号来源，线上名，名字不合规则报错 | `packages/protocol/src/contract.test.ts`                                                                                                                              |
| `host.status`                                                        | `packages/protocol/src/agents.test.ts`「host.status 的开场」                                                                                                          |
| `workspaces` 的 `open` 和 `list`                                     | `packages/protocol/src/agents.test.ts`「workspaces.open 的入参」「workspaces.list 的增量」                                                                            |
| `agents` 九个方法三个话题，入参出参事件的样例                        | `packages/protocol/src/agents.test.ts`：按方法、话题分组的合法和不合法样例；「三个服务的方法和话题都在」核对名单                                                      |
| 每一类条目的 `data` 样例，不认识的类型失败                           | `packages/protocol/src/agents.test.ts`「条目」一组：19 类各一个样例，加不认识的类型、细节跟类型对不上两条                                                             |
| 每个类型写明对照的引擎定义和删改                                     | 本文「设计」一节：`Agent`、`PermissionRequest`、`PermissionResponse`、`UserMessageInput`、`QueueState`、`ProviderInfo`、`ChatItem`、`TimelinePage` 逐个写了出处和删改 |
| `sdk` 的后台半写法：类型、示例实现、一次调用一次订阅                 | `packages/sdk/src/remote.test.ts`：示例服务经最简 `remote` 调方法、开订阅；写错出参、增量、漏了方法时 `@ts-expect-error` 守住类型检查                                 |
| 覆盖率和 `pnpm check:merge`                                          | `pnpm check:merge` 在分支上通过（含 `protocol`、`sdk` 的 90% 行覆盖率门槛）                                                                                           |
