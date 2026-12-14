# 0299 设置：退回上一层不丢位置、按住 Esc 不连退、不卡、清冗余

> **状态：** 已完成
> **分支：** `fix/settings-polish-behavior`

## 背景

主人装了试用版，功能没问题，但觉得设置有点卡。主对话随后派了一次只读审计（工作室文档《设置插件抽取审计（2026-12-13）》，以 alpha `0414aea9` 为准）。这一份修其中第 1、2、7、8、9、10、11、12 条，都是行为不对或冗余，不加新样子；漏做的几样归 0300。

- **退回上一层丢东西**（审计 F1，实测）：设置页把藏起来的层暂停（`setActive(false)`），内核的组件宿主不画暂停的内容，上一层只剩空壳。回来时找不到当初点进去的那一行，焦点落到第一个能点的东西上；滚动位置、视图自己记着的输入也没了。现有单测点的是第一行，焦点落到第一行也能过，所以没抓到。
- **按住 Esc 一路退到关上设置**（F2，实测）：Esc 的处理不看 `event.repeat`。
- **按字面值认全屏命令**（B3）：撞键规则写死 `shortcutIdOf('shell', 'toggleFullScreen')`，内核一改命令名就静悄悄失效。
- **看不见的「当前卡描边」**（R2）：横排卡时代用来标出右边开着哪张的一串（`SettingsNextProvider`、`useIsOpenNext`、插件卡的 `isCurrent`）。现在一次一层，详情开着时列表那一层的视图不在，画的东西永远看不见。
- **小冗余和过时说明**（R1、R3、R5、R6）：3 个没人用的文案键；一条构建测试守着 0270 就改了名的 4 个 id，等于什么都没守；5 处注释写「0276 删」，实际是 0294；还有几处说法过时。「关于」拿本机 host 的接口级别走模型上下文，「主机 › 概览」走主机门面，同一样东西两条路。
- **卡**（P1，审计推测）：快捷键页滚动时量全部分组、逐级查样式，没节流；回上一层整层重挂。主对话要求先量再改。
- **设置单测 import 了 `@openatelier/protocol/testing`**（B5）：插件只许依赖 sdk、ui、testkit。

## 用户场景

