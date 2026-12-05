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

密码哈希用服务端包的子路径 `@getpaseo/server/auth` 的 `hashDaemonPassword`（引擎自己的命令行 `daemon set-password` 也是这样做的）；属于「客户端接口」一组。

## 关注清单

每组对应契约测试里同名的 `describe`。哪一组挂了，就看那一组的上游文件：

```sh
git -C <上游仓库> diff v<旧版本>..v<新版本> -- <下表那一行的文件>
```

| 组             | 上游要看的文件（`getpaseo/paseo` 仓库内路径）                                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 启动入口       | `packages/server/scripts/supervisor-entrypoint.ts`、`packages/server/scripts/supervisor.ts`、`packages/server/src/server/paseo-home.ts`、`packages/server/package.json`                                                                    |
| 配置文件结构   | `packages/server/src/server/persisted-config.ts`、`packages/server/src/server/config.ts`、`packages/protocol/src/provider-config.ts`、`packages/server/src/server/plugins/builtin/index.ts`                                                |
| 握手版本       | `packages/protocol/src/messages.ts`（`ServerInfoStatusPayloadSchema`）                                                                                                                                                                     |
| 客户端接口     | `packages/client/src/daemon-client-core.ts`、`packages/client/src/node/index.ts`、`packages/client/src/index.ts`、`packages/client/package.json`、`packages/server/src/server/auth.ts`                                                     |
| 全局位置       | `packages/server/src/server/orchestration-skills/internal/paths.ts`、`packages/server/src/server/orchestration-skills/internal/selection-store.ts`、`packages/server/src/terminal/agent-hooks/`、`packages/server/src/server/bootstrap.ts` |
| 工作区         | `packages/server/src/server/session.ts`（`open_project_request`）、`packages/server/src/server/workspace-registry-bootstrap.ts`                                                                                                            |
| 建对话         | `packages/server/src/server/creation/index.ts`、`packages/server/src/server/agent/create-agent-lifecycle-dispatch.ts`                                                                                                                      |
| 条目流         | `docs/timeline-sync.md`、`packages/server/src/server/agent/timeline/`                                                                                                                                                                      |
| 空闲不起进程   | `docs/agent-lifecycle.md`、`packages/server/src/server/agent/idle-runtime-cleanup/index.ts`                                                                                                                                                |
| 待处理请求     | `packages/server/src/server/agent/agent-manager.ts`、`packages/server/src/server/agent/permission-response.ts`                                                                                                                             |
| 插话排队停止   | `packages/server/src/server/agent/agent-messages/`、`packages/server/src/server/session/agent-queue-source.ts`                                                                                                                             |
| 标签和未读     | `packages/server/src/server/agent-attention-policy.ts`、`packages/server/src/server/agent/agent-manager.ts`                                                                                                                                |
| 换提供方       | `packages/server/src/server/agent/provider-switch/`                                                                                                                                                                                        |
| 模型看到的痕迹 | `packages/server/src/server/agent/provider-switch/handoff-context.ts`、`packages/server/src/server/agent/agent-messages/envelope.ts`                                                                                                       |

另外每次都看：跨过的几个版本的 `CHANGELOG.md`，以及 `rg "COMPAT\("` 里新加或到期的兼容代码。

## 已知痕迹

翻译层拦不住、只在内部看得到的引擎名字。模型能看到的两条由契约测试「模型看到的痕迹」按清单（`contract/known-traces.ts`）逐条断言，多一条、少一条、出现在别的场景都失败：

| 痕迹                                                                                                     | 在哪               | 测试                     |
| -------------------------------------------------------------------------------------------------------- | ------------------ | ------------------------ |
| 换提供方时交给模型的上下文开头 `Chat history from this Paseo conversation before switching from … to ….` | 模型、CLI 会话记录 | 清单里，场景「换提供方」 |
| 一次发出两条以上排队消息时，每条后面的 `<paseo-message kind="user-message" …/>`                          | 模型、CLI 会话记录 | 清单里，场景「排队合批」 |
| 进程标题 `Paseo Supervisor`、`Paseo Daemon`                                                              | 本机进程列表       | 不进清单                 |
| `$OPENATELIER_HOME/engine/` 里引擎自己的文件（`paseo.db`、`daemon.log` 等）                              | 本机磁盘           | 不进清单                 |

引擎桥那一步会加上 codex 说明快照（`<paseo_instruction_snapshot>`），到时候往清单里加一条。

## 契约测试

```sh
pnpm check:engine                          # 对着装好的版本跑整套，几分钟
pnpm check:engine --engine-version latest  # 对着 npm 上某个版本（或标签）跑，仓库里的文件不变
```

- 真实引擎、本机真实的 claude 和 codex、`@openatelier/testkit/node` 的脚本化假接口；不调真模型。
- 全部在临时目录里：临时 `OPENATELIER_HOME`、`HOME`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME`，跑完删掉。基础环境从零拼，不从测试进程继承。
- 实测数字（冷启动、空闲内存、停引擎耗时）打在测试输出里，也追加到 `test-results/engine-contract/metrics.jsonl`。
- `--engine-version` 在临时 worktree 里把这里两个包改成那个版本、装好，先做类型检查（报「客户端接口（类型检查）」），再跑整套，最后删掉临时 worktree。跑的是当前提交的代码。
- 分支改了本目录、`packages/testkit/src/node`、引擎契约测试的配置和脚本、或锁文件里引擎的包时，`pnpm check:merge` 自动带上；`pnpm check:all` 每次都跑。

## 升级

1. 读变化：跨过的版本的 `CHANGELOG.md`；按「关注清单」逐组出 diff。
2. 先不改仓库，跑 `pnpm check:engine --engine-version <新版本>`，看哪几组挂了。
3. 开分支 `chore/engine-<新版本>`，改本目录 `package.json` 里两个包的版本（必须相同），`pnpm install`。
4. `pnpm check` 的类型检查和 `pnpm check:engine` 都过；挂了的组在同一个分支里改适配，或者不升。
5. minor 升级时用真模型冒烟一次：claude、codex 各发一条、换一次提供方。
6. 合并，在下面加一行升级记录。

## 升级记录

| 日期       | 版本            | 上游提交   | 改了哪几块                   | 用时 |
| ---------- | --------------- | ---------- | ---------------------------- | ---- |
| 2026-12-05 | 0.19.0 → 0.19.1 | `a9a803be` | 第一版：进程和隔离、契约测试 | —    |
