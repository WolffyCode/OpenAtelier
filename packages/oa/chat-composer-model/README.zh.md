---
description: "OpenAtelier 对话输入框的会话选择和按键提示。"
kind: "package-reference"
---

# @openatelier/chat-composer-model

[English](README.md) | 中文

## 概述

嵌入对话插件管理输入框模型。可选的 agent 来自 `ctx.agentSessions`，顺序由目录决定；自带对话的那个由 DSH 提供服务，其他的都经过目录。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

插件调用一次 `createComposerRegistry(ctx)`，每个会话视图调用 `open(binding, instance)`。通过 `getSnapshot` 读取快照并订阅变化，视图卸载时释放实例。插件卸载时释放整个注册表。`carry(from, to)` 把一个空白对话设成跟另一个一样：agent 的部分走 `ctx.agentSessions.copyDraft`，DSH 自己的部分设在会话上，再读回来核对，返回没带成的那几样。`lockForDirectory(session, reason)` 在空白对话换目录期间让它什么都不能设、不能发；它还有设置、命令或消息没弄完时，返回空、不锁。`reset(session)` 把以前留下的空白对话设回新对话的模型、模式和不做计划，并告诉调用方是不是都设成了。

`@openatelier/chat-composer-model/unassigned-workspace` 的 `isUnassignedWorkspace(workspace)` 回答哪个工作区代表「不放项目」：DSH 首次使用时建的那个，标题没改过的。输入框和对话树都问它。

<a id="understand-the-implementation"></a>
## 理解实现

每个视图独立浏览模型。选定模型或强度后，模型目录更新共享的会话选择；选的是目录里的 agent 时，选择随草稿保存，直到发出第一条消息。已经开始的对话换到认得它的连接，马上生效；换到另一个 CLI，或者换到把对话存在别处的连接，只先记着，由下一条消息带过去（`Snapshot.handover`），模式用同名的那一档，没有就用更谨慎的。有一条消息正等着带它过去时，别的都不能选。输入框把设置成功的选择保存在本机的 `localStorage`，清除 `oa.composer.preferences` 即可重置。新对话优先使用这台主机上次选的 CLI 和连接，连接不可用时再用指定的默认连接或第一个可用连接。每个连接分别记住模型、权限档和支持的开关，每个模型分别记住强度。Claude 选任一权限档都会退出计划模式，重选原来的权限档也一样。Codex 的计划开关独立于权限档。模型、强度或权限档失效时，使用当前默认值，没有默认值就用第一项。Host 查到连接有什么问题，写在它的名字下面，不妨碍选它、用它发送：能不能用，在对话里说。设置里关掉的连接，只有正在用它的对话还列着。选择器能打开所看 CLI 的设置（`manage`）。DSH 的连接列不出模型时，沿用它上次列出的。编辑器负责发送和键盘事件。模型提供按键提示并处理选择器导航。 agent 支持时，已开始的对话可以换模型、强度和模式（`runningCli`）；不能离开这个 agent 时只列出它自己。`/model`、`/effort`、`/mode` 后面的值能对上唯一一行就直接采用，否则打开列表（`commands.ts`）。

`registry.holds` 说出正显示的对话里哪些不能聊、该做哪一步（`hold.ts`）：旧对话的 CLI 或提供方移除了、没填密钥；新对话没有一个 CLI 能用。只是停用的不算。正在跑、对话还没读完、后台断线、CLI 名单还没找齐时都不说；某个 CLI 正在重新检查时，沿用上一次的结论。这里不知道 CLI 登录没有，也不因此拦住谁。上次选的 agent 不可用时，再按目录顺序查找。还在查的就等它，免得不声不响换到别的账号。

<a id="model-experience"></a>
## 模型体验

间接影响。模型和推理强度通过已有的会话选择服务生效。

#### KV Cache 影响

输入框不添加提示词前缀。切换模型可能影响缓存复用。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 没有用量数据时省略相应指标。

<a id="dev-note"></a>
### 开发备注

测试使用虚构的模型清单和会话数据。
