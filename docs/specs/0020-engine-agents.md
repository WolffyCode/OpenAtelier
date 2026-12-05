# 0020 对话服务

> **状态：** 进行中
> **分支：** `feat/engine-agents`

## 背景

0016 定了 `workspaces`、`agents` 两组契约，0017 让 host 能起停内部引擎，0019 给了 host 的服务调用入口 `ctx.remote`。还差中间这一层：把我们的契约翻成内部引擎的调用，让客户端经 host 真的能开目录、建对话、收流式回复、回答权限请求、换提供方。

维护者 2026-12-04 定：对话、排队、停止、待处理请求、换提供方这些行为照内部引擎 0.19.1 的实际做法；比引擎多出来的规则这次一条都不做（设计稿里列的那些，以后要做时先问维护者）。这里补的只有我们的结构带出来、非补不可的：引擎那一侧只有 host 一个连接，所以条目流的「快照 + 订阅」、给多个客户端分发、按引擎的规则实时合并条目要在 host 里拼。

## 用户场景

1. 客户端打开一个目录，在里面新建对话并发第一条消息；断线重发同一个请求，只建出一个对话。
2. 回复一段一段流过来，客户端看到的是同一条在原地变长；拉回来的历史跟实时收到的长得一样、id 也一样。
3. agent 要执行命令时弹出权限请求；在一个客户端里批准，所有客户端的提示一起消失。
4. 运行中再发消息，可以插话、打断或者排队；停止后排队的消息挂起，下一条消息时一起发出。
5. 中途从 claude 换到 codex，对话 id 和条目流都不变，时间线里多一条「换提供方」。
6. 断线、引擎重启以后，客户端带着游标续订，只补缺的那段。

## 验收标准

### 服务和生命周期

- [ ] 内部引擎插件的后台半是一个 cordis 插件：装进 host 后在 `ctx.remote` 上提供 `workspaces`、`agents`；引擎还没起好时两个服务都标「启动中」，调用回 `UNAVAILABLE`；起好以后变成可用，经 `host.status` 推给客户端。
- [ ] 引擎崩了、重启中：服务不撤，标「不可用」，订阅被关掉；引擎回来后服务恢复，客户端重订能接着收。
- [ ] 插件卸载、host 停止时停掉引擎。

### 方法（每一条对照引擎的哪个请求写在设计里）

- [ ] `workspaces.open` 按路径去重，子目录是另一个目录；`workspaces.list` 按 id 过滤、推增量。
- [ ] `agents.create` 带客户端生成的 agentId，重放同一个 id 只建出一个；一律带目录 id 建（不让引擎另建工作区、起内部 agent）；建的对话带标签 `oa.managed`（以后引擎桥按它认出我们的对话）。
- [ ] `agents.send` 的 `activeTurnBehavior` 每次都显式交给引擎；排进队列时回 `queued` 和排队项的 id。
- [ ] `agents.switchProvider`：换好带回新的对话，排到这一轮之后回 `queued`；运行中能不能换由引擎判断（引擎只允许排到这一轮之后）。
- [ ] `agents.respond` 照引擎直接转发：没有回执，请求处理掉以后对话的待处理请求跟着更新，经 `agents.list` 推给所有客户端；同一个请求回答两次，两次都交给引擎，后到的由引擎忽略。
- [ ] `agents.cancel`、`agents.archive`、`agents.get`、`agents.listProviders`（引擎配置里关掉的提供方不列）。

### 条目流

- [ ] 每个对话只向引擎订一次，几个客户端共用；最后一个订阅方走了就不再订。
- [ ] 开场「先订阅引擎、再拉最后一页、按 seq 去重」，开场前后不丢不重。
- [ ] 流式回复、思考按引擎的投影规则合成一条原地更新，id 是 `seq:<seqStart>`；插话越过回复中间时按引擎的规则接回去；同一次工具调用的后续更新合进第一次出现的那一行。实时合出来的跟拉回来的历史逐条相同。
- [ ] 带游标续订：接得上只补游标之后变过的；epoch 不对、游标太旧回整份并写明原因；seq 跳号或者引擎断线恢复时按游标补缺口；引擎换了这条历史时让订阅方整段重来。
- [ ] 引擎插件贡献的条目不往外送；认不出的条目、工具细节跳过或落到 `tool.unknown`，记日志，不弄坏整条流。

### 名字

- [ ] 协议回复里没有内部引擎的名字：引擎回复按白名单逐字段重建（`docsUrl`、工作区上带引擎名的字段、标签、元数据都不往外送），引擎的错误文字不往外送。

## 设计

