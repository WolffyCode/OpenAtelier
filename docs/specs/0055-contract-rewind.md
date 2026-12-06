# 0055 对话契约：撤回

> **状态：** 已完成
> **分支：** `feat/contract-rewind`

## 背景

对话卡原型第四版里，自己发出去的一条消息可以撤回：这条和它后面的都从对话里拿掉，可以只撤对话、只把文件改回去，或者两样一起。现在的对话契约没有这个操作；条目流也只会新增和原地替换，不会少条目——引擎撤回时现在被当成「整段重来」，而它其实不换 `epoch`，带游标重订的客户端手里那些被撤掉的条目清不掉。

这一份补后台这一半：契约、内部引擎的翻译、测试用的假后台、客户端的共享对话数据。界面（哪条消息上出撤回、文字放回输入框、失败的提示）是对话界面那条线的事。

行为照内部引擎 0.19.1，它不给的数据不编。

## 用户场景

1. 发出去一条话，回复不对：在这条消息上点撤回，它和它后面的条目一起从对话里消失。
2. 同一个对话开在两处，一处撤回，另一处也跟着少掉那些条目。
3. 回复还在跑的时候撤回：正在跑的这一轮先停掉，再撤。
4. 用的 CLI 只支持撤对话、不支持把文件改回去：界面上只给它支持的那几种。
5. 断线期间别处撤回过，重新连上以后看到的是撤回之后的对话。

## 验收标准

### 支持哪几种

- [x] `Agent.rewind`：`{ conversation, files, both }` 三个布尔，这个对话现在的 CLI 支持哪几种撤回；引擎没说的算不支持。

### 撤回

- [x] `agents.rewind({ agentId, messageId, mode })`：`mode` 是 `conversation`（只撤对话）、`files`（只把文件改回这条消息之前）、`both`。`messageId` 是那条用户消息条目上的 `messageId`。成功回 `{}`。
- [x] 正在跑的回合照引擎先停掉再撤，不算失败。
- [x] 对话不存在回 `NOT_FOUND`；这个 CLI 不支持这一种回 `CONFLICT`，`details.reason` 是 `unsupported`，不交给引擎；引擎没撤成回 `CONFLICT`，`details.reason` 是 `rejected`，引擎给的原因只进 host 的日志。

### 条目流

- [x] 撤掉对话以后，订着条目流的客户端收到一条增量 `{ kind: 'retire', fromSeq }`：位置在 `fromSeq` 或之后的条目都不在对话里了。它在条目流里有自己的位置（占一个 `seq`）。
- [x] 所有订着这个对话的客户端都收到；之后拉历史，里面没有被撤掉的条目。
- [x] 带游标重订时，游标之后撤回过的，开场回整份（`cursor-expired`），客户端整段换掉。
- [x] 断线期间（host 跟引擎之间）撤回过的，恢复以后补上：该少的少掉。

### 客户端的共享对话数据

- [x] 窗口收到 `retire`：位置在 `fromSeq` 或之后的条目去掉；自己刚发、还没回声的本地消息留着。
- [x] `ctx.conversations.rewind(key, messageId, mode)`。

### 测试

- [x] 契约的单测；引擎投影（撤掉哪些行）、条目流（实时、游标、补缺口）的单测；会话方法的单测。
- [x] 测试用的假后台答新方法。
- [x] 引擎契约测试（真引擎、脚本化的假模型）：claude 三种都支持、codex 只支持撤对话；说两轮以后撤回第二条，实时那份和拉回来的历史都只剩第一轮。
- [x] 主链路无头验收带上撤回：一处撤回，两处一起变。
- [x] `pnpm check:merge` 通过。

## 已定的默认

维护者睡了，今晚不问，按推荐定；有不同意见直接改：

- **正在跑也能撤**：引擎的做法是先停掉这一轮再撤，照它。界面要不要先问一句由界面定。
- **失败只分三种**：对话不存在、这个 CLI 不支持、引擎没撤成。「消息找不到」「还没被 CLI 确认收到」「上一次撤回还没完」这些引擎只给一句英文的错误文字，不给能判断的字段；照规矩不拿错误文字去猜，都归到「引擎没撤成」，原因进日志。界面只在自己显示着的消息上给撤回，消息找不到只会出现在别处刚撤过的那一瞬间。
- **撤回以后把文字放回输入框是界面的事**：契约不回那条消息的文字，界面手里本来就有。
- **只把文件改回去（`files`）不动对话**：条目流没有变化，照引擎。
- **不支持的那一种在 host 就挡掉**：对话快照上已经写着支持哪几种，不用白跑一趟引擎。

## 设计

### 契约

