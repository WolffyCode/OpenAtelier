# 0263 界面框架插件化：拆共用状态、理掉反向依赖

> **状态：** 已完成
> **分支：** `feat/ui-split-shared-state`

## 背景

画布、浮岛、设置以后要各自变成页面侧的系统插件（画布 `openatelier.canvas`、侧边栏 `openatelier.sidebar`、设置 `openatelier.settings`），壳子里只留页面内核。现在它们挤在 `packages/workbench` 里共用三样东西，谁都能伸手拿别人的：

- `ui-store.ts`：菜单、确认框、提示（内核的）、浮岛停在哪和它的框（浮岛的）、焦点卡、胶囊、找卡片、小地图（画布的）、「下次打开设置时光标放进搜索框」（设置的）混在一个 store 里，36 个源码文件在用。
- `workbench-context.ts`：把整个 `WorkbenchRuntime` 交给谁都行。
- `runtime-hooks.ts`：内核和设置的钩子混在一起。

另外三者之间互相 import：设置借画布的拖动、卡框、页签内容、元素尺寸、画布的键表和样式；浮岛借画布的拖动；快捷键分发借画布的拖动；画布的弹出物借浮岛的几何、动效和「浮岛此刻在哪」；画布借设置的「插件」页签 id 去开详情。先把这些理开，往后一个个搬成插件时才是纯搬家，不用临时搭「插件直接摸别人的状态」的路。

这一份**只挪代码、不改行为**。

## 用户场景

1. 用户照常用画布、浮岛、设置，看不出任何变化。
2. 往后把设置、画布、侧边栏搬成插件的人，在画布、浮岛、设置三处代码之间找不到互相 import（下面列明的几处除外，各写了哪一份去掉）。

## 验收标准

- [x] 现有单测、端到端原样过，报改前改后的条数和 skip 数。
- [x] `ui-store.ts` 拆成四份，各归其主：弹层（内核，`overlay/overlay-store.ts`）、浮岛（`island/island-store.ts`）、画布（`canvas/canvas-ui-store.ts`）、设置（`settings/settings-ui-store.ts`）。拆完没有一处读别人的界面状态字段，例外见「留给后面的」。
- [x] 浮岛占了哪块、贴哪条边、收没收、设置入口（齿轮）此刻的框，由浮岛登记进内核弹层状态里的「浮层此刻占的那块」（`floatingBar`）；提示、存储提示、放大的卡、小地图、找卡片、缩放菜单、设置面板只读它，不读浮岛。
- [x] `workbench-context` 不再交出整个 `WorkbenchRuntime`：内核、画布、设置各拿一份只含自己要的那几样的运行时（`KernelRuntime`、`CanvasRuntime`、`SettingsRuntime`）。
- [x] 画布、浮岛、按键分发找设置只经内核的「设置入口」（`settings-entry.ts`），不 import 设置的代码。
- [x] `runtime-hooks.ts` 按主人分：设置的几个钩子挪进 `settings/settings-hooks.ts`。
- [x] 反向依赖 18 处理开：通用的挪进 `@openatelier/ui` 或内核，浮岛上画布那一段留到 0276（见下）。
- [x] 画布那 5 个目录（`canvas`、`canvases`、`card`、`drag`、`links`）只 import 自己、内核的文件和公共包，grep 不到 `island/`、`settings/`，例外见「留给后面的」。

## 设计

动到了 `@openatelier/ui` 的公开导出（插件也能用），所以写这一节。

### 挪进 `@openatelier/ui` 的

| 导出                                                                                                            | 从哪来                                                                  | 为什么进 ui                                                                                              |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `beginPointerDrag`、`isPointerDragging`、`PRIMARY_BUTTON`、`MIDDLE_BUTTON`、`DragHandlers`、`PointerDown`       | `workbench/src/drag/pointer-drag.ts`                                    | 画布、浮岛、设置、按键分发都用的通用手势                                                                 |
| `MOTION_EASING`、`prefersReducedMotion`                                                                         | `workbench/src/motion.ts`                                               | 外观的一部分（跟 `--oa-ease` 同一条曲线），弹出物的动效要用                                              |
| `useElementSize`                                                                                                | `workbench/src/canvas/canvas-hooks.ts`                                  | 画布和设置都用                                                                                           |
| `WindowEdge`、`PixelRect`、`PixelSize`、`isVerticalEdge`、`popoverPlacement`、`placeFromBar`、`playEdgePopover` | 浮岛的 `island-geometry.ts`、`island-motion.ts`、`place-from-island.ts` | 从贴边那一条弹出的东西摆在哪、怎么长出来和缩回去；只认「贴哪条边、那一条和按钮的框」，不认是谁画的那一条 |
| `usePlacedPopover`、`useShrinkIntoEdge`、`usePopoverPresence`、`PopoverPresence`                                | 浮岛的 `use-island-popover.ts`、`use-island-presence.ts`                | 同上，React 里的开关                                                                                     |

