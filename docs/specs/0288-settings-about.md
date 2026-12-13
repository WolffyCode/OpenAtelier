# 0288 界面框架插件化：设置的「系统 › 关于」和「主机 › 概览」

> **状态：** 已完成
> **分支：** `feat/settings-about`

## 背景

0270 把设置换成了新框架，0287、0288 是照设置稿第 9.1 节切出来的后两份（0270 开工核第 3、4 节）。这一份做两页：

- **系统 › 关于**：软件更新从浮岛挪进设置（设置稿第 4.5 节，主人 2026-12-10 定）。状态和动作经 0291 开的页面侧门面 `openatelier.shell/client-app-update`，跟浮岛是同一个内核服务。浮岛上的更新按钮这一份不动，0275 删。
- **主机 › 概览**：本机这台主机的连接、版本、跑着的后台、数据目录、拷贝诊断信息（设置稿第 4.6.2 节）。

另外几件跟着挪，都是主对话 2026-12-12 定的：

- 软件更新的文案和规则从 workbench 挪进 `packages/ui`，浮岛、安全模式页、「关于」、Mac 主进程的应用菜单用同一份。
- `diagnosticsOf` 挪进 sdk，安全模式页和概览共用。
- 握手的 `welcome` 加 `dataDirectory`；「在访达中显示」走桌面桥，显示哪个目录由主进程定。
- 应用菜单「检查更新…」由内核接，开到「系统 › 关于」并查一次。这件不能落：0275 删浮岛更新按钮以后，菜单的打开请求原来只有浮岛在听，按钮一删就没人接了；0288 要在画布那一批合进 alpha 之前合。

## 用户场景

1. 你点开设置的「系统 › 关于」：头上是版本和通道、插件接口级别、构建、许可证，「拷贝版本信息」；下面「软件更新」一节，写着上次什么时候查的，能「检查更新」。有新版本时列出这一版之后的更新内容，点「更新」开始下，下好了点「重启并安装…」，往下一层确认，确认按钮一直贴在这一层底边。
2. 有新版本时，设置左栏「关于」后面有一个蓝点；出错、位置不对时是黄点。系统组总览页「关于」那一行写「有新版本 x」。
3. 你在 Mac 的应用菜单点「检查更新…」：设置打开、开到「关于」、马上查一次。设置起不来时开安全模式页（它有软件那一节）。
4. 在浏览器调试页里，「重启并安装…」「回到…」灰着，写「只能在 Mac 客户端里装」。
5. 你点开「主机 › 概览」：本机写「后台跟客户端一起起停，不走网络」，版本跟软件同一版（「去更新」开到「关于」）；下面列这台主机上跑着的后台，点一行进它在「界面插件」里的详情；再下面数据目录和「在访达中显示」（Mac 客户端里才有）；最后「拷贝诊断信息」。本机连不上时整页是 0270 的占位。

## 验收标准

