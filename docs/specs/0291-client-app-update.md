# 0291 界面框架插件化：页面侧的软件更新门面

> **状态：** 已完成
> **分支：** `feat/client-app-update`

## 背景

软件更新现在只有浮岛画：状态从 client-core 的 `AppUpdateService` 来，装、退回、在访达中显示、打开下载页走 Mac 客户端主进程的桌面桥，入口经 `Workbench` 的 `appUpdate` 参数交进浮岛（需求 0226、0227）。界面框架插件化以后有两处插件要读它：

- 侧边栏插件（0275）在齿轮上显示「有新版本」的小点；
- 设置的「系统 › 关于」（0288）显示软件更新的全部状态和动作，浮岛上的更新按钮随 0275 删掉。

插件够不着工作台里的入口。两处各开一份会有两套状态，所以内核在页面侧开一个门面，两处都读这一份。这一份只开门面：不挪界面、不挪文案（更新的文案和规则挪进 `packages/ui` 是 0288 的事），浮岛照旧。

## 用户场景

1. 侧边栏插件订软件更新的状态，有新版本、下好了时在齿轮上画主题色小点，出错时画警告色小点；规则跟浮岛上更新按钮的小点是同一份。
2. 设置的「关于」页读到全部状态，点「检查更新」「下载」「跳过这一版」转给本机 host；在 Mac 客户端里点「安装」「回到上一个版本」交给主进程；在浏览器页面里这几样不出。
3. 一个系统插件在没有点击、按键的时候调「安装」：被拒，软件不会被一行代码悄悄换掉。

## 验收标准

- [x] 内核页面侧有 `openatelier.shell/client-app-update`，只给系统插件；状态、订阅、检查、下载、取消下载、重试、跳过、关掉提示转给入口里那一份 `AppUpdateService`，跟浮岛读的是同一个对象。
- [x] 装、退回、在访达中显示、打开下载页转给桌面桥；没有桌面桥时 `canInstall()` 为假，那几样回 `UNAVAILABLE`；没有入口（没有本机 host 的页面）时状态是「没连上」、订阅不出错、发操作回 `UNAVAILABLE`。做不了的，回 Promise 的方法回失败的 Promise，调用方照常 `.catch`。
- [x] 下载、装、退回只在你亲手点的那一下里放行，不在就同步抛 `PERMISSION_DENIED`，入口一下都不调；内核自己经门面调也一样核。
- [x] `view()` 带上换到发现的那一版、回到上一个版本画布会不会清空，内核照这个客户端的画布格式号算好给。
- [x] 订阅记在调用方的 fiber 上（进 `FIBER_BOUND`），插件停了跟着撤。
- [x] 官方插件、个人插件调被拒。
- [x] 浮岛的更新按钮、面板、菜单「检查更新…」、安全模式页的软件那一节照旧：现有单测原样过。
- [x] 系统插件的单测经 `@openatelier/testkit/page` 交一份假入口，能读状态、能在 `asUserGesture` 里装。

## 设计

### 接口

```ts
// @openatelier/sdk
interface AppUpdateDesktopActions {
  install(version: string): Promise<InstallRefusal | undefined>; // 装得了应用就退出，不再有回音
  swapBack(): Promise<InstallRefusal | undefined>;
  revealApp(): void;
  openReleasesPage(): void;
}

interface AppUpdateApi extends AppUpdateDesktopActions {
  view(): AppUpdateView; // { state, signal, isCanvasClearedByInstall, isCanvasClearedBySwapBack }；没变时是同一个对象
  subscribe(listener: () => void): () => void;
  check(isManual: boolean): Promise<void>;
  download(): Promise<void>;
  cancelDownload(): Promise<void>;
  retry(): Promise<void>;
  skip(version: string): Promise<void>;
  dismiss(): Promise<void>;
  canInstall(): boolean; // Mac 客户端里为真
}

const clientAppUpdateContract: PageContract<AppUpdateApi>;
```

