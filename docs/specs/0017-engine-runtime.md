# 0017 内嵌引擎和引擎契约测试

> **状态：** 已完成
> **分支：** `feat/engine-runtime`

## 背景

host 内部用一个第三方引擎跑 agent，引擎以 npm 包的形式装在 `plugins/engine` 里，不 fork、不打补丁，好跟着上游一起升级。现在这个插件只有一个 `package.json`：引擎怎么起、怎么跟用户自己装的那个引擎隔离开、崩了怎么办、怎么停干净，都还没有；升级时也没有一套测试告诉我们「引擎的哪些行为变了」。

这一步做三件事：

1. **进程和隔离**：在 `plugins/engine` 里把引擎起起来、连上、核对版本、崩了退避重启、停的时候清掉整棵进程树，引擎的数据和输出只在 `$OPENATELIER_HOME/engine/` 下。做成普通的类（`EngineRuntime`），后面的「对话服务」需求再把它挂成 host 插件。
2. **脚本化假接口**：放在 `@openatelier/testkit/node`，让真实的 claude、codex 打它，不调真模型。以后的 host 契约测试、无头验收都用它。
3. **引擎契约测试**：真实引擎 + 假接口 + 本机真实的 claude、codex，按「引擎没承诺稳定、我们又依赖的东西」分组，一条命令 `pnpm check:engine` 跑完；可以指定任意引擎版本来跑，用来提前看新版本会坏在哪。

这次不做：翻译层、对话服务、引擎桥、启动包装、供应商，也不接 cordis。

## 用户场景

1. host（以后的「对话服务」）建一个 `EngineRuntime`，`start()` 之后拿到连好的引擎客户端；引擎崩了，状态变成「重启中」，按 1、2、4…最长 30 秒退避后接回；`stop()` 之后引擎和它起的所有进程（含 CLI 和 CLI 的子进程）都不在了。
2. 用户自己也装着、开着同一个引擎：我们的引擎用自己的数据目录和 socket，不读写用户的那份，不写用户的全局技能目录和 CLI 设置；从用户那个引擎的终端里起 host，继承来的引擎变量也不影响我们。
3. 写测试的人起一个假模型接口，按顺序排好「这一回合回一段文字」「这一回合调一次执行命令的工具」「这一回合停在半路等我放行」，再从记下的请求体里断言模型看到了什么。
4. 升级引擎前，维护者跑 `pnpm check:engine --engine-version latest`：在临时 worktree 里装上 npm 上最新版，对着它跑整套契约测试，挂了的那一组的名字直接说明是引擎的哪一块变了，再按 `plugins/engine/README.md` 里同名的那一组看上游 diff。仓库里的文件一个不改。
5. 分支改了 `plugins/engine` 或锁文件里引擎那几项，`pnpm check:merge` 自动带上引擎契约测试。

## 验收标准

### 版本

- [x] 引擎的服务端包、客户端包都精确钉在 0.19.1，写在 `plugins/engine/package.json`，两个版本必须相同
- [x] `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` 里引擎只写 scope 通配一行，不写版本
- [x] 运行时核对版本时，拿引擎握手报的版本跟装好的服务端包自己 `package.json` 里的版本比，代码里不写版本号；对不上就不接：状态 `failed`、进程清掉、`start()` 抛 `EngineVersionMismatchError`，不自动重启
- [x] 用上之后，`knip.jsonc` 的 `ignoreDependencies` 里不再有引擎的两个包

### 进程和隔离

