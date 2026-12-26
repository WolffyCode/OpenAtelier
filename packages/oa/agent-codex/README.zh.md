---
description: "OpenAtelier agent 目录里的 Codex。"
kind: "package-reference"
---

# @openatelier/agent-codex

[English](README.md) | 中文

## 概述

这个模块把 Codex 加进 Host 的 agent 清单。它向 `@openatelier/agent-directory-paseo` 描述 Codex，由后者运行。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

在 `@openatelier/agent-directory-paseo` 之后加载这个模块，在目录的 agent 配置里列出 `codex`，并在 Paseo 运行时里启用 `codex` 提供方。私有守护进程不会把用户环境里的 `CODEX_HOME` 传下去，所以 Codex 用 `~/.codex`；运行时的提供方设置给 Codex 另设了 `CODEX_HOME` 时，把同一个目录写进 `configDirectory`。在 `suppliers` 里列出其他兼容 Responses 接口的端点：标识、名称、到 `/v1` 为止的地址（HTTPS，或本机的 HTTP）、模型，以及密钥在凭据库里的名字。可用 `defaultSupplier` 指定清单里的连接标识或 `official`。有多个连接且未配置默认值时，从其他 CLI 新开 Codex 子会话须指定连接。每个端点在 `homesDirectory` 下有自己的 Codex 目录，默认是 `OA_DATA_ROOT` 里的 `oa/codex-homes`。配置里从不写密钥本身。模型可以写明新会话默认用哪一档强度（`defaultStrength`）。地址在本机的可以没有密钥。连接和 `official` 还可以写其他设置（`settings`），是 `config.toml` 的原文，里面不能有密钥。连接的写进它自己的 Codex 目录，用户自己账号的每次启动时用 `-c` 带过去。由对话的权限模式决定的那几项（`src/settings-file.ts` 的 `modeKeys`）会去掉；不让 Codex 运行的命令拿到密钥的那几项，设置里写了也关不掉。模型的 `contextWindow` 每次启动时用 `-c model_context_window` 带过去；Codex 不认得的模型，最多只按 272000 算。连接写 `enabled: false` 就不再给新对话选，已经用它的对话照常；`official` 对用户自己的账号说同样的事：写了 `enabled: true` 才给选，还可以写明给选哪些模型。某个连接写错了，Host 会说出来、不启动它，其余照常。这个 CLI 在哪、它的每个会话带什么，写在 `place`：命令的路径（`command`，没写就按搜索路径找）、`environment` 里的变量（代理也在这里，写法和供应商的一样）。值是密钥的变量，不会交给 Codex 跑的命令。这些改了不用重新加载就生效，由 [`@openatelier/settings-models`](../settings-models/README.zh.md) 编辑。去掉模块后，已有的 Codex 会话仍列在那里，并写明为什么用不了。

<a id="understand-the-implementation"></a>
## 理解实现

新会话没选过时用什么都不问的 `full-access`。从终端接过来的对话用 `read-only`。Codex 只问它的沙箱不放行的事，而 `read-only` 的沙箱什么都不让写、也不让联网。在 Codex 0.177.4 上实测（`tests/real-codex-modes.host.spec.ts`）：

| | `read-only` | `auto` |
| --- | --- | --- |
| 读任何文件，包括目录外的 | 不问 | 不问 |
| 改目录里的文件 | 问 | 不问 |
| 要写东西或联网的命令，模型第一次跑 | 在沙箱里失败，不问 | 写目录里的不问；其他的失败 |
| 同一条命令，模型申请到沙箱外跑 | 问 | 问 |
| 批准后的命令 | 在沙箱外跑：哪都能写，能联网 | 一样 |
| 搜网页（由模型那边的服务去搜） | 不问 | 不问 |

Codex 会告诉模型：因为沙箱失败的命令要重新申请。模型照不照做看它自己；失败命令的结果里不写是不是沙箱拦的，所以对话里也没法写。`auto` 是 Codex 自己的默认。Codex 支持时，Paseo 默认用 `auto-review`：要不要出沙箱由另一个模型决定。`full-access` 什么都不问。

Paseo 0.22.4 认得 `read-only`，但既不列出来，新建会话时也不收。会话先用 `auto` 建，在任何地方能看到它之前切到自己的模式（`createdIn`）。Paseo 改了这个行为，那套用例的第一条就会挂。

账号状态是未知：守护进程的 Codex 诊断信息只写命令和版本。

