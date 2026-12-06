# 0051 对话契约：回合统计和后台任务

> **状态：** 已完成
> **分支：** `feat/contract-turn-stats`

## 背景

对话卡原型第四版（维护者 2026-12-06 认可）里，每一轮说完有回合统计和工作时间，输入框上方要显示有几个后台任务、能点开看、能停。现在的对话契约只有对话本身、条目、排队，这些数据后台一样都不给。

这一份只补后台这一半：契约、内部引擎的翻译、测试用的假后台、客户端的共享对话数据。界面是对话界面那条线的事。撤回、分叉和子 agent 是后面两份。

行为照内部引擎 0.19.1，它不给的数据不编。

## 用户场景

1. 一轮回复说完，最后那条回复下面能列出这一轮用的模型、用时、token、花费。
2. 回复还在跑时，界面能从「这一轮几点开始的」算出已经跑了多久。
3. 对话聊了一阵，界面能显示上下文用了多少、整个会话累计花了多少。
4. agent 在后台起了一个要跑很久的命令：输入框上方显示「1 个后台任务」，点开能看到是什么命令、什么时候开始的；能停的可以点停。
5. 两处开着同一个对话，后台任务的列表两处一起变。

## 验收标准

### 对话本身多出来的数据

- [x] `Agent.activeTurn`：正在跑的这一轮（`turnId`、开始时间），没在跑是 `null`。
- [x] `Agent.usage`：最近一次报的用量（输入、缓存、输出的 token，花费，上下文窗口的大小和已用），没报过是 `null`。
- [x] `Agent.sessionMetrics`：整个会话的累计，一组排好的显示字（名字、值、可选的色调），没有是空数组。
- [x] `Agent.backgroundWork`：后台任务一共几个、在跑几个。引擎手里还没有这个对话的后台任务清单时是 `null`；有清单、一件都没有时是 0 个。
- [x] 这四项变了，照常经 `agents.list` 推给所有客户端。

### 回合统计

- [x] 条目 `message.assistant`、`tool.*` 多一个可选的 `turnMetrics`：一组排好的显示字，只出现在挂回合尾巴的那一条上——这一轮最后一条回复，没有回复时是最后一条工具调用。
- [x] 一轮跑完时，订着条目流的客户端收到那一条的原地刷新，带着 `turnMetrics`；之后再拉历史，同一条上是同样的内容。
- [x] 话题多一种增量「原地刷新」：来源里已有的数据补了内容、来源没给新位置时用。发出来的 `sub.event` 的 `prevSeq` 等于 `seq`，客户端照收、游标不动。
- [x] 断线期间跑完的回合，带游标重订时那一条会重新推一次。
- [x] 显示字原样转发，不解析、不翻译。

### 后台任务

- [x] 订阅 `agents.backgroundWork({ agentId })`：开场是这个对话现在的整份，之后每次变化推一份新的整份。一项有 id、种类（`shell`、`monitor` 或别的）、说明、命令、开始时间、能不能停。引擎手里还没有这个对话的清单时，开场是空的，照样订得上。
- [x] `agents.stopBackgroundWork({ agentId, itemId })`：停掉这一项。没有这一项（包括已经结束的）回 `NOT_FOUND`；这一项不能停回 `CONFLICT`；引擎没停成回 `CONFLICT`，引擎给的原因只进 host 的日志。
- [x] 停用的凭据（引擎给每一项的 `stopToken`）留在 host 里，不出现在契约里。

### 客户端的共享对话数据

- [x] `Conversation.backgroundWork`：有人要全文时才订，没订到之前是 `null`；最后一个要全文的放手就撤掉。
- [x] `ctx.conversations.stopBackgroundWork(key, itemId)`。

### 测试

- [x] 契约的单测；引擎翻译和条目流（挂在哪一条、断线后重推）的单测；后台任务那份订阅的单测。
- [x] 测试用的假后台答新的订阅和方法，能由测试摆后台任务（它的条目流一直是空的，回合统计不经它测）。
- [x] 引擎契约测试（真引擎、脚本化的假模型）：跑完一轮，最后一条回复上有 `turnMetrics`，对话上有 `usage`；模型把命令留在后台跑，订阅里出现这一件，停得掉。
- [x] 主链路无头验收带上新接口。
- [x] `pnpm check:merge` 通过。

## 已定的默认

维护者睡了，今晚不问，按推荐定；有不同意见直接改：

