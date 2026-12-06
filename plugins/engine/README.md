# 内嵌引擎（`plugins/engine`）

host 内部用 [Paseo](https://github.com/getpaseo/paseo) 跑 agent。它是一个第三方引擎，以 npm 包的形式装在这里，不 fork、不打补丁，跟着上游的版本升级。引擎的名字、包名、环境变量只许出现在这个目录里（引擎名门禁，需求 0015）；别的代码只看到我们自己的契约。需求和验收在 [docs/specs/0017-engine-runtime.md](../../docs/specs/0017-engine-runtime.md)。

| 项目                 | 现在                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| 引擎                 | Paseo（`getpaseo/paseo`）                                                                                    |
| 版本                 | `@getpaseo/server`、`@getpaseo/client` 都是 **0.19.1**（上游提交 `a9a803be`），只写在本目录的 `package.json` |
| 承诺稳定的           | 只有协议的线上格式：老客户端能解析新服务端的消息，字段只加不删（上游 `CLAUDE.md:151～152`）                  |
| 没承诺、我们又依赖的 | 下面「关注清单」里的每一组，契约测试按同样的组名分组                                                         |

## 目录

```text
plugins/engine/
├── src/host/
│   ├── config/      生成 config.json（engine-config.ts）、选监听地址、准备数据目录和密码
│   ├── runtime/     找包、环境变量、起停进程、进程树、EngineRuntime
│   ├── client/      对话服务的方法对照表：只有这里调引擎客户端（engine-gateway.ts、engine-watchers.ts）
│   ├── translate/   引擎回复的白名单形状、条目流投影、翻成协议
│   ├── agents/      对话服务：引擎会话、共用的条目流和排队、目录和对话两个服务的实现、跟着引擎状态走
│   ├── engine-plugin.ts  插件后台半：起引擎、在 ctx.remote 上提供服务；apps/host 的 builtin-plugins.ts 把它装进 host
│   └── index.ts     对外导出（@openatelier/plugin-engine/host）
└── contract/        引擎契约测试，pnpm check:engine 跑
```

## 隔离

引擎的数据、socket、配置、密码、输出都在 `$OPENATELIER_HOME/engine/`（就是引擎的 `PASEO_HOME`），不碰用户自己的 `~/.paseo` 和全局文件。

| 配置                                             | 值                                                                                                                                                        | 为什么                                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `daemon.listen`                                  | `$OPENATELIER_HOME/engine/engine.sock`；路径超过 103 字节时退回 `127.0.0.1` 上的空闲端口                                                                  | 不占固定端口，不撞用户那个引擎的 6767                                                           |
| `daemon.relay.enabled`、`features.webUi.enabled` | `false`                                                                                                                                                   | 只给 host 用                                                                                    |
| `daemon.tools.enabled`                           | `false`                                                                                                                                                   | 不给 agent 注入引擎自己的 MCP 工具（用正式配置项，旧的 `daemon.mcp` 是兼容项，2027-06-01 后删） |
| `daemon.cors.allowedOrigins`                     | `[]`                                                                                                                                                      | 默认白名单里有引擎的网页                                                                        |
| `daemon.enableTerminalAgentHooks`                | `false`                                                                                                                                                   | 打开会改写用户的 `~/.claude/settings.json`、`~/.codex/hooks.json`                               |
| `agents.skills.selection`                        | `{ mode: "custom", skills: [] }`                                                                                                                          | 默认每次启动把自带技能同步进用户的全局技能目录                                                  |
| `daemon.auth.password`                           | bcrypt 哈希；明文只在 0600 的 `secret.json`                                                                                                               | 引擎会把自己的环境变量原样传给 agent，密码不能放环境变量                                        |
| `pluginsEnabled`                                 | `false`，不写 `plugins`                                                                                                                                   | 这一步没有引擎桥；引擎桥的需求再打开                                                            |
| `agents.providers`                               | 只开 `claude`、`codex`；`copilot`、`opencode`、`pi`、`omp` 和内置插件登记的 `antigravity`、`fx`、`goose`、`hermes`、`hoplite`、`muse` 都 `enabled: false` | 第一版只接两家；不写 `env`，两家照常读自己的配置（决定 0003）                                   |
| 进程环境                                         | 基础环境删掉所有 `PASEO_*`、`OPENATELIER_*`，只加 `PASEO_HOME`                                                                                            | 继承来的 `PASEO_LISTEN`、`PASEO_PASSWORD` 优先于 config.json                                    |

## 方法对照表

这一步直接用引擎的完整客户端（`@getpaseo/client/node` 的 `createHostClient`）。「门面」指 `@getpaseo/client` 的 `createPaseoApi`，是引擎正式对外的那一层；不在门面里的方法升级风险更大。契约测试「客户端接口」一组逐个核对这里列的方法在运行时都还在。

| 方法                       | 门面里有没有                      | 用来做什么                  | 契约测试组   |
| -------------------------- | --------------------------------- | --------------------------- | ------------ |
| `getLastServerInfoMessage` | 没有                              | 读握手报的版本              | 握手版本     |
| `getDaemonConfig`          | 有（`config.get`）                | 读回配置，核对隔离项        | 配置文件结构 |
| `getProvidersSnapshot`     | 有（`providers.snapshot`）        | 提供方是否加载完、开了哪些  | 配置文件结构 |
| `openProject`              | 有（`workspaces.open`）           | 按路径打开工作区            | 工作区       |
| `createAgent`              | 有（`agents.create`）             | 建对话，带 agentId 和幂等键 | 建对话       |
| `fetchAgents`              | 有（`agents.list`）               | 列对话、按标签过滤          | 标签和未读   |
| `fetchAgent`               | 有（`ref().refresh`）             | 取详情、待处理请求、未读    | 待处理请求   |
| `fetchAgentTimeline`       | 有（`ref().timeline`）            | 按游标拉条目流              | 条目流       |
| `subscribeAgentTimeline`   | 有（`ref().timeline`）            | 订阅条目流                  | 空闲不起进程 |
| `sendAgentMessage`         | 有（`ref().send`）                | 发消息、插话、排队          | 插话排队停止 |
| `listAgentQueue`           | 有（`ref().queue.list`）          | 看排队、挂起                | 插话排队停止 |
| `cancelAgent`              | 没有                              | 停止回合                    | 插话排队停止 |
| `respondToPermission`      | 有（`ref().respondToPermission`） | 回答权限请求                | 待处理请求   |
| `switchAgentProvider`      | 没有                              | 对话中换提供方              | 换提供方     |
| `waitForFinish`            | 有（`ref().waitForFinish`）       | 等回合结束                  | 各组         |

对话服务（需求 0020、0033）在 `src/host/client/` 里再用到这些，我们的方法跟引擎的一一对应；引擎回复先按 `src/host/translate/engine-shapes.ts` 的白名单解析：

| 我们的                  | 引擎客户端的方法                                                                                              | 门面里有没有                 | 契约测试组                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------ |
| `workspaces.open`       | `openProject`                                                                                                 | 有                           | 对话服务的翻译                       |
| `workspaces.list`       | `observeWorkspaces`（`workspace_update` 推送）；`kind` 按路径是不是在私有目录下算                             | 没有                         | 对话服务的翻译、私有目录             |
| `agents.get`            | `fetchAgent`                                                                                                  | 有                           | 对话服务的翻译                       |
| `agents.create`         | `createAgent`（agentId、幂等键 = agentId、`oa.managed` 标签）；不带目录时先建私有目录、`openProject` 开成目录 | 有                           | 条目流投影、私有目录                 |
| `agents.send`           | `sendAgentMessage`（`activeTurnBehavior` 每次显式给）                                                         | 有                           | 排队的翻译                           |
| `agents.switchProvider` | `switchAgentProvider`                                                                                         | 没有                         | 换提供方的条目                       |
| `agents.cancel`         | `cancelAgent`                                                                                                 | 没有                         | 排队的翻译                           |
| `agents.respond`        | `respondToPermission`（照引擎直接转发）                                                                       | 有                           | 对话服务的翻译                       |
| `agents.archive`        | `archiveAgent`                                                                                                | 有                           | 对话服务的翻译                       |
| `agents.unarchive`      | `refreshAgent`（只对已归档的对话发）                                                                          | 有（`ref().reload`）         | 改名和恢复归档                       |
| `agents.rename`         | `updateAgent`（`name`）                                                                                       | 没有                         | 改名和恢复归档                       |
| `agents.applyConfig`    | `applyAgentConfig`（一个请求、带 `expectedProvider`，`model` 改名 `modelId`）                                 | 没有                         | 改设置                               |
| `agents.clearAttention` | `clearAgentAttention`（对话不存在时引擎不回复，先取对话）                                                     | 没有                         | 清除未读                             |
| `agents.reload`         | `refreshAgent`                                                                                                | 有（`ref().reload`）         | 重开对话                             |
| `agents.withdrawQueued` | `withdrawAgentQueueItem`                                                                                      | 有（`ref().queue.withdraw`） | 排队的撤回和提前                     |
| `agents.promoteQueued`  | `promoteAgentQueueItem`（`activeTurnBehavior` 每次显式给）                                                    | 有（`ref().queue.promote`）  | 排队的撤回和提前                     |
| `agents.fetchTimeline`  | `fetchAgentTimeline`（`projected`，开场和往上翻按整回合）                                                     | 有                           | 条目流投影                           |
| `agents.listProviders`  | `getProvidersSnapshot`                                                                                        | 有                           | 对话服务的翻译                       |
| `agents.list`           | `observeAgents`（含归档，`agent_update` 推送）                                                                | 没有                         | 对话服务的翻译                       |
| `agents.timeline`       | `subscribeAgentTimeline` + `fetchAgentTimeline`（补缺口用 `canonical`）；提问工具的调用翻成 `tool.question`   | 有                           | 条目流投影、引擎重启后续订、提问条目 |
| `agents.queue`          | `agentQueue`（同步集合）                                                                                      | 没有                         | 排队的翻译                           |

密码哈希用服务端包的子路径 `@getpaseo/server/auth` 的 `hashDaemonPassword`（引擎自己的命令行 `daemon set-password` 也是这样做的）；属于「客户端接口」一组。

## 升级

版本只写在本目录的 `package.json`。升级前先在不改仓库的情况下看新版本会坏在哪：

1. `pnpm check:engine --engine-version <新版本或 latest>`：在临时 worktree 里换上 npm 上的那个版本，先做类型检查（客户端的方法、参数、回执变了在这一步报，报错都在 `src/host/client/` 和契约测试里），再跑引擎契约测试和对话主链路验收（`tests/chain/`）。
2. 哪一组挂了，按下面「关注清单」看那一组的上游文件改了什么，改本目录里对应的那一块。
3. 改 `package.json` 里的版本，`pnpm install`，跑 `pnpm check:merge`，按需求合并。

上游还没发版时，可以先对着它的 `main` 预演：

1. 把上游仓库复制到临时目录（研究用的那份不动），检出要试的提交。
2. 只装、只构建引擎插件用到的几个包：`npm ci -w @getpaseo/protocol -w @getpaseo/relay -w @getpaseo/highlight -w @getpaseo/plugin -w @getpaseo/client -w @getpaseo/server --include-workspace-root --ignore-scripts`，然后 `npm run build:server-deps && npm run build --workspace=@getpaseo/server`。
3. 这几个包的版本改成一个不会跟 npm 撞的预发布号（比如 `0.19.2-main.<提交号>`），互相依赖的也改成它；`npm pack --ignore-scripts --pack-destination <目录> -w …` 打包。服务端包的 `prepack` 会构建网页界面，我们关着网页界面，所以跳过。
4. `pnpm check:engine --engine-tarballs <目录>`：引擎插件依赖的包换成这些本地包，所有引擎包（包括间接依赖的）经 pnpm 的 `overrides` 钉到它们上。

## 关注清单

每组对应契约测试里同名的 `describe`。哪一组挂了，就看那一组的上游文件：

```sh
git -C <上游仓库> diff v<旧版本>..v<新版本> -- <下表那一行的文件>
```

| 组               | 上游要看的文件（`getpaseo/paseo` 仓库内路径）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动入口         | `packages/server/scripts/supervisor-entrypoint.ts`、`packages/server/scripts/supervisor.ts`、`packages/server/src/server/paseo-home.ts`、`packages/server/package.json`                                                                                                                                                                                                                                                                                                                                                                                               |
| 配置文件结构     | `packages/server/src/server/persisted-config.ts`、`packages/server/src/server/config.ts`、`packages/protocol/src/provider-config.ts`、`packages/server/src/server/plugins/builtin/index.ts`                                                                                                                                                                                                                                                                                                                                                                           |
| 握手版本         | `packages/protocol/src/messages.ts`（`ServerInfoStatusPayloadSchema`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 客户端接口       | `packages/client/src/daemon-client-core.ts`、`packages/client/src/node/index.ts`、`packages/client/src/index.ts`、`packages/client/package.json`、`packages/server/src/server/auth.ts`                                                                                                                                                                                                                                                                                                                                                                                |
| 全局位置         | `packages/server/src/server/orchestration-skills/internal/paths.ts`、`packages/server/src/server/orchestration-skills/internal/selection-store.ts`、`packages/server/src/terminal/agent-hooks/`、`packages/server/src/server/bootstrap.ts`                                                                                                                                                                                                                                                                                                                            |
| 工作区           | `packages/server/src/server/session.ts`（`open_project_request`）、`packages/server/src/server/workspace-registry-bootstrap.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 建对话           | `packages/server/src/server/creation/index.ts`、`packages/server/src/server/agent/create-agent-lifecycle-dispatch.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 条目流           | `docs/timeline-sync.md`、`packages/server/src/server/agent/timeline/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 空闲不起进程     | `docs/agent-lifecycle.md`、`packages/server/src/server/agent/idle-runtime-cleanup/index.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 待处理请求       | `packages/server/src/server/agent/agent-manager.ts`、`packages/server/src/server/agent/permission-response.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 插话排队停止     | `packages/server/src/server/agent/agent-messages/`、`packages/server/src/server/session/agent-queue-source.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 标签和未读       | `packages/server/src/server/agent-attention-policy.ts`、`packages/server/src/server/agent/agent-manager.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 换提供方         | `packages/server/src/server/agent/provider-switch/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 模型看到的痕迹   | `packages/server/src/server/agent/provider-switch/handoff-context.ts`、`packages/server/src/server/agent/agent-messages/envelope.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 条目流投影       | `packages/server/src/server/agent/timeline-projection.ts`（`TimelineProjection.appendProjected` 的合并规则，`src/host/translate/projection.ts` 照它重写）、`packages/protocol/src/timeline-identity.ts`、`packages/protocol/src/timeline-turn.ts`、`packages/server/src/server/agent/assistant-message.ts`                                                                                                                                                                                                                                                            |
| 对话服务的翻译   | `packages/protocol/src/messages.ts`（`AgentSnapshotPayloadSchema`、`AgentTimelineEntryPayloadSchema`、`ProviderSnapshotEntrySchema`、`agent_update`、`workspace_update`）、`packages/protocol/src/agent-types.ts`（`AgentTimelineItem`、`ToolCallDetail`、`AgentPermissionRequest`）                                                                                                                                                                                                                                                                                  |
| 换提供方的条目   | `packages/server/src/server/agent/provider-switch/`、`packages/protocol/src/agent-types.ts`（`ProviderSwitchTimelineItem`）                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 排队的翻译       | `packages/protocol/src/messages.ts`（`QueuedAgentMessagePayloadSchema`）、`packages/client/src/sync/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 引擎重启后续订   | `packages/server/src/server/agent/timeline/internal/fetch-page.ts`、`packages/client/src/timeline-subscription/index.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 装进 host        | `packages/server/scripts/supervisor-entrypoint.ts`、`packages/server/scripts/supervisor.ts`（引擎崩了以后进程怎么退出、重起后服务恢复靠它们）                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 改名和恢复归档   | `packages/server/src/server/agent/lifecycle-command.ts`（改名去空白、空了就拒）、`packages/server/src/server/session.ts`（`refresh_agent_request`）、`packages/server/src/server/agent/agent-prompt.ts`（`unarchiveAgentState`）、`packages/app/src/hooks/use-unarchive-agent.ts`                                                                                                                                                                                                                                                                                     |
| 改设置           | `packages/server/src/server/session/agent-config/agent-config-session.ts`（整组改的顺序、中途失败不回滚）、`packages/server/src/server/agent/agent-manager.ts`（`expectedProvider`）、`packages/server/src/server/agent/agent-loading.ts`（归档的不让改）、`packages/protocol/src/messages.ts`（`AgentConfigApplySchema`）                                                                                                                                                                                                                                            |
| 清除未读         | `packages/server/src/server/session.ts`（`clear_agent_attention`：对话不存在时不回复）、`packages/server/src/server/agent/agent-manager.ts`（`clearAgentAttention`）                                                                                                                                                                                                                                                                                                                                                                                                  |
| 重开对话         | `packages/server/src/server/session.ts`（`refresh_agent_request`、`refreshAgentFromPersistence`：打断正在跑的回合、从磁盘重新载入）                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 排队的撤回和提前 | `packages/server/src/server/agent/agent-messages/delivery.ts`、`packages/server/src/server/agent/agent-messages/internal/sqlite-store.ts`（提前是发出这一条和它前面的）、`packages/server/src/server/session.ts`（`agent.queue.withdraw.request`、`agent.queue.promote.request`）、`packages/protocol/src/messages.ts`（`AgentQueueMissReasonSchema`、`ActiveTurnBehaviorSchema`）                                                                                                                                                                                    |
| 提问条目         | `packages/server/src/server/agent/providers/claude/agent.ts`（`normalizeClaudeAskUserQuestionUpdatedInput`）、`packages/server/src/server/agent/providers/claude/tool-call-detail-parser.ts`、`packages/server/src/server/agent/providers/codex-app-server-agent.ts`（`mapCodexQuestionRequestToToolCall`）、`packages/server/src/server/agent/timeline-projection.ts`（`metadata` 的合并）、`packages/app/src/components/question-form-card-core.ts`；claude 的答案是从它回给模型的文字（`"问题全文"="答案"`）里拆的，格式是 claude 自己的，升级 claude 也要跑这一组 |
| 私有目录         | `packages/server/src/server/session.ts`（`open_project_request`：同一个路径只开一个工作区）、`packages/server/src/server/workspace-registry-bootstrap.ts`                                                                                                                                                                                                                                                                                                                                                                                                             |
