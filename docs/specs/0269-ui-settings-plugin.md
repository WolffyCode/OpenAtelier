# 0269 界面框架插件化：设置原样搬成插件

> **状态：** 已完成
> **分支：** `feat/ui-settings-plugin`

## 背景

设置是第一个真的界面系统插件。前两份已经把路铺好：

- 0283 让设置只经内核门面说话：插件表、外观、快捷键三个门面经 `links` 交给模型；诊断码文案在 `packages/ui`；盖着画布时截键由内核按 `isCanvasCovered` 做；读设置入口的地方在提供方不在时给默认值；测试 host 带种子。
- 0284 给系统插件开了测试钩子 `ctx.testing?.expose`、单测夹具 `@openatelier/testkit/page`、页面侧读写配置的门面 `openatelier.shell/client-config`。

这一份把设置**照现在的样子**整块挪进 `plugins/settings/`：还是现在的横排卡和旧的系统页签表，新样子和注册机制是 0270 的事。挪完以后壳子里没有设置的代码；设置起不来时画布照常，⌘, 开安全模式页。

## 用户场景

1. 开发版、正式包打开，设置跟现在一样：齿轮、⌘, 打开，从齿轮长出来，四个系统页签（通用、外观、快捷键、界面插件），改了照存。
2. 「界面插件」页里多一个系统插件「设置」，能看版本、日志；它是系统插件，停不了、卸不了。
3. 设置插件起不来（坏了、停了）：画布、浮岛照常，齿轮上没有小点；点齿轮、⌘,、菜单「设置…」开安全模式页，在那里能把设置退回上一个、从安装包重新装。
4. 设置插件更新：走「重新载入界面」，不热换。

## 验收标准

- [ ] **插件**：`plugins/settings/` 是 `kind: system`、`uiRole: settings` 的界面系统插件（系统插件默认 `startup` 触发）；只依赖 `@openatelier/sdk`、`@openatelier/ui`，测试另用 `@openatelier/testkit`；插件合规检查过；发版的 `plan` 把它算进种子。
- [ ] **壳子里没有设置的代码**：
  - `packages/workbench/src/settings/`、`overlay/settings-panel.tsx`、`overlay/overlay-frame.tsx`、`component-host/content-title.ts`（都只有设置用）、`packages/client-core/src/settings/` 搬进插件，原处删掉；
  - `WorkbenchRuntime` 不再有 `settingsTabs`、`settings`；
  - `apps/web` 根上装设置的那句、`installSystemSettings`、`systemSettingsLinksOf` 删掉；
  - 弹层状态里浮岛报的齿轮框（`settingsEntryBox`）删掉，改成报给设置入口（见设计「面板从齿轮长出来」）；
  - 仓库 `CLAUDE.md` 第 10 条的例外撤掉。
- [ ] **设置入口**：设置插件提供角色契约 `settings-entry`；浮岛齿轮、⌘,、菜单「设置…」、画布和组件占位上的「去装插件」「安装」「看详情」照旧经它说话，壳子里不写插件 id。
- [ ] **面板层**：设置挂进面板层（`ctx.layers.mount('panel', …)`），只在开着和缩回齿轮的那段挂，缩完撤掉；画布被盖着靠面板层有人，工作台里画设置面板那一路删掉。面板照旧从齿轮长出来、缩回齿轮里。
- [ ] **卡里的内容**：设置的卡经组件宿主门面 `components` 建模型（`mount`）、等模型建好（`whenReady`）、画内容（`render`），不再借画布的 `TabContentView`。
- [ ] **经门面登记的跟着登记的插件撤**：页面侧门面里调了就一直挂着的方法（`components.mount`、`shortcuts.registerCommands`、`client-config` 的 `watch`，连同 `forHost` 回的那一份），服务中介照一张表替调用方记在它的 fiber 上（跟 `onStatus` 一样），插件停了、崩了跟着撤。插件的 ctx 上没有 `effect`，不靠插件自己记得。单测：插件停掉以后它挂的内容撤了（`model(tabId)` 读不到）、登记的命令撤了、改配置回调不再被调。
- [ ] **门面**：设置经 `ctx.services.use` 拿 `plugin-market`、`appearance`、`shortcuts`、`components`、`overlays`、`avoid`、`window`、`notifications`、`client-config`；交给模型的 `links` 不变。
- [ ] **内核运行时**：「设置开着时画布的页签不算活动」改读 `settings-entry`（提供方不在当没开）。
- [ ] **「打开时显示」那一行**暂住设置插件，到画布变成插件时挪给画布，任何时候只有一份。
- [ ] **页面侧契约分包**：`avoid`、`notifications`、`settings-entry`、`storage`、`window` 的契约和设置入口的帮手在 sdk，ui 只留钩子。
- [ ] **依赖表**：0284 给 `workbench` → `testkit` 的临时放行删掉（设置单测带走了）。
- [ ] **测试**：
  - 设置的单测搬进插件，界面测试改用 `@openatelier/testkit/page`；报改前改后的条数。
  - 设置的端到端（`tests/e2e/settings/`）在真插件上照过，附「旧用例 → 新用例」对照表。
  - 设置起不来：画布照常、齿轮没小点；点齿轮、⌘,、菜单「设置…」开安全模式页。
  - 假画布夹具停掉时设置照样打得开，能在「界面插件」里把它退回。
  - 设置插件更新走「重新载入界面」；「起好了」正常报出、软件没误退回。
  - 〔打包〕测试包带设置的种子，打开有设置。
