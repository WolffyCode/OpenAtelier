---
description: "OpenAtelier agent 协议的标识类型。"
kind: "package-reference"
---

# @openatelier/agent-contracts

[English](README.md) | 中文

## 概述

这个私有包存放 OpenAtelier agent 协议的标识类型。包里只有类型，Host 和浏览器两边的程序都能引用。`./ids` 入口定义 `OaSessionId`。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

用 `import type` 从 `@openatelier/agent-contracts/ids` 引入 `OaSessionId`。别的包都引用这一份，不另外定义。DSH 的 `SessionId` 和 `OaSessionId` 品牌不同，互相直接赋值编译不过；在两者之间转换的代码调用负责这处转换的包里的转换函数。

<a id="understand-the-implementation"></a>
## 理解实现

`OaSessionId` 是 `@deepseek-ai/dsh-brand` 的品牌字符串。本包单独编成一个项目，不带 DOM 类型，也不引用浏览器包。每个工作区包都要有入口模块，所以包根也转出同一个类型；使用方引 `./ids`。

<a id="model-experience"></a>
## 模型体验

无。本包只声明类型。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 现在只有 `./ids`。协议消息类型以后加进本包的其他入口。

<a id="dev-note"></a>
### 开发备注

本包没有运行时代码，所以不是桌面 Host 的依赖，也不打包。
