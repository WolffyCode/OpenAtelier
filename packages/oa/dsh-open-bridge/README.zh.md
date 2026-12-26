---
description: "OpenAtelier 对 DSH 右栏打开请求的接手者。"
kind: "package-reference"
---

# @openatelier/dsh-open-bridge

[English](README.md) | 中文

## 概述

画布接管窗口时，这个私有浏览器插件接收发给右栏的打开请求。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

插件向 `ctx.sidebarRight` 登记唯一的打开接手者，卸载时恢复右栏自己的导航和可用性判断。

<a id="understand-the-implementation"></a>
## 理解实现

收到请求时，插件立即确定当前画布和发起会话对应的对话组件。浏览器控制台只记录这两个标识、入口类型和触发方式，不记录地址或正文。地址类请求交给画布，按对话卡的 `sceneOfAddress` 认成哪个场景（代码文件、文档、图片、网页地址、计划或子 agent），作为从这个对话组件发起的打开，按对话页签对这一类的联动规则开到对应的卡；没有组件能显示时由画布提示。带网址打开浏览器页签的请求按网页地址处理。

文件地址先由 Host 按发起会话的目录核实，再以绝对路径交给画布；核实出来是文件夹时，改走文件夹场景，而且要先能按那个目录列出它。带行号的文件显示出来以后跳到那一行；文件开在好几张卡里时，等用户选完再跳。跳行用 `ctx.editor`，没装文件组件时只少这一步，其他链接照常。

插件自己登记 `openatelier.plan` 种类，显示一份计划。页签只存地址：已经提交的计划从会话记录里读，正在等批准的从 `ctx.agentSessions.planReviews` 里读，所以切走画布、刷新窗口以后还在；答过的或取不到的写明「这份计划已经处理过」。这份只能看，批准只在对话里。

另一个种类 `openatelier.scheduled-task` 显示一个定时任务的详情，由 DSH 的 `schedule.task` 工厂画。页签只存任务的地址，一个任务只有一个页签，在里面删掉任务就关掉页签。

装了终端组件时，对话里命令行的右键菜单多两项：「在终端里打开」和「再跑一次」。后者只把命令留在提示符后面，由用户按回车；命令有好几行或带看不见的字符时置灰并写明原因。终端没打开时显示终端组件给的原因。要求并排打开的链接（⇧ 点或中键点，DSH 传 `preferNewPane`）带 `alwaysNew` 打开，不管规则都新开一张卡。指针指着的链接以对话页签和链接的场景交给画布的 `pointLink`，画布照它画线；指针离开时传 `undefined`。不属于这几类的 DeepSeek Harness 资源、内容请求和其他页签请求，通过共用提示条显示本地化说明。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 页签请求只接带网址的浏览器，其他页签类型标为不可用。
- 对话的卡关着时读不到正在等批准的计划，计划页签也写「已经处理过」；重新打开对话后正文回来。
- 文件夹链接打开一棵新的树，不在已经开着的树里定位。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
