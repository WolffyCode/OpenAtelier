# 0288 界面框架插件化：设置的「系统 › 关于」和「主机 › 概览」

> **状态：** 进行中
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

1. 你点开设置的「系统 › 关于」：头上是软件名、版本、通道，「拷贝版本信息」；下面「软件更新」一节，写着上次什么时候查的，能「检查更新」。有新版本时列出这一版之后的更新内容，点「更新」开始下，下好了点「重启并安装…」，往下一层确认，确认按钮一直贴在这一层底边。
2. 有新版本时，设置左栏「关于」后面有一个蓝点；出错、位置不对时是黄点。系统组总览页「关于」那一行写「有新版本 x」。
3. 你在 Mac 的应用菜单点「检查更新…」：设置打开、开到「关于」、马上查一次。设置起不来时开安全模式页（它有软件那一节）。
4. 在浏览器调试页里，「重启并安装…」「回到…」灰着，写「只能在 Mac 客户端里装」。
5. 你点开「主机 › 概览」：本机写「后台跟客户端一起起停，不走网络」，版本跟软件同一版（「去更新」开到「关于」）；下面列这台主机上跑着的后台，点一行进它在「界面插件」里的详情；再下面数据目录和「在访达中显示」（Mac 客户端里才有）；最后「拷贝诊断信息」。本机连不上时整页是 0270 的占位。

## 验收标准

- [ ] 「系统 › 关于」的头：软件名、版本、通道，「拷贝版本信息」拷版本、通道、构建号、插件接口级别。「通用」页不再有「版本」「接口级别」两行。
- [ ] 「软件更新」一节照设置稿第 4.5 节两张表画全部状态（没连上、不检查、正在检查、已是最新、发现新版本、下载中、已下好、检查失败、下载核对失败、位置不对三种；装不了的原因、版本被撤回、一次性提示和上次换包结果、回到上一个版本、没留上一个版本），按钮照表；文案和浮岛同一份。
- [ ] 「重启并安装…」「回到…」往下开一层确认：照 `confirmationLines` 写几句（画布会不会清空用门面的 `isCanvasClearedByInstall`、`isCanvasClearedBySwapBack`），底部「取消」「重启并安装」（退回是「回到这一版」）贴底，窗口再小都点得到；点了写「正在准备安装…」、两个按钮灰着；主进程拒了回到「关于」，最上面写原因；那一版不再可装（撤回、上一个版本没了）时自己退回「关于」。
- [ ] 浏览器页面里（门面 `canInstall()` 为假）「重启并安装…」「回到…」灰着，写「只能在 Mac 客户端里装」。
- [ ] 左栏「关于」后面的点：颜色照门面的 `signal`（蓝、黄），不提醒时没有；系统组总览页「关于」那一行写「有新版本 x」或「要看一眼」。
- [ ] 应用菜单「检查更新…」：设置开到「系统 › 关于」，调一次 `check(true)`；设置入口不在时开安全模式页。单测守着工作台这一半，Mac 客户端端到端真点菜单看「关于」打开、开始查。浮岛不再接菜单。
- [ ] 「主机 › 概览」：连接（本机那句）和版本（「去更新」开到「关于」）；跑着的后台（这台主机上主机侧系统插件的版本、状态，每行「看详情」开到「界面插件」里它的详情，跟那一页里点卡走同一个 `openPluginDetail`）；数据目录（`welcome.dataDirectory`）和「在访达中显示」（只在有桌面桥时出）；「拷贝诊断信息」（跟安全模式页同一份 `diagnosticsOf`）。重启后台标「以后」。
- [ ] 「在访达中显示」由主进程按它起 host 时的数据目录显示，页面不传路径。
- [ ] 更新的文案和规则只有 `packages/ui` 一份，经不带 React 的子路径 `@openatelier/ui/update-text` 给 Mac 主进程；依赖门禁证明这个子路径连同它 import 的东西不带 React。
- [ ] 浮岛的更新按钮、面板，安全模式页的软件一节照旧（文案从 ui 引）。

## 设计

### 文案和规则进 ui

- `packages/workbench/src/app-update/update-text.ts`（`updateMessages`、`confirmationLines`、`updateStatusLineOf`、`downloadPercentOf`），client-core 的 `changesSince`，挪进 `packages/ui/src/app-update/update-text.ts`。`ui` 的出口加 `./update-text`，主入口也转出。workbench 的出口 `./update-text` 删掉。
- `update-panel.tsx` 里的 `isStillOffered`（连同 `UpdateTarget`）挪进 sdk（`app-update-target.ts`）：设置「关于」的模型也要它，模型不带 DOM、引不了 ui 主入口；插件又只能按共享模块的名字 import（`scripts/plugins/build-plugin.ts`），`@openatelier/ui/update-text` 这种深路径打包时不认。它不带文案，是一条软件更新状态上的规则，跟 0291 放进 sdk 的 `AppUpdateView` 一类。
- `apps/desktop` 的依赖加 `@openatelier/ui`（`workspace:*`）；`scripts/check-dependencies.ts` 的依赖方向表跟着加。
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

- 不另开桥：preload 已有的 `openatelierLocalHost`（本机 host 的地址就从它拿）加 `revealDataDirectory()`，经 IPC 发给主进程；主进程收到后 `shell.showItemInFolder(hostHome())`，只认应用自己的页面（跟 `revealApp` 一样核来源）。浏览器页面里没有这座桥。
- 页面入口把它作为 `revealLocalDataDirectory` 交给运行时（`desktopOptionsOf`，跟软件更新入口一起），主机门面按它做：没有就 `canRevealDataDirectory` 为假、`revealDataDirectory` 抛 `UNAVAILABLE`。

### 菜单「检查更新…」

- 工作台（内核）在 `runtime.appUpdate.onOpenRequest` 上听：收到就 `withSettingsOrSafeMode(设置入口, 安全模式, (entry) => entry.open({ to: 'about' }))`，并 `check(true)`。
- 设置入口的去处 `SettingsEntryDestination` 加 `{ to: 'about' }`：page 侧契约上次发版没有，原处改不升号。
- 浮岛的 `useIslandUpdate` 不再听菜单（按钮和面板照旧，0275 删）。

### 「关于」和「概览」在设置里

- 设置自己的两页：`openatelier.settings/about`（系统组，排在快捷键后面）、`openatelier.settings/host-overview`（主机组，排在界面插件前面）。不进开放给别的插件挂的页表。
- 「关于」的模型订门面的 `view`；装的进度（正在准备、被拒的原因）放在模型里，确认那一层关了再开还看得到。确认那一层是往下开的一层（`pushed`），目录条「系统 › 关于 › 重启并安装 x」。
- 「下载」「重启并安装」「回到这一版」点下去直接调门面，中间不 await 别的：页面的亲手点只认 1 秒内（0291 一审 R2）。
- 左栏的角标加一种「点」，带颜色（蓝、黄），设置自己的，不进契约。

## 留给后面的

- **发版自更新脚本**：`scripts/release/update-install-e2e.ts:345` 点的是缓存着的旧版（`CACHED_RELEASES.firstBeta`，0.0.1-beta）里浮岛上的更新按钮，换上的新版只核「报起好了」，所以这一份和 0275 都不用改它。等把缓存的旧版换成已经没有浮岛更新按钮的那一版时，这一步就点不到了，到时候要改成打开设置、点「系统 › 关于」里的「更新」「重启并安装…」和确认（谁换缓存谁改）。
- 「主机 › 概览」的重启后台、远程主机的连接方式和「这台设备怎么连它」：设置稿标「以后」。

## 验收记录

（做完填）
