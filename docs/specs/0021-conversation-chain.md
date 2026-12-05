# 0021 对话主链路的无头验收

> **状态：** 已完成
> **分支：** `test/conversation-chain`

## 背景

0016～0020 把对话主链路的每一段都做完了：协议、host、内部引擎、对话服务、客户端的连接和共享对话数据。每一段都有自己的测试，但还没有一条测试从客户端一路走到引擎：没有界面的时候，怎么知道整条链路真的串通了？

这里补一条无头验收：起真实的 host 进程（`apps/host` 的正式入口，装着内部引擎插件），用两个无头客户端（`@openatelier/testkit/headless`）走一遍用户会走的流程，每一步核对两个客户端看到的一样。模型走脚本化的假接口，不调真模型。

## 用户场景

1. 打开一个目录，新建对话，发第一条消息，看着回复一段一段流出来。
2. agent 要执行命令时弹出权限请求；在另一个客户端里批准，两边的提示一起消失，命令执行了。
3. 聊到一半从 claude 换到 codex，接着聊。
4. 回合进行中另一个客户端排一条消息；停止后排队挂起，下一条消息时一起发出。
5. 一个客户端网络断了一会儿，重连以后接着收，漏掉的那段补齐。
6. 全程两个客户端看到的对话（状态、条目、排队）一致，也跟拉回来的历史一致。

## 验收标准

- [x] 两个无头客户端只给地址和凭据，连上同一台 host，认下同一个 hostId；等到 `agents`、`workspaces` 可用。
- [x] 客户端 A 打开项目目录，B 的 `workspaces.list` 里出现同一个目录。
- [x] A 新建草稿（claude）、发第一条：回 `created`；B 经 `agents.list` 看到这个对话并订到全文。助手的回复在 A、B 两边都是同一条原地变长（A 至少看到两种长度），最后文字完整。
- [x] A 发第二条，模型调一条写文件的命令：A、B 都看到待处理请求；B 批准后两边的请求一起消失，工具那一行变成完成，文件里写进了内容。
- [x] A 暂存换到 codex 再发一条：回 `switched`；两边都看到提供方变成 codex、条目流里多一条换提供方、codex 的回复。
- [x] A 发一条让回合停在半路的消息，B 排一条（`queue`）：两边都看到排队里有这一条；A 停止后两边看到它挂起；A 再发一条，挂起的跟着发出，排队清空。
- [x] B 经一个能掐断的转发连 host：回合进行中掐断，B 掉线、自己重连、带游标续订，掉线期间的回复补齐，不重复。
- [x] 每一步结束时 A、B 的对话一致；最后两边的条目跟 `agents.fetchTimeline` 拉回来的历史逐条一致。
- [x] 跟引擎契约测试同一个通道（`pnpm check:engine`，`--engine-version` 也带上它）；改动碰到协议、host-core、client-core 的连接和对话、testkit 的无头客户端、`apps/host`、引擎插件或这条验收本身时，合并门槛跑它。

## 设计

不动公开接口，只加测试和测试工具。

- **放哪、怎么跑**：`tests/chain/conversation-chain.test.ts`，加进 `vitest.engine.config.ts`。它要真实引擎、本机的 claude 和 codex、机器锁，跟引擎契约测试一样重，放在一个通道里，升级引擎时 `pnpm check:engine --engine-version <版本>` 一次把两样都跑了。`scripts/lib/engine-contract.ts` 判断「这次改动要不要跑这个通道」的路径加上链路经过的几处。
- **隔离环境挪进 testkit**：契约测试的临时环境（`createIsolatedEnvironment`：临时 HOME、claude 和 codex 的配置目录、项目目录、假模型接口）和 `waitUntil` 从 `plugins/engine/contract/support/` 挪到 `@openatelier/testkit/node`，验收和契约测试用同一份。它们本来就不带引擎的东西，挪过去不破引擎名门禁。
- **host 怎么起**：`startHostProcess` 的数据目录给隔离环境里的那个，环境变量给隔离环境的基础环境（临时 HOME、两家 CLI 的配置目录、假模型接口的地址）。
- **怎么断线**：B 不直连 host，经测试里起的一个 TCP 转发连；掐断时关掉转发上所有连接，并且在恢复之前拒绝新连接，确保 B 真的漏掉了一段推送。
- **一致怎么比**：比较时只看 host 给的条目（自己刚发、还没回声的本地消息不算）；`at` 一起比，因为两个客户端拿到的都来自 host 里共用的那一份条目流。

### 没选的做法

- **另开一个通道和脚本**：要在合并门槛、换版本跑、文档里各加一份，跟引擎契约那套重复；两者依赖的东西和成本一样。
- **用重启 host 模拟断线**：会把引擎也重启了，测的就变成「引擎重启后续订」（0020 的契约测试已经有），而不是客户端自己的断线重连。

## 验收记录

| 验收标准                                     | 怎么验的                                                                                                                                                                                                                                             |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 连上同一台 host、认下同一个 hostId、服务可用 | `tests/chain/conversation-chain.test.ts`「两个客户端只给地址和凭据，连上同一台 host……」：A 直连、B 经转发，`whenOnline` 拿到的 hostId 跟 host 的 READY 行一致，两边的 `services` 里 `agents`、`workspaces` 都可用                                    |
| A 打开目录，B 看到                           | `tests/chain/conversation-chain.test.ts`「A 打开项目目录，B 的目录列表里出现同一个目录」                                                                                                                                                             |
| 新建对话、流式回复                           | `tests/chain/conversation-chain.test.ts`「A 新建对话、发第一条……」：回复停在第一段，等两边都订上全文再放行；A、B 各自看到这条助手回复有过不止一种文字、只有一个 id，最后文字完整                                                                     |
| 权限请求跨客户端批准                         | `tests/chain/conversation-chain.test.ts`「模型调写文件的命令……」：两边都看到 `kind: tool`、细节 `shell` 的请求，B 批准后两边一起消失，`tool.shell` 那一行 `completed`，文件内容是 `chain`                                                            |
| 中途换到 codex                               | `tests/chain/conversation-chain.test.ts`「A 暂存换到 codex 再发一条……」：`send` 回 `switched`，两边提供方都是 codex，有 `providerSwitch`（claude → codex）和 codex 的回复                                                                            |
| 停止、排队挂起、再发出                       | `tests/chain/conversation-chain.test.ts`「回合进行中 B 排一条……」：B `queue` 回 `queued`，两边排队一条；A 停止后挂起（`held`），A 再发一条后排队清空，两条用户消息都在条目流里                                                                       |
| 断线重连接着收                               | `tests/chain/conversation-chain.test.ts`「B 的网络断了一会儿……」：回合停在半路时掐断转发，等 B 不在线；放行后 A 收完、B 还没有；恢复后 B 补齐，条目 id 不重复。重连后带游标重订由 0018 的单测验（`host-connection.test.ts`「断线重连后带游标重订」） |
| 两边一致、跟拉回来的历史一致                 | 每一步结束时 `expectConsistent` 比两边的对话、条目（含 `at`）、排队；`tests/chain/conversation-chain.test.ts`「最后两边的条目跟拉回来的历史逐条一致」（不比 `at`）                                                                                   |
| 通道和触发                                   | `vitest.engine.config.ts` 带上 `tests/chain/`；`scripts/lib/engine-contract.test.ts`「改了引擎插件、假接口、host 的入口、主链路经过的包、主链路验收……：碰到了」；连跑 4 遍全过，每遍 8 秒左右                                                        |