- [ ] **插件的样式**：包里有样式的，加载器 import 之前载同一版的 `page.css`，载完再起；载不进算起不来；停了、换代跟着撤。单测：起来前样式已在、停了撤掉、换代换成新版那份、载不进报 `load-failed`。
- [ ] **设置还在起**：点齿轮、⌘, 先等它，起来了开设置，起不来才开安全模式页；等的时候齿轮是按下的样子。单测和端到端：刚开窗口就点齿轮，开的是设置。
- [ ] **「一个插件都没有」不算系统插件**：空画布的「还没有装插件」、「插件」页签的空状态；系统组照实写装了几个。
- [ ] **界面系统插件换版本（V8）**：不在页里热换；设置里确认的那个窗口确认卡写明「确认后会重新载入界面」、做完整页重载一次；别的窗口只出提示带「重新载入界面」；官方插件照旧热换。端到端：一个窗口在设置里换 → 这个窗口重载、新版起来；另一个窗口只出提示。
- [ ] 现有单测、端到端原样过，报改前改后的条数和 `skip` 数。
- [x] 合进 alpha 以后打起点标签 `major/openatelier.settings@0`（没有它发版的 `plan` 直接失败）：打在 0269 的合并提交 3a71d482 上，已推远端（主对话 2026-12-12）。

## 设计

动了 sdk 的导出、组件宿主门面和设置入口契约，所以写这一节。

### 插件长什么样

```text
plugins/settings/
├── plugin.json          kind: system, uiRole: settings, requires（9 个 openatelier.shell/* 门面）
├── package.json         依赖 sdk、ui、react；开发依赖 testkit、react-dom（视图测试挂 React 根）
└── src/client/
    ├── index.ts             apply：用四个系统页签调 startSettings
    ├── settings-plugin.ts   startSettings：拿门面 → 建页签表和设置页 → 登记组件和系统页签 → 提供 settings-entry → 开关时挂面板层
    ├── page/                设置页、面板、卡、导航、搜索、状态条；⌘F 在面板挂着时登记（settings-keys.ts）
    ├── registry/            系统页签表、设置页状态
    ├── system-tabs.ts       四个系统页签；模型在 models/，视图在 views/
    └── plugins-tab.ts       「插件」页签
```

- `plugin.json` 不写 `contributes.components`：打包时在 Node 里用替身 ctx 跑一遍 `apply`，记下来的登记补进产物清单。所以 `apply` 里只做登记、不调门面的方法（替身门面一调就抛），也不回值（cordis 会把回的对象当 effect）。
- ⌘F（在设置里搜索）不再是壳子的命令，由设置在面板挂着时经 `shortcuts` 门面登记：只在设置里有用，不进 Mac 的应用菜单；快捷键清单里它因此排在最后一组。
- `content-title` 去掉了「按卡片类型找名字」那一步：设置里的卡都没有卡片类型。
- 壳子的测试要设置入口时用 `@openatelier/workbench/testing` 的 `provideTestSettings`：开着时面板层挂一块全窗的「设置」区域，从别处开到哪只记下来。`coveredCornersOf`、`shellPrefKey`、`stubDesktopWindow` 经它和 `@openatelier/testkit/page` 转出，设置插件的测试量面板躲没躲开浮岛、红绿灯用。
- 打包记登记时，`ctx.services.use(契约)` 按契约名记（`requires` 就是这些名字）。

