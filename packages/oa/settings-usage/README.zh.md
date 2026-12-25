---
description: "OpenAtelier 设置里“用量统计”页背后的那本账。"
kind: "package-reference"
---

# @openatelier/settings-usage

[English](README.md) | 中文

## 概述

这个私有后台插件给 OpenAtelier 里每个对话的模型调用记账，不管是哪个 CLI 调的：什么时候、用哪家提供方的哪个模型、多少 token、花了多少钱。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

跟 agent 目录和设置里的模型提供方一起加载。账本是 `OA_DATA_ROOT` 里的 `oa/usage.sqlite`，只有数字、时间和编号：没有对话里的一个字，没有标题，也没有文件夹。

| 字段 | 含义 |
|---|---|
| `prices` | 用户用某家提供方的某个模型实际付多少，每百万 token 的美元价，代替官方价。 |
| `settleMs` | 一轮结束后隔多少毫秒去读它的调用，默认 500。 |
| `liveMs` | 一轮还在跑时，隔多少毫秒读一次，默认 20000。 |
| `retryMs` | 读不到的对话隔多少毫秒再试，默认 300000。 |

<a id="understand-the-implementation"></a>
## 理解实现

`Recorder` 跟着 agent 目录里的对话，用 `usage.calls` 读它们的调用，从上次读到的标记接着读。各个 agent 自己的包认得自己的记录：Claude Code 的会话文件、Codex 的 rollout 文件、DeepSeek agent 的事件日志。第一次会把现有的对话全读一遍，从新到旧。

`Ledger` 每次调用记一行，编号不管读多少遍都一样。调用和标记在同一次提交里写入，中途退出既不会丢也不会重。已经有的一行保留它的对话、提供方和价，只换数字。每一刻钟的合计跟明细放在一起，内存里也有一份。

有地址的提供方按主机名认，几个 CLI 用同一个地址算一家。登录的账号、启动 CLI 的命令各算一家。

一次调用的价在写入时定下：先用用户自己填的，没有就用做这个模型的公司的官方价，来自 `@earendil-works/pi-ai` 的目录。中转站没有官方价。DeepSeek 在北京的高峰时段以外减半，`holidays.ts` 用来认假日。没有价的调用，一知道价就补上；已经有价的不改。

写法不认得的、没有权限读的记录，会在那个对话上记一个缺口。以后每次都从那里重新读，直到读懂。

<a id="model-experience"></a>
## 模型体验

无，本包只在调用之后读它用了多少。

#### KV Cache 影响

提示词内容和缓存键不变。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 第一次读之前就换过提供方的对话，调用全算在它当时所在的那家。
- 给 DeepSeek 对话起标题的那次调用，日志里没有用量，没算。
- Claude 一小时缓存的价、快速模式的加价没有分开算，这些调用会估低。
- 周末一律按 DeepSeek 的空闲时段算，调休上班的周末也是。
- Codex 压缩过的 rollout 文件不读。

<a id="dev-note"></a>
### 开发备注

中国的法定假日每年十一月公布，要加进 `holidays.ts`。
