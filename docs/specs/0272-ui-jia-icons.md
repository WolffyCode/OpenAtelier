# 0272 全软件换成「甲」图标

> **状态：** 已完成
> **分支：** `feat/ui-jia-icons`

## 背景

软件里的图标一直是按名字取的 Lucide 图标（`packages/ui/src/icons.tsx`，97 个名字），线宽 1.25 / 1.5，跟软件图标、深色外壳的质感对不上。维护者定了自己的一套界面图标「甲 · 叠卡立体」：把软件图标的样子（亮白的卡身、彩色的标题条、银色的线）缩进按钮里，定稿 46 个形状，同一份形状三种画法：

- **完整版**：银色渐变线、外形里一层浅白、底下一点投影，⋯ 和握把是银色小珠子，齿轮是实心的银色件。只用在浮在画布上的外壳（现在是浮岛，以后是侧边栏）。
- **简化版**：一个颜色的线，不渐变、不投影。卡片顶部栏、页签、卡里、列表、菜单、设置都用它。
- **方块版**：白线、30% 的白面、一点投影，画在彩色方块上（画布方块、卡片类型方块）。

另有四个「带数字的框」（卡片、缩放、n 张叠着、小地图），是 22 × 16 的小卡，只有完整版。

这份把全软件一次换成甲。它是界面框架插件化这一段里第一份合进 `alpha` 的，不依赖别的需求；合进去以后行为不变，只换样子。侧边栏、浮岛改造（以后的需求）直接用这里做好的图标和框。

## 用户场景

1. 用户打开软件：浮岛上的握把、找卡片、齿轮、「← 主页」是银色的完整版甲图标；卡数、n 张叠着、小地图开关换成带数字的小卡；悬停时按钮亮一档，设置开着时齿轮那格是蓝色实底、齿轮变白转 90°。
2. 用户新建一个空白页签：宫格里每种卡片是一张彩色小卡（类型色、顶上一条更浅的标题条），中间是白色的方块版图标。
3. 用户看一张有几个页签的卡：页签图标是这张卡类型色的浅色，当前页签底下是一条类型色的渐变线（原来是绿线）；顶部栏右边的按钮是次要色的简化版。
4. 用户给画布换图标：可选的是甲的画布图标库 16 个；以前存的、不在这 16 个里的图标照样存着，显示成默认图标，不报错。
5. 插件作者给插件挑图标：照 `docs/plugins.md`「图标」一节从图标表里挑名字；自己在组件里画的 SVG 照简化版的规矩画。

## 验收标准

- [x] 全软件的图标都是甲：`packages/ui` 不再依赖 `lucide-react`，`Icon` 画的是 `icon-glyphs.ts` 里的形状；三种画法按地方取（浮岛按钮完整版 14、画布方块和卡片类型方块方块版、别处简化版）。
- [x] 名字表是定稿 46 个、补画的 10 个和默认图标 `square`，一个不多一个不少；定稿 46 个的形状跟设计源逐条一致。
- [x] 线宽按屏幕像素算：12～18 是 1.5，20 以上 1.75；方块版 18 以下 1.35。
- [x] 不认识的图标名画默认图标（空的圆角方块），在 `data-missing-icon` 上标出名字，不报错；认识的在 `data-icon` 上写名字。
- [x] 浮岛：握把、找卡片、齿轮、「← 主页」、更新按钮是完整版 14；卡数、n 张叠着、小地图开关是带数字的框，数字过 99 写「99+」；小地图开着时框亮起来；设置开着时齿轮那格是蓝色渐变实底、齿轮变白。
- [x] 空白页签的宫格：每格是卡片类型色画的 1A 小卡、方块版图标；底色取主题里那个类型色的令牌。
- [x] 页签：图标是类型色的浅色，当前页签底下一条类型色的渐变线；顶部栏右边的按钮 15、次要色。
- [x] 画布图标库 16 个（2 行、每行 8 个）；旧画布存的图标不在库里时，面板里一个都不选中，图标方块画默认图标，不报错（V40）。
- [x] 颜色都是外观令牌：`icon` 改成甲简化版的颜色，新加的 `icon-*` 都是可以不给的令牌；样式里没有写死的颜色。
- [x] 页面侧插件接口级别从 2 涨到 3、`minLevel` 抬到 3；仓库里两个演示插件的 `icon` 换成新名字。
- [x] `docs/plugins.md` 有「图标」一节：怎么挑名字、插件自己画的 SVG 照什么规矩、图标表只加不改。
- [x] 现有单测、端到端原样过（只换了认图标的选择器和测试数据里的图标名），报改前改后的条数。