- [x] 「系统 › 关于」的头：版本和通道、插件接口级别、构建（带提交号的版本才有）、许可证，「拷贝版本信息」拷版本、通道、构建号、插件接口级别。「通用」页不再有「版本」「接口级别」两行。
- [x] 「软件更新」一节照设置稿第 4.5 节两张表画全部状态（没连上、不检查、正在检查、已是最新、发现新版本、下载中、已下好、检查失败、下载核对失败、位置不对三种；装不了的原因、版本被撤回、一次性提示和上次换包结果、回到上一个版本、没留上一个版本），按钮照表；文案和浮岛同一份。
- [x] 「重启并安装…」「回到…」往下开一层确认：照 `confirmationLines` 写几句（画布会不会清空用门面的 `isCanvasClearedByInstall`、`isCanvasClearedBySwapBack`），底部「取消」「重启并安装」（退回是「回到这一版」）贴底，窗口再小都点得到；点了写「正在准备安装…」、两个按钮灰着；主进程拒了回到「关于」，最上面写原因；那一版不再可装（撤回、上一个版本没了）时自己退回「关于」。
- [x] 浏览器页面里（门面 `canInstall()` 为假）「重启并安装…」「回到…」灰着，写「只能在 Mac 客户端里装」。
- [x] 左栏「关于」后面的点：颜色照门面的 `signal`（蓝、黄），不提醒时没有；系统组总览页「关于」那一行写「有新版本 x」或「要看一眼」。
- [x] 应用菜单「检查更新…」：设置开到「系统 › 关于」，调一次 `check(true)`；设置入口不在时开安全模式页。单测守着工作台这一半，Mac 客户端端到端真点菜单看「关于」打开、开始查。浮岛不再接菜单。
- [x] 「主机 › 概览」：连接（本机那句）和版本（「去更新」开到「关于」）；跑着的后台（这台主机上主机侧系统插件的版本、状态，每行「看详情」开到「界面插件」里它的详情，跟那一页里点卡走同一个 `openPluginDetail`）；数据目录（`welcome.dataDirectory`）和「在访达中显示」（只在有桌面桥时出）；「拷贝诊断信息」（跟安全模式页同一份 `diagnosticsOf`）。重启后台标「以后」。
- [x] 「在访达中显示」由主进程按它起 host 时的数据目录显示，页面不传路径。
- [x] 更新的文案和规则只有 `packages/ui` 一份，经不带 React 的子路径 `@openatelier/ui/update-text` 给 Mac 主进程；依赖门禁证明这个子路径连同它 import 的东西不带 React。
- [x] 浮岛的更新按钮、面板，安全模式页的软件一节照旧（文案从 ui 引）。
- [x] 读软件更新门面的钩子 `useAppUpdateView` 在 ui 一份（侧边栏齿轮上的小点和设置共用，0275 改用它）。
- [x] 插件里按深路径 import 共享模块（比如 `@openatelier/ui/update-text`），`pnpm check:deps` 就拦下，跟打插件包时被拒是同一份规矩。

## 设计

### 文案和规则进 ui

- `packages/workbench/src/app-update/update-text.ts`（`updateMessages`、`confirmationLines`、`updateStatusLineOf`、`downloadPercentOf`），client-core 的 `changesSince`，挪进 `packages/ui/src/app-update/update-text.ts`。`ui` 的出口加 `./update-text`，主入口也转出。workbench 的出口 `./update-text` 删掉。
- `update-panel.tsx` 里的 `isStillOffered`（连同 `UpdateTarget`）挪进 sdk（`app-update-target.ts`）：设置「关于」的模型也要它，模型不带 DOM、引不了 ui 主入口；插件又只能按共享模块的名字 import（`scripts/plugins/build-plugin.ts`），`@openatelier/ui/update-text` 这种深路径打包时不认。它不带文案，是一条软件更新状态上的规则，跟 0291 放进 sdk 的 `AppUpdateView` 一类。
- `apps/desktop` 的依赖加 `@openatelier/ui`（`workspace:*`），原来只为引更新文案的 `@openatelier/workbench` 去掉；`scripts/check-dependencies.ts` 的依赖方向表跟着加。
- **证明不带 React**：依赖门禁加一张「不带 React 的入口」表（先只有 `@openatelier/ui/update-text`），从入口文件顺着相对 import 走完，碰到 `react`、`react-dom` 或 `.tsx` 就报错。单测：表里的入口真 import 了 React 会被抓到。

### `diagnosticsOf` 进 sdk

`diagnosticsOf(list, context)`：`context` 是放在最前面的几行（安全模式页放 `safe-mode: <原因>`，概览不放），后面软件版本、插件接口级别、总清单、每个装着的插件；没连上写 `host: not connected`。安全模式的原因类型留在 workbench。

### `welcome.dataDirectory`

- `welcomeFrameSchema` 加 `dataDirectory: z.string()`（必填）。照仓库规则 12 原处改，不升协议号、不加能力项（先例 0265、0286）。
- host-core 的连接在握手时填 host 的数据目录；client-core 的连接信息（`HostConnectionInfo`）加 `dataDirectory`（没连上过是 `null`）。

### 主机门面往里加（只加不改）

