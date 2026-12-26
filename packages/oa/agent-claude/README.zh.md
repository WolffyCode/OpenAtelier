---
description: "OpenAtelier agent 目录里的 Claude Code。"
kind: "package-reference"
---

# @openatelier/agent-claude

[English](README.md) | 中文

## 概述

这个模块把 Claude Code 加进 Host 的 agent 清单。它向 `@openatelier/agent-directory-paseo` 描述 Claude Code，由后者运行。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

在 `@openatelier/agent-directory-paseo` 之后加载这个模块，在目录的 agent 配置里列出 `claude-code`，并在 Paseo 运行时里启用 `claude` 提供方。运行时给 Claude Code 单独设了 `CLAUDE_CONFIG_DIR` 时，把同一个目录写进 `configDirectory`。在 `suppliers` 里列出其他兼容 Anthropic 接口的端点：标识、名称、地址、模型，以及密钥在凭据库里的名字。配置里从不写密钥本身。供应商也可以改写 `launch`：另一条能启动 Claude Code 的命令（比如管多个账号的启动器）的路径、放在最前面的 `arguments`、这条命令让 Claude Code 使用的 `configDirectory`。两个路径写绝对路径或以 `~/` 开头。这种供应商不写地址和密钥，因为命令有自己的登录。地址在本机的可以没有密钥。某个供应商写错了，比如命令或目录不存在，Host 会说出来、不启动它，其余照常。

每个供应商还可以写：每个模型新会话默认的强度（`defaultStrength`）、代替 Anthropic 各系列的模型（`aliases`：`opus`、`sonnet`、`haiku`、`fable`、`subagent`）、在它上面不许 Claude Code 用的工具（`disallowedTools`）、进程启动时带的变量（`environment`，每个写 `value` 或凭据名 `credential`），以及写成设置文件原文的其他设置（`settings`），里面不能有密钥。这些设置用 `--settings` 交给 Claude Code，盖过用户自己的文件；其中的 `permissions.defaultMode` 会去掉，因为权限模式由对话定。`official` 也能写这两项。`keyVariable` 指定地址的密钥放进哪个变量。`defaultSupplier` 指定每个新对话从哪个供应商开始，写 `official` 就是用户自己的账号。不管上次选了什么，也不管这个供应商有没有问题，都从它开始，有问题就显示出来。供应商写 `enabled: false` 就不再给新对话选，已经用它的对话照常。`official` 对用户自己的账号说同样的事：写了 `enabled: true` 才给选，还可以写明给选哪些模型。填地址的供应商，没写 `aliases` 的系列也会得到表里的一个模型：有这个系列的就用它，没有就用 `fallbackModel`，再没有就用第一个。模型的 `contextWindow` 在进程启动时作为 `CLAUDE_CODE_MAX_CONTEXT_TOKENS` 交给 Claude Code，Anthropic 自己的模型除外。这个 CLI 在哪、它的每个会话带什么，写在 `place`：命令的路径（`command`，没写就按搜索路径找）、`environment` 里的变量（代理也在这里，写法和供应商的一样），还有它要用的另一个配置文件夹（`directory`）。这些改了不用重新加载就生效，由 [`@openatelier/settings-models`](../settings-models/README.zh.md) 编辑。去掉模块后，已有的 Claude Code 会话仍列在那里，并写明为什么用不了。

<a id="understand-the-implementation"></a>
## 理解实现

新会话没选过时用什么都不问的 `bypassPermissions`。从终端接过来的对话用会来问的 `default`。Paseo 自己的默认是 `auto`，让分类器替用户批准。在 Claude Code 2.1.354 上实测（`tests/real-glm-modes.host.spec.ts`）：`default` 下，改文件、跑会改东西的命令、读目录外的文件（用命令读也算）、搜网页，都先问；读目录里的文件、在目录里跑只看不改的命令，不问。`acceptEdits` 下，改目录里的文件不问，`touch` 这类简单命令也不问；跑其他命令、读目录外的文件，仍先问。

Paseo 0.22.4 显示的详情丢掉了调用的一部分输入。模块直接从请求里读，子 agent 的请求也一样：在后台或沙箱外运行的 shell 命令、替换全部匹配的 Edit，都会写明。不写会改几处，因为 Claude Code 到执行时才数。模块记着每个工具的画面会显示哪些字段；其他字段，或者值看不懂的字段，都连名字带原值列出来。没有专门画面的工具，整份输入原样显示。MCP 工具的字段是什么意思由它的服务器定，随完整输入一起显示。这些调用都可以单次批准，不能靠规则或切换模式批准。显示的命令和输入里的不一样时，只能拒绝。

Claude Code 会随请求建议权限规则。这些规则可以只对本会话批准；Claude Code 自己会存盘的，也可以对项目批准，存在项目的本地设置里。不带内容的规则等于放行这个工具的所有调用，工具名写在 `wholeTools` 里。只在 Claude Code 自己的终端界面里有用的命令，由 OpenAtelier 执行，或不列出。

