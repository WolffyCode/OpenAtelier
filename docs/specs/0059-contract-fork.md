# 0059 对话契约：分叉

> **状态：** 已完成
> **分支：** `feat/contract-fork`

## 背景

对话卡原型第四版里，一轮说完可以「从这里分叉」：开一个新对话，带着到这一轮为止的历史，换个方向接着聊，原来的对话不动。内部引擎的分叉不是复制会话，而是把那一段历史整理成一段文字，当附件放进一个新草稿，发第一条消息时一起交给模型。现在的契约里消息只能带文字和图片，也没有「取一段历史」的方法。

这一份补后台这一半：契约、内部引擎的翻译、测试用的假后台、客户端的共享对话数据。界面（哪里出分叉、草稿上怎么写「从哪个对话分出来、带了几条」）是对话界面那条线的事。

行为照内部引擎 0.19.1，它不给的数据不编。

## 用户场景

1. 一轮说完，在这一轮的尾巴上点「分叉」：出来一个新草稿，目录、CLI、模型、强度、模式跟原对话一样，输入框上方写着从哪个对话分出来、带了几条。
2. 在草稿里写第一句话发出去：新对话建出来，模型看得到那段历史。
3. 不想带历史了：把草稿上那个附件去掉，照常发。
4. 回复还在跑的时候也能分叉：带的是到现在为止的全部，包括正在说的半句。
5. 取不到历史（那个位置已经不在对话里了）：分叉失败，原对话不受影响，没有多出草稿。

## 验收标准

### 取一段历史

- [x] `agents.forkContext({ agentId, boundary? })`：回一个附件 `{ kind: 'chatHistory', title, text, itemCount, sourceAgentId }`——到 `boundary` 为止的历史整理成的文字、带了几条、从哪个对话来。`boundary` 是一条条目的位置（`{ epoch, seq }`，`seq` 是那一条的 `seqEnd`）；不给就是到现在为止，包括正在流出来的回复。
- [x] 对话不存在回 `NOT_FOUND`；引擎取不到（那个位置已经不在了）回 `CONFLICT`，`details.reason` 是 `rejected`，引擎给的原因只进 host 的日志。

### 消息带附件

- [x] `UserMessageInput.attachments`：可选的一组附件，按 `kind` 分种类，这次只有 `chatHistory`。`agents.create`、`agents.send`、`agents.switchProvider` 的消息都能带，照内部引擎的形状交给它。

### 客户端的共享对话数据

- [x] `ConversationDraft.attachments`：草稿上的附件；`setDraft(key, { attachments: [] })` 去掉。发送时随消息一起交出去、草稿上清掉；没发成放回草稿。
- [x] `ctx.conversations.fork(key, boundary?)`：取那段历史，新建一份草稿——同一台 host、同一个目录，CLI、模型、强度、模式跟原对话现在的一样，附件是那段历史——回这份草稿的引用。取不到历史时失败，不留草稿。
- [x] `createDraft` 的入参多可选的 `attachments`。

### 测试

- [x] 契约的单测；引擎翻译（附件的形状、取历史）的单测；共享对话数据的单测。
- [x] 测试用的假后台答新方法，建对话、发消息时记下带来的附件。
- [x] 引擎契约测试（真引擎、脚本化的假模型）：说两轮，从第一轮的尾巴分叉，附件里有第一轮、没有第二轮；带着它新建对话，模型收到的请求里有那段历史。
- [x] 主链路无头验收带上分叉。
- [x] `pnpm check:merge` 通过。

## 已定的默认

维护者睡了，今晚不问，按推荐定；有不同意见直接改：

- **只在同一台 host、同一个目录里分**：内部引擎的客户端还能分到新的工作树里，那要先有建工作树的契约，这次不做。
- **边界只用条目的位置**：内部引擎还认「助手消息的 id」，我们的条目上没把那个 id 放出来，位置已经够用。
- **附件的标题是引擎给的英文（`Chat history`）**：它要原样交回引擎。界面上那句「从哪个对话分出来、带了几条」用 `sourceAgentId` 和 `itemCount` 自己写。
- **那段文字是给模型看的**：引擎整理的摘要（带 `<chat-history-summary>` 标记，太长会从前面省略），界面不用显示它。
- **光有附件、没有文字也没有图片时不发**：照现在的规矩，发消息要有内容。
- **分叉出来的草稿不记「从哪一轮分的」**：引擎回了边界，界面这次没要，契约不带。
- **新对话发出去以后，条目流里那条用户消息不带附件**：附件只在发送的请求里。

## 设计

### 契约

```ts
const chatHistoryAttachmentSchema = z.object({
  kind: z.literal('chatHistory'),
  title: z.string().nullable(),
  text: z.string(),
  itemCount: z.number().int().nonnegative(),
  sourceAgentId: agentIdSchema,
});
const messageAttachmentSchema = z.discriminatedUnion('kind', [chatHistoryAttachmentSchema]);

// userMessageInputSchema 多：
attachments: z.array(messageAttachmentSchema).optional(),

// agents 多一个方法：
forkContext: defineRpc({
  input: { agentId, boundary: cursorSchema.optional() },
  output: { attachment: chatHistoryAttachmentSchema },
  risk: 'read',
}),
```

### 引擎插件

- `forkContext` → 引擎客户端的 `buildAgentForkContext`（`boundaryCursor`）；引擎回的文字附件翻成 `chatHistory`，补上条数和来源对话。
- 建对话、发消息、换提供方时，把 `chatHistory` 翻回引擎的文字附件（`type: 'text'`、`mimeType: 'text/plain'`、`contextKind: 'chat_history'`）放进请求的 `attachments`。

### 客户端

`ConversationDraft` 多 `attachments`；发送时跟文字、图片一起从草稿里拿走。`SharedConversations` 多 `fork`。

### 怎么验证

见验收标准「测试」。

## 验收记录

| 验收标准             | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 取一段历史           | `packages/protocol/src/agents.test.ts`（形状）；`plugins/engine/src/host/translate/attachments.test.ts`（引擎的文字附件翻成 `chatHistory`，补上来源对话）；`engine-session.test.ts`「分叉」：带着边界交给引擎、取不到或没给附件回 `CONFLICT`（`rejected`）错误文字只进日志、对话不存在回 `NOT_FOUND`；引擎契约测试「分叉」两条：从第一轮尾巴分叉只带第一轮、不给边界带到现在，边界不在了回 `CONFLICT` |
| 消息带附件           | `attachments.test.ts`（交给引擎时是它的文字附件，条数和来源不往引擎送）；`engine-session.test.ts`「建对话、发消息、换提供方：消息带的附件原样交给引擎」；引擎契约测试里带着那段历史新建对话，模型收到的请求里有第一轮的回复                                                                                                                                                                           |
| 客户端的共享对话数据 | `packages/client-core/src/conversations/conversations-service.test.ts`「分叉」3 条：新草稿的目录和设置跟原对话一样、取不到历史时不留草稿、附件随第一条消息交出去且没发成放回、`setDraft` 去掉                                                                                                                                                                                                         |
| 假后台               | `packages/testkit/src/node/fake-agents-host.test.ts`「假 host：分叉」：经共享对话数据分叉、发出去，`create` 的调用记录里有那段历史                                                                                                                                                                                                                                                                    |
| 主链路无头验收       | `tests/chain/conversation-chain.test.ts`「B 从第一条回复的尾巴分叉：草稿带着那段历史，发出去建出新对话，模型收到那段历史」                                                                                                                                                                                                                                                                            |
| `pnpm check:merge`   | 合并前在本分支的 worktree 里跑                                                                                                                                                                                                                                                                                                                                                                        |
