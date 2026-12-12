# 0269 界面框架插件化：设置原样搬成插件

> **状态：** 进行中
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
- [ ] 现有单测、端到端原样过，报改前改后的条数和 `skip` 数。
- [ ] 合进 alpha 以后打起点标签 `major/openatelier.settings@0`（没有它发版的 `plan` 直接失败）。

## 设计

动了 sdk 的导出、组件宿主门面和设置入口契约，所以写这一节。

### 插件长什么样

```text
plugins/settings/
├── plugin.json          kind: system, uiRole: settings, requires.services, contributes.components
├── package.json         依赖 sdk、ui、react；开发依赖 testkit
└── src/client/
    ├── index.ts         apply：拿门面 → 建页签表和设置页 → 登记组件和四个系统页签 → 登记 ⌘F → 提供 settings-entry → 开关时挂面板层
    ├── page/            设置页、面板、卡、导航、搜索、状态条
    ├── registry/        系统页签表、设置页状态
    └── system-tabs/     四个系统页签，原样
```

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

门面上原来只有 `onStatus` 会被服务中介套在调用方的 fiber 上。设置在 `apply` 里还要做三样调了就一直挂着的事：经 `components.mount` 挂卡的内容（模型由内核管，插件停了、崩了它还在，设置页每次新建内容 id，结果是泄漏）、经 `shortcuts.registerCommands` 登记 ⌘F（命令表要报给 Mac 的应用菜单，只能在 `apply` 里登记）、经 `client-config` 订配置。插件的 ctx 上没有 `effect`，插件自己套不了。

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

## 合进 alpha 以后

- **软件为什么还能用**：设置照旧从种子（正式包）或仓库插件（开发版）起，入口、面板、四个页签照旧；壳子只经 `settings-entry` 找它。
- **5173 上能看到什么**：设置看不出变化；「界面插件」里多一个系统插件「设置」。

## 留给后面的

- `components.mount` 的入参不校验（页面侧门面的惯例，0285 审核 S2）：`componentId` 不存在、`params` 不合 schema，要到建模型时才报。设置照内核原来的调法用。
- 系统插件能用别人以后才会挂的 `tabId` 先挂，后来的那一挂就抛（0285 审核 R1）。现在只有系统插件能调、都是自己人；画布也经门面挂时（0274）再看要不要按调用方给 id 分开。

- 设置的新样子、注册机制、`contributes.settingsTabs`：0270。别的插件往设置里注册的口子在 0270 按「设置只管全局公共部分、别的插件注册进来自己画」重做，「组件 · 暂时为空」那一组那时按新机制换掉。
- 「打开时显示」挪给画布：画布变成插件那一份。
- `settings-entry` 的 `reportAnchor` 和浮岛读角标那一路：0276 齿轮变成设置自己的按钮后删。

## 验收记录

| 验收标准 | 怎么验的 |
| -------- | -------- |
