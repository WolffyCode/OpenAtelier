---
description: "OpenAtelier 对话里的卡片：把命令输出和约定的代码围栏画成卡片。"
kind: "package-reference"
---

# @openatelier/chat-cards

[English](README.md) | 中文

## 概述

这个浏览器插件把对话里的两种内容画成卡片，并提供 `ctx.chatCards`，让别的插件加新的种类：

- 命令的输出，由软件自己认，agent 不知道；
- agent 按约定写法写的代码围栏。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

契约在 `@openatelier/chat-cards/client/contract`。一种卡片是一条 `ChatCard<Data, Words>`：

| 字段 | 说明 |
|---|---|
| `id` | 唯一，以包名开头 |
| `locale` | 这种卡自己的词条空间，先用 `ctx.locale` 登记；用到公用零件的，把 `src/client/locales.ts` 的 `partWords` 展开进去 |
| `fromCommand.read(run)` | 从一条跑完的命令读出数据；不是这种命令就返回 `undefined` |
| `fromFence.language`、`fromFence.read(text, isWriting)` | 从围栏读出数据，写到一半时也会调用；返回 `text` 就排成普通文字，返回 `undefined` 就显示代码 |
| `keyOf(data)` | 同类卡片的分组键。命令按轮次和键去重，围栏可通过 `isLatest` 判断进度是否过期。 |
| `View` | 画数据的组件，拿到 `data`、`t`（自己词条空间里的字）、`actions`、`isWriting`、`laterMessages`、`run`（读自哪条命令）、`notes`（agent 用 `oa-note` 围栏附的一句话） |

`ctx.chatCards.register(card)` 返回撤回函数。id 或围栏名重复会抛错，内置的种类不会被悄悄顶掉。`actions` 提供发送、导航和读取项目内容的操作。合并与重跑能力由内置视图单独绑定。

数据一律当不可信：用 `src/client/model/fields.ts` 里的读法取字段，缺了、类型不对就当没有。用户后来回了什么，从 `laterMessages` 里推，不另存。

内置的种类各占 `src/client/cards` 下的一个目录，词条也放在里面：

| 种类 | 从哪来 |
|---|---|
| `choose`，几个方案挑一个 | `oa-choose` 围栏，JSON：`question`、`detail`、`options`，每个方案有 `name`、`summary`，可以有 `icon`、`value`、`unit`、`caption`、`rating`（good、fair、bad）、`recommended`、`points`（`kind` 是 good、cost、bad，加一句 `text`） |
| `ask` | `oa-ask` 传 `questions`。每项用 `question` 表示问题，`options` 表示候选，`answer` 填初选值，`multiple` 和 `custom` 控制多选和输入。 |
| `steps` | `oa-steps` 传 `id` 和 `steps`。每项要有 `name` 和 `status`（`done`、`running`、`blocked`、`stopped`、`waiting`）。`callId` 关联运行记录，`taskId` 关联可停止的后台任务。 |
| `flow` | `mermaid` 的流程图。通过 `%% oa` JSON 注释传入节点的说明和文件位置。 |
| `compare` | `oa-compare` 的 `before` 和 `after` 指向项目中的图片。`changes` 的每个标记用 `name` 和百分数 `x`、`y`、`width`、`height` 描述。 |
| `bench` | `hyperfine` 的 JSON 报告或 `oa-bench` 中的 `items`。每项有 `name`、`unit`、`before`、`after`，测量值可以是数字数组。 |
| `tests` | 从测试调用中读取 Jest 和 Vitest 报告、JUnit XML 或控制台汇总。 |
| `checks` | 读取 ESLint、TypeScript 和 SARIF 的诊断，也识别 `oa-review` 的 `findings` 列表。 |
| `stack` | 从带报错的输出中提取帧，复制保留原文。 |
| `merge-request` | 通过命令记录找到请求地址。检查和审阅信息取自托管平台，提交号来自确认时看到的版本。 |

公用零件在 `src/client/view/parts`：外框、头、进度条、左右两栏、逐行展开、按钮、标签、文件位置、带行号的代码。

<a id="understand-the-implementation"></a>
## 理解实现

| 位置 | 做什么 |
|---|---|
| `src/contract.ts` | 公开契约 |
| `src/client/model/registry.ts` | 登记表；每次增减都换一个新的 `CardReader` |
| `src/client/model/turn-commands.ts` | 从对话记录里收集每一轮跑完的命令，超过一百万字符的不读 |
| `src/client/model/command-line.ts` | 把普通的命令行拆成程序和参数；管道、重定向、循环一律不拆 |
| `src/client/view/FenceCard.tsx` | 占 `conversation.chat.markdown.fence` 里约定的围栏名 |
| `src/client/view/TurnCards.tsx` | 占 `conversation.chat.turnTail`，每种每个分组键只画最后一次 |

一张卡画的时候抛错，只有它自己那一块换回代码，或者不显示。

<a id="model-experience"></a>
## 模型体验

卡片不会修改系统提示。用户提交选择或请求修改时，消息走会话发送通道。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 命令跑完、这一轮结束以后才画卡片；没有收到工具输出时不推断测试状态。只有主机能核实原命令、目录和直接运行权限时才可重跑。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