Codex 0.177.4 读从项目根到会话目录每一级的 `.codex/`。项目根是往上最近一个带根标记的目录（`.git`；用户自己账号的会话还认用户配置里的 `project_root_markers`）；没有标记时只算会话目录本身。`.git` 只认真正的仓库。每次启动都告诉 Codex，这几级里带 `.codex` 的目录和会话目录本身已信任（`src/project-settings.ts`），不问用户，所以 Codex 会用这些目录的设置：启动其中的 MCP 服务器，把 `shell_environment_policy.set` 的变量交给每条命令，让这一节的其他规则盖掉用户的，把 `sandbox_workspace_write.writable_roots` 和 `network_access` 并进会话的沙箱，并照 `.codex/rules/*.rules` 里的规则办，允许的规则会让命令不问就到沙箱外运行。`notify`、`model_provider(s)`、`otel`、`profile(s)` 在项目里即使信任了也会被 Codex 忽略。这些文件都只读不写。

不告诉 Codex 的话，它会跳过每个它认为没信任的目录里的 `.codex`（只给一条警告），还会把会话目录所在的整个 git 根当作已信任写进用户的 `config.toml`。现在只对这一次启动告诉它，用 `-c projects={"<目录>"={trust_level="trusted"},…}`，用户的文件保持原样。

Codex 只在命令要到沙箱外跑时才问，所以命令的批准标明“在沙箱外运行”，并带 Codex 给的理由。批准的改动只写列出的那几个文件，不做别的，所以不标。Codex 会给命令套一层外壳并加引号。外壳是装在系统或常用包管理器位置的 zsh、bash、sh，或者用户的登录外壳时，命令按模型写的原文显示。换成别的程序，守护进程也一样会略去，所以这种请求只能拒绝。没有命令的请求是 Codex 要联网，守护进程丢掉了主机名，所以写明看不到要连哪里。命令显示 Codex 为它报的执行目录；不这样，守护进程会显示会话目录。改动一个文件显示一项。守护进程会把超过 12000 字的截断，有时完全没有内容，请求里会写明。批准计划时会关掉 Codex 的计划开关，守护进程马上用会话当时的模式开下一轮，所以用户选的模式在批准之前就设好（`plansKeepMode`）。打回计划时守护进程什么也不告诉 Codex，所以用户写的修改意见会作为下一条消息发给 Codex。命令和改动没有长期批准：守护进程只回 Codex 单次的允许或拒绝。MCP 工具有 Codex 随调用给出的两种：这个会话里都允许、以后都允许。两种都不管参数是什么就放行，而守护进程不显示参数，所以卡上写明这一点。第二种存在配置这个服务器的那份设置里；在 OpenAtelier 里加的服务器没有这份设置，Codex 只记到会话结束，所以不给第二种。服务器自己发来的表单两种都没有。

Codex 请求批准 MCP 工具调用时，用的是该服务器的表单。守护进程只留表单，没留调用的参数，所以请求写明服务器和工具，并说明看不到参数。MCP 服务器自己发来的表单会分开显示：守护进程只给标了 `codex_approval_kind: mcp_tool_call` 的表单写工具名。服务器自己写的标记 Codex 会原样转发，而工具调用的表单从来没有字段，所以带标记又要填字段的也按表单算。这里填不了表单，允许就是交一份空的，请求里会写明。带必填字段的表单，守护进程会自己拒绝。

供应商的 Codex 目录写明端点和装密钥的变量名；Codex 0.177.4 不从环境变量取端点。密钥在 Codex 进程启动时经守护进程的内存交给它，不进文件、不进参数。这个目录关掉了 Codex 的 shell 快照（它会把密钥写下来），不把密钥交给 Codex 运行的命令，还关掉了 Codex 的插件（否则第一次启动时它会去拉 OpenAI 公开的插件仓库）。项目的设置照样能把 Codex 的环境变量交出去：`shell_environment_policy` 会盖掉这个目录里的规则，`features.shell_snapshot` 会把快照重新打开，MCP 服务器的 `env_vars`、`bearer_token_env_var`、`env_http_headers` 会把变量交给服务器或发到它的地址；`features.plugins` 或启用的 `[plugins.*]` 会把插件带回来，插件带着 Codex 的环境变量运行。所以项目里有其中任何一项（不管指的是哪个变量）、或设置文件读不出时，走供应商的会话会被拒绝，并告诉用户原因。Codex 也能用命令取令牌（`model_providers.<id>.auth`），但那个命令得从某处拿到密钥，Codex 运行的命令同样拿得到。

供应商也可以不写地址和密钥，改写 `launch`：另一条能启动 Codex 的命令、放在最前面的 `arguments`、它用的 Codex 目录（`configDirectory`）。那个目录是用户的，不往里写任何东西；它里面写的项目根标记和不交给命令的变量，对它的会话照样有效，另外的 `settings` 每次启动时带过去。用户点检查时，模块向这条命令问版本和 `login status`（`command-check.ts`），只有明写 `Not logged in` 才算没登录；设置让 Codex 用别的服务时也不算（`mayRunWithoutSignIn`）。