名字一律改成中性的（不带「浮岛」），也不用 `Box`、`Edge` 这类太泛、以后容易跟组件撞名的名字。菜单的 `growFromEdge` 跟着改成 `WindowEdge`；`useElementSize` 回只读的 `PixelSize`。「减少动态效果」的媒体查询不导出，测试里打开它用 `@openatelier/testkit/dom` 的 `preferReducedMotion`。这些进了 ui 就是插件接口的一部分：只加不改，改了要涨插件接口级别。

页面一侧的插件接口级别跟着从 2 涨到 3（`minLevel` 不动，还认第 2 级的插件）。`packages/sdk/src/plugin-api.ts` 的注释补一条：两次发版之间不管合进几份追加，那一侧只涨一次。涨了以后从这里打包的插件写的是第 3 级，只装得上认第 3 级的软件。

### 内核新长出来的

- **弹层状态**（`overlay/overlay-store.ts`）：菜单、确认框、提示，加上「浮层此刻占的那块」`FloatingBar`：框、贴哪条边、藏没藏成圆点、要让开的那一条（`insets`）、设置入口此刻的框。浮岛建自己的状态时先登记一次，挪位置、收起展开、量好框时再登记；内核只认「占了哪块」，不认是谁。以后包成内核的避让区服务。
- **设置入口**（`settings-entry.ts`）：开没开、开关、齿轮上的小点、打开到「插件」页签、打开到某个插件的详情、从别处装一个插件。设置那边实现它（`settings/settings-entry-of.ts`），工作台交进来。以后就是角色契约 `settings-entry`。
- **组件宿主**（`component-host/`）：卡的框 `CardBox`、页签内容 `TabContentView`、页签怎么显示（`tab-display.ts`），画布的卡和设置的卡都用。样式跟着挪进 `component-host/card-box.module.css`；画布在外面加的选中、拖动、缩放档的样子改按 `data-card-inner`、`data-card-body` 选。
- **画布的外壳快捷键名单** `CANVAS_SHORTCUTS`（`shortcuts/shell-bindings.ts`）：sdk 的外壳快捷键去掉全屏、设置两条、藏起浮层。画布按它登记，设置开着时按它截下。
- **装配处**（`workbench-providers.tsx`）：建四份界面状态、按主人交下去运行时、设置入口和界面状态；`Workbench` 和测试帮手共用。画布、浮岛、设置一个个变成插件时从这里拿掉。

### 各拿各的运行时

`KernelRuntime`、`CanvasRuntime`、`SettingsRuntime` 是 `WorkbenchRuntime` 的 `Pick`，各一个 React 上下文（`useWorkbench`、`useCanvasRuntime`、`useSettingsRuntime`），值是同一个运行时。画布、设置那两份带着内核那一半，后面画布搬家前再改成走内核服务。

### 考虑过、没选的

- **`ui-store` 只改类型、不拆 store**：字段照旧能被任何人读，拆不开主人。
- **把浮岛上画布那一段、画布按钮、画布列表这次就改成注入**：跟浮岛的面板状态缠在一起，等于提前做侧边栏的 `buttons` 口子，而且是要删的过渡代码；留到画布插进侧边栏那一份（0276）一起做。
- **`canvas-island-controls.tsx` 挪进 `canvas/`**：它用的是浮岛自己的按钮样式（`.item`、竖着摆时的变体，齿轮也用），挪过去就得抄一份样式，留在 `island/`，跟上一条一起在 0276 去掉。

### 留给后面的（点名列出）