| 方法                                                                                   | 风险                    |
| -------------------------------------------------------------------------------------- | ----------------------- |
| `view`、`subscribe`、`canInstall`                                                      | 读                      |
| `check`、`cancelDownload`、`retry`、`skip`、`dismiss`、`revealApp`、`openReleasesPage` | safe                    |
| `download`                                                                             | safe，`requiresGesture` |
| `install`、`swapBack`                                                                  | 特权，`requiresGesture` |

- **为什么叫 `client-app-update`**：host 侧已经有 `openatelier.shell/app-update`（检查、下载那一套），页面侧和主机侧不许同名。这个门面是「这个客户端看到的软件更新」，跟 `client-config` 一样加 `client-`。
- **提醒算好了给**：`view().signal`（不提醒、主题色、警告色）由内核照 `appUpdateSignalOf` 算好，侧边栏只管画，不用等 0288 把规则挪进 `packages/ui`。
- **画布会不会清空也算好了给**（一审 S2）：确认那一步要写「画布布局会清空」，要拿那一版的画布格式号跟这个客户端的比；这个客户端的格式号只在 client-core，插件拿不到。`view()` 的 `isCanvasClearedByInstall`、`isCanvasClearedBySwapBack` 由 client-core 的 `appUpdateViewOf` 照 `willClearCanvas` 算好（装发现的那一版、回到上一个版本各一个），门面不给格式号。
- **下载也要亲手点**（一审 M1）：host 上的 `download` 标了要亲手点（需求 0245「点了『更新』才下载」），但页面客户端经 RPC 调时 host 不核；页面侧契约照 host 那份标上，门面这一道核。
- **两种失败**（一审 S1）：门面拒（种类不在 `allow` 里、要亲手点却不在点击按键里）在调用那一下同步抛，跟所有页面侧门面一样，是调用方写错了；做不了（没有入口、没有桌面桥）和 host 回的错，回 Promise 的方法回失败的 Promise，照 `client-config` 的 `update`，调用方照常 `.catch`；不回 Promise 的（在访达中显示、打开下载页）同步抛。
- **菜单的「检查更新…」不进门面**：那是内核接应用菜单的事，0288 改成开「系统 › 关于」并查一次，插件用不着。
- **类型挪进 sdk**：门面接口要用 `AppUpdateView`、`AppUpdateSignal`、`APP_UPDATE_NOT_CONNECTED`、`InstallRefusal` 和桌面端动作的形状，接口不带 DOM，照规矩放 sdk，原来在 client-core、workbench 的删掉。桌面桥（`apps/web/src/desktop-bridge.ts`）原来自己写了一份 `InstallRefusal`，改用 sdk 的。规则函数 `appUpdateSignalOf`、`changesSince` 留在 client-core。

### 入口交给运行时

入口原来是 `Workbench` 的参数，经 `AppUpdateContext` 交给浮岛；挂门面的装配处（`workbench-providers.tsx` 的 `assemble`）只拿得到运行时，拿不到它。改成页面入口把入口交给 `startWorkbench`（`WorkbenchOptions.appUpdate`），运行时持有一份（`runtime.appUpdate`）：

- 装配处挂门面 `appUpdateFacadeOf(runtime.appUpdate)`；
- 浮岛、安全模式页经 `useAppUpdateEntry()` 读 `runtime.appUpdate`；
- `AppUpdateContext`、`Workbench` 的 `appUpdate` 参数删掉。入口类型 `AppUpdateEntry`（服务、桌面端动作、菜单的打开请求）挪到 client-core，跟 `AppUpdateService` 放一起。

插件起来、视图第一次画之前门面就在，不会出现「视图先画、门面后挂」读到 `UNAVAILABLE`。

### 亲手点由门面照契约核

