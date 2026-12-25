---
description: "OpenAtelier 设置里的“模型与 CLI”各页。"
kind: "package-reference"
---

# @openatelier/settings-models

[English](README.md) | 中文

## 概述

这个私有插件填设置里“模型与 CLI”的各页，保管 DeepSeek、Claude、Codex、reclaude 每个 CLI 的模型提供方。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

跟配置编辑器、凭据库、模型适配器和它要管提供方的那几个 agent 一起加载，自己没有配置。页面有 `models`、`models.add`、`models.<CLI>`、`models.<CLI>.<提供方>`、`models.<CLI>.new`、`models.<CLI>.place`；某个 CLI 的页叫什么，用 [`@openatelier/settings`](../settings/README.zh.md) 的 `cliSettingsPage(cliId)` 得到。

| 内容 | 存在哪 |
|---|---|
| Claude 和 Codex 的提供方 | [`agent-claude`](../agent-claude/README.zh.md)、[`agent-codex`](../agent-codex/README.zh.md) 的 `suppliers`、`official`、`defaultSupplier` |
| reclaude 的组织 | `agent-claude/reclaude` 的 `suppliers`、`defaultSupplier` |
| DeepSeek 自己那家 | `dsh-llm-deepseek-api-key` |
| DeepSeek 下的其他提供方 | `dsh-llm-pi-ai` 的 `providers` |
| DeepSeek 的次序、备注、哪些列出来、默认哪家 | [`agent-directory-builtin`](../agent-directory-builtin/README.zh.md) |
| CLI 在哪、它的代理和环境变量 | `agent-claude`、`agent-codex`、`agent-claude/reclaude` 的 `place` |
| 哪些 CLI 停用了、移除了，移除的提供方叫什么 | [`agent-directory`](../agent-directory/README.zh.md) 的 `standings`、`formerSuppliers` |
| 密钥，以及名字像密钥的环境变量 | 凭据库；配置里只写它们的名字 |

全部写进用户自己那层配置，下一个对话就生效，不用重启。

`./client/looks` 有 CLI 和提供方的图标、颜色和名字，给别的页面用：`CliTile`、`ProviderTile`（`size` 可以是 48、42、40、38、34、28、26、20 像素）、`cliColor`、`colorStyle`、`providerNameIn(ctx.locale, provider)`。

`ctx.cliSetup`（`./client/setup`）让别处也能把一个 CLI 弄好：`add` 把移除的加回来，`turnOn` 重新启用，`showProvider`、`showCli`、`showAdd` 打开要用户自己填的那一页。

`oaModels.follow` 推的每份说明里，`standing` 没有就是正常，`off` 是停用，`removed` 是移除。移除的 CLI 还在列表里，它的提供方已经没有了。

<a id="understand-the-implementation"></a>
## 理解实现

后台这半提供远程接口 `oaModels`。`CliRegistry` 读出每个 CLI 的一份说明，别处改了（比如手改文件）也跟着更新。每类 CLI 在 `CliProviders` 后面有一个适配：Paseo 守护进程的 agent 用 `PaseoCliProviders`，内置的用 `DeepSeekProviders`。改动一个接一个做。提供方里适配不认得的内容原样留着。

移除一个 CLI 时，先停下它正在跑的对话，再把这里写过的东西和存着的密钥删掉，最后标成 `removed`；`Standings` 事先数好会影响多少对话和定时任务。没有删任何对话，电脑上的 CLI 也不动。提供方叫什么记在同一处的 `formerSuppliers`，用着它们的旧对话还说得出名字。`cli-catalog.ts` 列着 Paseo 能跑、这里还不能跑的 CLI。

密钥不会到浏览器，页面只拿到头尾几位来显示。新密钥先用自己的名字存好，配置再写上这个名字；没有配置再用到它时就删掉。启动 CLI 的命令在后台检查：命令和它的配置文件夹都要存在，两个提供方不能用同一个文件夹。`checkLaunch` 照正在填的样子启动一次，问版本和登录，不发消息。

reclaude 是启动 Claude Code 的命令，它的提供方是一个个组织：组织编码，加上放登录、设置和对话记录的文件夹。文件夹由 reclaude 定：填了编码，页面就去问它（`findOrganization`）并填好，保存时也以它说的为准；它没说的，才用用户自己填的。所有组织用同一条命令，自动找，或在 `place` 里写明。出厂不带任何组织。

`endpoint.ts` 在保存之前看一个接口。测地址只发一次不带密钥的请求，8 秒内有任何回答都算通。获取模型时密钥只发给那个地址，不跟着跳转走。两样都由后台发出，照它的代理设置。`presets.ts` 列着很多人用的接口，挑了以后就是一份普通的提供方。

`more.ts` 在设置文件里、字段以外的内容中找密钥：有就拒绝保存；手写进配置的，给页面看时遮住。浏览器这半的 `config-file.ts` 由表单写出提供方的设置文件，再读回表单；`file-text.ts` 说出哪一行写错了。CLI 不认得的、或由对话的权限模式决定的设置照样留着，在编辑器下面点名。

`rules.ts` 放两边要判断得一样的东西：每个 CLI 有哪些强度、命令怎么拆开、哪些地址能用。浏览器这半的各页共用一个 `ModelsModel`：第一次保存时说出表单哪里不对，改过的表单离开前先问；开关、次序、移除先变，后台没收下就变回去。

<a id="model-experience"></a>
## 模型体验

无，本包只改对话能用哪些连接和模型开始。

#### KV Cache 影响

提示词内容和缓存键不变。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- DeepSeek 下的提供方，“先用哪档强度”是整家一个，因为它的适配器按通路只存一个。
- Codex 不认得的模型，上下文窗口最多只按 272000 算，写多大都一样。
- 预设照另一个软件（cc-switch）的清单，没有对着各家接口试过。
- Claude 下面按命令启动的提供方，哪怕启动的也是按组织用的命令，都留在原处，不会挪到 reclaude。
- 只有这个软件带来的 CLI 能停用、移除、添加。

<a id="dev-note"></a>
### 开发备注

远程接口的方法不能跟命名空间服务自带的成员同名，比如 `remove`，否则浏览器这半装不上。