- **回合统计只转发引擎排好的显示字**（英文名字：Model、Elapsed、Model time、TTFT、Steps、Tokens、Cache、Cost，各家提供方给的不一样）。引擎明确说客户端不要去解析这些字；要中文，界面按名字对照着翻，没对上的原样显示。
- **每一轮的结构化用量（数字）不给**：引擎只在回合结束的那一下推一次，不进历史，重开对话就没了。历史里只有上面那组显示字。
- **从 CLI 自己的记录导入的老回合没有统计**：记录里不存。
- **回合的开始、结束时间不另给字段**：引擎的历史里没有按回合存的时间。正在跑的这一轮有 `Agent.activeTurn.startedAt`；跑完的回合，引擎自己的客户端是拿条目的时间算的（用户那条 → 这一轮最后一条），界面也这样算；`turnMetrics` 里有 `Elapsed` 时可以优先用它。
- **host 跟引擎之间的连接正好在回合结束那一下断了**：那一轮的统计要等这个对话的条目流重新载入（所有客户端都放手再打开，或者 host 重启）才出现，历史里一直是对的。host 和引擎在同一台机器上，这种断线很少；要补就得在每次恢复连接后再拉一页历史对一遍，先不做。
- **给话题加「原地刷新」这种增量**（见设计）：统计挂到条目上不占条目流的新位置，现有的订阅约定发不出这种更新。这是 host 和客户端之间的传输约定，不改用户看到的行为；内部引擎没有这一种，是我们加的。
- **后台任务整份推**：引擎每次变化给的就是整份，一个对话的后台任务一般只有几个。
- **停后台任务没有确认**：要不要先问一句由界面定。
- **`Agent` 多出来的四项是必有的**（没有就是 `null` 或空数组），跟现有的字段一个规矩；所以各处造假对话的测试数据都要补上这四项。

## 设计

### 契约

```ts
/** 一条排好的显示字：名字、值、色调。照内部引擎，不解析。 */
const agentMetricSchema = z.object({
  label: z.string(),
  value: z.string(),
  tone: z.enum(['default', 'ok', 'warning', 'danger']).optional(),
});

const agentUsageSchema = z.object({
  inputTokens: z.number().optional(),
  cachedInputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  totalCostUsd: z.number().optional(),
  contextWindowMaxTokens: z.number().optional(),
  contextWindowUsedTokens: z.number().optional(),
});

// agentSchema 多：
activeTurn: z.object({ turnId: z.string(), startedAt: z.string().nullable() }).nullable(),
usage: agentUsageSchema.nullable(),
sessionMetrics: z.array(agentMetricSchema),
backgroundWork: z.object({ count, runningCount }).nullable(),

// message.assistant、tool.* 条目多：
turnMetrics: z.array(agentMetricSchema).optional(),

const backgroundWorkItemSchema = z.object({
  id: z.string().min(1),
  kind: z.string(), // 'shell'、'monitor'，别的当其他
  description: z.string().nullable(),
  command: z.string().nullable(),
  startedAt: z.string(),
  canStop: z.boolean(),
});

// agents 多一个订阅、一个方法：
backgroundWork: defineTopic({ args: { agentId }, snapshot: { items }, event: { items }, sequence: 'host' }),
stopBackgroundWork: defineRpc({ input: { agentId, itemId }, output: {}, risk: 'destructive' }),
```

### 话题的原地刷新

引擎在回合结束时只推一个不带 seq 的事件，统计挂到条目上并不占条目流的新位置。而序号来源是 `source` 的话题，host 和客户端两头都把 `seq` 没前进的增量当重复丢掉，所以这种更新发不出去。给话题加一种增量：

- sdk 的 `TopicSink` 多 `refresh(event)`：推一条不占新位置的增量。
- host 给它编的号是 `prevSeq` 等于 `seq`、都等于这条订阅现在的位置；开场之前推的照样先攒着。序号来源是 `host` 的话题上它跟 `push` 一样占一个新序号。
- 客户端：`prevSeq` 等于 `seq` 的增量，位置跟手里的一样时照收、游标不动；比手里旧的丢掉；比手里新的是中间缺了，带游标重订。别的增量照旧。
- 同一条刷新可能到两次（带游标重订时开场里再补一次），所以它的内容要能重复应用——条目是按 id 整条替换的，满足。

这是我们自己的传输约定，内部引擎的同步集合没有这一种；它的客户端是收到回合结束的事件后自己找那一条挂上去的。

### 引擎插件

