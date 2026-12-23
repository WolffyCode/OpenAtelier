---
description: "OpenAtelier 画布的窗口外框。"
kind: "package-reference"
---

# @openatelier/shell

[English](README.md) | 中文

## 概述

这个私有浏览器插件占用 `root`，声明舞台，沿窗口四边画四条栏。`./client/contract` 放插槽名、内置栏按钮的 id 和栏所在的边；`./client/command-keys` 造 OpenAtelier 所有命令的默认键（⌘ + 键，网页上再加 ⌥；⇧⌘ + 键，到处一样）。

`./client/boot` 是网页入口在任何插件跑起来之前画的启动屏：栏照这个窗口上次在看的那张画布的摆法，按钮全灰，石墨色画布正中是等后台的等待页。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

画布登记到 `oa.shell.stage`，画布按钮登记到 `oa.shell.bar.canvas`，固定在顶上一行的最前面。栏按钮按 id 登记到 `oa.shell.bar.button`：内置按钮用 `BAR_BUTTON_IDS`，由外框的系统默认摆法放置：设置、通知在右栏，缩放在底栏，会话、搜索、小地图和卡片种类不上栏；用别的 id 登记的按钮先不上栏，等用户自己放上去。按钮分组 `group` 的值为卡片种类 `cards`、系统 `system`，省略时按插件 `plugins` 处理。登记时给 `label`：「边栏图标设置…」里按这个名字列出它。每个按钮拿到所在栏的 `edge`，`towardCanvas(edge)` 给出它的提示和它打开的东西朝哪一侧。栏上带 `data-oa-bar`，值是它所在的边，面板可以贴着按钮所在的那条栏摆放。再注入 `barButtons`，用 `describe({ id, icon, command, press })` 描述这个按钮：栏放不下时外壳把它收进那条栏的「⋯」，在菜单里用这个图标、写 `command` 的键，选中时调 `press(anchor)`，`anchor` 是「⋯」；「边栏图标设置…」也显示同一个图标。按钮打开菜单时用 `barMenuPoint(anchor)` 算开在哪：从栏往画布里开、跟按钮对齐；右段的按钮、右栏的按钮给的点带 `align: 'end'`，菜单右边落在那里。

注入 `barInsets`（`HostObservable<BarInsets>`）读各边的栏实际占掉的像素 `{ top, right, bottom, left }`：顶上一行一直算，侧栏、底栏有按钮才算；隐藏边栏时只剩顶上一行。画布按它把要框住的东西放在栏以外。其中的 `clip` 是栏下面的卡裁在哪：离每条栏按钮的内沿 4，顶 38、侧边离窗口边 40、底栏上沿，没有栏是 0；有边界的画布的摆卡区也到这里为止。外框写在自己身上的 `--oa-bar-top`、`--oa-bar-right`、`--oa-bar-bottom`、`--oa-bar-left` 和 `--oa-clip-top` 等也从这同一份算出来。注入 `barVisibility`（`HostObservable<BarVisibility>`，`{ isHidden }`）读栏隐藏没有：它一变，盖在画布上的东西就变了（拖卡时画布据此重读盖住画布的框）。有东西铺满整个窗口时（比如放大的卡）注入 `barsAside`（`BarsAsideService`）：`setAside()` 把所有栏都拿掉，画布按钮和缩放胶囊也不画，顶上一行也不再能拖窗口，直到调它返回的函数还回来；铃铛的滚出行照旧从铃铛原来的位置出。它不是画布的「隐藏边栏」，也不存，`barInsets` 不变。注入 `barControls` 拿栏自己放到栏外菜单里的两项：「显示边栏 / 隐藏边栏」和「边栏图标设置…」，名字照外壳的叫法（`menuItems()`），还有那张对话框的名字（`chooserName()`）。

画布通过 `canvasTone.provide(source)` 提供可订阅的当前颜色，包括正在预览的颜色。外壳把它以 `--oa-canvas-tone` 写到页面的 body 上，不触发 `theme/change`：选中卡片边框上的流动线和边用它画。按钮、勾和焦点圈不跟着它变，它们的蓝色固定写在主题令牌里。新来源替换旧来源。来源尚未给出颜色或当前来源已释放时，外壳使用默认画布色。

每张画布各有自己的栏：画布用 `barArrangement.provide(source)` 交给外壳，`BarArrangementSource` 给出当前画布的 `{ layout, isHidden }`（`layout` 为 undefined 时是系统默认），另用 `currentCanvas` 单独订阅画布标识，收 `setLayout(layout | undefined)`、`setHidden(isHidden)`。外壳自己不另存一份；来源还没到时照启动快照记下的摆法画。

注入 `toasts` 显示底部正中唯一的一条提示：`show({ kind: 'undo', text, ms, onUndo })` 是带倒计时圈的撤销条，`show({ kind: 'hint', icon, text, detail, ms })` 是一行提示。新的一条顶替正在显示的；指针停在条上时倒计时暂停；返回的句柄只撤掉它自己那条。不给 `ms` 的一条一直在、没有倒计时圈，直到 `dismiss()`，用于用户在挑东西时一直要看见的提示；`nudge()` 让它晃一下引起注意，减少动态效果时改成边框闪一下。

