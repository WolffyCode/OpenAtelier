---
description: "OpenAtelier 的无限画布、卡片和组件契约。"
kind: "package-reference"
---

# @openatelier/canvas

[English](README.md) | 中文

## 概述

这个私有插件在外框的舞台里画画布和卡片，并提供 `ctx.canvas` 和 `ctx.canvases`。`./client/contract` 是组件插件照着写的组件契约，`./types` 放和 Host 存储共用的记录。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

本包负责浏览器服务 `ctx.canvas`，提供卡片放置、组件登记和焦点请求。公开类型由 `./client/contract` 声明。

组件插件把自己的种类合并进 `CanvasComponentStateMap`，经 `ctx.canvas.registerType` 登记 `CanvasComponentType`，正文画在 `canvas.component.body` 里、键是它的实现名。类型的 `glyph` 取 `@openatelier/ui-brand/client/icons` 图标表里的名字，`color` 取 `@openatelier/ui-brand/client/palette` 色板里的名字，画布在页签和宫格里都照它画。每张新卡、卡里每个新加的页签都是宫格页签（`openatelier.canvas/grid`，画布自己的种类），列出所有带 `start` 的种类，按 `order` 排（不写是 1000），一样大按名字的中文顺序；`inGrid: false` 的种类只被别的页签打开，不进宫格。点一个种类，宫格页签就地变成它，卡的大小和位置不动，状态是 `start` 给的。`start` 或 `init` 还在跑时页签里显示种类登记在 `canvas.component.starting` 的界面（它接页签的键盘请求，这段时间打的字不丢）；没建成时页签原样留着，写明没建成，可以重试。同一个内容可以开在几张卡里：`open` 带 `inNewCard` 时，画布上已经有它也再开一张卡，开在 `near` 右边，没给就开在视野正中、压在那里的卡上面；`placesOf` 说出这个内容开在哪些地方，跨画布，不算删掉的画布。`ctx.canvas.kindOf(kind)` 读出一个种类现在登记的名字、图形和种类色，`ctx.canvas.titleOf(componentId)` 读出一个页签显示的标题，`ctx.canvas.cardNameOf(cardId)` 读出卡名（用户起的名字；没起就是第一个不是宫格的页签名，不止一个写「名字 等 N 个」，全是宫格写「空白卡 N」）和它取自哪个页签，搜索面板列卡时用；`ctx.canvas.sightOf(cardId)` 说出卡的中心偏向视野的哪一格、看不看得见，`ctx.canvas.unfinishedOf(componentId)` 说出页签还有什么没做完，给搜索面板的「已经开着」选择器用。契约用 `import type` 引，服务注入 `canvas`。页签里可能有没收尾的东西（没写盘的改动、在跑的进程）的种类经 `unfinished` 报出来，删画布前的确认会列出它们。

页签的右键菜单分两段，各有小标题：「页签特有」只管这一个页签，先是种类自己的项，再是重命名、复制、拆成新卡，最后是关这个页签或关其他页签；「卡片公共」跟着整张卡走，每个页签都一样：固定、卡片联动、新增页签、放大、对准这张卡，多页签的卡还有收起页签条、重命名卡片，最后是关卡。单页签卡的标题右键出同一个页签菜单；卡头空白处右键只出「卡片公共」，谁也不能往里加。种类经 `tabMenu(ref)` 加项，返回 `CanvasTabMenuItem` 的列表或它的 Promise（对话种类去问 DSH 的会话菜单）；每项给名字、图标名、显示哪个命令的键，`enabled()` 回 true 或灰着的原因，原因写在右边。宫格页签和种类没装的页签不出这些项。收起页签条（卡上的 `tabStripCollapsed`）只留当前页签和「⌄ n」，「⌄ n」的最后一行收起或展开；卡自己的 `name` 起了就不再跟着页签变，清空才回到默认。这两个都是卡记录的字段，窗口按补丁写，一扇窗口收起、另一扇改名，两样都留下。

本包还负责画布列表 `ctx.canvases`，类型在 `./client/canvases-contract`：按顺序的打开的画布、这个窗口在看的那张、最近删除的画布，以及切换、新建、改名改色、排顺序、删除、找回这些命令。第一次打开时建的默认画布不能删；删掉的画布连同上面的卡留在最近删除的画布里，直到找回到原来的位置。画布的 `color` 是 `@openatelier/ui-brand/client/palette` 里九个项目色之一的名字（`PROJECT_COLOR_NAMES`），用 `projectColorVar` 画。顶上一行最前面的画布按钮显示在看的那张，点开它下面的画布下拉：列出各张画布，点一行就切过去；点按钮和按 ⇧⌘J 开的是同一块下拉，状态是 `menu`（`via`、`page`、`selected`），用 `pickNext`、`pickPrevious`、`pick`、`confirmPick` 走。一行的「⋯」或右键开它的菜单：「改名字和颜色…」打开起名挑色小卡（`naming`），「新建画布…」也用它新建；指着一个颜色就预览，改的是在看的那张时窗口也跟着变；删除前先问。按住一行拖过 4 像素就能排顺序：这一行浮起来跟着指针、原位留淡影、落点线标出放在哪，松手其余行 160ms 让开，Esc 放回；选着一行时 ⌥↑ / ⌥↓ 往上、往下挪一位；排的顺序就是 ⇧⌘J 走的顺序。下拉的第二页列出最近删除的画布，点一行就找回。⇧⌘E 直接新建一张，画布按钮闪一下，找回的画布也闪（`arrival`）；⇧⌘⌫（网页版 ⌥⇧⌘⌫，Linux 没有默认键）删除前先问（`removal`），用外壳的确认框列出画布上还没收尾的东西；默认画布不问，只出提示条说不能删。切画布时新画布 160ms 淡入。

