---
description: "给界面插件用的 OpenAtelier 后端服务。"
kind: "package-reference"
---

# @openatelier/backend-client

[English](README.md) | 中文

## 概述

这个私有浏览器插件把后端服务交给界面和装在上面的插件，按电脑区分。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用这个包

类型从 [`backend-contract`](../backend-contract/README.zh.md) 引入。界面插件要调用时用这个包，不直接用 Paseo 的包。

<a id="understand-the-implementation"></a>
## 理解实现

方法由接口表推出来，表里加一行，这里不用写代码。

<a id="model-experience"></a>
## 模型体验

无。这个包不增加模型输入。

#### KV Cache 影响

提示词和缓存键保持不变。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- 插件还不提供任何东西，也没有部署清单装它。

<a id="dev-note"></a>
### 开发备注

这个包是私有的，不发布。