```ts
interface HostOverview {
  readonly version: string;
  readonly isSafeMode: boolean;
  readonly dataDirectory: string;
  readonly pluginApi: { readonly host: PluginApiRange; readonly page: PluginApiRange };
}
interface HostsApi {
  // 0270 的 localId、state、subscribe 不动
  /** 这台主机握手时报的；没连上过是 undefined。 */
  overview(hostId: HostId): HostOverview | undefined;
  /** 能不能在访达里显示这台主机的数据目录：本机、而且在 Mac 客户端里。 */
  canRevealDataDirectory(hostId: HostId): boolean;
  /** 在访达里显示：显示哪个由主进程定。@throws UNAVAILABLE：不是本机、没有桌面桥 */
  revealDataDirectory(hostId: HostId): void;
}
```

跑着的后台不放进主机门面：插件列表归插件表门面（「界面插件」页、安全模式页都读它），概览从它的列表里取主机侧的系统插件。

### 桌面桥

- 不另开桥：preload 已有的 `openatelierLocalHost`（本机 host 的地址就从它拿）加 `revealDataDirectory()`，经 IPC 发给主进程；主进程收到后 `shell.openPath(hostHome())` 打开数据目录本身（数据目录是点开头的隐藏目录，用 `showItemInFolder` 在上一级里选中它，访达默认看不见，一审 S5），只认应用自己的页面（跟 `revealApp` 一样核来源）。浏览器页面里没有这座桥。
- 页面入口把它作为 `revealLocalDataDirectory` 交给运行时（`desktopOptionsOf`，跟软件更新入口一起），主机门面按它做：没有就 `canRevealDataDirectory` 为假、`revealDataDirectory` 抛 `UNAVAILABLE`。

### 菜单「检查更新…」

- 工作台（内核）在 `runtime.appUpdate.onOpenRequest` 上听：收到就 `withSettingsOrSafeMode(设置入口, 安全模式, (entry) => entry.open({ to: 'about' }))`，并 `check(true)`。
- 设置入口的去处 `SettingsEntryDestination` 加 `{ to: 'about' }`：page 侧契约上次发版没有，原处改不升号。
- 浮岛的 `useIslandUpdate` 不再听菜单（按钮和面板照旧，0275 删）。

### 「关于」和「概览」在设置里

- 设置自己的两页：`openatelier.settings/about`（系统组，排在快捷键后面）、`openatelier.settings/host-overview`（主机组，排在界面插件前面）。不进开放给别的插件挂的页表。
- 「关于」的模型订门面的 `view`；装的进度（正在准备、被拒的原因）放在模型里，确认那一层关了再开还看得到。确认那一层是往下开的一层（`pushed`），目录条「系统 › 关于 › 重启并安装 x」。
- 「下载」「重启并安装」「回到这一版」点下去直接调门面，中间不 await 别的：页面的亲手点只认 1 秒内（0291 一审 R2）。
- 左栏的角标加一种「点」，带颜色（蓝、黄）和一句 `summary`，设置自己的，不进契约。系统组总览页每页那一行，角标带着这句话就写在右边（「关于」写「有新版本 x」，有提醒但没有要装的新版本写「要看一眼」）：点和这句话是同一个信号，不另开一路订阅。

### 读软件更新门面的钩子

`useAppUpdateView(appUpdate)` 放 ui（`shell-services/client-app-update.ts`），`useSyncExternalStore` 订门面的 `subscribe`、读 `view()`。线 2 的 0275（侧边栏齿轮上的小点）原来自己写了一份，0288 先合、放进 ui，0275 并 alpha 时删掉自己那份。「关于」页是模型订门面、视图读模型，不用这个钩子。

### 插件里不许深路径 import 共享模块

打插件包时 `scripts/plugins/build-plugin.ts` 拒共享模块的深路径（0241），可快检不打包：设置「关于」的模型曾引 `@openatelier/ui/update-text`，`check:quick` 全过，到端到端起 host 打包才炸。规矩从 build-plugin 抽到 `scripts/plugins/shared-modules.ts`（共享模块名单 + `deepSharedImportProblemOf`），打包和依赖门禁（`checkPluginSharedImports`）都照它判；门禁只查进包的源文件（`isPackagedSource`，跟发布单元同一份）、只算按值导入，测试文件和 `import type` 不算。

## 留给后面的