不改公开接口（协议在 0016 定了），只在 `plugins/engine/src/host/` 里加实现。按「每种不稳定的东西只关在一块里」分：

| 目录         | 做什么                                                                                                                                        | 关住的不稳定的东西                           |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `client/`    | 方法对照表：只有这里调引擎客户端的方法（`engine-gateway.ts`），订阅在 `engine-watchers.ts`；对话服务只依赖 `engine-port.ts` 这个接口          | 引擎客户端的方法名、参数形状、订阅的推送消息 |
| `translate/` | 引擎回复的白名单形状（`engine-shapes.ts`）、条目流投影（`projection.ts`）、翻成协议（`chat-item.ts`、`records.ts`），翻完按协议的 schema 校验 | 线上数据的形状；引擎合并条目的规则           |
| `agents/`    | 跟一个连着的引擎之间的会话（镜像、共用的条目流和排队、每个方法）、服务实现                                                                    | 只有我们自己的逻辑                           |

### 方法对照表

| 我们的                  | 引擎的                                                                                                                           | 补了什么                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `workspaces.open`       | `open_project_request`                                                                                                           | —                                                                           |
| `workspaces.list`       | `fetch_workspaces_request` 带订阅 + `workspace_update`                                                                           | 引擎不能按 id 过滤，host 内存里过滤                                         |
| `agents.get`            | `fetch_agent_request`                                                                                                            | —                                                                           |
| `agents.create`         | `agent.create.request`（`agentId`、`idempotencyKey` = agentId、`clientMessageId` = messageId、`workspaceId` + 目录、我们的标签） | —                                                                           |
| `agents.send`           | `send_agent_message_request`（`messageId`、`activeTurnBehavior` 显式给）                                                         | —                                                                           |
| `agents.switchProvider` | `agent.provider.switch.request`                                                                                                  | —                                                                           |
| `agents.cancel`         | `cancel_agent_request`                                                                                                           | —                                                                           |
| `agents.respond`        | `agent_permission_response`                                                                                                      | —                                                                           |
| `agents.archive`        | `archive_agent_request`                                                                                                          | —                                                                           |
| `agents.fetchTimeline`  | `fetch_agent_timeline_request`（`projected`，开场和往上翻按整回合）                                                              | —                                                                           |
| `agents.listProviders`  | `get_providers_snapshot_request`                                                                                                 | 不列配置里关掉的                                                            |
| `agents.list`           | `fetch_agents_request` 带订阅（含归档）+ `agent_update`                                                                          | 引擎那一侧只有 host 一个连接：host 镜像一份，按每个订阅方要不要已归档的分发 |
| `agents.timeline`       | `agent.timeline.set_subscription` + `agent_stream`，开场和补缺口用 `fetch_agent_timeline_request`                                | 「快照 + 订阅」一个请求：先订阅、再拉、按 seq 去重；按引擎的规则实时合并    |
| `agents.queue`          | 引擎的排队同步集合                                                                                                               | —                                                                           |

### 条目流的投影

引擎推来的是一行行原始条目（一段回复一行），拉回来的历史是按引擎的规则合好的。为了让实时收到的跟拉回来的逐条相同、id 不变，host 按引擎 0.19.1 的投影规则（`packages/server/src/server/agent/timeline-projection.ts` 的 `TimelineProjection.appendProjected`）自己合：同一次工具调用（同一个 callId、同一回合）合进第一次出现的那一行；回复的下一段接在前一段上（seq 连续、同一回合、消息 id 对得上），带消息 id 的可以越过中途插进来的用户消息接回去；思考的下一段接在紧挨着的上一段上。规则是重新实现的，没有复制引擎的代码；单测照引擎自己的投影测试的场景写，契约测试再拿真实引擎比对「实时合出来的」和「拉回来的」。

### 生命周期

引擎每次连上，开一个新的会话（`EngineSession`）：订对话和工作区的列表、按需订各对话的条目流和排队。引擎断开（崩了、重启）时整个会话扔掉，服务标「不可用」，host 关掉订阅；引擎回来再开新会话、标可用，客户端重订。跟引擎连接有关的状态都只在会话里，不会有半旧半新的。

### 没选的做法

- **每来一行就向引擎拉一次合好的历史**：不用自己合，但流式回复每一段都多一个请求，而且「之后的」那页从游标开始合，跟前面那段合不到一起，id 对不上。
- **用工具调用的 callId 当条目 id**：同一个 callId 在不同回合里可能各成一条，会撞；`seqStart` 不会。

## 验收记录

| 验收标准 | 怎么验的 |
| -------- | -------- |