### 设置用的内核东西，搬过去怎么拿

插件只能依赖 sdk、ui、testkit。设置现在直接用着 protocol、client-core、cordis、zustand 和壳子里的文件：

| 现在                                                                                                                   | 搬过去                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `@openatelier/protocol` 的类型和常量                                                                                   | sdk 整个转出 protocol，改从 sdk 拿                                                                        |
| `@openatelier/protocol/testing` 的插件市场夹具                                                                         | testkit 转出                                                                                              |
| `@openatelier/client-core/testing` 的测试帮手                                                                          | 改用 `@openatelier/testkit/page`；还缺的由 testkit 转出                                                   |
| client-core 的 `SettingsPageService`、`SettingsTabRegistryService`                                                     | 只有设置用，跟着进插件；不再继承 cordis 的 `Service`，写成普通类                                          |
| `WorkbenchRuntime` 上的 `settings`、`settingsTabs`                                                                     | 删掉；设置自己建，经插件自己的 React 上下文交给界面                                                       |
| 组件宿主 `ComponentHost` 的 `mount`、`whenReady`、`content`                                                            | 组件宿主门面 `components`：现有的 `definition`、`acceptorsOf`、`model`、`render`，加 `mount`、`whenReady` |
| client-core 的 `isSameJson`、`isShowing`、`revealIn`、`declaredOpenOf`、`describeTab`、`tabCallbackReporter`、`readOr` | 画布也用，挪进 sdk，client-core 原处删                                                                    |
| `TabContentView`                                                                                                       | `components.render(tabId, situation)`                                                                     |
| `useShellService`                                                                                                      | `apply` 里 `ctx.services.use` 拿好，放进插件自己的上下文                                                  |
| `workbench/src/messages.ts` 里设置用的文案                                                                             | 拆进插件自己的文案表；浮岛也写着的「设置」两边各一份                                                      |
| 设置的界面状态用的 zustand                                                                                             | 不是共享模块，插件不加这个依赖：「下次打开时光标放进搜索框」并进设置页状态                                |
| 壳子替设置登记 ⌘F（在设置里搜索）                                                                                      | 插件经 `shortcuts` 门面自己登记，插件停了跟着撤                                                           |

### 共用的几条规则放 sdk

「是不是已经开着同一个东西」（`isSameJson`、`isShowing`）、「打开到它时交代一声」（`revealIn`）、「组件声明的出厂跳转」（`declaredOpenOf`）、「页签叫什么」（`describeTab`、`tabCallbackReporter`、`readOr`）：都是按组件定义算的纯函数，不带 DOM，画布上的页签和设置里的卡用同一套。挪进 sdk，只留一份；画布变成插件时直接用。`isShowing` 读的内容改成组件宿主门面给的 `ReadyComponent | undefined`。

考虑过做成 `components` 门面的方法（`isShowing(tabId, target)`、`reveal(tabId, hints)`）：规则留在内核，但门面变宽，画布的路由每次都要经门面，没选。

### 经门面登记的跟着调用方撤

门面上原来只有 `onStatus` 会被服务中介套在调用方的 fiber 上。设置还要做三样调了就一直挂着的事：经 `components.mount` 挂卡的内容（模型由内核管，插件停了、崩了它还在，设置页每次新建内容 id，结果是泄漏）、经 `shortcuts.registerCommands` 登记 ⌘F（只在设置面板挂着时由视图登记，不进应用菜单）、经 `client-config` 订配置。插件的 ctx 上没有 `effect`，插件自己套不了。