1. 你在「外观」页往下滚了一点，点「字体」进去，看完按 ⌘[（或点目录条、按 Esc）回来：「外观」还是刚才滚到的位置，「字体」那一行亮一下、焦点在它上面。从「界面插件」里第三张卡进详情再回来，焦点回到第三张卡上。
2. 在某一层的输入框里写了一半，往下开一层再回来，写的字还在。
3. 按住 Esc 不放：只退一步，不会一路退到把设置关掉（设置稿第 3.4 节「按住不连退」）。
4. 把「全屏」改了名字的内核，设置照样认得出全屏键：别的快捷键拿不走它，撞上了照样说「按了就全屏」。

## 验收标准

- [x] 设置开着时，一页开着的每一层内容都照常画着（不暂停），藏着的层只靠 `inert`、`aria-hidden` 和 `visibility: hidden`；关上设置才都暂停。
- [x] 从不是第一行的那一行点进去再退回来：焦点在那一行，上一层的滚动位置不变，没存的输入还在。有一条单测守着，改之前会挂。
- [x] 键盘连发的 Esc 吞掉，不退；单测守着，改之前会挂。
- [x] 全屏按标记认：外壳命令的声明能写 `isCaughtByWindow`，快捷键清单带出来，内核的全屏写上，设置的撞键规则按标记认，不再按命令名。
- [x] 删掉 ui 的 `SettingsNextProvider`、`useIsOpenNext` 和守它的单测，设置页的 `isOpenNext`，层外面包的那一层，插件卡的 `isCurrent` 和 `aria-current` 样式。
- [x] 删 3 个文案键；构建测试改查 `openatelier.settings/` 前缀；「0276 删」改成 0294；`workbench-context.ts`、`font-choices.ts`、`docs/architecture.md` 的 ui 那一行、`plugin.json` 的简介改对；ui 入口不导出 `downloadPercentOf`；「关于」改读主机门面。
- [x] 卡：改前、改后各量一次，数报主对话（见「量出来的」）。
- [x] 设置单测改从 `@openatelier/testkit` 拿 `testMarketPlugin`、`testPluginList`。

## 设计

### 藏着的层照常画（F1）

修在设置自己这边，不动内核：`SettingsPage.publish` 原来只让最后一层 `setActive(true)`，改成设置开着时每一层都 `setActive(true)`，关上时都 `false`。藏起来本来就由 `settings-layers.tsx` 的 `inert`、`aria-hidden` 和 CSS 的 `visibility: hidden` 管，`visibility` 不会丢滚动位置；视图一直挂着，焦点进来时记下的那一行也一直在，退回来照旧 `returnFocusTo`。

不给内核组件宿主加「藏着但留视图」这种新模式：多一个对外概念，画布用不上。

多留几层活着的代价是它们的模型照常收订阅。设置的层一次最多几层，量下来停在第三层往回退不比第二层慢（见下）。

### Esc 按住不连退（F2）

`useEscapeToStepOut` 碰到 `event.repeat` 照样 `preventDefault`（不让别处再拿去用），但不退。只管 Esc；⌘[ 按住照常连退，最多退到总览页晃一下，不会关掉设置（设置稿只说了 Esc）。

### 全屏按标记认（B3）

- sdk `ShellCommandSpec` 加可选的 `isCaughtByWindow: true`：窗口在页面之前截下它的键（Mac 客户端主进程、浏览器页面的入口先处理全屏）。`CatalogedShortcut` 同名字段，client-core 的快捷键清单从登记的命令带出来。
- 内核 `KERNEL_COMMANDS.toggleFullScreen` 写上它。
- 设置 `shortcut-rules.ts` 删掉 `FULL_SCREEN_ID`：给不了别人看「别的条目里有没有带这个标记、又用着这个键的」，撞上时归谁看两边谁带标记。
- 插件清单不开这一栏：只有内核的窗口级命令能写，插件管不到窗口。
- 改了 sdk 的导出。页面侧第 3 级还没发出去，不涨级，`PLUGIN_API_LEVELS` 的注释记一句。设置给这种键的文案还写「全屏键」：现在带这个标记的只有全屏。

### 删「当前卡描边」（R2）

整串删掉。`SettingsPage.isOpenNext` 没别的调用方；`locate`、`isContentShowing` 留着（`ctx.open.locate` 在用）。CSS 里删的 `.card[aria-current='true']` 全仓搜过，只有插件卡用。

### 小冗余（R1、R3、R5、R6）

- 文案键：`themeDescription`（`messages.ts`）、`pageInstalled`、`problemsTitle`（`plugin-messages.ts`），中英各一份。
- `apps/web/build.test.ts`：正式构建里不该有 `openatelier.settings/` 开头的串（设置的组件 id、页 id 都这么开头）。
- 过时说明：`settings-entry-access.ts`、`shell-page-services.ts`、`shell-page-contracts.ts`、`island.tsx`、`settings-ui.ts` 的「0276」改成「0294 齿轮归设置」；`workbench-context.ts` 不再说有 `SettingsRuntime`；`font-choices.ts` 不再说「下拉框」；`docs/architecture.md` ui 那一行照现在的零件写；`plugin.json` 的简介写全六页、不再说「从浮岛的齿轮打开」（卡上两行放得下，截图看过）。
- ui 入口不导出 `downloadPercentOf`（ui 外面没人用）。
- 「关于」的「还认第几级起」改读主机门面 `hosts.overview(本机).pluginApi.page.minLevel`，跟「主机 › 概览」同一个来源；`AboutLinks` 加 `hosts`，测试里用 `models/testing.ts` 的 `connectedHosts`。外观页自己写的「恢复默认」按钮不动（审计也说可不动）。

### 卡（P1）：量了，不改

用一条临时端到端用例（真设置页 + 测试 host，无头 Chromium）量，经 CDP `Performance.getMetrics` 取布局、样式重算的次数和耗时，加上页内 `performance.now`。每项跑 3 遍取中位数，改前在 alpha `0414aea9`，改后在这个分支上。

#### 量出来的

| 项目                                   | 改前耗时               | 改后耗时               | 改前布局 / 样式重算 | 改后布局 / 样式重算 |
| -------------------------------------- | ---------------------- | ---------------------- | ------------------- | ------------------- |
| 快捷键页滚 40 步（每步隔一帧）         | 683 ms（脚本 3.9 ms）  | 683 ms（脚本 3.5 ms）  | 0 / 0               | 0 / 0               |
| 「外观 › 字体」⌘[ 回上一层，到焦点落下 | 12.4 ms（脚本 3.1 ms） | 12.0 ms（脚本 1.9 ms） | 2 / 8               | 2 / 8               |
| 停在第三层「界面字体」⌘[ 回「字体」    | 12.2 ms（脚本 2.4 ms） | 10.7 ms（脚本 1.9 ms） | 2 / 7               | 2 / 8               |
| 从「外观」点左栏「快捷键」             | 27.8 ms                | 28.6 ms                | 2 / 12              | 2 / 12              |
| ⌘, 关上再打开设置                      | 30.5 ms                | 27.4 ms                | 3 / 14              | 3 / 13              |

滚动 40 步的 683 毫秒就是 41 帧本身的时间。滚动监听确实在跑（每步约 3 次 `getBoundingClientRect`、5 次 `getComputedStyle`），可滚动不会让布局变脏，这些调用不强制重排，脚本一共 3～4 毫秒。浏览器本来就一帧最多派一次 `scroll` 事件，合进 `requestAnimationFrame` 也省不下什么。所以 P1 不改，审计的推测不成立。回上一层改后脚本略少（不再整层重挂），停在第三层回退不比第二层慢；其余几项改前改后在误差里。

测试构建里插件少、快捷键只有几组，量不出主人说的卡。可能的来源（推理，没量）：正式包里快捷键多几倍、插件页卡多；进退一层的滑动是 320 / 200 毫秒，看着像慢。主人再说卡时，在正式包上用同一条用例量。

## 批合时要注意的

画布那一批（`feat/ui-*`，顶 `4b507e0b`）从 0287 叠起，改了 38 个设置文件。这一份跟它都改了的文件：

- `packages/sdk/src/shortcut.ts`、`shortcut-catalog.ts`、`packages/client-core/src/shortcuts/shortcut-catalog.ts`（和单测）、`packages/workbench/src/shortcuts/kernel-commands.ts`：批里 0286 删了 `isCoverable`、改按角色截。这一份在同一处加了 `isCaughtByWindow`，并的时候两样都要留对；设置 `shortcut-rules.ts` 的撞键规则那时要连 `isCaughtByWindow` 一起看（批里没有 0292 的规则）。
- `plugins/settings/src/client/page/settings-layers.tsx`、`registry/settings-page.ts`、`page/settings-testing.tsx`、`messages.ts`、`models/command-risks.test.ts`、`tests/e2e/settings/settings-page.ts`：批里改过设置的层和文案，这一份删了 `isOpenNext` 那一串、改了 `publish`。
- `packages/ui/src/index.ts`、`packages/sdk/src/plugin-api.ts`、`docs/architecture.md`：导出和说明各改了一处。
- `packages/sdk/src/settings-entry-access.ts`、`shell-page-services.ts`、`packages/protocol/src/shell-page-contracts.ts`、`packages/workbench/src/workbench-context.ts`：只改注释。`packages/workbench/src/island/island.tsx` 批里整个删了，并的时候照删；批里 `plugins/sidebar/src/client/settings-anchor.ts` 还写「0276」，要一起改成 0294。

## 留给后面的

- **内核那份 `useAppUpdateView`**（审计 R4、第 10 条）：alpha 上浮岛 `island/use-island-update.ts` 还在用，这一份不动。画布那一批删掉浮岛以后只剩安全模式页 `safe-mode-software.tsx` 在用，到时候改用 ui 那份、删掉内核那份，在批合时或 0294 做。
- **卡**：见上面「量出来的」最后一段。

## 验收记录

单测在 `plugins/settings/src/client/` 下，除非另写。

| 验收标准                       | 怎么验的                                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 藏着的层照常画、关上才暂停     | `registry/settings-page.test.ts`「往下开一层：…上面几层照常跑着、不撤…关上设置才都暂停」「回上一层撤掉最后一层…」                                                                                                                                                                                                               |
| 从第二行进去再回来             | `page/settings-page.test.tsx`「从第二行点进去再退回来：上一层原样露出来，焦点在那一行，滚动和没存的字都在」。变异：`publish` 改回只让最后一层活着，这条挂（藏着的那一层一个按钮都没有、滚动归零）。无头截图看过：从「字体」退回「外观」，那一行亮一下；从插件卡进详情再退回来，焦点在那张卡上（截图不入库，临时用例已进废纸篓） |
| Esc 按住不连退                 | `page/settings-page.test.tsx`「按住 Esc 不连退：键盘连发的那几下不算」。变异：去掉 `event.repeat` 判断，这条挂（退到了总览页）                                                                                                                                                                                                  |
| 全屏按标记认                   | `models/shortcut-rules.test.ts`「按标记认窗口先截的键，不按命令名…」（改了名照样拒、同名没标记的不拒）；client-core `shortcut-catalog.test.ts`「声明里写了 isCaughtByWindow 的（全屏）列出来带着它…」；原有的全屏几条照过                                                                                                       |
| 删「当前卡描边」一串           | 全仓搜 `SettingsNextProvider`、`useIsOpenNext`、`isOpenNext`、`aria-current='true'`（插件卡）都没了；「没人用的代码」门禁过                                                                                                                                                                                                     |
| 小冗余                         | 构建测试 `apps/web/build.test.ts` 改查前缀后过；`views/about-view.test.tsx`「软件版本写三段号…还认最老第几级」改用主机门面后过                                                                                                                                                                                                  |
| 卡                             | 见「量出来的」                                                                                                                                                                                                                                                                                                                  |
| 单测不 import protocol/testing | `rg protocol/testing plugins/settings` 没有了                                                                                                                                                                                                                                                                                   |
