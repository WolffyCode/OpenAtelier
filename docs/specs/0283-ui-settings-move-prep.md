# 0283 界面框架插件化：设置搬家前准备

> **状态：** 已完成
> **分支：** `feat/ui-settings-move-prep`

## 背景

0269 要把设置整块搬成系统插件（`plugins/settings/`）。插件只能依赖 `@openatelier/sdk`、`@openatelier/ui`、`@openatelier/testkit`，可设置现在直接用着几样只有壳子里才有的东西：

- 插件市场（「界面插件」页整个靠它）；
- 主题和外观（外观页、搜索）；
- 全部命令和快捷键的列表（快捷键页、搜索）；
- 诊断码的文案表（放在设置自己的文案里，安全模式页、组件占位也要）。

另外有几件事，设置一搬走就会坏：

- 设置挂进面板层以后，它自己那几层快捷键会跟内核「面板截下画布键」那一层抢同一个槽（0265 解冲突审核 J1）；
- 读设置入口的钩子在渲染时直接调门面，提供方不在就抛（0264 审核 S1）；
- 端到端里接假市场的测试 host，会把不在假总清单里的系统插件删掉，设置一成插件就被删。

这一份先把这些都备好：设置还在壳子里、**行为不变**，但只经这些门面说话。0269 再整块搬，只剩挪代码和测试。

## 用户场景

1. 合进 alpha 以后，软件看起来跟现在一样：设置、界面插件页、外观、快捷键照常。
2. 安全模式页上，起不来的原因从诊断码变成一句话。

## 验收标准

- [x] 现有单测、端到端原样过，报改前改后的条数和 `skip` 数。
- [x] 内核开了三个页面侧门面（复审后又加了安全模式页服务，见设计），只给系统插件；设置改经它们拿，不再直接用壳子里的服务：
  - `openatelier.shell/plugin-market`：本机 host 的插件表、确认卡，和往它发操作（包住现有的插件市场服务）；
  - `openatelier.shell/appearance`：主题列表、现在的外观，变了通知；
  - `openatelier.shell/shortcuts`：加全部命令和键的列表，变了通知。
- [x] 安全模式页也改经 `openatelier.shell/plugin-market` 门面，跟设置用同一份。
- [x] 诊断码「码 → 一句话」的表只在 `packages/ui` 有一份，设置、安全模式页、组件占位都从那里拿；安全模式页起不来的原因写成一句话。
- [x] 设置开着、或者面板层有人时，内核按键分发自己在最外面截下画布的键；设置那几层的快捷键照常。`coveredCanvasScope` 删掉。
- [x] 读设置入口的钩子（开没开、角标）在提供方不在时给默认值（没开、没有角标），不抛；提供方回来了跟着变。
- [x] 测试 host 能带种子目录起（`startTestHost({ seedsDirectory })`）。放界面系统插件包时同时带上这几个包的种子目录：接假市场的 host 不删它们，版本组的 `requiredRoles` 是它们担的角色。种子清单复用发版脚本写的那一份，不另写。

## 设计

### 三个门面

规则写在 protocol 的 `shell-page-contracts.ts`，登记进 `SHELL_PAGE_CONTRACTS`，都是 `SYSTEM_ONLY`。

| 门面                                    | 方法                                                                                                                       | 风险 | 接口类型在哪                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---- | ----------------------------------------------- |
| `openatelier.shell/plugin-market` 1.0   | `view()` 现在的插件表和确认卡；`subscribe(listener)`                                                                       | 读   | `@openatelier/sdk` 的 `PluginMarketApi`         |
|                                         | `call(方法, 入参)`：往本机 host 的 `openatelier.shell/plugins` 发一个操作（装、更新、停用、卸载、确认……），入参带 `hostId` | 特权 |                                                 |
| `openatelier.shell/appearance` 1.0      | `themes()` 主题表；`current()` 现在的外观；`subscribe(listener)` 两样哪个变了都通知                                        | 读   | `@openatelier/sdk` 的 `AppearanceApi`           |
| `openatelier.shell/shortcuts` 1.1 → 1.2 | 加 `list()` 全部命令和键、`subscribe(listener)`                                                                            | 读   | `@openatelier/ui` 的 `ShortcutsApi`（原来就在） |