所以服务中介里放一张表，列出页面侧门面里这类方法：`components.mount`、`shortcuts.registerCommands`、`client-config` 的 `watch`（`forHost` 回的那一份一样）。插件调它们时，中介在调用方的 fiber 上登记一个撤销：`mount` 是回的句柄的 `release('closed')`，另两个是回的撤掉函数；调用方自己先撤了就把登记去掉，`mount` 照它给的撤法撤。内核自己调（没有调用方）时不套。以后页面侧契约新加这类方法都进这张表；只在视图的 effect 里订、卸载时清理的订阅不用进。

### 设置自己的状态跟着搬

`SettingsTabRegistryService`（系统页签表、角标）、`SettingsPageService`（开没开、看哪个页签、开着哪些卡）只有设置自己用，进插件，不开门面。插件清单的 `settingsTabs` 字段照旧是保留字，0270 做注册机制时再开。

页签登记表里还有一条第 1 版插件留下的旧路：插件经 `ctx.settingsTabs.register` 往设置里加页签，排在左栏「组件」一组。第 2 版插件的 ctx 里早就没有 `settingsTabs`，这条路走不到，搬家时删掉（连同 sdk 的 `SettingsService` 和 cordis 上 `ctx.settings`、`ctx.settingsTabs` 的声明），登记表只留系统页签。**删的只是旧路，不是不要插件往设置里注册**：设置只管全局公共部分，别的插件注册进来自己画（三种位置、清单静态写），这套新的注册口子由 0270 按这个模型重做。「组件 · 暂时为空」那一组这一份照旧静态画，看起来不变，到 0270 按新机制换掉。

内核运行时用到「设置开没开」的两处（设置一开，画布上的页签就不算活动）改读 `settings-entry`：订用 `subscribeSettingsOpen`，读用 `isSettingsOpenNow`，提供方不在当没开。这两个帮手不带 React，client-core 又不能依赖 ui，所以跟 `withSettingsOrSafeMode`、`toggleSettingsOrSafeMode`、`closeSettingsIfOpen` 一起放在 sdk，ui 只留 `useIsSettingsOpen`、`useSettingsEntryBadge` 两个钩子。

### 设置入口契约 1.1

- 现在由壳子提供，改成设置插件 `ctx.services.provide(settingsEntryContract, …)`；只有担 `settings` 角色的系统插件能提供。
- 加 `reportAnchor(box: PixelRect | null)`（风险：读）：齿轮此刻在哪（视口坐标），面板从它长出来、缩回它里面。浮岛在提供方在线时报，提供方来了重报一次。
- **这是过渡**：0276 齿轮变成设置自己往侧边栏插的按钮以后，设置自己知道齿轮在哪，`reportAnchor` 连同浮岛读角标那一路一起删。

### 挂进面板层

- 面板层有人时画布层整块 `inert`、画布的键截下（0281、0283），所以设置只在开着和缩回齿轮的那段挂：开的时候 `ctx.layers.mount('panel', render)`，缩回去的动画播完撤掉。
- 面板让开浮岛和红绿灯照旧：`avoid` 的框和边、`window` 的红绿灯高度，都是门面。

### 配置

- 组件模型拿的是画布的 ctx，`ctx.config` 照旧，按插件身份核：设置是系统插件，能写核心分类（通用、外观、快捷键）。
- `apply` 里要读配置的地方（外观页的搜索读外观配置、快捷键页的搜索读键盘设置）用 `client-config` 门面，只读不订；要订也由服务中介记在插件的 fiber 上（见上一节）。

### 安全模式和起不来

0267、0283 已经铺好：提供方不在时齿轮没小点，点了、⌘,、「设置…」都开安全模式页，齿轮的样子不变。设置插件里出的错由内核按层的错误边界兜住，只换掉面板层。

### 打包和种子

设置带 `uiRole: settings`，发版的 `plan` 就把它算进种子；没有起点标签 `major/openatelier.settings@0` 时 `plan` 直接失败，所以合进 alpha 以后马上打。测试 host 放界面系统插件包时带种子（0283），设置一进 `plugins/`，端到端就跑在真插件上，接假市场的用例也不会把它删掉。

### 插件的样式由加载器载入

