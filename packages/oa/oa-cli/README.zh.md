---
description: "OpenAtelier 的 oa 命令。"
kind: "package-reference"
---

# @openatelier/oa-cli

[English](README.md) | 中文

## 概述

`oa` 命令的程序，agent 和人在终端里用它操作 OpenAtelier。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

现在还不能运行。程序和后端之间怎么说，声明在 [`backend-contract`](../backend-contract/README.zh.md) 的 `BackendAddress`、`OaCommand`、`OaCommandRoute`。

<a id="understand-the-implementation"></a>
## 理解实现

`oa` 读数据目录里的 `run/backend.json` 找到后端，问它这条命令由谁执行，从不去找别的 Paseo。`@getpaseo/cli` 只在开发时锁定版本，用来核对帮助文字；打包好的软件自己带官方发布包。

<a id="model-experience"></a>
## 模型体验

无。这个包不增加模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- 程序还没有命令。

<a id="dev-note"></a>
### 开发备注

这个包是私有的，不发布。