## 设计

动到 `ui`、`sdk` 的导出（插件能用的接口），所以写这一节。

### 要解决的问题

图标是插件接口的一部分：清单的 `icon`、卡片类型、页签、菜单项都写 `@openatelier/ui` 图标表里的名字，`@openatelier/ui` 在共享模块表里、页面上只有一份。换图标集要同时定：名字、画法怎么交给用的地方、完整版要的渐变放哪、颜色怎么进主题、插件接口级别怎么动。

### 接口

```ts
// @openatelier/ui
type IconVariant = 'flat' | 'full' | 'tile'
Icon(props: { name: string; size?: number; variant?: IconVariant }): ReactNode
//   先问 hasIcon：toString 这类原型链上的名字按不认识的画
//   variant 不写是简化版；svg 上 data-icon=<名字>，不认识的 data-missing-icon=<名字>、画默认图标
hasIcon(name: string): boolean            // 照旧
IconDefs(): ReactNode                     // 完整版和带数字的框要的渐变、遮罩；外壳在页面根上挂一份
type IconFrameKind = 'cards' | 'stacked' | 'minimap'
IconFrame(props: { kind: IconFrameKind; count?: number; isLit?: boolean }): ReactNode

// @openatelier/sdk：可以不给的颜色令牌（OPTIONAL_THEME_COLOR_NAMES）新加 icon-* 31 个；
// 简化版的 icon-dim、icon-hi 两套主题各给各的；别的 29 个画在外壳和彩色小卡上、跟明暗无关，
// 两套同值，只写一份（client-core 的 themes/icon-colors.ts，跟 card-type-colors.ts 一个做法）；
// `icon` 的深色值改成甲简化版的 #a2aab6
// PLUGIN_API_LEVELS.page：{ level: 3, minLevel: 3 }
```

- **形状只有一份**：`packages/ui/src/icon-glyphs.ts`，每个图标拆成几层（外形、细节线、开放的线、小点、珠子），路径直接写成 24 格里的 SVG 路径。三种画法只是同几层的三种涂法，写在 `icons.module.css` 里。软件里以这一份为准；设计稿是设计源，改图标先改这里，再回填设计稿。
- **完整版的渐变放在页面根上一份**（`IconDefs`，外壳的 `Workbench` 挂），按 id 引用；每个图标各带一份会让页面上出现几十份同 id 的定义。插件不挂，插件也不用完整版。
- **颜色都是外观令牌**：主题只收颜色值（不收渐变），所以渐变的两端各是一个令牌，状态底（悬停、按下、亮着）用 `color-mix` 从令牌和 `on-tile`、`tile-shadow` 调出来。新令牌放进「可以不给」的那一组（0103 以后加的令牌都放这里），插件写的主题不会因为多了令牌登记不上。
- **线宽按屏幕像素**：跟原来一样不跟着图标缩放，按图标大小换算成 24 格里的线宽。

### 名字：旧名 → 新名

名字用甲的名字，写成仓库原来的短横线写法；调用方一处处改过去，不留旧名的别名。没有对应的旧名不再能画（画默认图标）。

