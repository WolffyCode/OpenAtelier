# 0057 对话契约：CLI 自带的子 agent

> **状态：** 已完成
> **分支：** `feat/contract-subagents`

## 背景

对话卡原型第四版里，agent 让 CLI 自己起的子 agent（claude 的子任务这类）在对话里显示成一张卡：看得到它在跑、跑完了还是失败了，点开能看它自己的过程。现在条目流里只有起它的那一条工具调用（`tool.subAgent`），子 agent 本身和它的过程后台一样都不给。

这一份补后台这一半：契约、内部引擎的翻译、测试用的假后台、客户端的共享对话数据。界面是对话界面那条线的事。另开的独立 agent（自己有对话、能单独发消息、能停）留到 V2，这次不做。

行为照内部引擎 0.19.1，它不给的数据不编。

## 用户场景

1. agent 起了一个子 agent：对话里那一条工具调用旁边显示它的标题、说明、在跑。
2. 子 agent 跑完、失败或者被取消：状态跟着变。
3. 点开一个子 agent：看到它自己的过程（它的回复、它调的工具），跑着的时候跟着长，长了能往上翻。只能看，不能给它发消息、不能单独停。
4. 两处开着同一个对话，子 agent 的列表和过程两处一样。

## 验收标准

### 子 agent 的列表

- [x] 订阅 `agents.subagents({ agentId })`：开场是这个对话现在的子 agent，之后推新增、变化（`upsert`）和离开（`remove`）。
- [x] 一个子 agent 有：`id`、`parentSubagentId`（子 agent 再起的子 agent 指向它的上一层，顶层为 `null`）、`provider`、`title`、`description`、`subtitle`（引擎排好的一行补充说明，原样显示、不解析）、`status`（`running`、`completed`、`failed`、`canceled`）、`createdAt`、`updatedAt`、`toolCallId`（起它的那条工具调用的 `callId`，对上条目流里的 `tool.subAgent`；引擎没给是 `null`）。

### 子 agent 的过程

- [x] 订阅 `agents.subagentTimeline({ agentId, subagentId })`：跟对话的条目流一样——开场是最后一页（带游标重订时只补缺的），之后推新增和原地更新；条目就是 `ChatItem`。
- [x] `agents.fetchSubagentTimeline({ agentId, subagentId, direction, cursor?, limit? })`：往上翻、追赶，跟 `agents.fetchTimeline` 一样。
- [x] 没有这个子 agent 回 `NOT_FOUND`。

### 客户端的共享对话数据

- [x] `Conversation.subagents`：有人要全文时才订，没订到之前是 `null`；最后一个要全文的放手就撤掉。
- [x] `ctx.conversations.watchSubagent(key, subagentId)`：拿一个子 agent 的过程，像对话的窗口一样（条目、往上翻、跟着长），多处看同一个子 agent 共用一条订阅，最后一个放手就撤。

### 测试

- [x] 契约的单测；引擎翻译、列表、过程的条目流的单测；共享对话数据的单测。
- [x] 测试用的假后台答新的订阅和方法，能由测试摆子 agent。
- [x] 引擎契约测试（真引擎、脚本化的假模型）：claude 起一个子 agent，列表里出现、跑完变 `completed`，`toolCallId` 对得上条目流里那条 `tool.subAgent`；它的过程实时那份跟拉回来的一样。
- [x] 主链路无头验收带上子 agent。
- [x] `pnpm check:merge` 通过。

## 已定的默认

维护者睡了，今晚不问，按推荐定；有不同意见直接改：

- **只读**：子 agent 不能发消息、不能单独停，照引擎（它只给列表和过程）。
- **`subtitle` 原样转发**：引擎说这是提供方排好的显示字，客户端不要从里面解析东西。
- **不给子 agent 的工作目录**：界面没要，引擎也只是可选地给。
- **过程断了接不上时整段重来**：引擎给子 agent 的过程只有合好的页，补缺口按合好的页补不准，断线、跳号时重新拉最后一页，订阅方带游标重订时只补缺的。子 agent 的过程一般不长。

## 设计

### 契约

