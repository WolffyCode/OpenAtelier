# 0300 设置：补上设置稿里漏做的

> **状态：** 已完成
> **分支：** `feat/settings-missing-bits`

## 背景

工作室审计《设置插件抽取审计（2026-12-13）》查出设置稿里有几样在 0270～0292 几份需求之间掉了，没人做也没人记（审计第 2.3 节 F3～F7）。这一份补第 3、4、5、6 条，第 13 条挑划算的做。主对话 2026-12-13 定：照推荐做，搜索结果不按页分组；机器名只在本机界面上显示，不写进日志、诊断信息和拷贝出去的文字。0299 一审的两条建议（S1、S2）并进这一份。

## 用户场景

1. 打开设置，左栏「主机」下面写「MacBook Pro 本机」，后面一个绿点；后台断了，点变红；正在连变蓝；版本对不上变黄。悬停写「「MacBook Pro」已连接」之类。目录条第一节写「主机 · MacBook Pro」，右头「跟主机走」的点也跟着变，悬停写「存在「MacBook Pro」上…」。
2. 点「主机」组名进总览页，最上面是这台主机：名字、「这台设备上，跟客户端一起起停」，右边状态点和「已连接」。
3. 改过「通用」或「快捷键」里的设置，左栏这一页后面一个蓝点，总览页那一行右边写「改过 2 项」「改过 1 条」；改回默认，点就没了。
4. 搜「苹方」，结果里有「PingFang SC 苹方」，位置写「外观 › 字体 › 界面字体」；回车一层层开到挑界面字体那一层，那一个亮一下。搜「浅色」能搜到主题那一格，右边写「暂时停用」。搜「数据目录」能开到「主机 › 概览」，那一行亮一下。
5. 「界面插件」已安装最下面左边「从本地导入…」、右边「拷贝插件版本信息」，拷的就是「主机 › 概览」的诊断信息；市场最下面「插件从哪来：github.com/WolffyCode/OpenAtelier」，右边「管理来源」灰着。一组装了 17 个，先露 12 个，下面「显示其余 5 个」。
6. 左栏最上面「← 回到画布 ⌘,」；把「打开设置」改成别的键，这里跟着变。
7. 「系统 › 关于」的插件接口写「主机第 2 级（认第 2 级起）· 页面第 3 级（认第 3 级起）」。
8. 组件组还空着时，点组名进总览页，「去「主机 › 界面插件」看装了什么」是个按钮，点了开到「界面插件」。

## 验收标准

- [x] host 握手报机器名：Mac 上是用户给电脑起的名字（`scutil --get ComputerName`），别的系统、读不到时是内核主机名。客户端收下，主机门面的概览带 `name`。不写日志，诊断信息和拷贝的文字里没有。
- [x] 左栏主机那一行、目录条第一节、「跟主机走」的悬停写机器名；没连上过写「本机」。状态点：已连接绿、正在连接蓝、连不上红、版本对不上黄。
- [x] 主机组总览页最上面是这台主机的头。
- [x] 「通用」「快捷键」改过设置时左栏蓝点，总览页那一行写改过几处。
- [x] 搜索补上候选字体（开到挑字体那一层、亮那一个）、主题每一格、「主机 › 概览」的连接、版本、数据目录、拷贝诊断信息（亮那一行）。不按页分组。
- [x] 「界面插件」页底两行；来源由 host 报，设置不写死；一组超过 16 个先露 12 个。
- [x] 第 13 条做了四样：「回到画布」旁的键、主机总览页的头、组件空页的按钮、「关于」两级。
- [x] 0299 一审 S1：Esc 连发被截下（`preventDefault`）有测试。S2：上面几层的视图还挂着、`isFocused` 为假，往 window 上挂监听的视图要自己按它停，写进 `SettingsPage` 注释和 `docs/plugins.md`。
- [x] 改界面的地方无头截图逐张看过、跟设计稿比过；改布局的地方有位置断言。

## 设计

### 机器名（E1）

