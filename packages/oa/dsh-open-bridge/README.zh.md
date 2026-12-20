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

收到请求时，插件立即确定当前画布和发起会话对应的对话组件。浏览器控制台只记录这两个标识、入口类型和触发方式，不记录地址或正文。地址类请求交给画布，按对话卡的 `sceneOfAddress` 认成哪个场景（代码文件、文档、图片、网页地址或子 agent），作为从这个对话组件发起的打开，按对话页签对这一类的联动规则开到对应的卡；没有组件能显示时由画布提示。要求并排打开的链接（⇧ 点或中键点，DSH 传 `preferNewPane`）带 `alwaysNew` 打开，不管规则都新开一张卡。指针指着的链接以对话页签和链接的场景交给画布的 `pointLink`，画布照它画线；指针离开时传 `undefined`。不属于这几类的 DeepSeek Harness 资源，跟内容、页签两类请求一样给本地化说明。内容和页签两类请求通过共用提示条显示本地化说明。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 画布上还没有能展示这些目标的组件，接手者将所有页签类型标为不可用。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