```ts
const subagentSchema = z.object({
  id: z.string().min(1),
  parentSubagentId: z.string().nullable(),
  provider: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  subtitle: z.string().nullable(),
  status: z.enum(['running', 'completed', 'failed', 'canceled']),
  createdAt: z.string(),
  updatedAt: z.string(),
  toolCallId: z.string().nullable(),
});

// agents 多两个订阅、一个方法：
subagents: defineTopic({
  args: { agentId },
  snapshot: { items: Subagent[] },
  event: { kind: 'upsert', subagent } | { kind: 'remove', subagentId },
  sequence: 'host',
}),
subagentTimeline: defineTopic({
  args: { agentId, subagentId },
  snapshot: timelinePageSchema,
  event: timelineEventSchema,
  sequence: 'source',
}),
fetchSubagentTimeline: defineRpc({ input: fetchTimelineInput + subagentId, output: timelinePageSchema, risk: 'read' }),
```

### 引擎插件

- 列表：引擎的推送是整个会话一条（`agent.provider_subagents.update`，所有对话的都在里面），host 订一次，按对话分发；某个对话第一次有人订时先向引擎要一次列表。
- 过程：同一条推送里的 `timeline` 一行行来，带它自己的 `epoch` 和 `seq`；拉历史用 `fetchProviderSubagentTimeline`，只有合好的页。host 给每个被看的子 agent 一份条目流，跟对话的条目流共用同一套（按引擎的规则合行、按游标补、多个客户端共用一份），只是取数据的地方不同；接不上时整段重来。

### 客户端

`Conversation` 多 `subagents`，跟 `backgroundWork` 一样随全文一起订、一起撤。`SharedConversations` 多 `watchSubagent`，回一个只读的窗口。

### 怎么验证

见验收标准「测试」。

## 验收记录

先在真引擎上探过一遍（让 claude 调它自带的 `Agent` 工具起一个子 agent）：子 agent 的 `id` 和 `toolCallId` 都是起它的那条工具调用的 id；`title` 是子 agent 的类型（`general-purpose`），`description` 是模型写的任务说明；状态从 `running` 变 `completed`，`subtitle` 跑着跑着变长（`general-purpose · Opus 5.5 · Medium · 2 tokens`）；过程有自己的 `epoch` 和 `seq`，第一条是任务全文（用户消息），之后是它的回复。

| 验收标准               | 怎么验的                                                                                                                                                                                                                                                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 子 agent 的列表        | `packages/protocol/src/agents.test.ts`（形状）；`plugins/engine/src/host/agents/subagent-board.test.ts` 5 条（白名单、按对话分发、要列表期间来的变化不丢、几个人订只要一次、有没有这个子 agent）；`engine-session.test.ts`「子 agent › 列表的话题」；引擎契约测试「子 agent › claude 起一个子 agent……」                                  |
| 子 agent 的过程        | `engine-session.test.ts`「子 agent › 过程的话题：开场是最后一页，之后一行行来的照引擎的规则原地合进去」「过程接不上（跳号）：整段重来……不丢也不重复」「拉一页过程……没有这个子 agent、没有这个对话都回 NOT_FOUND」；引擎契约测试里实时那份跟拉回来的逐条相同、`toolCallId` 对上 `tool.subAgent`，「没有这个子 agent：拉过程回 NOT_FOUND」 |
| 客户端的共享对话数据   | `packages/client-core/src/conversations/conversations-service.test.ts`「子 agent」4 条：列表的增量、看过程的窗口共用一条订阅、往上翻、出错和断线；订阅数的断言带上了 `agents.subagents`                                                                                                                                                  |
| 假后台                 | `packages/testkit/src/node/fake-agents-host.test.ts`「子 agent：测试摆的那一份推给订阅方……」                                                                                                                                                                                                                                             |
| 主链路无头验收         | `tests/chain/conversation-chain.test.ts`「模型起一个子 agent：两边都看到它跑完；B 打开它的过程，看得到它的回复」                                                                                                                                                                                                                         |
| 条目流接不上时的老问题 | 把对话的条目流改成能从两种来源取数据时，发现补缺口时整段重来了、手里那一行还会接着应用到清空的投影上；改成这时也攒起来等最后一页（`timeline-feed.ts` 的 `holdWhileReloading`），上面「过程接不上」那条用例覆盖                                                                                                                           |
| `pnpm check:merge`     | 合并前在本分支的 worktree 里跑                                                                                                                                                                                                                                                                                                           |