- [x] 从包入口往上找到服务端包的根目录，起 `dist/scripts/supervisor-entrypoint.js`，不 import 服务端；启动脚本不在了，报错写明是哪个版本、找的是哪个位置
- [x] 每次启动生成 `$OPENATELIER_HOME/engine/config.json`（0600）：监听引擎目录里的 unix socket（路径超过 103 字节时退回本机回环地址上的空闲端口）；关 relay、网页界面、agent 工具注入、终端 hooks；CORS 白名单为空；技能选择为空；只开 claude、codex，引擎自带的其他 4 个内置提供方和内置插件登记的 6 个提供方都 `enabled: false`；不登记任何外部插件；密码只存 bcrypt 哈希，明文只在 0600 的 `secret.json` 里
- [x] 引擎进程的环境 = 调用方给的基础环境（默认 host 的 `process.env`）删掉所有继承来的引擎变量和 `OPENATELIER_*`，只加引擎的数据目录变量；不往提供方配置里加任何环境变量
- [x] supervisor 起在独立的进程组里；它的标准输出、标准错误只写进 `$OPENATELIER_HOME/engine/engine-output.log`
- [x] 崩了按 1、2、4…最长 30 秒退避重启，崩之前已经稳定跑满 30 秒的从 1 秒重新算；状态变化（`starting`、`running`、`restarting`、`stopping`、`stopped`、`failed`）可订阅，带第几次重启、等多久、原因
- [x] `stop()`：给 supervisor 发 SIGTERM，15 秒内没退就按进程组 SIGKILL；然后把停之前记下的整棵子孙树、进程组里剩下的、以及环境变量里带着这个引擎数据目录的孤儿都清掉（先 SIGTERM，2 秒后 SIGKILL）；引擎崩了以后重启前也这样清一遍

### 脚本化假接口（`@openatelier/testkit/node`）

- [x] 一个进程同时接 Anthropic Messages（`/v1/messages`，流式和非流式、`count_tokens`）和 OpenAI Responses（`/v1/responses`，流式）
- [x] 文字回复分多段流式发出，段数、段间隔可配
- [x] 能让模型发起一次执行命令的工具调用：claude 用 `Bash`，codex 按请求里实际给的 shell 类工具造参数；请求里没有这类工具时回 500，错误写明给了哪些工具
- [x] 能让一个回合发出第一段后停住，直到测试调 `release()`；客户端先断开（回合被停止）时不再等
- [x] 按测试排脚本：每一步可以指定「最后一条用户消息里带某段文字」才领，不指定就由下一个对话回合领；领走时 `taken` 兑现
- [x] 记下每个请求的接口、路径、请求体（不记请求头）、最后一条用户消息、工具名，能按文字查哪些请求提到过它

### 引擎契约测试