- `welcome` 加必填的 `hostName`，照 0288 加 `dataDirectory` 的做法，原处加、不升协议号：host 和客户端一起发。
- host-core 新文件 `computer-name.ts`：Mac 上读 `scutil --get ComputerName`，照内部引擎的做法。内核主机名来自 DHCP、反查 DNS，可能是 `UNKNOWN`。别的系统、scutil 失败、读超过 1 秒、读出空的都用 `os.hostname()`（0300 一审 S1：host 起来要等它，不能让它挡住）。`createHost` 跟读 `hostId` 一起读，只读一次。
- 客户端连接信息 `hostName`（没连上过是 `null`，断线保留）；主机门面 `HostOverview` 加 `name`。sdk 第 3 级还没发，`PLUGIN_API_LEVELS` 注释里记。
- 设置的 `SettingsHost` 加 `name()`、`state()`，页面用 `useLocalHost()` 读；状态点是 `page/host-dot.tsx` 的 `HostDot`，按 `data-state` 上色。
- 不进日志、诊断：host 启动那条日志不带它，`diagnosticsOf` 不收它。端到端核过「拷贝诊断信息」里没有它。

### 蓝点（E3）

- `models/changed-badge.ts` 的 `changedBadgeOf(count, unit)`：没改过是 `null`，改过是蓝点，总览页那一行写「改过 n 项 / 条」。
- 「通用」数语言、打开时显示跟默认不一样的几项（`isChangedGeneralItem`，跟页上那一行的「改过」同一个判断）。「快捷键」数改过的条（`changedIdsOf`，跟索引底下、「全部恢复默认」同一个）。
- 登记表原来一登记就订各页的角标信号源。「通用」「快捷键」的信号源订的是配置的 `watch`，打包时 `apply` 在替身 ctx 里跑，替身门面没有 `watch`，一订就挂。改成有人订角标时才订、最后一个走了都退掉：打包时没人看角标，运行时齿轮、左栏一订就接上。

### 搜索（E4）

- 候选字体：`views/font-choices.ts` 收成一份 `FONT_CANDIDATES`，挑字体那一层和搜索都用它。每个候选一项：`path` 开到 `font-choice`，`hints` 是 `{ row: 字体名 }`。挑字体那一层的模型原来 `reveal` 什么都不做，改成记下要亮的那一个，那一行用 ui 的 `useSettingsReveal` 亮。
- 主题：`themeTilesOf` 的每一格一项，写「正在用」「暂时停用」，点了跟「主题」那一项一样滚到那一排。
- 「主机 › 概览」：模型加 `reveal`，几行接 `revealCount`；交 `hostOverviewSearchItems`，版本右边写握手报的。
- 顺带修了 0270 起就有的样子问题：结果名字拆成命中、没命中几段时，几段直接放在竖排里各占一行。包一层排在同一行，补了同一行的位置断言。

### 「界面插件」页底（E5）

- 插件列表加 `source`（`PluginList.source`），由 host 的 `PluginDownloads.source()` 给。格式在 `release-http.ts` 的 `releaseSourceOf`：站点加仓库、去掉协议，测试的假服务写它自己的地址。一次启动里不变，不进增量。
- 「拷贝插件版本信息」：列表模型加 `copyVersions`（要亲手点），拷 `diagnosticsOf(列表)`，跟「主机 › 概览」的「拷贝诊断信息」、安全模式页同一份。拷贝和日志卡的「拷贝日志」收成一个 `copyToClipboard`。
- 「管理来源」灰着，悬停写「以后能加别人发布的总清单」。
- 收起：`FoldedCardGrid`，只在已安装的分组里用（市场排序和「显示更多」是以后的事）。展开不记住。原来已安装最下面那块带底色的「从本地导入…」换成页底那一行。

### 第 13 条（E6）

- 「回到画布 ⌘,」：打开设置那条外壳命令的声明从内核挪到 sdk 的 `TOGGLE_SETTINGS_COMMAND`，内核登记它，设置用 ui 的 `useShellShortcutLabel` 读它现在的键。设置不按命令名认，跟 0299 的全屏一个道理。
- 主机组总览页的头：设置零件的一行，标题是机器名，右边状态点和一句状态。
- 组件空页：那句话拆成说明和按钮，按钮开到「界面插件」。
- 「关于」：状态里 `minApi` 换成 `hostApi`（主机那一侧的范围、页面这一侧认第几级起），从主机门面读；没连上过只写「页面第 3 级」。拷贝的版本信息多一行 `plugin-api-host`。

## 跟方案的出入

- 状态点「还没连上过」按正在连接（蓝）画：设置稿没写这一种。
- 「通用」的蓝点数了「打开时显示」：它暂住在设置里，画布那一批会挪走（见下）。

## 批合时要注意的

画布那一批（`feat/ui-*`，顶 `4b507e0b`）跟这一份都改了的文件有 25 个。要紧的几处：