搬过来以后头一次在真插件上跑，才发现页面从来不载插件包里的 `page.css`：打包会出这个文件，清单的 `parts` 里也有 `style`，可加载器只 import `page.js`（演示卡的样式也一直没生效）。设置的面板、左栏、搜索框全靠自己的 CSS Modules，在真插件上面板就贴在左上角、没有框。

- 加载器 import 入口之前，包里有样式的先载同一版的 `page.css`、等它载完，入口模块求值和 `apply` 画第一帧时样式已经在；载不进跟 import 不上一样算起不来（`load-failed`）。
- 样式记在插件的 fiber 上：插件停了、崩了、换代都撤，新一代的那份先载好再撤旧的。
- 载样式这一下由入口注入（浏览器里插 `<link rel="stylesheet">`，`apps/web/src/plugin-style.ts`），测试换成记账的假的。前端文件名 `page.js`、`page.css` 归 protocol 的 `PLUGIN_PAGE_FILES`，打包脚本、加载器、测试共用。

### 设置还在起时点齿轮先等

真插件起来要几百毫秒，这段时间设置入口还没人提供。照 0283 的规矩，点齿轮、按 ⌘, 就开了安全模式页，页上写「设置」插件打不开，可它其实正在起。Mac 客户端更明显：本机 host 在页面起来以后才拉起，机器忙时要十几秒，这之前页面跟 host 还没握手，版本组还没来。

- 版本组控制器记各角色还在不在起，交给工作台运行时；担角色的契约没有提供方、角色还在起时，门面状态是 `starting`，不是 `missing`。
  - 本机 host 还在连时，各角色都算在起：入口说这个窗口有本机 host（Mac 客户端的 preload、开发页面给了来源）、还没登记上，或者登记了、还没握过手、也没被拒。握手最多等 30 秒，过了当连不上。
  - 握手以后按组定：组里有担这个角色的插件、加载器还没给出结果才算。「有了结果」按插件 id 认、不按代数认：组里记的是第 N 代、加载器起的是第 N+1 代时也算。组员最多等加载器起动超时（10 秒）再加 10 秒，过了没结果（加载器没起它）也算有了结果。所以 `starting` 一定有尽头。
- 只在 sdk 的 `withSettingsOrSafeMode` 一处判断：`starting` 先等，起来了照做，起不来才开安全模式页。等的时候再来的操作取代前一个，起来以后只做最后一次：连按两下 ⌘, 不会开了又关，先按 ⌘, 再点「看详情」开到详情。
- 「在不在等」按门面记，浮岛齿轮订它：点齿轮、按 ⌘,、从菜单开的，等的时候齿轮都显出按下的样子（`aria-busy`）。
- 上限放在版本组（client-core）里、不放在 sdk 的等待里：sdk 是不认运行环境的核心包，没有计时器；门面状态到点离开 `starting`，等待跟着按当时的状态走。

### 「一个插件都没有」不算系统插件

设置自己就是装着的系统插件，算上它就再也不会「一个插件都没有」。空画布正中的「还没有装插件」、「插件」页签的空状态都只算系统插件以外的；系统组照实写「装了 1 个，共 1 个」。插件列表给插件表的那几样加上 `kind`。

### 界面系统插件换版本：确认的窗口重载一次，别的窗口提示

方案定的是界面系统插件更新走「重新载入界面」、不在页里热换（V8），这一份做：

- 触发器碰到起过的插件换了版本或代数，先问版本组：是组里担角色的，旧的照跑，这个窗口里不再起新的；不是的照旧停旧起新（官方插件的卡在页里热换）。
- 在设置里确认的那个窗口：确认卡上勾着界面系统插件时写「确认后会重新载入界面」；host 换好、注册表换了代，这个窗口说一句「<角色>换好了版本，正在重新载入界面」，整页重载一次。确认卡的每一项带上它担的角色（`role`，可选字段，host 按产物清单填），插件市场在确认发出之前就记下这个窗口要换的界面系统插件（host 推来的注册表可能先到），host 回错就撤掉。
- 别的窗口：不重载，出「<角色>有了新版本，重新载入界面后生效」，带「重新载入界面」。
- 安全模式页（内核自己确认）不算：它照旧自己数改了几处，用户点「重新载入界面（n 处改动）」。插件表和市场门面因此按调用方建（`pluginMarketProviderOf`）。

