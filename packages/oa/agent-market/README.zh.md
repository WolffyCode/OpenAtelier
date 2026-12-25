---
description: "从公共或私有来源列出给 agent 用的 skills、MCP 服务器和插件，并替用户拉取。"
kind: "package-reference"
---

# @openatelier/agent-market

[English](README.md) | 中文

## 概述

这个私有插件让用户找给 agent 用的 skills、MCP 服务器和插件，添加到一台主机上。后台那一半读来源、拉取包；浏览器那一半画设置里的“agent 市场”页。添加了的东西由 [`agent-directory`](../agent-directory/README.zh.md) 保存。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

| 配置 | 意思 |
|---|---|
| `sources` | 新主机一开始带的来源，按先后排：`id`；`name` 是一段文字，或者每种语言一段，其中要有 `en`；`url`；`kinds` |
| `refreshMs` | 打开页面时，多旧的列表还能直接用；也是隔多久查一次新版本 |
| `maxBytes` | 最大拉多大的包 |
| `stallTimeoutMs` | 拉取时多久没有动静就放弃 |

来源是一个 `https` 网址，用户给它选拉哪几类：`skill`、`mcp`、`plugin`。认得四种：

| 种类 | 凭什么认 |
|---|---|
| Claude Code 的插件市场 | 仓库里有 `.claude-plugin/marketplace.json` |
| Codex 的插件市场 | 仓库里有 `.agents/plugins/marketplace.json` |
| 放 skills 的仓库 | 文件夹里有 `SKILL.md` |
| MCP 登记处 | 有公共登记处的 `/v0.1/servers` 接口 |

别的浏览器插件从 `ctx.agentMarket` 拿主机上已有的东西，也能打开其中一样（`@openatelier/agent-market/client/contract`）；`@openatelier/agent-market/client/parts` 画它的图标，并说出哪些 agent 用得上。

拉仓库要主机上有 `git`。私有仓库用那台主机上 `git` 自己的登录去读，这里不存账号。

<a id="understand-the-implementation"></a>
## 理解实现

| 位置 | 做什么 |
|---|---|
| `src/host/source-store.ts`、`catalog.ts` | 用户的来源，以及磁盘上每个来源最后一次的列表 |
| `src/host/source-reader.ts` | 认出来源是哪一种，然后读它 |
| `src/host/repository-listing.ts`、`registry.ts` | 读仓库里的条目、登记处的条目 |
| `src/host/git.ts`、`unpack.ts` | 取某一个提交里需要的文件，写进一个文件夹 |
| `src/host/fetching.ts` | 把一个条目变成 `agent-directory` 能保存的东西 |
| `src/host/market.ts` | 把上面这些合成一份状态，每个窗口都跟着它 |
| `src/client/market-model.ts` | 一个窗口里这一页的状态 |
| `src/client/things.ts`、`reach.ts` | 把条目和已添加的对上，并算出哪些 agent 用得了 |

列出、拉取、解包时，包里的东西一样都不运行。`git` 只把文件内容取到一个裸仓库，钩子关着，也不许用户设置里的网址替换掉要取的那个；文件由本包自己写。路径或链接指到包外的、超过 20,000 个文件的、大于 `maxBytes` 的，在写任何东西之前就拒绝。只取 `https` 网址，跳转到别的协议或跳到主机自己，就停下。来源本身就在这台主机上时可以用 `http`。

用户打开这一页之前，不向任何来源取东西；只有已经添加的，会去查有没有新版本。

添加以后是停用的。新版本先拉到一边，跟在用的比：会运行的、会连接的、放行的都一样，就直接换上；不一样就先让用户看差别。

用不了的条目不列：要靠一条命令才能取到的插件、只有 ChatGPT 账号连接的插件，以及只提供容器镜像或 `mcpb` 文件的服务器。

来源、列表和图标存在 `$OA_DATA_ROOT/oa/market` 下。

<a id="model-experience"></a>
## 模型体验

无。添加的东西保持停用，不会经本包进入任何会话。

#### KV Cache 影响

提示词内容和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 每个 agent 用哪些，不在这里选。“agent 角色”页把它们收成一整套，还没有 agent 收得到。
- 还没有 agent 接单个的 skills，所以页面上写每一家都还没接上。
- 登记处只能按名字找，也不给总数，所以页面不写个数。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。测试用本机提供的仓库和登记处，不连外网。
