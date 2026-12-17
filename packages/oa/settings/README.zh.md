---
description: "浮在 OpenAtelier 画布上的设置面板。"
kind: "package-reference"
---

# @openatelier/settings

[English](README.md) | 中文

## 概述

这个私有浏览器插件在画布上方的对话框里显示各插件登记的设置分区。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

本包提供浏览器服务 `ctx.settingsPanel`。注入 `settingsPanel` 后调用 `open('models')` 可直接配置模型。栏上的齿轮和 `settings.open` 命令打开本窗口上次查看的分区，首次打开「常规」。服务、命令和齿轮都需要 `settings/describe` 权限。

<a id="understand-the-implementation"></a>
## 理解实现

对话框按 `settings.section` 登记的顺序值排列分区，通过 `settings.section.view` 展示选中的编辑器。各插件自行绘制编辑器并保存修改。关闭命令优先收起设置对话框。

会话列表就绪后，如果命令没有目标或目标是空白会话，外壳按顺序展示 `settings.onboarding` 中的引导步骤。各步骤自行决定何时显示和完成。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 分区选择只保留到权限撤销或插件卸载。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