账号取自守护进程诊断信息里的 Auth 行，内容到守护进程附加的那几行为止。只有唯一一个 Auth 行、整个值是带布尔 `loggedIn` 的 JSON 才算数；没登录时命令退出码是 1，守护进程会在后面补一行失败信息，这一行不算在内。其他输出按未知处理。密钥可能来自检查看不到的地方时，也不说没登录：用户让会话带着启动的变量或设置，或者项目的设置文件（`mayHaveKey`）。读不了的文件也算可能有。

由程序驱动时，Claude Code 跳过自己的目录信任确认，目录里的 hooks、MCP 服务器和插件，以及设置里写明的命令（如 `apiKeyHelper`），一启动就运行。Paseo 就是这样，OpenAtelier 也一样。

Claude Code 从插件目录整包加载 agent 插件，附加目录用 `--add-dir` 交给它。会话可以用用户或项目里的某个 agent 开（`--agent`），找法跟 Claude Code 一样：往上找到仓库根为止，同名的以近的为准。agent 文件里可以写批准方式（`fileModeId`）。用它开会话时不生效：Claude Code 只认守护进程在命令行上给的（2.1.353 上每种方式都实测过）。会话把活交给它、让它当子 agent 时就不一样了，而用户和项目的每个 agent 都可能被 Claude Code 这样用。2.1.353 上，在“问”的会话里实测：`acceptEdits` 改文件不问，其他命令仍问；`auto` 什么都不问，由判定器决定；`dontAsk` 把该问的直接拒绝；`plan` 和 `bypassPermissions` 样样都问。Claude Code 的官方文档说 `bypassPermissions` 会生效，所以它和前两种一样打上标记（`mayActUnasked`），不认识的方式也打，可选项里和目录放宽权限的内容里都有。备用模型用 `--fallback-model` 交给它。

由程序驱动时，Claude Code 读不了的设置文件会被悄悄跳过。模块自己检查用户和项目的设置文件，把不是 JSON 或某部分形状不对的逐个列出。

问题按完整题目文本作键，Claude Code 就是这样读答案的。一道题的多个答案合成一段文字。

别的端点可能不认识 Anthropic 的模型名。用 Claude Code 2.1.354 打按脚本回复的端点实测：对话、自带的子 agent、压缩、网页摘要都用会话的模型；但模型给子 agent 指定系列名时，发出去的是 `claude-haiku-5-5` 这类名字。`aliases` 用来换掉这些名字。

供应商有自己的命令时，运行时的插件丢掉守护进程找到的命令，用守护进程给的参数启动供应商的命令，所以权限模式、这次启动的设置、要接着的会话都不变。模块还给它用户名（`USER`）：守护进程没有这个变量，而少了它，启动器可能找不到自己在钥匙串里的条目。这条命令只在发消息、或者用户点了检查时才启动，不为提前查什么而启动：它可能是带着用户账号上网的启动器。所以命令和目录都在的供应商，清单就当它能用，界面不说它有问题。用户点检查时跑的是 `checkCommand`：带着会话会拿到的变量，问版本和 `auth status`。报错、答非所问、到时间没回答的算 `command-failed`，命令自己说没登录的算 `signed-out`，自报的配置目录和部署里写的不同的算 `directory-mismatch`，日志里不写这两个路径。每次问（`bounded-command.ts`）最多等 30 秒，没人等了也结束，结束时停掉为它单独起的进程组，因为启动器可能把 Claude Code 留作子进程、又不转发信号。每次启动前，除了命令，也核对这个目录还在。用户的 agent 和设置都从这个供应商的目录读。它自己有哪些命令，等它干活时才读；之前只列 OpenAtelier 自己做的和它的插件带的。用这条命令在终端里建的会话，也从它的目录列出来，只取编号、标题、目录和时间（`kept-sessions.ts`，对话内容不解析、不带出），接手后继续用这个供应商。对话只能在共用同一个目录的供应商之间换；换到别的供应商，只能新开对话、把前文当文字带过去。

`@openatelier/agent-claude/reclaude` 用同一份描述（`ClaudeIdentity`）把 reclaude 登记成单独的 agent，它是启动 Claude Code 的命令。它的 `suppliers` 是一个个组织，各有组织编码 `organization` 和文件夹 `directory`；所有组织用同一条命令，取 `place.command`，没写就按名字找。除此之外它没有自己的账号（`hasOwnAccount`）；运行时把它当作从 `claude` 派生的提供方，两边不会认错对方的会话。用到组织的地方一律按 `reclaude --org <编码> cli …` 启动，写法只在 `organizationLine` 一处；不带编码，reclaude 会用它的默认组织，所以从不这样启动。组织放在哪个文件夹由 reclaude 自己定：`organizations` 去问它（`status --check --json`，只查不改），问到了就用问到的，不用写着的 `directory`。它没有这个组织、这台电脑的授权被收回、版本太旧不认 `--org`，都用 `problem` 和 `obstacle` 说清；没问到答案不算有问题。只在用户填编码、点检查，以及发消息前还不知道组织放在哪里时才问 reclaude。看装没装、列型号、保存组织都不启动它；型号用配置里写的。

