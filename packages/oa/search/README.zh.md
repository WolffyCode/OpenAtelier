---
description: "OpenAtelier 画布的搜索面板：每个提供方一个页签，只搜当前画布。"
kind: "package-reference"
---

# @openatelier/search

[English](README.md) | 中文

## 概述

这个私有浏览器插件提供 `ctx.search`：⇧⌘F 和栏上的搜索按钮在窗口顶部正中打开一个面板，每个提供方一个页签。匹配、排序和标出命中的字都由宿主做；提供方只给出它的页签在当前画布上有哪些东西。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

注入 `search`，用 `./client/contract` 的 `SearchProvider` 调 `ctx.search.register(provider)`。`candidates(scope)` 给出这个页签在画布 `scope.canvasId` 上的全部东西，最近用过的在前，每一项带宿主拿来匹配的 `keys`；`recent(scope)` 列出还没打字时显示的；`row(item)` 给出图标（图标表里的名字）、种类色竖条、键帽、右边的小标和缩进的子行，子行跟自己一行一样参与匹配、能选中；`openTargets(item)` 说它已经开在哪些页签里；`open(item, how)` 把它开进其中一个或新卡片，或者返回面板接着要问的 `SearchStep`（用 `searchStep(title, provider)` 造），开不了时返回 `'stay'`，面板保持原样；`describeOpen` 给出按 ↩ 会做什么：动作的图标和一句话，画在底栏右边；`emptyHint(scope)` 是这个页签在那张画布上什么都没有时显示的那句话。带 `fromPlugin` 的页签名旁有个小「插件」。`ctx.search.registerFind(componentId, find)` 在那个组件是焦点页签时接住 ⌘F；没有登记的，⌘F 什么都不做。

<a id="understand-the-implementation"></a>
## 理解实现

`SearchModel` 记着显示哪个页签、每个页签搜过的字和选中的行；上次用的页签和每个页签的字存在 `localStorage` 的 `openatelier.search.*` 下。打的字经 `@deepseek-ai/dsh-util-text-search` 匹配；中文还能按每个字所有拼音读音的首字母匹配（它的 `./pinyin`），所以 `cmm` 能找到「重命名」。结果先按匹配程度排，一样的按提供方给的顺序；命中的字标出来。Tab 和 ⇧Tab 换页签，到头绕回，字留着；Esc 先从第二步退回，没有就收起；点面板外面也收起。面板画在外壳的浮层插槽里。

本包自己登记两个页签。卡片页签在「这张画布上 · 最近用过的在前」下面列当前画布上开着的卡，最后成为焦点的在前：每张写种类、卡在视野哪边（`ctx.canvas.sightOf`）、有几个页签，右边写当前、在跑、回了话或等你批准（`ctx.canvas.statusOf`）；有几个页签的卡下面缩进列它的页签，每个写是不是当前页签、没保存或在跑什么（`ctx.canvas.unfinishedOf`）。↩ 对准那张卡或切到那个页签，种类名、图形和色来自 `ctx.canvas.kindOf`。命令页签列 `ctx.shortcuts.catalog` 里除面板自己以外的全部命令，带登记时给的图标（没给的用 `general/command`）和它们的键，用 `ctx.shortcuts.run` 像菜单项那样执行；执行不了时面板不关，用提示条说原因；从面板执行过的命令下次排在前面（`openatelier.search.recent.commands`）。`ctx.search.registerCommandStep(command, step)` 让一条命令先在面板里再问一步、不直接执行：从命令页签选中它就进这一步，面包屑写命令名、去掉表示「还要再问」的「…」，输入框空着按 ⌫ 回上一步；一步可以在列表上面带一行淡字，也可以指定打开时选中哪一行（`startsAt`）。本包用它登记画布的两条（`./client/canvas-steps.ts`）：「切换画布」不打开画布列表自己的切换框，在面板里接着选画布；「换画布模式…」照 `ctx.canvases.modeChoices` 列出四种模式、每种后面写它做什么，上面一行写现在是哪种，当前那种标「✓ 现在」，选中了用 `setMode` 换，问框开在面板的位置。对话页签由 `@openatelier/component-chat` 登记。

在没开过的一行按 ↩，直接在焦点卡右边新建卡片打开。在已经开着的一行按 ↩，先在面板右边弹「已经开着」选择器：列当前画布上开着它的地方，每个写种类图形、卡和页签、卡相对视野在哪（`ctx.canvas.sightOf`）、正在看 / 在屏幕外 / 没保存（`ctx.canvas.unfinishedOf`），最后一行「新建卡片打开」。默认选上次去过的那个；1～n 直接去，↑↓ 换，↩ 去，Esc 回到搜索。页签可以用 `chooserCopy` 给选择器的头部文字。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 卡片页签现在只标「当前」；在跑、回了话、等你批准等卡的状态有了再标。
- 搜文件内容的页签以后会加自己的查询；现在提供方只给候选。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