- [x] `pnpm check:engine` 一条命令跑完整套（拿机器锁），不进默认的 `pnpm test`
- [x] `pnpm check:engine --engine-version <版本或标签>` 在临时 worktree 里装 npm 上那个版本，先做类型检查，再跑整套，跑完删掉临时 worktree，仓库里的文件不变
- [x] `pnpm check:merge` 在分支改了 `plugins/engine`、`packages/testkit/src/node`、引擎契约测试的配置和脚本、或锁文件里引擎的包时带上它；`pnpm check:all` 每次都跑
- [x] 测试一律用临时目录：临时 `OPENATELIER_HOME`、临时 `HOME`、临时 `CLAUDE_CONFIG_DIR`、临时 `CODEX_HOME`，经基础环境交给运行时，跑完删掉；不读写、不 stat 用户正式的引擎数据目录、`~/.claude`、`~/.codex`
- [x] 测试按「不稳定点」分组，组名就是 README 关注清单里的那一项，挂了的组名说明是引擎的哪一块变了（见[不稳定点和测试分组](#不稳定点和测试分组)）
- [x] 冷启动耗时和空闲内存记进测试输出（不设阈值）
- [x] 已知痕迹按清单逐条断言：多一条、少一条、出现在别的场景都失败；检查规则本身有用例证明这三种情况都会失败

### 文档

- [x] `plugins/engine/README.md`：哪个引擎、哪个版本；方法对照表（先列用到的）；隔离项；关注清单跟测试分组一一对应，每组给出上游要看的文件和出 diff 的命令；升级步骤和升级记录
- [x] `docs/architecture.md`、`docs/testing.md` 的表加上 testkit 的 Node 半边、引擎契约测试通道；`docs/testing.md`「测试纪律」里模型的 mock 改成脚本化假接口

## 设计

### 不稳定点和测试分组

引擎承诺稳定的只有协议的线上格式：老客户端能解析新服务端的消息，新字段都是可选的，不收窄、不删、不改成必填（上游 `CLAUDE.md:151～152`，0.19.1 即提交 `a9a803be`）。下面这些都没承诺，又都是我们依赖的，全部关在 `plugins/engine` 里，契约测试按它们分组；README 的关注清单是同一张表加上上游文件：

| 组名           | 我们依赖什么                                                                  | 关在哪                               |
| -------------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| 启动入口       | 包里启动脚本的位置、数据目录的环境变量名、supervisor 的进程结构和信号处理     | `src/host/runtime/`                  |
| 配置文件结构   | `config.json` 的 schema（严格校验）、各隔离项的键、提供方 id                  | `src/host/config/`                   |
| 握手版本       | 握手消息里的版本字段                                                          | `src/host/runtime/engine-runtime.ts` |
| 客户端接口     | 客户端包的方法名、参数和返回的类型；密码哈希函数的子路径导出                  | 类型检查 + 契约测试                  |
| 全局位置       | 引擎不写用户的全局技能目录和 CLI 设置；CLI 照常读自己的配置                   | 契约测试                             |
| 工作区         | 按路径打开去重、子目录是另一个工作区                                          | 契约测试                             |
| 建对话         | 客户端给的 agentId、幂等键重放得同一个                                        | 契约测试                             |
| 条目流         | `tail`、`before`、`after`、游标、epoch、伪造 epoch 时 `reset`、引擎重启后续传 | 契约测试                             |
| 空闲不起进程   | 空闲对话上列、取详情、拉历史、订阅都不起 CLI 进程                             | 契约测试                             |
| 待处理请求     | 权限请求的 `kind`、批准后工具执行、重复回答也「成功」                         | 契约测试                             |
| 插话排队停止   | 插话、排队的回执，停止后排队挂起（`held`），下一条消息之后排队的接着发        | 契约测试                             |
| 标签和未读     | 按标签过滤、回合结束标未读                                                    | 契约测试                             |
| 换提供方       | 对话 id、epoch 不变，一条切换条目，新提供方拿到上下文                         | 契约测试                             |
| 模型看到的痕迹 | 引擎写死在发给模型的内容里的字样                                              | 契约测试 + 清单                      |

「客户端接口」一组：方法改名、字段删掉在类型检查时报（`--engine-version` 那条路先跑类型检查，单独报「客户端接口（类型检查）」）；契约测试再核对方法对照表里每个方法在运行时都还在。

### 版本只在一处

升级只改 `plugins/engine/package.json` 里引擎两个包的版本（两处必须相同，由 `plugins/engine` 的单测保证），再 `pnpm install` 生成锁文件。其余的：

| 地方                                                | 怎么做到不跟着改                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude` | 只写 scope 通配一行。实测 pnpm 11.29 支持通配：同一个两天内发布的包，不放行时装不上，写通配后能装 |
| 运行时的版本核对                                    | 期望值读装好的服务端包自己的 `package.json`，也就是锁文件钉住、真正装上的那个                     |
| 锁文件                                              | `pnpm install` 生成                                                                               |
| README 的升级记录                                   | 是历史，每次升级加一行                                                                            |

### `EngineRuntime`

```ts
const runtime = new EngineRuntime({ openatelierHome, baseEnvironment });
runtime.subscribe((state) => …); // { status, restartAttempt, restartDelayMs, error }
await runtime.start(); // 第一次连上并核对过版本后返回
runtime.client; // 引擎客户端，不在 running 时抛错
await runtime.stop();
```

`plugins/engine/src/host/` 下分两块：`config/`（引擎配置、监听地址、数据目录的准备）、`runtime/`（找包、环境变量、进程、进程树、运行时）。经 `@openatelier/plugin-engine/host` 导出给后面的需求用。

### 脚本化假接口

```ts
const fake = await startFakeModelServer({ chunkCount: 3, chunkIntervalMs: 20 });
const turn = fake.script({
  whenUserSays: 'MARK_1',
  reply: { kind: 'text', text: '…' },
  isHeld: true,
});
await turn.taken; // 回合已经开始
turn.release(); // 放行
fake.requestsMentioning('MARK_1'); // 模型看到了什么
```

「对话回合」= 流式、最后一条（跳过末尾的 system 消息）是用户说的话而不是工具结果。没排脚本的请求回 `ok`。testkit 原来只有浏览器那一半；Node 半边放在 `packages/testkit/src/node/`，经子路径 `@openatelier/testkit/node` 导出，归 `tsconfig.host.json` 和 Node 测试项目，lint 不按界面代码管它。

### 契约测试放哪、怎么跑

测试在 `plugins/engine/contract/`，由根目录的 `vitest.engine.config.ts` 跑（Node，文件之间不并行，单条用例最长 3 分钟），类型检查归 `tsconfig.host.json`。`scripts/check-engine.ts` 是 `pnpm check:engine` 的入口；哪些是引擎的包从引擎插件的声明读（`scripts/lib/engine-declaration.ts`），脚本里不写名字。

## 实现时按推荐定的

- **密码哈希用引擎服务端包的公开子路径 `auth` 里的函数**：引擎自己的命令行 `daemon set-password` 就是这样做的；这一个子路径只带 bcrypt 和一个读凭据的小模块，不起服务端，不另加依赖。
- **外部插件总开关关着**（`pluginsEnabled: false`，不写 `plugins`）：这次没有引擎桥。引擎桥那个需求再把它打开、登记引擎桥。
- **数据目录变量之外什么都不加**：技术方案里另外两个变量（hooks 小脚本、引擎桥地址）属于引擎桥和终端，这次不加。
- **密码每次启动重新生成**：配置也每次重写，不留旧状态。
- **`EngineRuntime` 可以传入装好的引擎包**（默认自己找）：契约测试用它造「握手版本对不上」，走的是真实的启动和清理路径。
- **`check:merge` 带上引擎契约测试的范围**多算了 `packages/testkit/src/node`、`vitest.engine.config.ts`、`scripts/check-engine.ts`：假接口和测试配置改了，同样要跑一遍。
- **`--engine-version` 跑的是当前提交的代码**（`git worktree add --detach … HEAD`）；没提交的改动不在里面。临时 worktree 里 `pnpm install --ignore-scripts`，再只重建 `allowBuilds` 放行的包：仓库的 `prepare` 会把钩子里的 lefthook 路径写成临时目录，删掉后就失效。

## 验收记录

引擎契约测试的文件都在 `plugins/engine/contract/`，下表写「文件 › 组 › 用例」；单测跟源码放在一起。`pnpm check:engine` 在 0.19.1 上 5 个文件 38 条全过，一整套 60～85 秒。

| 验收标准                                       | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 两个包钉在 0.19.1、版本相同                    | `plugins/engine/src/host/runtime/engine-package.test.ts`「引擎的服务端包和客户端包钉在同一个精确版本上」                                                                                                                                                                                                                                                                                                                                                     |
| `minimumReleaseAgeExclude` 只写 scope 通配     | 看 `pnpm-workspace.yaml`；实测 pnpm 11.29：一个两天内发布的包，没有通配时装不上（报 within the minimumReleaseAge cutoff），写上通配后装上了；`pnpm install --frozen-lockfile` 通过                                                                                                                                                                                                                                                                           |
| 运行时核对版本，对不上就不接                   | `engine-runtime.test.ts`「版本核对」两条；`startup.test.ts › 握手版本`「引擎握手报的版本就是装好的服务端包自己的版本」「版本对不上就不接…」（传一个假版本，`start()` 抛错、状态 `failed`、起过的引擎进程都不在了）                                                                                                                                                                                                                                           |
| knip 里不再有引擎的两个包                      | `pnpm check` 的「没人用的代码和依赖」通过；引擎名门禁里过期的 `knip.jsonc` 放行一起删掉，`scripts/check-engine-name.test.ts` 改成「knip.jsonc 不再放行」                                                                                                                                                                                                                                                                                                     |
| 找包根目录、起启动脚本、不 import 服务端       | `engine-package.test.ts`「找得到装好的服务端包和它的启动脚本」；`startup.test.ts › 启动入口`「找得到包里的启动脚本，supervisor 起在自己的进程组里…」                                                                                                                                                                                                                                                                                                         |
| 生成的 `config.json` 和隔离项                  | `engine-config.test.ts` 三条（隔离项、只开两家、不登记外部插件）；`engine-home.test.ts`（0700/0600、只存 bcrypt 哈希、每次换密码）；`listen-address.test.ts`（103 字节边界、退回端口）；`isolation.test.ts › 配置文件结构` 三条读回配置和提供方快照；`startup.test.ts › 启动入口`「数据目录太深…退回本机回环地址上的端口，引擎照样起得来」                                                                                                                   |
| 引擎进程的环境                                 | `engine-environment.test.ts`；`startup.test.ts › 启动入口`「继承来的引擎变量被删掉…」：基础环境带着指向别处的监听地址、密码、数据目录、`OPENATELIER_HOME`，引擎照样起在自己的 socket 上                                                                                                                                                                                                                                                                      |
| 独立进程组、输出只进 `engine-output.log`       | `startup.test.ts › 启动入口` 第一条（进程组号等于 supervisor 进程号、日志文件在引擎目录）；`engine-process.test.ts`「正常停…输出只写进日志文件」                                                                                                                                                                                                                                                                                                             |
| 退避重启、状态可订阅                           | `engine-runtime.test.ts`「重启退避」；`startup.test.ts › 启动入口`「引擎崩了按退避重启…」：先建一个 codex 对话，SIGKILL 掉 supervisor，订阅到 `restarting`（第 1 次、等 1000 毫秒、原因「意外退出」）→ `starting` → `running`，换了新进程，旧进程树（含 codex 换了进程组的子进程）都不在，客户端照常能用                                                                                                                                                     |
| `stop()` 清掉整棵树                            | `engine-process.test.ts` 三条（假 supervisor 留下同组和换组的两个孙进程：正常停、强杀、supervisor 先崩了以后按数据目录变量认出孤儿，三种都清干净）；`process-tree.test.ts`「按环境变量找进程」；`startup.test.ts › 启动入口`「停引擎：SIGTERM 之后…全都退出」：建了 claude、codex 两个对话后停，7 个进程（含 codex 换了进程组的 `app-server` 和它起的 `git`）全部不在，停用 230 毫秒左右。整套契约测试跑完，本机没有一个进程的环境里带着测试用的引擎数据目录 |
| 假接口：两种接口                               | `packages/testkit/src/node/fake-model-server.test.ts`「Anthropic Messages」六条、「OpenAI Responses」四条；契约测试里真实的 claude、codex 都打它                                                                                                                                                                                                                                                                                                             |
| 假接口：分段流式、段数和间隔可配               | 同一文件「排好的文字回复按段流式发出…」「文字回复是一个 message 输出项…」「splitIntoChunks」                                                                                                                                                                                                                                                                                                                                                                 |
| 假接口：工具调用                               | 同一文件「排好的工具调用发出一次 Bash…」「工具调用按请求里给的 shell 类工具造参数」「要调工具但请求里没有 shell 类工具时回 500…」；`conversations.test.ts › 待处理请求` 用它弹出真实的权限请求                                                                                                                                                                                                                                                               |
| 假接口：停住直到放行                           | 同一文件「停住的回合发完第一段就等着…」「停住的回合被客户端断开后不再等…」；`conversations.test.ts › 插话排队停止` 用它造运行中的回合                                                                                                                                                                                                                                                                                                                        |
| 假接口：按测试排脚本                           | 同一文件「只交给带指定文字的回合…」「最后一项是工具输出时不算对话回合」                                                                                                                                                                                                                                                                                                                                                                                      |
| 假接口：记录请求                               | 同一文件第一条（记下接口、最后一条用户消息、不记请求头、按文字查）；`isolation.test.ts › 全局位置` 第一条、`model-traces.test.ts` 都靠它断言模型看到了什么                                                                                                                                                                                                                                                                                                   |
| `pnpm check:engine` 单独一条、不进 `pnpm test` | `plugins/engine/contract/environment.test.ts`「引擎契约测试跑在 engine-contract 项目里，不进默认的 pnpm test」；默认 `vitest.config.ts` 的 Node 项目只收 `src/host` 下的单测                                                                                                                                                                                                                                                                                 |
| `--engine-version`                             | 2026-12-05 跑 `pnpm check:engine --engine-version latest`：解析成 0.19.1，临时 worktree 里装好、类型检查过、38 条全过，84 秒；跑完临时 worktree 不在了，仓库工作树干净，共用的 Git 钩子前后哈希一致。再跑 `--engine-version 0.19.0`：类型检查过，38 条里只挂「插话排队停止 › 停止后的下一条消息先发出去，挂起的排队接着发」，正是上游 0.19.1 改的「直接发送时保留排队消息」                                                                                  |
| `check:merge` 按改动带上、`check:all` 每次都跑 | `scripts/lib/engine-contract.test.ts`「改动碰没碰到引擎」三条；本分支 `pnpm check:merge` 的输出里有「引擎契约」一项                                                                                                                                                                                                                                                                                                                                          |
| 测试一律用临时目录                             | `support/isolated-environment.ts`：基础环境从零拼，`HOME`、`OPENATELIER_HOME`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME` 都在临时目录，`dispose()` 删掉；契约测试不读 `process.env` 里的 HOME                                                                                                                                                                                                                                                                        |
| 按不稳定点分组                                 | 契约测试的 `describe` 名就是 README 关注清单的组名（启动入口、配置文件结构、握手版本、客户端接口、全局位置、工作区、建对话、条目流、空闲不起进程、待处理请求、插话排队停止、标签和未读、换提供方、模型看到的痕迹）；上面 0.19.0 那次的失败直接落在「插话排队停止」                                                                                                                                                                                           |
| 冷启动和空闲内存                               | `startup.test.ts › 启动入口`「冷启动耗时和空闲内存记进输出」，见下面实测                                                                                                                                                                                                                                                                                                                                                                                     |
| 已知痕迹按清单                                 | `model-traces.test.ts › 模型看到的痕迹` 前四条（六个场景都有请求；清单外的没有；清单里的都在自己的场景出现；没出现在别的场景）；「清单检查规则本身」五条证明多一条、删一条、多出没出现的、出现在别处都会失败                                                                                                                                                                                                                                                 |
| README                                         | `plugins/engine/README.md`；`isolation.test.ts › 客户端接口` 按 README 的方法对照表逐个核对方法还在                                                                                                                                                                                                                                                                                                                                                          |
| 文档                                           | `docs/architecture.md`、`docs/testing.md`、`docs/development.md`、`CLAUDE.md` 已改；`docs/testing.md`「测试纪律」那一条改在原处                                                                                                                                                                                                                                                                                                                              |

实测（本机，0.19.1，claude 2.1.332、codex 0.172.0）：

| 项                                                              | 数                                                                     |
| --------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 冷启动（`start()` 到连上并核对完版本，含生成配置和 bcrypt）     | 3.2～5.5 秒，整套一起跑、机器忙时在高的那头                            |
| 空闲内存（supervisor 加整棵树的常驻内存，两家提供方加载完以后） | 438～659 MB；差别在那一刻终端 worker 和编译内置插件的 esbuild 还在不在 |
| 停引擎（建过 claude、codex 两个对话，7 个进程）                 | 225～242 毫秒                                                          |
