---
description: "Web GUI 的 goal 界面：一个服务，把会话的目标、激活状态和暂停、恢复、清除交给要画它的界面；另有 /goal 命令气泡；供 goal 体验的维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-goal

[English](README.md) | 中文

## 概述

Web GUI 的 goal 界面提供 `ctx.uiGoal`：把每个会话的持久目标、进程本地的激活状态，以及暂停、恢复、清除，交给要画它的界面；本包自己不画目标。它把持久的 `/goal` 运行显示为 `Command input` 气泡，让用户或模型发出的命令在重新加载后仍然可见。目标的创建和编辑仍归 `/goal` 命令。除 `minimal` 外，随附的 Web preset 都会向 agent 提供 `/goal`。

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

与 `ui-conversation` 及 goal 领域包一起挂载本插件，对客户端持有的会话读 `ctx.uiGoal.controlsOf(sessionId)`。`goal` 是持久投影，加载中为 `undefined`，没有目标为 `null`。`activation` 说明这个 Host 进程会不会自己接着做，按目标的确切版本对应；只有被订阅时才去读 Host。`pause`、`resume`、`clear` 以 Remote 的结果结束。

### 指令输入气泡

每条持久的 `/goal` 运行都投影为一个右对齐的用户样式气泡，标签为 `Command input`（或 `指令输入`），渲染在通用命令结果行之前；开头的 `/goal` token 经共享的 `conversation.user.text` Factory 与 Goal 自有的 `command` renderer，使用 `facts.commands` 中的实际执行 token 范围， 以等宽代码字体渲染为指令引用 chip，目标文本保持正文字体。它不含时间戳、复制或分支操作，重新加载时会依据运行记录重建。

### 失败

被拒绝的变更以 Remote 错误结束，由调用方显示。没有当前目标时，变更以 `no-current-goal` 结束，什么都不发送。对客户端没有持有的会话，`controlsOf` 会抛错。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

持久目标就是 `goal` 投影（由历史尾页播种、`session/projection` 帧更新）。激活源只在被观察时启动；启动后会读取 `ctx.remote.goals.get`、订阅 `goal/activation-changed`，并在 running 状态或连接重置时刷新。实时事件 epoch 会让在途读取失效，因此较旧的 HTTP 响应不能覆盖较新的 activation 变化；running 刷新会保留最后一次已知 activation，直到读取完成。每个变更在调用时从会话当前投影值读取 CAS ref，RPC 的比较并交换就是陈旧性护栏。指令输入投影是独立的 Conversation Definition，在通用命令结果 Node 之前构建 `command-input` Chat Node；它绝不创建 `user/message` 或模型轮次。

激活状态读取持有临时的 `goalActivation` 客户端引用，仅在该会话首次历史打开成功后发送 `goals.get`。binding 已失效或打开失败时不发送 RPC。读取被拒绝时记录错误，不改变投影中的目标或最后一次已知激活状态；读取结束时释放临时引用。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当 goal 界面不够用时阅读以下页面。它们从浏览器这一半进入 goal 领域与它所属的对话。

- [dsh-goal](../../goal/goal/README.zh.md)——本界面读取并变更的 goal 领域、投影与 `/goal` 命令。
- [ui-conversation](../ui-conversation/README.zh.md)——拥有对话与 composer。
- [客户端包映射](../README.zh.md)——相邻的浏览器 UI 包。

-----

<a id="model-experience"></a>
## 模型体验

间接影响：它路由 `goals/pause`、`goals/resume` 与 `goals/clear` 变更；宿主 GoalService 拥有这些变更排队的模型可见 goal 上下文消息。

#### KV Cache 影响

除非已排队的 goal 上下文获准，否则没有影响。获准的上下文会像其他消息一样扩展历史尾部；准入前被丢弃的插入项不会影响缓存。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制界定了当前 goal 界面。它们是当前包约束，不是 goal 领域对比或任务积压。

- **Host 状态与 preset 无关**——把活跃会话切换到 `minimal` 后，Host 拥有的 goal 仍会保留。`/goal` 与 goal 工具会消失，但仍可用它暂停、恢复或清除 goal。
- **无轮次预算控制**——它无法提高 `maxGoalRounds`。恢复已用完全部轮次的 goal（例如因轮次上限而受阻的 goal）会失败；需先请 agent 提高该 goal 的轮次上限。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
