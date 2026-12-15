---
description: "OpenAtelier 的主机列表和主机身份。"
kind: "package-reference"
---

# @openatelier/hosts

[English](README.md) | 中文

## 概述

这个私有插件以后发布窗口能连的主机。`./types` 放 Host 和浏览器两边共用的主机 id 类型，`./client/contract` 声明 `ctx.hosts`。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

Host 代码从 `@openatelier/hosts/types` 引 `HostId`，浏览器代码从 `./client/contract` 引。注入 `hosts` 后读 `ctx.hosts.local` 和 `ctx.hosts.list`。

<a id="understand-the-implementation"></a>
## 理解实现

两半现在都是空骨架。以后 Host 半边发放本机 id，浏览器半边拿到这个 id 以后才提供服务。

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