- **发版自更新脚本**：`scripts/release/update-install-e2e.ts:345` 点的是缓存着的旧版（`CACHED_RELEASES.firstBeta`，0.0.1-beta）里浮岛上的更新按钮，换上的新版只核「报起好了」，所以这一份和 0275 都不用改它。等把缓存的旧版换成已经没有浮岛更新按钮的那一版时，这一步就点不到了，到时候要改成打开设置、点「系统 › 关于」里的「更新」「重启并安装…」和确认（谁换缓存谁改）。
- 「主机 › 概览」的重启后台、远程主机的连接方式和「这台设备怎么连它」：设置稿标「以后」。
- 「关于」头上的应用图标和按通道的软件名（设置稿第 4.5 节「OpenAtelier Beta」）：页面侧的 `ctx.app` 没有软件名，要加得改插件上下文，这一份没画。
- 浮岛的确认卡还自己按画布格式号算「画布会不会清空」（`update-panel.tsx`），没读门面算好的：0275 整个删掉浮岛的更新面板，画布那一批合进来就没了（一审 S1）。
- 页面里的 `openatelierLocalHost.revealDataDirectory` 同一页的第三方插件代码也摸得到，绕过页面侧门面的「只给系统插件」；跟 `revealApp` 这些桥原来的做法一样，效果只是开访达，以后桥收口时一起考虑（一审 R1）。
- 工作台 `app-update/use-app-update.ts` 还有一个同名的 `useAppUpdateView(entry)` 直接读内核服务，跟 ui 那个读门面的是两份；0275 删浮岛以后只剩安全模式页在用，到时候改成 ui 那份（一审 R2）。
- 「关于」的「上次检查」以打开这一页的时刻算，页一直开着就一直写同一句；跟浮岛一样（一审 R3）。

## 验收记录