- 对话快照的白名单多读 `activeTurn`、`lastUsage`、`sessionMetrics`、`backgroundWork`。
- 条目流：拉回来的历史条目上的 `turnMetrics` 跟着条目走；实时的那一份，引擎在回合结束的事件里给统计、不给它挂在哪一条上，所以 host 的投影照引擎的规则自己找那一条（这一轮最后一条回复，没有就是最后一条工具调用），挂上、把这一条按原地刷新推一次。带游标重订时，游标那个位置上或之后挂过统计的条目跟新增的一起补。
- 后台任务：引擎的推送是整个会话一条（所有对话的都在里面），host 订一次，按对话分发；某个对话还没推过、第一次有人订时先向引擎要一次整份。引擎手里还没有这个对话的清单时（对话快照上不带后台任务的个数），向它要会报错，所以这时不要、当成空的，等它有了自己会推——引擎自己推的时候也是这样处理的。停的时候从 host 手里的那一份找出这一项的 `stopToken`。

### 客户端

`Conversation` 多 `backgroundWork`，跟 `queue` 一样随全文一起订、一起撤；`SharedConversations` 多 `stopBackgroundWork`。

### 怎么验证

见验收标准「测试」。

## 验收记录

| 验收标准                     | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 对话本身多出来的数据         | `packages/protocol/src/agents.test.ts`（形状）；`plugins/engine/src/host/translate/records.test.ts`「回合、用量、会话累计、后台任务的个数照翻」对着从真实引擎录下来的对话快照；引擎契约测试「回合统计」两条：跑完有用量和会话累计、`activeTurn` 是 `null`，回合在跑时有这一轮的 id 和开始时间                                                                                                                            |
| 回合统计挂在哪一条           | `plugins/engine/src/host/translate/projection.test.ts`「回合统计挂在哪一行」7 条，对照内部引擎的 `stampTurnMetrics`；逐条做过变异（改规则的 6 处，每处都有用例挂）                                                                                                                                                                                                                                                       |
| 话题的原地刷新               | `packages/host-core/src/remote/event-sequencer.test.ts`「原地刷新不占新位置」等 3 条；`packages/client-core/src/hosts/host-connection.test.ts`「原地刷新（prevSeq 等于 seq）」；`apps/host/src/protocol.test.ts`「原地刷新：改已有的一条不占新的 seq」（真 host 进程、示例插件）；`packages/client-core/src/conversations/conversations-service.test.ts`「原地刷新（一轮跑完给回复补上统计）」，撤掉客户端那处改动它会挂 |
| 一轮跑完原地刷新、历史里一样 | `plugins/engine/src/host/agents/engine-session.test.ts`「回合统计」6 条；引擎契约测试「回合统计」：实时收到的跟拉回来的逐条相同，最后一条回复上有 Model、Elapsed、Tokens                                                                                                                                                                                                                                                 |
| 断线期间跑完的回合重推       | `engine-session.test.ts`「断线期间跑完的回合：带游标重订时那一条重新给一次」；主链路无头验收里 B 断线那一步之后两边、历史三方一致                                                                                                                                                                                                                                                                                        |
| 后台任务的订阅和停止         | `plugins/engine/src/host/agents/background-work-board.test.ts` 9 条（含引擎手里没有清单、问的时候推送到了、凭据不往外送、错误文字只进日志）；`engine-session.test.ts`「后台任务的话题」；引擎契约测试「后台任务」：claude 起 `sleep 300` 留在后台，订阅里出现、对话上个数是 1，停掉以后清单空了、个数归零、再停回 `NOT_FOUND`                                                                                            |
| 客户端的共享对话数据         | `packages/client-core/src/conversations/conversations-service.test.ts`「后台任务」两条，订阅数的断言带上了 `agents.backgroundWork`                                                                                                                                                                                                                                                                                       |
| 假后台                       | `packages/testkit/src/node/fake-agents-host.test.ts`「后台任务：测试摆的那一份推给订阅方」                                                                                                                                                                                                                                                                                                                               |
| 主链路无头验收               | `tests/chain/conversation-chain.test.ts`：第一条回复说完两边都带上回合统计、对话上有用量；模型把命令留在后台跑，两边都看到，B 停掉后两边一起没了；最后两边的条目跟历史逐条一致                                                                                                                                                                                                                                           |
| `pnpm check:merge`           | 合并前在本分支的 worktree 里跑                                                                                                                                                                                                                                                                                                                                                                                           |