对话的模型调用从它的会话文件和 `<会话>/subagents` 里子 agent 的文件读（`src/calls.ts`，用 2.1.354 核过）。Claude Code 把一次调用写成好几行，`message.id` 和用量都一样，所以一次调用就按这个编号认，回到前面以后接着写的那份副本里也一样。只取数字、时间、编号和模型名，说过的话直接跳过，不解码。

<a id="model-experience"></a>
## 模型体验

无。模块只向适配层描述 Claude Code。

<a id="kv-cache-effect"></a>
#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 账号状态取自 Paseo 诊断信息末尾 `claude auth status` 输出的 JSON 字段 `loggedIn`，其他输出一律按未知处理。“没登录”用真实命令（2.1.354）在单独的配置目录里核过；“已登录”只用合成输出核过。
- `claude auth status`（2.1.354）看不全密钥。令牌或密钥写在项目设置的 `env` 里时，在那个项目里问也报没登录；项目的 `apiKeyHelper` 换个目录问就报没登录，守护进程正是在别处问的。那里的会话其实能用，所以模块自己去看这些设置，里面写了密钥就不说没登录。写在用户自己设置里的密钥看得到。
- 守护进程拿不到 Host 环境变量里的密钥，所以只在 shell 里设的密钥既不算登录，也到不了会话。
- 中转拒绝密钥时，Claude Code 自己说的是 `Not logged in · Please run /login`。对话里改说密钥不对或已过期，原文收在下面。
- 一条命令允许过“以后都允许”以后，Claude Code 在后台或沙箱外运行同一条命令时也不再询问：它的规则只记命令（2.1.354 实测）。
- 目录会运行什么的清单，不包括插件里 hooks 和 MCP 服务器以外会启动的东西（如语言服务器），也不包括写在技能里的 hooks。
- 供应商有自己的命令时，守护进程仍会去找 `claude` 命令，并按那一份的版本决定能不能给 MCP 服务器。`PATH` 里没有它，哪个供应商都用不了。
- 能用来开会话的 agent 里，不列 Claude Code 自带的和插件带的。选中的 agent 文件没了时，Claude Code 起不来，并会说明原因。

<a id="dev-note"></a>
### 开发备注

`../chat-agent-sessions/tests/real-claude-errors.e2e.ts` 在整个窗口里用真实的 `claude` 命令打 127.0.0.1 上按脚本回复的 Messages 端点（`tests/support/fake-anthropic.ts`），其他地址一律连不上，让它逐个失败：密钥被拒、限流、服务器出错、不回答、连接断开、没有登录。`../chat-agent-sessions/tests/real-claude-relogin.e2e.ts` 补上缺的密钥、换掉错的密钥，再在同一个对话里接着发。两份都不花钱，只有设了 `OA_REAL_CLAUDE=1` 才运行。

`tests/real-glm.host.spec.ts` 经 Anthropic 兼容中转用真实的 `claude` 命令跑完整流程。只有设了 `OA_REAL_CLAUDE_GLM=1`、且本机 Paseo 配置里有那条中转条目时才运行；只读这一条，放进用完即删的私有守护进程目录，证据里的凭据一律写成 `<redacted>`。默认运行不包括它。`tests/relay.host.spec.ts` 在同样条件下，用真实 Host 和随包部署清单走这条中转；别的测试用 `tests/support/glm-relay.ts` 接它。脱敏按原样替换该条目环境里的每个值和其中每个网址的主机部分；少于 8 个字符的值、网址带端口时单独出现的主机名、大小写不同的主机名都不会被替换，那条中转条目里没有这几种。

验收发布时，在发布那次提交上手动跑一次：

1. 检出这次提交，用钉住的 Node，运行 `pnpm install --frozen-lockfile`。
2. 把 `claude` 命令放进 `PATH`，中转条目放在 `~/.paseo/config.json` 的 `agents.providers["glm-opencodebay"]` 下。用例不读这个文件里的其他内容。
3. 清掉 shell 里所有 `PASEO_*`、`DSH_*` 和 `OA_*` 变量。
4. 运行 `OA_REAL_CLAUDE_GLM=1 pnpm exec vitest run packages/oa/agent-claude/tests/real-glm.host.spec.ts --maxWorkers=1`，约三分钟。
5. 核对两条用例都通过；临时目录里的 `oa-real-glm-evidence-*` 有步骤、帧和守护进程日志，凭据一律写成 `<redacted>`；没有留下别的 `oa-real-glm-*` 目录。