- **只给系统插件。** 外观门面现在只有设置用，先只开给系统插件：可见性从最小开始，以后真有官方、个人插件要读外观，再把 `allow` 放宽，放宽不破坏谁；反过来收窄就会弄坏已经在用的插件。插件表门面能装、卸插件，快捷键门面能改键，本来就只给系统插件。
- **插件表门面不另存状态。** 包住页面已有的 `PluginMarketService`：`view` 就是它的 `current()`，`call` 转给它。页面侧的插件机制还没起时（只测外壳）没有它：`view` 回「没连上」，`call` 回 `UNAVAILABLE`。类型 `PluginMarketView`、`PluginMarketMethod`、`PLUGIN_MARKET_NOT_CONNECTED` 从 client-core 挪进 sdk，跟 `PluginMarketApi` 放在一起，插件也能用。它们是页面上拼出来的样子，不是线上的格式，所以不放 protocol（一审 S4）。
- **两个新门面的接口放 sdk，不放 ui。** 主对话定的规矩（一审 S4）：页面侧契约的接口里不带 DOM、React 类型的放 sdk，带的放 ui，钩子一律在 ui；写进了 `docs/plugins.md`。设置的模型按 `tsconfig.core.json` 编（没有 DOM、JSX，跟插件的模型一样），也只能用 sdk 里的。快捷键门面的 `setPageScopes` 带 `Element`，留在 ui，模型只要 `list`、`subscribe` 两个，用 sdk 的 `ShortcutCatalog` 里同名的那两个。已经在 ui、又不带 DOM 的 5 个（avoid、notifications、settings-entry、storage、window）由 0269 挪。
- **实现在 client-core 一份。** `pluginMarketFacadeOf`、`appearanceFacadeOf`（`client-core/src/plugins/kernel-facades.ts`）：工作台挂内核服务、testkit 的 `createTestAppearance` 造测试用的门面都用它，不写两份。

### 设置怎么拿：links

照示例卡片插件的做法：门面在装设置时拿好，经 `links` 交给建组件和模型的那几个函数（`appearanceModelOf(links.appearance)`、`pluginsListModelOf(links.pluginMarket)`、`createShortcutGroupModel(platform, links.shortcuts)` 这样），模型自己不再从 ctx 拿 `pluginMarket`、`themes`、`appearance`、`shortcuts`。

- 这一份设置还在壳子里，`links` 由 `apps/web/src/main.tsx` 经工作台的 `systemSettingsLinksOf(runtime)` 从内核门面拿（`runtime.shellServices.kernelFacade(契约)`）。
- 0269 搬进插件以后，`links` 改由插件的 `apply` 经 `ctx.services.use(契约)` 拿，模型一行不用改。
- 装设置要的 ctx 服务少了 `appearance`（现在要 `components`、`config`、`app`、`open`）。

### 安全模式页

`useSafeModeMarket` 改用 `useShellService(pluginMarketContract)`，跟设置的「界面插件」页是同一个门面。

### 诊断码文案

- 表在 `packages/ui/src/diagnostic-text.ts`：`diagnosticMessages`（中英各一份，键就是码），`diagnosticTextOf(文案, 诊断, 补充)` 按码填参数、原因码再查一次，`useDiagnosticText()` 在界面里用。设置 `plugin-messages.ts` 里 `diag:*` 那些删掉。
- 安全模式页「起不来」那一行原来写码，现在写这句话。
- 组件占位（`component-host/tab-content.tsx`）原来自己拼「启动超时」那一句（工作台文案 `pluginStartTimeout`、`START_TIMEOUT_CODE`），现在也走这张表，那两样删了。占位第二行的字跟着这张表的写法：比如前端部分入口坏了，第二行原来只有原话「入口坏了」，现在是「启动时出错：入口坏了」；第一行「<插件> 起不来」不变。