| 哪里                                                                                              | 是什么                                                                                      | 哪一份去掉                                               |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `island/island-buttons.tsx` 的画布按钮、「← 主页」                                                | 用 `CanvasTile`、画布运行时的画布列表、画布界面状态的提示点                                 | 0276（画布插进侧边栏）                                   |
| `island/island-panels.tsx`                                                                        | 画布列表 `CanvasList`、改名换图标 `OpenCanvasEditor` 从浮岛弹出                             | 0276                                                     |
| `island/canvas-island-controls.tsx` 和 `canvas/canvas-view.tsx` 画它的那一行                      | 浮岛里属于当前画布的那一段，经 `IslandSlotContext` portal 画进去                            | 0276                                                     |
| `shortcuts/workbench-shortcuts.tsx`                                                               | ⌘\ 收起浮岛直接调浮岛的状态                                                                 | 0275（侧边栏插件，⌘\ 归它的命令）                        |
| `workbench.tsx`、`workbench-providers.tsx`、`overlay/settings-panel.tsx`、`index.ts`              | 内核这边把画布、浮岛、设置装起来                                                            | 0269（设置搬成插件）、0274～0276（画布、侧边栏搬成插件） |
| 画布 5 个目录对 `messages.ts`、`workbench-context`、`command-feedback.ts`、`shortcuts/` 的 import | 都是内核的文件，还没变成内核服务                                                            | 0273（画布只走内核服务）                                 |
| `overlay/overlay-store.ts` 的 `FLOATING_BAR_SELECTOR`                                             | 内核找「贴边那一条」用的是浮岛自己的属性 `[data-island-edge]`（画布列表、更新面板也挂着它） | 0275（侧边栏插件，改成中性的属性名）                     |

### 怎么验证

现有单测、端到端原样过（条数和 skip 数见验收记录）；grep 画布、浮岛、设置三处互相 import，只剩上表列的。

## 验收记录

| 验收标准                                       | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 现有单测、端到端原样过                         | `pnpm check:quick`（全量：14 项静态检查 + 全部单测）通过；`pnpm test:e2e` 全量 201 条全过，各组条数跟 alpha 一样：appearance 3、canvas-shell 118、tests/e2e 根上 11、plugins 10、settings 27、storage 32，`skip`、`fixme` 都是 0；接口级别涨了以后 plugins、settings 两组重跑 37 条全过。`pnpm test:desktop` 的 settings、shortcuts、window-chrome 三组 9 条全过（跟 alpha 同样 9 条，没有 skip）。workbench、ui 的浏览器单测 `vitest list` 改前改后都是 740 条（挪了的测试跟着挪：`ui-store.test.ts` → `canvas/canvas-ui-store.test.ts`、`pointer-drag.test.ts` 和 `use-island-presence.test.tsx` → `packages/ui`、`tab-display.test.ts` → `component-host/`）；`workbench-context.test.tsx` 的「在工作台外面用会报错」去掉 `useUi`、加了拆出来的 7 个，净多 6 条 |
| `ui-store` 拆成四份、不读别人的界面状态        | `git grep` 不到 `ui-store`；读画布界面状态、画布运行时的只有画布 5 个目录和「留给后面的」表里浮岛那两个文件，读浮岛状态的只有 `island/` 和表里的 `workbench-shortcuts.tsx`，读设置界面状态、设置运行时的只有 `settings/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 浮岛登记「浮层此刻占的那块」，别处只读它       | `island/island-boxes.test.tsx`（浮岛登记给内核的两个框、提示让开浮岛）、`canvas/minimap.test.tsx`、`canvas/zoom-menu.test.tsx`、`card/maximize-motion.test.ts`、`tests/e2e/storage/write-failures.spec.ts` 的「提示条让开浮岛」照过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `workbench-context` 不交出整个运行时           | `KernelRuntime`、`CanvasRuntime`、`SettingsRuntime` 是 `Pick`，类型检查通过即证明各处只用到自己那几样；`workbench-context.test.tsx` 守住每个上下文在工作台外面用会报错                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 找设置只经设置入口                             | 画布 5 个目录、`island/`、`shortcuts/` 里 `git grep` 不到 `settings/` 的 import、不到 `runtime.settings`；`card/blank-tab.test.tsx`（去装插件）、`card/tab-body.test.tsx`（看详情、安装）照过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `runtime-hooks` 按主人分                       | 设置的钩子在 `settings/settings-hooks.ts`，`runtime-hooks.ts` 里只剩内核的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 反向依赖 18 处                                 | 设置 → 画布 9 处、快捷键 → 画布 1 处、浮岛 → 画布的拖动 1 处全部理开；浮岛 → 画布的另 7 处是浮岛上画布那一段，列在「留给后面的」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 画布 5 个目录 grep 不到 `island/`、`settings/` | `grep -rnE "from '\.\./(island\|settings)/" canvas canvases card drag links` 只剩 `canvas-view.tsx` 画 `CanvasIslandControls` 那一行（表里列了）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