<a id="run-the-component-contract-test"></a>
### 跑组件契约测试

每个组件插件都要在自己包里的 `*.client.spec.ts` 中，对自己的种类跑 [`tests/support/component-contract.client.ts`](tests/support/component-contract.client.ts) 里的 `describeComponentContract(type, fixtures)`。它检查状态存取一次以后不变、`identity` 存取前后一致、`accepts` 该接的接、该拒的拒、种类的 `start` 还在跑时关掉宫格页签，不留组件也不留卡、持久化样本里没有 `dsh-resource://` 地址和 `blob:` 地址。从 `packages/oa/<包>/tests/` 里的测试按这个相对路径引：

```ts ignore-check
import { describeComponentContract } from '../../canvas/tests/support/component-contract.client.ts'

describeComponentContract(chatType, {
  states: [{ session }, { session, parent }],
  accepted: [{ scene: 'openatelier.core/conversation', target: { target: { type: 'session', session } } }],
  declined: [{ scene: 'openatelier.core/conversation', target: { target: { type: 'other-kind', id } } }],
  persisted: statesReadBackFromStorage,
})
```

不要把它加进包的 `exports`：Typert 把 `./client`、`./client/*`、`./remote` 以外的导出都当成 Host 面，而且它引了 Vitest，不能进构建产物。

`fixtures` 要给什么：

- `states`：这个种类会写出的每种状态形状各一份，可选字段有和没有都要有。
- `accepted`：类型的 `accepts` 里每个场景至少一个请求。
- `declined`：这个种类必须拒的请求，比如它不打开的目标种类；`accepts` 有筛选时至少给一个。
- `persisted`：从真实存储读回来的组件 `state` 字段（真跑一遍以后 `openatelier_canvas` 的 `components` 表），不要手写；要包括引用过文件或附件的状态。

工具把类型登记到一张新的测试画布上，没有插件上下文，所以类型的回调要建在假服务上。类型带 `start` 时，工具把一个宫格页签变成这个种类，在 `start` 回话之前关掉它；组件这时要放掉的东西（比如会话持有）归组件自己的测试。

<a id="understand-the-implementation"></a>
## 理解实现

