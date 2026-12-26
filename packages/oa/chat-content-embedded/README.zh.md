---
description: "OpenAtelier 对话组件里嵌入的 DSH 对话正文。"
kind: "package-reference"
---

# @openatelier/chat-content-embedded

[English](README.md) | 中文

## 概述

这个浏览器插件在对话卡中显示本机 DSH 会话。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

id 只用 `toOaSessionId`、`toDshSessionId` 转换，不把一种品牌断言成另一种。用它们的项目引用 `tsconfig.ids.json`，不引浏览器项目。

<a id="understand-the-implementation"></a>
## 理解实现

挂载的正文持有会话的对话数据。对话卡登记 `conversation.composer.bar.view` 画面，启用 `composerOwnsWorkspace`，在草稿位置条选择工作区。选择其他目录时，以 `addOnly` 打开 `workspace.picker`。两条路径都经卡片选择器调用 `ctx.chatComponent.switchWorkspace` 转移草稿。正文一挂上，输入框就响应画布发出的焦点请求，给的是这张卡的输入框；一个会话开在几张卡里时，每张卡一个输入框、共用一份草稿。页签换成另一个会话时，输入框是新的一个：键盘原本在这张卡的输入框里，就由它接过去；键盘在别的框、别的卡里，它不抢。正在用输入法拼字时，先等这个字拼完，再搬草稿（连同光标或选区）、换页签。换目录从用户给出目录那一刻算起（系统自带的选目录窗口也一样），那时工作区还没登记。从这时到换完，这个对话是锁着的（`directory-change.ts`）：回车、按钮、命令都发不出去，工具栏不能用，输入框下面写明原因，字照常能打。还有设置、命令或消息没弄完时也不能开始换，这时选目录的按钮是灰的。新会话先设成跟原来的一样：CLI、模型提供方、模型、强度、模式、先做计划和 agent 自己的开关，还有内置那家存在会话自己身上的那几样；都在新会话上读回来核过，页签才换过去。有一样没带成，就不换目录，并在提示里写明是哪一样（`carried-settings.ts`）。途中又给了另一个目录，直接拒绝。超过 20 秒还没换完就放弃：对话在原来的目录解锁，字和设置都不变，晚到的回答什么都不改。换完以后不会自动发送，由用户自己按发送。正文卸下时，等移走它的那次渲染结束才放开会话，所以挪到另一张卡的页签拿到的还是那个活着的会话。会话还在建时打的字经 `adoptDraft` 变成它的草稿。

作为内容提供方，它也为**添加到对话…**收引用：`attach` 把引用加进这个窗口持有的会话的草稿、排在已有内容后面，`canAttach` 说这个草稿这会儿收不收（正在发送时不收，这个窗口没持有的会话也不收）。

模型菜单并排列出 CLI、模型提供方、模型和强度。选定强度或选中没有强度的模型后自动关闭。“更多设置”中的“显示官方”默认关闭，浏览器把偏好记在 `oa.composer.showOfficial`。正在使用的账号始终显示，其他提供方都不可用时也显示官方。浏览时不切换账号，选定模型或强度才提交。

输入框上面的托盘有一行，写明下一条起由谁接手，或者为什么没换成、能怎么办（`composer/Handover.tsx`）；菜单开着时改由菜单底部说。卡宽 340 以下时，强度横着一排，放在另外三栏下面。

加号菜单里可以打开计划模式，点批准方式旁的“计划”即可关闭。对话开始后，点小圆圈查看上下文用量和已有统计，文件夹名只读。

注册表说不能聊的对话（[`chat-composer-model`](../chat-composer-model/README.zh.md) 的 `holds`），由 `held/` 经 DSH 的 `conversation.composer` 链接管输入框，排在子 agent 对话条和归档条之后。旧对话换成一条：缺什么、点哪里能弄好；有别家能接着聊时，还能打开选择器停在提供方那一栏。新对话换成一个 CLI 一张卡，写它自己差的那一步。输入框一直挂着，打了一半的字还在。旧对话同时锁住发送，别处也发不进去，失败那一行不再出按钮。弄好以后，键盘回到动手那张卡的输入框。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 本插件只处理本机会话。远程主机需要其他正文提供者。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