页面侧契约的方法规则里本来就能写 `requiresGesture`（跟主机侧同一个形状），但页面侧门面只核 `allow`。这一份让 `ShellServices` 的门面每次调用照契约核：`ShellServices` 建的时候收入口给的 `isUserGesture`（运行时把 `WorkbenchOptions.isUserGesture` 交给它），方法标了 `requiresGesture`、此刻又不在点击按键里就回 `PERMISSION_DENIED`。核在门面上，插件调、内核自己调都过这一道；名单只写在契约上。

### 测试

- `@openatelier/workbench/testing` 的 `startTestKernel`、`renderWorkbench` 收 `appUpdate`；`@openatelier/testkit/page` 的 `startTestPage` 也收，并导出 `createFakeAppUpdate`（假入口）和 `asUserGesture`（明说哪一段算亲手点），给 0275、0288 的插件单测用。

### 考虑过、没选的

- **门面在 `Workbench` 里按参数挂**：参数要等 React 画到才有，插件的视图先画时门面还没挂，读状态会抛；靠 effect 的先后也不稳。入口交给运行时，一份、早于任何视图。
- **装、退回在门面实现里自己核亲手点**：只管得了这一个门面，名单也会写两处（契约一处、实现一处）。照契约在门面那一层核，以后别的页面侧方法要亲手点只改契约。
- **把装的进度（正在准备、被拒的原因）放进门面**：浮岛现在把它放在自己那一层，「关于」要的话在设置里放；门面只给一次调用的回答，不另存一份状态。

## 留给后面的

- 页面这一侧的「亲手点」是 1 秒以内有过一次真的点击或按键（`apps/web/src/user-gesture.ts`），不认点的是哪个按钮：一个系统插件可以在你点了别处之后 1 秒内调 `install`。插件伪造不了真事件，门面只给系统插件，现在能接受；要更严得把亲手点跟那一下点击的目标绑在一起，改内核的按键分发（一审 R1）。
- 调用方从点下去到真调 `download`、`install` 之间要是先等了别的（比如等一次查询），超过 1 秒会被误拒：0288 的「关于」点了直接调（一审 R2）。

## 合进 alpha 以后

- 0275：侧边栏齿轮上的小点读 `view().signal`，订阅用 `subscribe`；清单 `requires.services` 写 `openatelier.shell/client-app-update: 1.0`。
- 0288：「关于」经这个门面读状态、发动作；浮岛和「关于」共用的文案和规则挪进 `packages/ui`。

## 验收记录

| 验收标准                                 | 怎么验的                                                                                                                                                                                                                                |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 门面转给入口里那一份服务；画布会不会清空 | `kernel-facades.test.ts`「状态、订阅、检查和下载这些都转给入口里的那一份服务」；`app-update-service.test.ts`「换过去画布会不会清空（需求 0291）……」                                                                                     |
| 桌面桥、没有桌面桥、没有入口             | `kernel-facades.test.ts`「Mac 客户端里：装、退回……」「浏览器页面（没有桌面桥）……」「没有入口……」                                                                                                                                        |
| 下载、装、退回要亲手点                   | `kernel-facades.test.ts`「不是亲手点的那一下：下载、装、退回都拒……内核自己调也一样」；去掉门面里那一道核，这条挂（做过变异）。`testkit/page/test-page.test.ts`「交了软件更新的假入口……」在真页面里经插件验了拒和 `asUserGesture` 里放行 |
| 订阅跟着插件撤                           | `page-services.test.ts`「软件更新的订阅（需求 0291）……」；从 `FIBER_BOUND` 去掉这一条，这条挂（做过变异）                                                                                                                               |
| 只给系统插件                             | `kernel-facades.test.ts`「只给系统插件：官方插件调被拒」；`kernel-contracts.test.ts` 页面侧契约表加了 `client-app-update`                                                                                                               |
| 浮岛、菜单、安全模式页照旧               | `island-update.test.tsx`、`safe-mode` 的单测原样过（只改了 import）；`pnpm test` 全量 3963 条过                                                                                                                                         |
| 插件单测能交假入口                       | `testkit/page/test-page.test.ts`「交了软件更新的假入口（需求 0291）……」                                                                                                                                                                 |