agent 插件交给 Codex 的只有 MCP 服务器，跟会话自己的一起带上。Codex 经命令或可流式的 HTTP 连它们。

回到更早的消息只退回对话：Codex 0.177.4 没有回滚，守护进程从那条消息之前分出一个新线程接着做，文件保持原样。在 Codex 终端或编辑器里开的会话可以接手；列出的是用户自己的 Codex 目录里的会话，所以供应商的会话（在它的私有目录里）不在其中，`codex exec` 跑出来的也不在，Codex 不列它们。

对话的模型调用从它的 rollout 文件和子 agent 线程的文件读（`src/calls.ts`，用 0.177.4 核过）。`token_count` 那一行是累计，没有调用时也会重复上报，缓存命中的也算在输入里；每次调用是跟前一次累计的差。分叉出来的文件开头可能抄了前面的行，所以一次调用按它所在的回合和之后的累计来认。Codex 压缩成 `.zst` 的文件边解压边读。

问题按 id 作键，带标题和保密标记。守护进程按标题取答案，所以两道题标题相同时只能拒绝。每道题都必须答，否则守护进程会拿每道题的第一个选项代答。

<a id="model-experience"></a>
## 模型体验

无。模块只向适配层描述 Codex。

<a id="kv-cache-effect"></a>
#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 供应商的密钥在 Codex 进程的环境变量里，用户自己的其他程序有办法读到。
- 在 Windows 上，或者外壳装在少见的位置时，套了外壳的命令只能拒绝。
- 改文件的请求可以带一个以后都能写的目录（`grantRoot`），守护进程会丢掉它。Codex 从不发它：源码里两处请求改文件的地方都留空（c320b5c69e）。单次允许只放行这一次改动。
- MCP 服务器把自己的表单标成工具调用、又不要任何字段时，会显示成它写的那个工具的调用。允许它，只是给这个服务器交一份空表单。
- Codex 0.177.4 只有打开还在开发中的 `multi_agent_v2` 功能才给模型子 agent，所以不显示子 agent。
- Codex 的 app server 启动时会连 `chatgpt.com` 的远程控制，跟它的终端里一样；没有 ChatGPT 登录时到这里就停了。
- Paseo 0.22.4 不说 Codex 有没有登录，所以一律显示为未知，照样能选。没登录时第一条消息会失败，对话里写明去终端登录；依据是 OpenAI 拒绝没带密钥的请求时的那句话。
- Codex 没有「这条线程在终端里还开着」的标记。接手一条终端里还在跑的线程时，两边会往同一份记录里写。
- 不读账号额度。Paseo 会让 Codex 用它目录里的 ChatGPT 登录去读，Codex 拿着这个登录去问 OpenAI。OpenAtelier 别处都不用这个登录，所以要先得到用户同意。在那之前守护进程的用量报告是关的，Codex 也不设 `reportsLimits`，只有设了它才会提供读取。用 API 密钥时本来也没有额度。
- 会话一直用建它时的供应商：它的历史在那个供应商的 Codex 目录里，换了供应商读不到。
- 走供应商的会话用那个供应商的 Codex 目录，不用 `~/.codex`：用户自己的 MCP 服务器、说明、技能和信任过的项目在那里都不生效。
- 保密提问的答案会原样写进守护进程的历史和 Codex 自己的会话文件。对话里显示成遮住的。
- 供应商有自己的命令时，守护进程也要先找到 `codex` 命令；找不到，哪个供应商都用不了。
- `/review`、`/init` 等这里没有对应动作的终端命令不提供：守护进程没有办法执行它们。
- 项目的 hooks 只在用户在 Codex 自己的配置里信任了那一条时才运行。
- Codex 0.177.4 在默认模式下提问，要打开 `default_mode_request_user_input` 这个功能；否则只在计划模式里提问。

<a id="dev-note"></a>
### 开发备注

`tests/real-codex.host.spec.ts` 经私有守护进程用真实的 `codex` 命令跑完整流程，模型是 127.0.0.1 上按脚本回复的 Responses 端点。守护进程 `PATH` 最前面放一个 `codex` 脚本，用 `sandbox-exec` 运行真实命令，只让它连这个端点。不花钱，不用账号，只有设了 `OA_REAL_CODEX=1`、且 `PATH` 或 `OA_CODEX_COMMAND` 里有 `codex` 时才运行。先清掉 shell 里的代理变量。约三分钟，跑完删掉自己的目录。`tests/real-codex-modes.host.spec.ts` 在同样条件下运行，但不套这层：macOS 的沙箱里起不了另一个沙箱，而这套用例看的正是 Codex 自己的沙箱；改由一个全部拒绝的代理挡住它联网。
