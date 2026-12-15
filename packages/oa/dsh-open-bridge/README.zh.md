---
description: "OpenAtelier 对 DSH 右栏打开请求的接手者。"
kind: "package-reference"
---

# @openatelier/dsh-open-bridge

[English](README.md) | 中文

## 概述

这个私有浏览器插件以后接住 DSH 发给右栏的打开请求；画布不画右栏。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

桌面组合加载它，别的包不引它。

<a id="understand-the-implementation"></a>
## 理解实现

插件现在是空骨架，另有一个按请求的来源会话找对话组件的消费者。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 插件现在什么都不登记，行为随画布的工作加进来。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
