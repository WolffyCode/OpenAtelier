---
description: "OpenAtelier 画布的搜索面板：每个提供方一个页签，只搜当前画布。"
kind: "package-reference"
---

# @openatelier/search

[English](README.md) | 中文

## 概述

这个私有浏览器插件提供 `ctx.search`：⇧⌘F 和浮岛上的搜索按钮在窗口顶部正中打开一个面板，每个提供方一个页签。匹配、排序和标出命中的字都由宿主做；提供方只给出它的页签在当前画布上有哪些东西。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

注入 `search`，用 `./client/contract` 的 `SearchProvider` 调 `ctx.search.register(provider)`。`candidates(scope)` 给出这个页签在画布 `scope.canvasId` 上的全部东西，最近用过的在前，每一项带宿主拿来匹配的 `keys`；`recent(scope)` 列出还没打字时显示的；`row(item)` 给出图标、右边的小标和缩进的子行；`openTargets(item)` 说它已经开在哪些页签里；`open(item, how)` 把它开进其中一个或新卡片，或者返回面板接着要问的 `SearchStep`；`describeOpen` 写出按 ↩ 会做什么；`emptyHint(scope)` 是这个页签在那张画布上什么都没有时显示的那句话。带 `fromPlugin` 的页签名旁有个小「插件」。`ctx.search.registerFind(componentId, find)` 在那个组件是焦点页签时接住 ⌘F；没有登记的，⌘F 什么都不做。

<a id="understand-the-implementation"></a>
## 理解实现

`SearchModel` 记着显示哪个页签、每个页签搜过的字和选中的行；上次用的页签和每个页签的字存在 `localStorage` 的 `openatelier.search.*` 下。打的字经 `@deepseek-ai/dsh-util-text-search` 匹配；中文还能按每个字所有拼音读音的首字母匹配（`pinyin-pro`），所以 `cmm` 能找到「重命名」。结果先按匹配程度排，一样的按提供方给的顺序；命中的字标出来。Tab 和 ⇧Tab 换页签，到头绕回，字留着；Esc 先从第二步退回，没有就收起；点面板外面也收起。面板画在外壳的浮层插槽里。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 对话、卡片、命令三个页签和「已经开着」选择器在后面几合做；选择器做好之前，已经开着的东西直接去它开着的第一个地方。
- 搜文件内容的页签以后会加自己的查询；现在提供方只给候选。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
