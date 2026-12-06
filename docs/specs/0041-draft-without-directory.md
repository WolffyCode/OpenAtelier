# 0041 草稿不选目录也能发

> **状态：** 已完成
> **分支：** `feat/draft-without-directory`

## 背景

0033 让 host 能建不属于任何项目的对话：`agents.create` 不给 `workspaceId` 时，host 给这个对话建一个私有目录（`$OPENATELIER_HOME/private/<agentId>/`，目录的 `kind` 是 `private`），对话树把它放进「对话」分区。但客户端的共享对话数据还拦着：草稿没选目录时 `send` 直接报「先选一个目录」。0033 当时定的是契约和 host 先合，客户端这一步由协议负责人随后补，就是这一份。

## 用户场景

1. 在对话树上点「新对话」，不选项目，直接打字发出去：对话建出来，出现在「对话」分区，不显示路径。
2. 选了项目的草稿照旧建在那个项目里。

## 验收标准

- [x] 草稿没选目录时 `ctx.conversations.send` 照常建对话，`agents.create` 不带 `workspaceId`；选了目录的照旧带上。
- [x] 没选提供方、没有内容时照旧发不出去（`INVALID_INPUT`），不发请求。
- [x] 经真实的 host 进程走一遍：草稿不选目录发出去，建出来的对话就是草稿的 id，它的目录在私有目录下、`kind` 是 `private`。

## 已定的默认

- **不在客户端另设「私有对话」的标记**：是不是私有完全看目录的 `kind`，草稿只是不带目录，跟 0033「`Agent` 上不加标记」一致。
- **重试、结果不明时先查**照旧：私有目录也按 `agentId` 幂等，同一份草稿重发只建出一个对话、一个目录（0033 的 host 保证）。

## 设计

- `client-core` 的 `ConversationSender.create`：去掉「先选一个目录」的拦截，草稿的 `workspaceId` 为 `null` 时建对话的入参不带它。
- `sdk` 的 `SharedConversations.send`、`NewDraftInput` 说明改成目录可以一直不选。

## 验收记录

| 验收标准                               | 怎么验的                                                                                                                                                             |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 没选目录也能发、入参不带 `workspaceId` | `packages/client-core/src/conversations/conversations-service.test.ts`「没选目录也能发：建对话不带 workspaceId……」；带目录的照旧在「建对话失败回到草稿……」里核对入参 |
| 没选提供方、没有内容发不出去           | 同一个文件「草稿：客户端先生成 UUID；没选提供方、没有内容时发不出去」                                                                                                |
| 经真实 host 进程走一遍                 | `packages/testkit/src/node/fake-agents-host.test.ts`「草稿不选目录也能发：建在私有目录里……」（无头客户端的 `ctx.conversations` 连 testkit 的假 host 进程）           |