### 配置怎么到界面：挪进内核页面

配置变成会变的界面语言、键盘设置（`liveKeyboard`、`liveLocale`、`LiveWorkbench`）从 `apps/web` 挪进 `@openatelier/workbench`，页面入口和 `@openatelier/testkit/page` 共用一份：设置的界面测试在测试页面上也看得到改了语言、改了键马上生效。`apps/web` 只剩全屏入口那一半。`testkit/page` 加 `appVersion`、`systemLanguage`，有配置时跟页面入口一样起外观。

## 合进 alpha 以后

- **软件为什么还能用**：设置照旧从种子（正式包）或仓库插件（开发版）起，入口、面板、四个页签照旧；壳子只经 `settings-entry` 找它。
- **5173 上能看到什么**：设置看不出变化；「界面插件」里多一个系统插件「设置」。

## 留给后面的

- `components.mount` 的入参不校验（页面侧门面的惯例，0285 审核 S2）：`componentId` 不存在、`params` 不合 schema，要到建模型时才报。设置照内核原来的调法用。
- 系统插件能用别人以后才会挂的 `tabId` 先挂，后来的那一挂就抛（0285 审核 R1）。现在只有系统插件能调、都是自己人；画布也经门面挂时（0274）再看要不要按调用方给 id 分开。
- 加载器 `apply` 起不来（`apply-failed`）的插件，fiber 不撤，样式和别的 effect 一起留到下一次起或卸掉（一审 R1）。0265 起别的 effect 就是这样，样式只是跟着走；「崩了跟着撤」在这个意义上是「下一次起的时候撤」。
- 版本组只在握手时发。重连时 host 发来新组，跟这个窗口里照跑的旧版对不上时，`handleReplaced` 找不到组员、回假，会走热换（一审 R2，要重连和换版本碰在一起）。跟「组和注册表的代数不同步」是同一类问题。
- 组员 20 秒的上限按「加载器 10 秒 + 起之前 10 秒」算。开发版仓库插件头一次构建要是落在握手以后、又碰上机器忙，可能超过 20 秒，到点就开安全模式页（复审 R4）。跟这份之前一样，不比原来差，真碰上再调。
- 「有了新版本」的提示只在整页重载时清。用户在别的窗口先升上去、再退回到这个窗口正在跑的那一版，提示还挂着（一审 R3，边角）。
- 演示卡的样式随 page.css 第一次生效：合进 alpha 后在 5173 上看一眼演示卡没变样。

- 设置的新样子、注册机制、`contributes.settingsTabs`：0270。别的插件往设置里注册的口子在 0270 按「设置只管全局公共部分、别的插件注册进来自己画」重做，「组件 · 暂时为空」那一组那时按新机制换掉。
- 「打开时显示」挪给画布：画布变成插件那一份。
- `settings-entry` 的 `reportAnchor` 和浮岛读角标那一路：0276 齿轮变成设置自己的按钮后删。

## 验收记录

