---
description: "OpenAtelier 画布的窗口外框。"
kind: "package-reference"
---

# @openatelier/shell

[English](README.md) | 中文

## 概述

这个私有浏览器插件占用 `root`，声明舞台，沿窗口四边画四条栏。`./client/contract` 放插槽名、内置栏按钮的 id 和栏所在的边；`./client/command-keys` 造 OpenAtelier 所有命令的默认键（⌘ + 键，网页上再加 ⌥；⇧⌘ + 键，到处一样）。`./client/relative-time` 判一个过去的时刻隔了多久、是不是今天，不带字，会话面板和通知中心各自配字。`./client/place-chooser` 画 `PlaceChooser`：在开着同一样东西的几张卡里选一张的选择器，全软件一份（搜索面板的「已经开着」、通知中心的「去哪一张」）：头部、按画布分组的各个位置、可选的最后一行、底部键位；字全由调用方给，键盘和摆放也归调用方。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

画布登记到 `oa.shell.stage`，画布按钮登记到 `oa.shell.bar.canvas`，固定在顶上一行的最前面。栏按钮按 id 登记到 `oa.shell.bar.button`：内置按钮用 `BAR_BUTTON_IDS`，由外框的默认摆法放置，全在顶上一行；用别的 id 登记的按钮先不上栏，等用户自己放上去。登记时给 `label`：「栏里放什么…」里按这个名字列出它。每个按钮拿到所在栏的 `edge`，`towardCanvas(edge)` 给出它的提示和它打开的东西朝哪一侧。栏上带 `data-oa-bar`，值是它所在的边，面板可以贴着按钮所在的那条栏摆放。再注入 `barButtons`，用 `describe({ id, icon, command, press })` 描述这个按钮：栏放不下时外壳把它收进那条栏的「⋯」，在菜单里用这个图标、写 `command` 的键，选中时调 `press(anchor)`，`anchor` 是「⋯」；「栏里放什么…」也显示同一个图标。按钮打开菜单时用 `barMenuPoint(anchor, width?)` 算开在哪：从栏往画布里开、跟按钮对齐，给了宽度时右段的按钮右对齐。

注入 `barInsets`（`HostObservable<BarInsets>`）读各边的栏实际占掉的像素 `{ top, right, bottom, left }`：顶上一行一直算，侧栏、底栏有按钮才算；藏起所有栏时只剩顶上一行，贴边滑出来的栏压在卡上、不算。画布按它把要框住的东西放在栏以外。外框写在自己身上的 `--oa-bar-top`、`--oa-bar-right`、`--oa-bar-bottom`、`--oa-bar-left` 也从这同一份算出来。注入 `barVisibility`（`HostObservable<BarVisibility>`，`{ isHidden, peeking }`）读栏藏没藏、哪一边的栏正贴边滑出来压在卡上：滑出来的栏不占边，所以盖在画布上的东西在那里变了只有这里知道（拖卡时画布据此重读盖住画布的框）。

注入 `toasts` 显示底部正中唯一的一条提示：`show({ kind: 'undo', text, ms, onUndo })` 是带倒计时圈的撤销条，`show({ kind: 'hint', icon, text, detail, ms })` 是一行提示。新的一条顶替正在显示的；指针停在条上时倒计时暂停；返回的句柄只撤掉它自己那条。不给 `ms` 的一条一直在、没有倒计时圈，直到 `dismiss()`，用于用户在挑东西时一直要看见的提示；`nudge()` 让它晃一下引起注意，减少动态效果时改成边框闪一下。

注入 `confirm` 在不可撤销的操作前确认：`ask({ title, confirmLabel, danger, anchor, align, ... })` 点确认按钮得 `true`，点取消、按 Esc、点外面或来了新的问题得 `false`。确认框从 `anchor` 下方长出（放不下就在上方），按 `start` 或 `end` 边对齐。「取消」上写 Esc。`danger`（会关掉、删掉、丢掉东西）时确认用危险色、键盘焦点先落在取消上；不然确认是实心主色、写 ↩、焦点先落在它上面。`items` 列出还没收尾的东西，每项写在哪、什么状态、之后会怎样，可选的 `go` 链接点了就答「否」并去那里。`titleIcon` 放在标题前面、用主色，`warning` 时那里换成琥珀色的警告。`figure` 是提问方自己画的图，放在标题下面、正文前面，画出这次改动会怎样。`body` 是一段文字，或者几段、每段由几截组成（`ConfirmParagraph`、`ConfirmTextPart`），`isStrong` 的那截加粗；`strongValues(template, values)` 把翻译好的模板变成一段、填进去的值加粗，各语言保留自己的语序。

<a id="understand-the-implementation"></a>
## 理解实现

外框投放主题并显示焦点会话的标题。它提供布局服务、浮层和底部插槽，不登记原来的侧栏。顶上一行永远在、高 40；左右栏（宽 44）和底栏（高 36）有按钮才画。栏没有底：外框写出每条边被栏占了多少、卡在栏外多远淡完（`--oa-bar-top`、`--oa-bar-top-fade` 等，没有栏的边都是 0），画布据此让卡从栏下面过时淡出；有底栏时把底部正中的提示条让到它上面。提示条和确认框由外框持有的两个模型画出，所有插件显示得都一样。

按钮由用户自己摆：按住拖过 4 像素就提起来，有按钮的栏显示会插到哪里，空着的边显示虚线框，松手放下，按 Esc 放回原处。在按钮上右键可以移到别的栏或从栏里拿掉；在按钮上或栏的空白处右键还能打开「栏里放什么…」，一次定好每个按钮放哪，或者恢复默认摆法。画布按钮位置固定，菜单是它自己的。摆法存在这台设备的本地存储里，每张画布、每个窗口都一样；存的不是摆法时用默认摆法。

⇧⌘\\（也是两个菜单的最后一项）藏起所有栏：只留红绿灯和画布按钮，各边让出的地方还给画布。指针在离某条边 6 像素以内、或顶上一行里任何地方停 0.3 秒，那条栏就滑出来压在卡上面，画卡身色的底、朝画布那一侧带投影；指针离开 1 秒后收回去。同一个键或同一项再显示所有栏。藏没藏也存在这台设备上。

栏放不下按钮时，按钮一个个收进栏末端的「⋯」，直到剩下的放得下：插件的按钮先收，从栏的末尾往前，然后是设置、新会话、会话、搜索、通知，缩放最后收。顶上一行始终留 120 像素给拖窗口。「⋯」的菜单从栏往画布里开，组头「放不下的按钮」，每个按钮一行，带图标和键，最下面一行淡字写窗口宽一点（竖栏是高一点）它们就回到栏上；窗口宽了、高了，按钮按原顺序回到栏上，摆法本身不变。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 画布按钮和栏按钮由各自的插件提供。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
