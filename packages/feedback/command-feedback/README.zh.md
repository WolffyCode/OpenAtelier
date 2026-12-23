---
description: "会话反馈：`feedback/record` 事件、`sessionFeedback` Host Remote，以及固定的分类表；供维护者选择、组合或排查反馈采集。"
kind: "package-reference"
---

# @deepseek-ai/dsh-command-feedback

[English](README.md) | 中文

## 概述

`dsh-command-feedback` 记录人对会话的看法。host 集成把分类和可选描述交给 `sessionFeedback` Host Remote 或 `recordFeedback`。记录是即时的，绝不会启动模型工作：模型既看不到这条评价，也不会被打断。本包同时拥有两类反馈共用的固定分类表。随附的界面都不收集反馈，随附的组合也都不挂载本插件；Python SDK 运行时带着它，供自行加入它的组合使用。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

挂载 Session 存储与本插件，然后通过 `ctx.sessionFeedback.record` 记录评价，或对 live Session 调用 `recordFeedback`。Remote 从 Session 存储中解析 live Session：

```yaml
- id: session
  name: '@deepseek-ai/dsh-session-store'
- id: command-feedback
  name: '@deepseek-ai/dsh-command-feedback'
```

前后空白会被去除，但除此之外，评价会按原样保留：不进行截断、大小写折叠或命令解析。每次调用都会记录自己的条目；不会发生合并或替换。

<a id="categories"></a>
### 分类

| 分类 id | 含义 |
|---|---|
| `task-result` | 任务结果 |
| `instruction-following` | 指令理解与遵循 |
| `product-interaction` | 产品功能与交互 |
| `service-stability` | 稳定性和速度 |
| `resource-cost` | 资源使用与费用 |
| `security-privacy-permission` | 安全隐私与权限 |
| `other` | 其他 |

这些 id 是日志中的持久词汇，与逐消息反馈共用；各界面自行拥有本地化标签。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

### 设计理念

评价是会话日志中一个仅追加的事实，由事件而非产生它的触发方式拥有：反馈可能来自任何集成，因此事实绝不能依赖其中某一个。评价文本在日志中只存在于一个地方，且该事件绝不会呈现给模型。

### 评价如何被记录

生产方去除文本空白，把空白文本记为缺省，并向会话日志写入一个事件，即使条目既无文本也无分类。`sessionFeedback.record` Remote 按 id 找到 live Session 后调用该生产方，没有 live 持有者时回答 `session-not-found`。两条路径都不启动模型工作。写入是即时但未 flush 的：返回结果表示条目已到达日志，而不是已落盘。精确的生产方约定见 [`src/index.ts`](src/index.ts)；事件载荷、分类表与 Remote 词汇见 [`src/types.ts`](src/types.ts)。

早先版本记录的会话里可能有 `feedback/record` 事件和 `/feedback` 命令行。事件类型仍在这里声明，这些会话才照样能打开。

### 源码索引

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：`recordFeedback` 生产方与 `sessionFeedback` Remote 服务 |
| [`src/types.ts`](src/types.ts) | `feedback/record` 事件声明、分类表，以及 Remote 请求与结果类型 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。它们涵盖这条采集路径所依赖的持久化事实。

- [会话持久化子系统](../../../docs/subsystems/persistence.zh.md)——追加事件如何持久化、flush 屏障的含义。
- [反馈包索引](../README.zh.md)——展示仅写入日志的采集与逐消息反馈在包中的并列位置。

-----

<a id="model-experience"></a>
## 模型体验

### 会话反馈

#### 模型看到什么

无。`feedback/record` 事件仅写入日志且不携带 `surfaceOp`，因此它绝不会进入有序 surface、`deriveMessages()` 或系统提示词。在某个轮次中记录反馈不会改变该轮次剩余的请求。

#### Token 影响

无直接 token 影响。记录的条目不会在记录所在轮次或此后任何轮次增加模型 token。

#### KV Cache 影响

与模型请求路径无关。记录只追加到会话日志，不触碰已经可复用的请求前缀。本包贡献的任何内容都不会使缓存复用失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制说明会话反馈何时不合适，或何时行为与用户预期不同。它们是当前包约束，不是任务积压。

- **没有反馈检索或管理 surface**——本包不为 `feedback/record` 提供检索、聚合或面向模型的工具。
- **只有分类与文本**——一条条目至多携带一个分类和一个自由文本字符串，没有严重程度或关联事件链接。
- **Remote 只服务 live Session**——没有 live 持有者的 Session，`sessionFeedback.record` 回答 `session-not-found`。
- **不支持修改或撤回**——会话日志是仅追加的，本包也不新增 tombstone，因此错误的条目会一直保留在记录中，只能由后续条目取代。
- **没有显式持久化屏障**——返回结果紧随追加而非 flush，因此紧临崩溃前记录的条目可能与其他未 flush 的尾部一同丢失。需要该保证的消费方可自行等待 `ctx.sessions.flush(session)`。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

本开发备注是维护者的工作上下文，明确不具权威性。已交付的行为、限制与理由以上文与包代码为准。

- 检索 surface 仍是第一条限制背后的开放方向；当前约定没有为它预留任何格式。

</details>