| 验收标准                       | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 插件                           | `plugins/settings/plugin.json`：`kind: system`、`uiRole: settings`；`pnpm check:quick` 里的插件合规检查、依赖表过；发版 `plan` 算进种子由 0268 的 `planSeeds` 守着（按 `uiRole` 算），起点标签合进 alpha 后主对话打                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 壳子里没有设置的代码           | `workbench/src/settings/`、`overlay/settings-panel.tsx`、`overlay-frame.tsx`、`component-host/content-title.ts`、`client-core/src/settings/` 都 `git mv` 进插件，原处没了；`WorkbenchRuntime` 没有 `settings`、`settingsTabs`；`installSystemSettings`、`systemSettingsLinksOf`、`settingsEntryBox` 删了；仓库 `CLAUDE.md` 第 10 条的例外撤了                                                                                                                                                                                                                                                                                                                                                                                                         |
| 设置入口                       | 壳子里只有 `settingsEntryContract`，不写插件 id；`settings-entry-of.test.ts`（插件）、`settings-entry-late.test.tsx`、`island.test.tsx`、`tab-body.test.tsx`（壳子用假设置入口）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 面板层                         | `settings-panel-layer` 的单测：开着、缩回齿轮那段挂，缩完撤；`island.test.tsx`、`canvas-shortcuts.test.tsx`：面板层有人时画布截键、Esc 不还原放大的卡（做过变异：去掉 `!isCovered` 这条就挂）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 卡里的内容                     | `registry/settings-page.test.ts` 用假组件宿主（`createTestComponents`）；内核组件宿主的同类用例在 `client-core` 的 `component-host.test.ts`（换占位、建不起来能重试、卸掉回占位，「占位跟着插件表」这条从设置挪回来）、`open-router.test.ts`（画布上的卡用 `next` 被拒 `wrong-place`，从设置挪回来）；「画布只读时设置照样开」不用再测：设置挂内容不给存储，`isReadOnly` 恒假（`component-host.ts:178`），也不走打开服务的只读闸门                                                                                                                                                                                                                                                                                                                    |
| 经门面登记的跟着撤             | `page-services.test.ts` 的 `FIBER_BOUND` 那几条（`mount`、`registerCommands`、`watch` 连 `forHost`），做过变异                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 门面、内核运行时、分包、依赖表 | `pnpm typecheck`、依赖表检查过；`workbench-runtime.test.ts`「设置开着时画布上的页签暂停」改读设置入口；`check-dependencies.ts` 和 `architecture.md` 里 workbench → testkit 的放行删了                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 插件的样式                     | `page-activator.test.ts`「包里有样式」「换代」「样式载不进」「入口 import 出错」「import 回来时已经作废」5 条（做过变异：去掉跟着 fiber 撤样式那一行就挂 2 条；去掉 import 出错、作废时撤样式，各挂对应的 1 条）；`apps/web/src/plugin-style.test.ts` 2 条（真浏览器里载完生效、撤掉不生效、载不进拿掉 `<link>`）；端到端「设置浮在压暗的画布上…离窗口四边至少 56」在真插件上过                                                                                                                                                                                                                                                                                                                                                                       |
| 设置还在起                     | `settings-entry-access.test.ts` 5 条（等、起不来开安全模式页、再点不另排、后来的取代前一个、「在不在等」开始和结束都通知）；`ui-group.test.ts` 5 条（握手前算在起、握手后按组定；入口说有本机 host 还没登记；被拒、握手超时不算；第 N+1 代有了结果也算；组员到上限不算），做过变异（去掉这四处各挂对应的用例）；`shell-services.test.ts` 3 条（门面 `starting` → `missing`/`online`）；`page-activator.test.ts` 2 条（角色在起、起好了或起不来都不算）；端到端 `settings.spec.ts`「刚开窗口、设置还在起就点齿轮」（压着设置的 `page.js` 不给）、「还没跟本机 host 握手就按 ⌘,」（压着到 host 的套接字，做过变异：握手前不算在起就挂）；Mac 客户端 `shortcuts.spec.ts`「⌘, 打开设置」、`window-chrome.spec.ts`「开着设置拖窗口」一开窗口就按，照原样过 |
| 一个插件都没有                 | `workbench.test.tsx`「空画布正中」加了只有系统插件的那一步；`plugin-pages.test.ts`「只装着系统插件」；端到端 `plugins-tab.spec.ts` 两条改成「装了 1 个，共 1 个」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 界面系统插件换版本（V8、V16）  | `ui-group.test.ts` 3 条（别的窗口提示、这个窗口重载、不是组里的照旧热换）；`page-activator.test.ts`「版本组里的设置换了代」；`plugin-market-service.test.ts` 2 条（记下勾着的界面系统插件；勾掉的、内核确认的不记，host 回错撤掉）；`kernel-facades.test.ts`「插件确认的重新载入界面、内核确认的不算」经 `pluginMarketProviderOf` 建的门面验（做过变异：`caller !== undefined` 换成真就挂）；`plugin-confirm.test.ts`「确认后会重新载入界面」；端到端 `ui-system-plugins.spec.ts`：真设置加假画布两版，在设置里把画布退回上一个版本，确认的窗口重载换上旧版，另一个窗口只出提示、照跑新版、旧版没起起来（这一条同时验 V16：画布由假夹具担时设置照样打得开、能在「界面插件」里把它退回）；官方插件热换由 `demo-card-lifecycle.spec.ts` 照旧守着        |
| 设置起不来（V5）               | 端到端 `safe-mode.spec.ts`「设置起不来（V5）」：画布照常、齿轮没有小点，点齿轮、按 ⌘, 都开安全模式页；菜单「设置…」跟 ⌘, 同一条路，由 Mac 客户端 `safe-mode.spec.ts` 守着                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 打包                           | `pnpm test:bundled-seeds`：新测试包的种子里放真的设置插件，第一次打开设置从种子装上（`origin: bundled`、用自带的 0.1.0-beta）、点齿轮打得开；原有的退回、再升上来几步照过。新包第一次打开就照常起来、没被退回                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 设置的单测搬进插件             | `plugins/settings/` 里：模型、几何、搜索 147，登记表和设置页 25，入口 4，视图 41，框架 26，面板 11，摆放 22，系统页签 2，系统页签页面 13（apps/web 搬来，在测试页面上照旧看改语言、改键马上生效）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 现有单测、端到端原样过         | 单测静态数（`*.test.ts(x)` 里行首的 `test(`、`it(`，含 `.each`、`.skipIf`）：alpha c3161359 4571 → 分支 4603，`skip`、`skipIf` 3 → 3；`pnpm check:quick` 全量过（结果见送审报告）。端到端夹具改了两处：同一个数据目录再起 host 时，同一份包已经放过就不再放（`demo-card.spec.ts`「关掉软件再打开」，设置进了整次运行的界面系统插件包以后撞 `already-placed`）；测试 host 收尾先撤路由、再停 host（刚 goto 完就结束的用例，页面还在经路由取插件文件，转发半路被掐断算成失败）。端到端见下表                                                                                                                                                                                                                                                            |
| 合进 alpha 以后                | check:merge 在分支上跑、钩子核对；合并后 `pnpm check:last` 看                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