- `plugins/settings/src/client/models/general.ts`：批里 0282 把「打开时显示」挪给画布。并的时候 `generalBadgeSourceOf` 只数语言，`GENERAL_ITEMS` 跟着批里的改。
- `packages/workbench/src/shortcuts/kernel-commands.ts`、`packages/sdk/src/settings-entry-access.ts`：打开设置的声明挪进了 sdk，批里改过内核命令表（0286），并的时候 `openSettings` 引 `TOGGLE_SETTINGS_COMMAND`，别再写一份。
- `packages/client-core/src/plugins/kernel-facades.ts`、`packages/sdk/src/shell-facades.ts`、`packages/protocol/src/plugins.ts`、`packages/host-core/src/plugins/market/plugin-list.ts`：这一份加了 `hostName`/`name`、`source`。批里侧边栏要是读主机门面，也会拿到这两样。
- `plugins/settings/src/client/registry/settings-registry.ts`：角标改成有人订才订。批里侧边栏齿轮订设置入口的角标（`gear-hint.ts`），这一条照样成立。
- 别的设置文件（`messages.ts`、`system-tabs.ts`、`settings-plugin.ts`、`registry/settings-page.ts`、各测试）是同一处一起改，照文件逐段并。

## 留给后面的

- 第 13 条没做的两样：双指往右滑时左边那个圆（纯动效，约 0.3 单位）；设置起不来时齿轮上的红点（齿轮在浮岛，批里在侧边栏，归 0294）。
- 主对话定、主人照推荐的两件，这一份不做：设置写死的画布 5 个手势先留着（审计 B1）；设置的 ⌘F、⌘[ 等画布那一批合完再收进清单（审计 B2）。
- 内核那份 `useAppUpdateView`（0299 记过）。
- 左栏窄的时候主机那一行照旧整行藏起来；设置稿要它只剩图标和状态点。0300 以前就这样，没改。

## 验收记录

单测在 `plugins/settings/src/client/` 下，除非另写。

| 验收标准             | 怎么验的                                                                                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 握手报机器名         | host-core `computer-name.test.ts`（读到的去空白；读出空的、出错、一直读不完都退回内核主机名，到点就不等）；`apps/host/src/protocol.test.ts` 握手那条核 `hostName` 不空；client-core `kernel-facades.test.ts` 概览带 `name`；端到端 `about.spec.ts` V41 核诊断信息里没有机器名   |
| 左栏、目录条、状态点 | `page/settings-page.test.tsx`「三组；…主机组写机器名和「本机」、带状态点…」；端到端 `settings-registry.spec.ts` V41 断线、重连时点的 `data-state` 跟着变，V15 目录条写机器名                                                                                                    |
| 主机总览页的头       | 同上那条单测；无头截图看过                                                                                                                                                                                                                                                      |
| 蓝点                 | `models/changed-badge.test.ts`；`system-tabs-page.test.tsx`「左栏「通用」「快捷键」改过设置时后面一个蓝点…」；`registry/settings-registry.test.ts`「角标的信号源有人订角标时才订…」                                                                                             |
| 搜索                 | `models/fonts.test.ts`「每个候选字体一项…」；`models/appearance.test.ts`「「外观」第一层：主题…每一格各一项…」；`system-tabs-page.test.tsx`「搜候选字体…」（同一行的位置断言：撤掉那层包装就挂）、「搜主题的选项、「主机 › 概览」的行…」（数据目录、版本两行都核亮了，一审 S2） |
| 页底、收起           | `views/plugins-view.test.tsx`「已安装最下面「拷贝插件版本信息」…」「一组超过 16 个先露 12 个…」；host-core `release-source-name.test.ts`                                                                                                                                        |
| 第 13 条四样         | `page/settings-page.test.tsx`「「回到画布」旁写打开设置现在的键，用户改了键跟着变」（一审 M1：改成写死 ⌘, 就挂）；`views/about-view.test.tsx` 两级那两条；`system-tabs-page.test.tsx`「组件组空着时…是个按钮…」                                                                 |
| S1、S2               | `page/settings-page.test.tsx`「按住 Esc 不连退：键盘连发的那几下截下、不退」；`registry/settings-page.ts` 注释、`docs/plugins.md`                                                                                                                                               |
| 截图                 | 无头截图逐张看过，跟设计稿比过：主机总览页、组件空页、「关于」、已安装页底、市场页底、搜索结果、挑字体那一层亮、主机概览亮、收起的一组。截图和临时用例不入库，已进废纸篓                                                                                                        |