### J1：盖着画布时截下画布键

- 原来设置自己那几层里垫一层 `coveredCanvasScope`、面板层有人时 `usePanelLayer` 也 `setPageScopes` 一层，两处抢同一个槽。
- 现在工作台按键分发的 `collectScopes` 自己加：画布被盖着（弹层服务的 `isCanvasCovered`，0281 开的：设置开着、含缩回齿轮的那段；面板层有人；安全模式页开着）时，在正显示那一页登记的几层外面加这一层。盖着时画布自己不登记，槽里只会是设置的那几层或者空的。`covered-canvas.ts` 删掉，那两处也删掉。
- 起初按「设置开没开、面板层有没有人」判，设置缩回的动画途中设置已经算关上、画布还盖着，这一小段画布的键不截（一审 S1）。0281 先合进 alpha，0283 并 alpha 后改按 `isCanvasCovered` 判，补了「设置缩回动画途中 ⌘= 截下、不缩放」的测试（`canvas-shortcuts.test.tsx`，改回旧判法会挂）。
- 安全模式页开着时它那一层挡在最上面，下面照样垫上正显示那一页的几层和截下画布键那一层：它们声明了的键截下、不做事，⌘D、⌘= 不落到浏览器或 Mac 客户端的默认行为上（合前审核 P1，0267 起就有的缝；测试在 `canvas-shortcuts.test.tsx`，改回去会挂）。

### 读设置入口的钩子

`useIsSettingsOpen`、`useSettingsEntryBadge` 先看门面的 `status()`：不是 online 就回默认值（没开、没有角标），订 `onStatus`，提供方来了再订它的变化。工作台别处读设置开没开的也一样（一审 M1）：链接提示（`links/open-feedback.tsx`）读用 `isSettingsOpenNow`、订用 `subscribeSettingsOpen`；浮岛齿轮跟 ⌘, 一样走 `toggleSettingsOrSafeMode`，设置入口不在时开安全模式页（齿轮不算键盘开的，不把光标放进搜索框）。「先回到画布」的操作（切画布、新建画布、开更新面板、浮岛的返回按钮）关设置用 `closeSettingsIfOpen`：设置入口不在或者没开就什么都不做（复审 R1）。要经设置做的插件操作（空画布和空宫格的「去装插件」、组件占位的「安装」「看详情」）走 `withSettingsOrSafeMode`，跟 ⌘, 一样：设置入口不在时开安全模式页（设置起不来时插件的事只能在那里处理），不调门面、不从点击处理里抛（复审后主对话定）。

### 安全模式页服务

画布只经内核服务说话（0274 以后它是插件，只有 `ctx.services`），要开安全模式页就得有一个内核服务（复审后主对话定）：

| 门面                              | 方法                                                                     | 风险 | 接口类型在哪                        |
| --------------------------------- | ------------------------------------------------------------------------ | ---- | ----------------------------------- |
| `openatelier.shell/safe-mode` 1.0 | `open(reason)`：开内核画的安全模式页，`reason` 先只有 `settings-missing` | 安全 | `@openatelier/sdk` 的 `SafeModeApi` |

- 只给系统插件；实现是内核的 `safeModeServiceOf`，页面入口的 `safeModeOf(runtime)` 也用它。
- 服务自己核两件（合并前审核 N1、N2）：原因只收 `settings-missing`，别的记一条工作台日志、不开、不抛给插件（以安全模式启动、画布起不来由内核自己开，插件开出来就是盖满、换不掉的页）；设置入口此刻在线就不理。设置好好的时候谁也开不出这一页，有毛病的插件反复调也困不住人。
- `withSettingsOrSafeMode`、`toggleSettingsOrSafeMode` 在 ui（收设置入口和安全模式页两个门面）：⌘,、菜单「设置…」、浮岛齿轮、画布的「去装插件」、组件占位的「安装」「看详情」都走它，只有这一份。