| 验收标准                                           | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 「关于」的头、拷贝版本信息、「通用」不再有版本     | `about-view.test.tsx`「软件版本写三段号和通道小标……」「本机 host 没报插件接口……」「构建：只有带提交号的版本才有这一行」「本机开发构建：写出提交号」；`system-tabs-page.test.tsx`「左栏三组……「关于」写着版本、接口级别和许可证」；端到端 `tests/e2e/settings/about.spec.ts`「V17「系统 › 关于」……」点「拷贝版本信息」读剪贴板（在可信点击里写）、「通用」里没有「版本」「插件接口」                                                                                                                                                                        |
| 「软件更新」一节的全部状态和按钮，文案和浮岛同一份 | `packages/ui/src/app-update/update-rows.test.ts`（副句照设置稿：下载中、两种失败、上一个版本、被撤回，一审 S3；有新版本、下好了、下载中、失败、位置不对、上一个版本、检查更新能不能点）；`about-view.test.tsx`「没连上本机后台：只写这一句」「有新版本：写哪一版和更新内容……」；端到端 about.spec.ts 里测试 host（开发版）报「不检查更新：…」                                                                                                                                                                                                              |
| 确认那一层                                         | `system-tabs-page.test.tsx`「点了「重启并安装」等回话时换到别的页，主进程拒了：那一页不动……」（一审 M1；去掉那道「这一层还在」的核，这条挂，做过变异），同一条里核目录条写「重启并安装 x」、被拒写「没能重启并安装：<原因>」（一审 S3）；`models/about.test.ts`「画布会不会清空照门面算好的写；点了先写正在准备……」「主进程拒了：回到「关于」，原因留着……」「那一版不再可装（撤回了）：自己退回「关于」；点取消也退回」；`about-view.test.tsx`「下好了点「重启并安装」：往下开确认那一层」；`packages/sdk/src/app-update-target.test.ts`（那一版还在不在） |
| 浏览器页面里装、退回灰着                           | `about-view.test.tsx`「浏览器页面里：「重启并安装」灰着，写只能在 Mac 客户端里装」；端到端 about.spec.ts 写着「只能在 Mac 客户端里装」                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 左栏的点、总览页那一行                             | `system-tabs-page.test.tsx`「软件更新该提醒时……」里核读屏念得到点（念「有新版本 x」，一审 S6）；`models/about.test.ts`「不提醒时没有；有新版本是蓝点、写哪一版；要看一眼的是黄点……」；`system-tabs-page.test.tsx`「软件更新该提醒时（需求 0288）：左栏「关于」后面蓝点、系统组总览页那一行写有新版本……」（去掉总览行的那一句，这条挂，做过变异）；端到端 about.spec.ts 不提醒时左栏没有点                                                                                                                                                                  |
| 菜单「检查更新…」                                  | `settings-entry-of.test.ts`「打开到「界面插件」、一个插件的详情、「系统 › 关于」……」（设置入口 `{ to: 'about' }`，一审 S4，开到别处这条挂，做过变异）；`packages/workbench/src/app-update/check-updates-menu.test.tsx`「菜单点了：设置开到「系统 › 关于」，手动查一次」「设置入口不在（没人担设置）：开安全模式页……照样查一次」；Mac 客户端 `tests/desktop/app-update-menu.spec.ts`「点「检查更新…」：设置开到「系统 › 关于」并查一次……」真点菜单，「关于」那一层出来、写「不检查更新：…」                                                                 |
| 「主机 › 概览」                                    | 后台的状态跟「界面插件」卡片同一种写法（一审 S2）；`models/host-overview.test.ts`「跑着的后台：只列装着的、主机侧有东西的系统插件」；`kernel-facades.test.ts`「概览（需求 0288）……」；`system-tabs-page.test.tsx`「设置照样打得开……系统组四页和主机「概览」点开都有内容」；端到端 about.spec.ts「V41「主机 › 概览」……」：本机那句、版本、没有跑着的后台、数据目录就是测试 host 的数据目录（握手报的）、浏览器里没有「在访达中显示」、拷贝诊断信息读剪贴板、「去更新」开到「关于」                                                                          |
| 「在访达中显示」由主进程定                         | `kernel-facades.test.ts`「在访达里显示数据目录（需求 0288）：只有本机、而且在 Mac 客户端里；别的回 UNAVAILABLE、不调主进程」；Mac 客户端 `tests/desktop/app-update-menu.spec.ts`「「主机 › 概览」的「在访达中显示」……」：⌘, 开设置、点「概览」里的按钮，主进程调的是 `openPath(<数据目录>)`；页面往桥里硬塞路径也照样打开数据目录（主进程的 shell 换成只记账，不弹访达）                                                                                                                                                                                   |
| 文案和规则只在 ui 一份、子路径不带 React           | `scripts/check-dependencies.test.ts`「入口连同它相对 import 的文件只引 sdk、protocol：过」「隔一层的文件引了 react、引了带 React 的 ui 主入口、拉进 .tsx：都抓到」；Mac 主进程 `app-menu.ts` 引 `@openatelier/ui/update-text`，Mac 三组过                                                                                                                                                                                                                                                                                                                  |
| 浮岛、安全模式页照旧                               | `safe-mode-page.test.tsx`「确认框里「画布会不会清空」读门面算好的……」（一审 S4，两个字段对调这条挂，做过变异）；`island-update.test.tsx`、`safe-mode-model.test.ts` 原样过；`diagnostics.test.ts`（安全模式页和概览共用的诊断信息）                                                                                                                                                                                                                                                                                                                        |
| `useAppUpdateView`                                 | `packages/ui/src/shell-services/client-app-update.test.tsx`「先读此刻的样子、订上门面，门面推了新的就重画」（钩子不订阅，这条挂，做过变异）                                                                                                                                                                                                                                                                                                                                                                                                                |
| 插件里深路径 import 被门禁拦                       | `scripts/check-dependencies.test.ts`「进包的源文件里写一句共享模块的深路径就挂……」「按名单上的名字、import type、测试文件里的……都不算」；在设置的模型里加一句 `@openatelier/ui/update-text` 的 import，`pnpm check:deps` 报出来（做过变异）；`scripts/plugins/packaging.test.ts` 深路径打包失败那条照旧过                                                                                                                                                                                                                                                  |

检查（在 2c585b03 上）：`pnpm check:quick` 全量 15 项全过；设置端到端 `tests/e2e/settings` 42 条全过；Mac 客户端 settings、shortcuts、app-update-menu、window-chrome、safe-mode 五组 18 条全过。