```ts
// agentSchema 多：
rewind: z.object({ conversation: z.boolean(), files: z.boolean(), both: z.boolean() }),

// agents 多一个方法：
rewind: defineRpc({
  input: { agentId, messageId: z.string().min(1), mode: z.enum(['conversation', 'files', 'both']) },
  output: {},
  risk: 'destructive',
}),

// 条目流的增量多一种：
z.object({ kind: z.literal('retire'), fromSeq: z.number().int().nonnegative() }),
```

### 引擎插件

- 对话快照的白名单多读 `capabilities` 里的三个开关。
- 引擎撤掉对话时不换 `epoch`：它记一条「退役」`{ seq, retireFromSeq }`，位置落在 `[retireFromSeq, seq)` 的条目离开对话，`seq` 是这条退役自己在条目流里的位置。实时经 `agent.timeline.rewind` 推；拉回来的页上带着落在这一页范围里的退役（`retirements`），先于条目应用。
- host 的条目流：收到退役，从投影里拿掉那些行，位置前进到 `seq`，推 `retire`；记下最近一次退役的位置，带着更早的游标来订的回整份。补缺口时拉回来的页上的退役照样应用。开场拉的最后一页里的退役只用来记位置（页里的条目本来就是撤回之后的）。
- `agents.rewind`：先取对话（不存在回 `NOT_FOUND`），不支持的那一种直接回 `CONFLICT`，其余交给引擎的 `rewindAgent`。

### 客户端

`timeline-window` 多一个 `applyRetirement`；`SharedConversations` 多 `rewind`。

### 怎么验证

见验收标准「测试」。

## 验收记录

真引擎先探过一遍（claude、codex 各说两轮再撤第二条），行为跟设计对得上：撤回不换 `epoch`，实时推 `{ seq, retireFromSeq }`，拉回来的页里只有还在对话里的条目、带着落在页范围里的退役；claude 三种都支持，codex 只支持撤对话。

| 验收标准                  | 怎么验的                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 支持哪几种                | `packages/protocol/src/agents.test.ts`（形状）；`plugins/engine/src/host/translate/records.test.ts`「支持哪几种撤回照引擎的三个开关翻」对着从真实引擎录下来的对话快照；引擎契约测试「撤回 › 支持哪几种：claude 三种都行，codex 只能撤对话」                                                                                                                              |
| 撤回的方法和三种失败      | `plugins/engine/src/host/agents/engine-session.test.ts`「撤回」：正在跑也照交、不支持的回 `CONFLICT`（`unsupported`）不交给引擎、引擎没撤成回 `CONFLICT`（`rejected`）错误文字只进日志；「对话不存在」那条带上了 `rewind`；引擎契约测试「撤回一条不存在的消息：回 CONFLICT（rejected），对话没变」                                                                       |
| 条目流：实时的 `retire`   | `plugins/engine/src/host/translate/projection.test.ts`「撤回」2 条；`engine-session.test.ts`「撤掉对话：订阅方收到 retire，位置是这条退役自己占的 seq」「只把文件改回去：对话不动」；「后台任务的话题……」那条里验了经话题推出来的是 `{ kind: 'retire', fromSeq }` 和它的位置；引擎契约测试「说两轮以后撤回第二条：实时那份和拉回来的历史都只剩第一轮，之后照常能接着说」 |
| 带游标重订、重新载入      | `engine-session.test.ts`「带着撤回之前的游标来订：回整份并写明 cursor-expired」「重新载入以后也认得」「还在拉最后一页时撤回的」                                                                                                                                                                                                                                          |
| host 跟引擎断线期间撤回过 | `engine-session.test.ts`「断线期间撤回过：恢复以后补上，该少的少掉，之后新来的照常接上」                                                                                                                                                                                                                                                                                 |
| 客户端的共享对话数据      | `packages/client-core/src/conversations/timeline-window.test.ts`「撤回」2 条；`conversations-service.test.ts`「撤回的增量：位置在它之后的条目离开窗口，末尾前进」「撤回 › 交给 host，带着消息的 id 和撤哪一种」                                                                                                                                                          |
| 假后台                    | `packages/testkit/src/node/fake-agents-host.test.ts`「撤回：这个对话支持的那一种回 {} 并记下调用……」                                                                                                                                                                                                                                                                     |
| 主链路无头验收            | `tests/chain/conversation-chain.test.ts`「A 再说一轮，B 把这一条撤回：两边的这一轮一起离开对话，前面的还在」，之后的换提供方、排队、断线重连、跟历史逐条一致都照常过                                                                                                                                                                                                     |
| `pnpm check:merge`        | 合并前在本分支的 worktree 里跑                                                                                                                                                                                                                                                                                                                                           |