Host 那一半把画布、卡片和组件存在 `openatelier_canvas` 领域里，经 `canvasStore` 远程服务（`ctx.canvasStore`）提供，只有本插件的浏览器那一半调它：`follow` 推 `CanvasFollowFrame`，`write` 收按顺序的 `CanvasChange` 并回 `CanvasRevision`，`ensureCanvas` 回 `CanvasId`，都从 `./types` 导出。每一帧都带它提交时的版本，窗口按先后而不是按内容把自己的写入和全量、别的窗口的提交合在一起；窗口只发自己改了什么、要做什么（已经显示的卡只发改了的字段，拖动只发位置，缩放只发拖到的边；新的状态；用户改的页签名，或者不要了、回到种类给的名字；关页签或关卡），Host 轮到这次写入时按当时存储的记录结算，用的是窗口先行显示时的同一套规则：拒绝挪动、抬高或改选已关的卡，拒绝关不在打开的卡里的页签，拒绝给已经删掉的页签写状态；关掉卡里最后一个页签，卡也关掉。页签可以挪进另一张卡，放在最后一个页签后面或某个页签前面；被挪空的卡直接删掉。所以把一张卡并进另一张（拖到它的卡头上松手），是在一次写入里把它的每个页签都挪过去，要么全落定，要么都不生效。为没落定的页签新建的卡用「收回」撤掉：Host 只在它仍是没有页签的 pending 卡时才删，回执丢了也不会把已经打开的卡关掉。读的时候修补记录，一个组件坏了不会连带它的卡和别的组件。画布的改动也只发要做什么：新建的画布放最后，挪动的放到另一张打开的画布前面，删除时记下它的位置留给找回，默认画布拒绝删除。浏览器那一半镜像整个存储，`CanvasModel` 让每张画布的打开、添加和关闭走同一条队列，`start` 或 `init` 还在等时先挂占位。类型在 `opens` 里列出它的页签经联动打开哪些场景（核心场景是代码文件、文档、图片、网页地址、子 agent、对话；一个地址算哪个场景由 `./client/link-classes` 说），每个带出厂规则 `new` 或 `pin`。`from` 指向这种页签的打开，按这个页签对这个场景的规则走：每次在来源卡右边新开一张；开进这个页签那一组的卡，第一次是在来源卡右边新开一张，同一次写入让它成为这一组的卡（出厂时一个页签固定的场景都在它自己的一组里，联动面板能把场景拿出去单独成组，或者把别的页签的场景并进来）；或者开进用户选的那张卡。只在那张卡里找同样的内容。页签只存用户改过的规则，挪到别的卡也带着；一组的卡就是记着这一组的那张开着的卡，所以关掉了就当不要了、下次新开一张，被并掉的卡把组交给并进去的那张。用户选的卡关了，在用户点「知道了」之前这个场景按单独固定开。`alwaysNew` 这一次总是新开一张。联动不出这张画布。画布只在要的时候画从页签到它开到的每张卡的线：指着卡的联动按钮或去处卡的卡头、指着页签里的链接（`pointLink`，打开桥在对话里的链接被指着时调它）、按住 ⌥、这张卡的联动面板开着，以及连进焦点卡的线；有卡放大着时不画。点选一条线可以断开：它带的东西下次新开一张，两张卡都留着。每个这样打开的页签都记着是从哪个页签打开的（`openedFrom`），它的联动面板能跳回那里：有卡放大着先还原，再把来源卡带到正中、焦点给它。每个窗口各动各的镜头；画布记录留着它离开时的镜头和焦点卡，在窗口切走、藏起或镜头停下 1 秒时写入，所以别的窗口、重启和找回都回到那里。用户要的镜头移动逐帧飞过去：对准一张卡（⇧⌘2、会话面板）把它放到正中，近的在屏幕上走直线，远的先拉远（最低 50%）再推近；刚打开的卡用最少的挪动露出来；键盘和菜单缩放绕区域中心飞。远看时卡按缩放画：50% 到 30% 只给看，内容不接输入，按住卡上哪里都能拖；30% 以下画成摘要面，按屏幕像素画，顶上是种类色，下面是图标、名字和一行字；15% 以下只剩种类色的一块。钉住的卡和放大的卡照常画；远看时双击一张卡，飞回 100% 并把它放到正中。`KIND_MENU_ICON` 是画布画种类图标用的菜单图标键，带种类色，图标的 `value` 写种类。只画视野四周各多半屏里的卡，加上钉住的、放大的、焦点卡、正在改名或正拖出页签的卡，以及镜头飞行路上经过的卡；出了这一圈的卡被销毁，挂回来原样，因为它的页签、草稿、滚动位置和在不在跑都在模型里。`view.visible` 是有一部分在视野里的卡，`view.seen` 是正在看的卡：一大半在视野里满 1 秒、窗口在前台、不是远到摘要面。滚轮、平移或按键会让镜头停在当前位置；系统开了减少动态效果时镜头直接到位、画布淡入。agent 开的卡从不挪镜头。只有这个客户端上次在看哪张画布留在本机的 `localStorage` 里。 从系统拖进来的文件只让指针下面那张卡亮起来，而且只在它显示着的页签的种类说了松手会怎样时才亮（`filesDropLabel`，写在卡脚）；松手由页签的内容接住，落在卡头的交给内容正中，落在空白处打开 `canvas-files` 菜单，在里面选了哪个页签，`dropFiles` 就把文件当作落在它上面交过去。

插件持有会话焦点：命令对象跟着焦点组件走。右栏的 ⌘W、⌘R 也先问它：⌘W 关焦点页签，从不落到关窗口。⇧⌘空格、双击卡头或卡头上的按钮会把一张卡放大铺满画布；放大的是哪张卡只是这扇窗口的视图，从不存下来。去别的卡之前先还原；键盘只用 ⇧⌘空格 还原，Esc 不还原。⇧⌘W 关焦点卡（放大着就关放大的那张），跟卡头的关闭按钮一样。⇧⌘D 在指针处开一张空白卡，卡头正中落在指针上，盖在那里的卡上面、排在最上，镜头不动；指针不在画布上就开在视图正中；有卡放大着就先还原。卡可以固定到屏幕上：镜头平移缩放时它停在原处，拖它、改大小都按屏幕算；看全部、新卡落点和对齐吸附都不算它。取消固定时它落在眼下看到的地方，那里会盖住别的卡时就挪到最近的空处。`CanvasModel` 从 `extent` 拿当前画布的范围（`./src/extent.ts`，无限画布没有边界）：画布替用户摆的卡都只放在范围里，向下扩展的范围截断一行时从下面一行接着找，固定一屏没地方时叠在平常的位置；拖卡、改大小越过边界就停在边上，那一段边亮一道；`planFitInto` 加 `moveCards` 把新范围外的卡挪进来。`tests/isolated/` 里有四个单独编译的程序：契约单独编、一个包两个种类、从外面加一种对话目标、两个互不认识的组件放在一起。

<a id="model-experience"></a>
## 模型体验

无。本包只改变界面呈现。

#### KV Cache 影响

提示词和缓存键保持不变。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 还没有固定一屏放满。
- 只挂当前页签的正文，别的页签切过去时再挂。
- 画布页签都没绑刷新，⌘R 吃掉、不做事。

<a id="dev-note"></a>
### 开发备注

本包私有，不发布。