注入 `confirm` 在不可撤销的操作前确认：`ask({ title, confirmLabel, danger, anchor, align, ... })` 点确认按钮得 `true`，点取消、按 Esc、点外面或来了新的问题得 `false`。确认框从 `anchor` 下方长出（放不下就在上方），按 `start` 或 `end` 边对齐。两个按钮一样宽。`danger`（会关掉、删掉、丢掉东西）时确认用危险色，两个按钮都不写键、都不先拿键盘焦点，不替用户选；不然确认是实心主色、写 ↩、焦点先落在它上面，「取消」上写 Esc。`items` 列出还没收尾的东西，每项写在哪、什么状态、之后会怎样，可选的 `go` 链接点了就答「否」并去那里。`titleIcon` 放在标题前面、用主色，`warning` 时那里换成琥珀色的警告。`figure` 是提问方自己画的图，放在标题下面、正文前面，画出这次改动会怎样。`body` 是一段文字，或者几段、每段由几截组成（`ConfirmParagraph`、`ConfirmTextPart`），`isStrong` 的那截加粗；`strongValues(template, values)` 把翻译好的模板变成一段、填进去的值加粗，各语言保留自己的语序。`lines`（`ConfirmLine`）紧跟在正文下面，每行前面一个 `color` 颜色的小点：画布在这里列出关卡会断的联动线。

窗口没连上后台（`ctx.hostStatus`）时，要后台的栏按钮灰成 40%、点了没反应，指着说为什么：刚打开时卡片种类和除设置外的系统按钮都灰。用的时候断了只灰卡片种类。插件自己的按钮不灰。画布插件画出按钮之前，画布按钮的位置是一个石墨色方块加一条慢慢呼吸的灰条。「⋯」菜单里同样灰掉这几行。

`./client/relative-time` 判一个过去的时刻隔了多久、是不是今天，不带字，会话面板和通知中心各自配字。`./client/place-chooser` 画 `PlaceChooser`：在开着同一样东西的几张卡里选一张的选择器，全软件一份（搜索面板的「已经开着」、通知中心的「去哪一张」）：头部、按画布分组的各个位置、可选的最后一行、底部键位；字全由调用方给，键盘和摆放也归调用方。

网页入口把 `./client/boot` 的 `new OpenAtelierBootScreen(container, { storage, session, isSourceReachable, reload })` 交给 `AppWebEntry`。它从打开窗口一直等到应用起来，等后台和等插件一样算：过 15 秒写已等多久，60 秒还没起来变失败页，给「重试」，桌面版（`@openatelier/hosts/client/desktop-boot` 的 `desktopBackendRestart()`）再给「重启后台」；启动失败报在它上面，也给「重试」。「重试」回到等待、算下一次、重新数，`isSourceReachable` 说页面的来源答得上，就调 `reload` 重新载入整页，整个启动重来；问来源那会儿应用已经起来了就不再重新载入；第几次存在 `session` 里跨过重新载入，交接时清掉。交接时它在挂好的窗口上淡出。

<a id="understand-the-implementation"></a>
## 理解实现

外框投放主题并显示焦点会话的标题。它提供布局服务、浮层和底部插槽，不登记原来的侧栏。顶上一行永远在、高 40；左右栏（宽 44）和底栏（高 36）有按钮才画。栏没有底：外框写出每条边被栏占了多少（`--oa-bar-top` 等），以及栏下面的卡裁在哪条线：离按钮 4（`--oa-clip-top` 等：顶 38、侧边离窗口边 40、底栏上沿），没有栏的边都是 0，画布据此在那条线直接裁掉卡，不渐隐；有底栏时把底部正中的提示条让到它上面。提示条和确认框由外框持有的两个模型画出，所有插件显示得都一样。

按钮由用户自己摆：按住拖过 4 像素就提起来，有按钮的栏显示会插到哪里，空着的边显示虚线框，松手放下，按 Esc 放回原处。在按钮上右键可以移到别的栏或从栏里拿掉；在按钮上或栏的空白处右键还能打开「边栏图标设置…」。把托盘里的图标拖到窗口预览的栏上，或者先点图标再点栏。把图标从栏上拖出来就能移除。每次改动立即保存，恢复默认摆法只影响当前画布。画布按钮位置固定，菜单是它自己的。摆法是画布的：每张画布一套，跟画布一起存在后台，看同一张画布的窗口同一套；新建画布照当前这张复制一份。

⇧⌘\\（也是两个菜单的最后一项，画布空白处右键也有）隐藏边栏：只留红绿灯和画布按钮，各边让出的地方还给画布。指针贴边不会把栏滑出来；同一个键或「显示边栏」再显示。隐藏时栏照常排版、只是不画，所以铃铛滚出的那一行照样从铃铛的位置出来（`BAR_SHOWN_WHILE_HIDDEN_ATTRIBUTE`）。隐藏没有也跟着画布存。

栏放不下按钮时，按钮一个个收进栏末端的「⋯」，直到剩下的放得下：先按栏上倒序收插件按钮，再按宫格倒序收卡片种类，然后是设置、会话、搜索、小地图、通知，缩放最后收。顶上一行始终留 120 像素给拖窗口。「⋯」的菜单从栏往画布里开，组头「放不下的按钮」，每个按钮一行，带图标和键，最下面一行淡字写窗口宽一点（竖栏是高一点）它们就回到栏上；窗口宽了、高了，按钮按原顺序回到栏上，摆法本身不变。

启动屏没有 React，所以外壳每次画完、栏上按钮画出来的尺寸每次变了，都在设备上存一份快照（`openatelier.shell.boot-snapshot`）：当前画布的栏（按钮在哪、隐藏没有）、每个栏按钮画出来的宽度和图标（图标按 SVG 序列化）、画布按钮的宽度、画布方块和警示的图标、窗口的语言。启动屏照记下的宽度画每个按钮和画布按钮的占位，交接时栏上什么都不挪。只在内容变了时写，网页字体到齐（`document.fonts.ready`）以前一次都不写：栏先用后备字体画，窄一些，那时记下的快照会让启动屏的各块比外壳窄；启动屏把每个图标按 SVG 解析，只留画图的元素和属性；读不出来的快照当没有，照系统默认摆法画灰块。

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