端到端在真插件上照过（`pnpm test:e2e tests/e2e/settings tests/e2e/safe-mode tests/e2e/plugins/ui-group.spec.ts`）。旧用例 → 新用例：

| 文件                                 | 旧用例 | 现在                                                                                                                                                  |
| ------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settings/appearance-tab.spec.ts`    | 6 条   | 原样过                                                                                                                                                |
| `settings/appearance.spec.ts`        | 2 条   | 原样过                                                                                                                                                |
| `settings/saved-settings.spec.ts`    | 8 条   | 7 条原样过；「没连上后台：值不变，说一句为什么」改成「开着设置时后台断了」：设置是 host 上的插件，不连 host 就没有设置，所以先连上、开着设置再停 host |
| `settings/plugins-tab.spec.ts`       | 6 条   | 4 条原样过；「0 个插件」两条的系统组改成「装了 1 个，共 1 个」（设置自己），「还没有装插件」照旧                                                      |
| `settings/settings.spec.ts`          | 5 条   | 原样过；加「刚开窗口、设置还在起就点齿轮」「还没跟本机 host 握手就按 ⌘,」                                                                             |
| `settings/ui-system-plugins.spec.ts` | —      | 新：V8、V16                                                                                                                                           |
| `safe-mode/safe-mode.spec.ts`        | 4 条   | 原样过；加「设置起不来（V5）」                                                                                                                        |
| `plugins/ui-group.spec.ts`           | 7 条   | 原样过（假界面系统插件担角色）                                                                                                                        |

跟方案、交接的出入（送审时一并报）：⌘F 只在设置面板挂着时登记、不进应用菜单、排在快捷键清单最后一组；`plugin.json` 不写 `contributes.components`；`content-title` 去掉按卡片类型找名字；插件多了开发依赖 `react-dom`；`coveredCornersOf` 等经 `workbench/testing`、`testkit/page` 转出；打包记登记按契约名记；`page.css` 由加载器载入；设置还在起时点齿轮先等（含握手之前，上限在版本组里）；「一个插件都没有」不算系统插件；配置到界面挪进 `workbench`；设置不经 `ctx.testing` 交测试接口（没有调用方，删了）。