| 旧名（Lucide）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 新名                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `settings`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `gear`                                                   |
| `ellipsis`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `more`                                                   |
| `grip-vertical`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `grip`                                                   |
| `arrow-left`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `back`                                                   |
| `maximize-2` / `minimize-2`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `maximize` / `minimize`（补画）                          |
| `sliders-horizontal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `sliders`                                                |
| `list-tree`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `tree`                                                   |
| `file-text`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `file`                                                   |
| `square-terminal`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `terminal`                                               |
| `sticky-note`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `note`                                                   |
| `layout-grid`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `grid`                                                   |
| `book-open`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `book`                                                   |
| `flask-conical`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `flask`                                                  |
| `circle-alert`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `info`                                                   |
| `triangle-alert`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `alert`（补画）                                          |
| `rotate-ccw`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `undo`（补画）                                           |
| `trash-2`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `trash`（补画）                                          |
| `mouse-pointer-click`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `pointer`（补画）                                        |
| `arrow-down`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `download`（补画）                                       |
| `shapes`（画布菜单「换图标」）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `palette`                                                |
| `layout-dashboard`、`layers`、`map`（浮岛的卡数、叠着、小地图）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 带数字的框 `IconFrame`                                   |
| `square-dashed`（演示卡）、`calculator`（测试卡）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `clipboard`、`checks`                                    |
| 名字不变：`plus`、`x`、`check`、`link`、`search`、`chevron-right`、`chevron-down`、`pencil`、`bot`、`folder`、`folder-open`、`globe`、`house`、`code`、`database`、`rocket`、`braces`、`git-branch`、`package`、`layers`、`server`、`cloud`、`bug`、`palette`、`keyboard`、`laptop`、`puzzle`、`download`、`locate`、`minus`、`arrow-right`、`square`                                                                                                                                                                                                                                  | 同名（后 6 个和 `square` 是补画或默认图标）              |
| 不再有：`anchor`、`blocks`、`bookmark`、`calendar`、`chart-line`、`container`、`copy-plus`、`cpu`、`file-code`、`git-commit-horizontal`、`git-fork`、`git-merge`、`git-pull-request`、`kanban`、`lightbulb`、`list-todo`、`messages-square`、`monitor`、`network`、`notebook-pen`、`pin`、`pin-off`、`play`、`save`、`shield`、`shield-alert`、`smartphone`、`sparkles`、`star`、`table`、`undo-2`、`workflow`、`wrench`、`zap`、`arrow-up`、`arrow-left-right`、`brain`、`chevron-left`、`circle-help`、`copy`、`file-plus`、`list-checks`、`paperclip`、`archive`、`archive-restore` | 画默认图标；这些名字只在旧画布的图标和已卸载的插件里出现 |

新加的名字：甲定稿里有、原来没有的 `panel`、`host`、`send`、`timer`、`clipboard`、`checks`、`grip`、`more`、`gear`、`back`、`sliders`、`info`、`note`、`file`、`terminal`、`tree`、`grid`、`book`、`flask`。

### 补画的 10 个

软件里正在用、甲定稿 46 个里没有的：`alert`（提示条、存储提示、页签问题、联动）、`undo`（恢复默认、恢复名字）、`trash`（删画布）、`minus`（字号步进）、`minimize`（卡片还原）、`arrow-right`（联动的边缘指示）、`locate`（联动定位）、`pointer`（联动挑卡）、`download`（插件页的步骤；原来这个名字不在表里、画的是方框）、`puzzle`（插件卡的默认图标）。照甲的同一套分层画（以简化版为主），并排截图交维护者看过。

### 范围

- **这一份做**：`Icon` 的三种画法、`IconDefs`、带数字的框（卡片、叠着、小地图三种，浮岛上用）；现在的浮岛按钮换完整版 14，卡数、叠着、小地图换成带数字的框；画布方块换方块版的白线，底色照旧；空白页签和设置左栏、缩小时卡片摘要的彩色方块换方块版；别处一律简化版。
- **留给侧边栏那几份（U11、U12）**：侧边栏的样子和截图；缩放框（缩放现在还是「100%」文字）；画布方块的彩色小卡（要等画布有了自己的颜色）；圆点的星芒、提示点（U11 用到时再加，这一份不留没人用的代码）。
- **验收 V20 在这一份只验浮岛按钮和宫格**，侧边栏的截图挪到侧边栏那一份。

### 插件接口级别

图标名是插件接口的一部分，改名、删名照 `plugin-api.ts` 的规矩：页面侧级别从 2 涨到 3，`minLevel` 抬到 3。影响：已经发出去的、带页面那一半的插件都要用新的 sdk 重新打包重发，旧包在新软件上是「插件太旧」。现在发出去的只有演示卡，它已经撤了。

### 考虑过但没选的

- **保留旧名当别名**：插件不用改，但一张表两套名字，旧名指向意思对不上的形状（比如 `map` 指向什么），违反「不留冗余代码」。
- **缺的形状硬套现有的**（`locate` 用放大镜、`download` 用向下的箭头）：意思会走样，补画的代价只是 10 个形状。
- **每个图标各带一份渐变**：不用挂 `IconDefs`，但页面上会有几十份同 id 的定义，渐变按第一份取，换主题时对不上。

### 怎么验证

`packages/ui/src/icons.test.tsx`：名字表一个不多一个不少、三种画法每个名字都画得出、线宽换算、默认图标、完整版用页面根上的渐变、齿轮实心、带数字的框（99+、小地图亮着）。定稿 46 个跟设计源逐条比过路径（一次性的核对脚本，不入库）。其余照「验收记录」。

## 验收记录

| 验收标准                                              | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 全软件是甲、不再依赖 `lucide-react`、三种画法按地方取 | `packages/ui/package.json` 去掉依赖、锁文件跟着删；`icons.test.tsx`「每个名字三种画法都画得出来」；端到端 `tests/e2e/canvas-shell/tabs.spec.ts`、`card-contracts.spec.ts` 按 `svg[data-icon]` 认图标；无头 Chromium 截图亲眼看过浮岛（完整版）、宫格和设置左栏（方块版）、页签和顶部栏（简化版）                                                                                                 |
| 名字表一个不多一个不少；定稿 46 个跟设计源一致        | `icons.test.tsx`「名字表就是定稿 46 个、补画 10 个和默认图标」；46 个的路径用一次性脚本跟设计源逐条比过，全对上（脚本不入库）                                                                                                                                                                                                                                                                    |
| 线宽按屏幕像素算                                      | `icons.test.tsx`「线宽按屏幕像素算」；`packages/workbench/src/workbench.test.tsx`「浮岛（完整版 14）和卡片标题栏（简化版 15）的图标都是 1.5」                                                                                                                                                                                                                                                    |
| 不认识的名字画默认图标、标出名字                      | `icons.test.tsx`「认识的名字写在 data-icon 上；不认识的画默认的圆角方块」                                                                                                                                                                                                                                                                                                                        |
| 浮岛：完整版 14、带数字的框、99+、小地图亮、设置开着  | `icons.test.tsx`「带数字的框」（99+、小地图亮着换渐变）；`icons.test.tsx`「齿轮的完整版是实心件」；`packages/workbench/src/island/island.test.tsx` 按卡数那格拖浮岛照过；截图看过空画布、叠着两张加小地图开着、设置开着三种样子                                                                                                                                                                  |
| 宫格：类型色小卡、方块版、底色取令牌                  | `packages/workbench/src/card/blank-tab.test.tsx`「每种已登记的卡片类型一格」（`--tile-color` 等于主题的 `card-blue`）；截图看过                                                                                                                                                                                                                                                                  |
| 页签按类型色、顶部栏 15 次要色                        | 截图看过（便签页签是黄色浅色图标，当前空白页签底下是选中的蓝线）；`workbench.test.tsx` 线宽那条取的就是标题栏的图标                                                                                                                                                                                                                                                                              |
| 画布图标库 16 个；旧图标画默认（V40）                 | `packages/workbench/src/canvases/canvas-editor.test.tsx`「甲的画布图标库：2 行、每行 8 个」「旧画布存的图标不在库里（V40）」                                                                                                                                                                                                                                                                     |
| 颜色都是外观令牌                                      | `pnpm check` 的「写死的颜色和字号」门禁过；`define-theme.test.ts`「可以不给的令牌（提示色、甲图标的 icon-*）不给照样过」；`themes.test.ts` 深色的 `icon` 是 `#a2aab6`                                                                                                                                                                                                                            |
| 插件接口级别 3、`minLevel` 3；演示插件换名            | `plugin-api.ts`；`apps/web/src/settings.test.tsx`、`general-view.test.tsx` 的「关于」按级别写；`scripts/release/plugin-release.test.ts` 两个演示插件按现在的级别打包、对认这一级的软件算 `minApp`；`local-import.test.ts`「接口级别比软件新」                                                                                                                                                    |
| `docs/plugins.md` 有「图标」一节                      | 文档里看过                                                                                                                                                                                                                                                                                                                                                                                       |
| 现有测试原样过、报条数                                | `pnpm check:quick` 全过；Chromium 端到端改前改后都是 201 条（appearance 3、canvas-shell 118、platform-clipboard 6、plugin-files 2、plugins 10、settings 27、shared-modules 2、storage 32、web-entry 1），`skip` / `fixme` 都是 0，一遍 200 过、1 条（`storage/restore.spec.ts` 里画布图标的期望值还是旧名）改了以后单独重跑过；Mac 客户端 `settings`、`shortcuts`、`window-chrome` 三组 9 条全过 |