### 测试 host 带种子

- `scripts/plugins/testing/write-seeds-fixture.ts`：testkit 起子进程调它，它调发版的 `writeSeedsDirectory`（跟 `seeds` 作业、打带种子的测试包同一个函数），用测试钥匙签。
- 整次端到端运行开头打好界面系统插件包以后，同时写好它们的种子目录，包清单和种子目录一起交给 worker。仓库里还没有带 `uiRole` 的系统插件，没有包时不写种子，host 不带种子，跟现在一样。
- `startTestHost` 放这些包时带上这份种子；`seedsDirectory` 选项能换成别的种子（线 2 画布批用）。不放这些包时不带种子，免得版本组多要角色。
- `startHostWithPlugins` 加 `seedsDirectory`：带种子时也交更新上下文（host 要清单公钥才核种子），经 `OPENATELIER_SEEDS_DIRECTORY` 交给 host。

### 放哪一份

- 诊断码文案挪进 `packages/ui`：放这一份。安全模式页现在就要用，设置还在壳子里也能从 `packages/ui` 拿。
- 测试帮手 `connectedPluginMarket` 挪到内核能用的地方：放这一份。插件表门面在这一份开，它的测试帮手跟着门面走。

### 留给 0269

- 整块搬家、设置挂进面板层、提供 `settings-entry` 角色契约、改用内核组件宿主画页、删根上装设置那句、撤 `CLAUDE.md` 第 10 条。
- 测试钩子经 ctx 开的约定：0269 写进 `docs/testing.md`，第一个实现由画布批做。
- 页面侧契约里不带 DOM、React 类型、还在 ui 的 5 个（avoid、notifications、settings-entry、storage、window）挪进 sdk，ui 只留钩子（一审 S4，主对话定）。

## 验收记录

- 检查：`pnpm check:quick` 全量 15 项全过；Chromium 端到端全量 213 条全过，0 条 `skip`、0 条重试。
- 条数（`vitest list`）：单测 3243 → 3257（一审后 3248 → 3252，复审后 3257；并 alpha 带进来的另算）；端到端（`playwright test --list`）213 → 213。两边都没有 `skip`。
  - 复审后新加 5 条，都做过变异：设置入口不在时从浮岛的画布列表切画布照常（R1）；点「去装插件」经内核的安全模式页服务开安全模式页、不抛；安全模式页服务只收「设置入口不在」、入口在线时不开（N1、N2）（这三条在 `settings-entry-late.test.tsx`）；设置缩回动画途中 ⌘= 截下（S1）；安全模式页开着时 ⌘D、⌘= 截下（P1）（这两条在 `canvas-shortcuts.test.tsx`）。
  - 一审后新加 4 条：设置入口晚到时工作台照样画、齿轮开安全模式页（`settings-entry-late.test.tsx`，M1）；面板层有人时截下画布的键（`window-layers.test.tsx`，S2）；带种子的 host 接不列它的假市场、重起后还在，不带种子的对照组被移除（`ui-system-plugins.test.ts`，S3）；页面侧契约的方法不写 `allow`（`kernel-contracts.test.ts`，S5）。M1、S2 做过变异：去掉对应的改动就挂；S3 带了不带种子的对照组，证明这条路确实会删。
  - 新加：诊断码表 2 条（`packages/ui/src/diagnostic-text.test.ts`，其中「每个码都有一句话」那条从设置的 `plugin-messages.test.ts` 挪来）、读设置入口的钩子 1 条、内核门面 2 条（`kernel-facades.test.ts`）、测试 host 带种子 1 条（`ui-system-plugins.test.ts`）。
  - 改了期望的：组件占位第二行的字（`tab-body.test.tsx`，见上面「诊断码文案」）；内核契约表加上三个新的页面侧服务（`kernel-contracts.test.ts`）；装设置缺服务时日志只写 `config`（外观改经门面，不再要 `appearance`）。
- 设置、安全模式页、界面插件页的端到端都原样过，看不出变化。
