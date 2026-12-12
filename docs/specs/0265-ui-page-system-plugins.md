# 0265 界面框架插件化：页面里能跑系统插件

> **状态：** 已完成
> **分支：** `feat/ui-page-system-plugins`

## 背景

画布、侧边栏、设置以后是页面侧的系统插件，各担一个角色（`canvas`、`sidebar`、`settings`）。第二版的页面插件只住在卡片里：页面只认 `component:`、`extension:` 两种触发，插件起不来就那张卡出占位。画布、设置是整个页面本身，起不来时不能只出一张占位卡，要换回上一个能用的版本，而页面里换版本只能整页重载。

0264 已经在页面上长出内核服务（弹层、避让区、命令登记表、设置入口）。这一份让页面里能跑「界面系统插件」：

- 页面认 `startup` 触发；
- 系统插件能在页面侧 `provide` 服务、往内核的窗口层挂自己的根；
- host 按角色把这一组插件当数据下发；
- 一个插件起不来时只退它自己，靠整页重载换版本；
- 画布那个插件要报「画出第一帧」，Mac 客户端主进程据此判这个画布版本可不可疑。

软件自己「起好了」的判定跟这一套分开：改成内核页面的根第一次提交，加上本机 host 起好。

这一份做完，**还没有任何插件带角色**，`uiGroup` 是空的，页面照旧由壳子画。全部机制用三个「假界面系统插件」测试夹具验。

## 用户场景

1. 用户照常用，看不出变化。
2. 以后画布插件的新版本 `apply` 抛错：顶上提示「画布起不来，换回上一个版本」，页面整页重载一次，画布换回上一个版本，别的插件不动。
3. 一次启动里整页重载最多 2 次；到 0 次画布还起不来，出安全模式页（安全模式页本身是 0267 的事，这一份只走到「交给安全模式页」这一步）；侧边栏、设置还起不来，页面照常开，只缺它，顶上提示带「恢复插件…」。
4. 软件换包以后，新软件自带的画布坏了：软件不退回，用户进安全模式页还能更新、退回。只有内核页面本身起不来、或者本机 host 起不来，90 秒没起好才换回旧软件。
5. 窗口被遮住、最小化、切到别的桌面时，好好的画布版本不会被判成可疑。

## 验收标准

- [ ] 现有单测、端到端原样过，报改前改后的条数和 `skip` 数。
- [ ] 页面认 `startup`：系统插件的前端部分在页面起来时并行取、并行起，每个等 10 秒（加载器现有的 10 秒）。
- [ ] `welcome.uiGroup` 逐个插件下发 `role`、`step`（现在用的 / 上一个 / 自带的），带 `requiredRoles`、`reloadsLeft`；host、页面的代码里只有角色名，没有插件 id。
- [ ] 每个插件 `apply` 完照现有的 `reportPageStart` 报 `started`；只有 `canvas` 角色另报第一帧；侧边栏晚到不挡第一帧。（三个假插件，侧边栏故意晚 3 秒）
- [ ] 一个插件起不来（import 求值抛错、`apply` 抛错、10 秒没好）：报 `failed`、提示、整页重载，host 只把这一个往下退一步，跟上一步同版本的那一步跳过。画布、设置先后坏：各退各的，共用重载次数。没有「上一个」时不白重载一次。到 0 次：画布角色交给安全模式页，别的照常开、只缺它。
- [ ] 一次启动最多整页重载 2 次。
- [ ] 迟到的结果按代数作废：超时报了起不来以后才起好的，不算、撤掉它挂的东西（加载器现有的领号作废，加上撤 `layers`、`provide`）。
- [ ] 第一帧回执：从内核页面根第一次提交算起 15 秒；窗口看不见时不算超时（主进程只在窗口看得见时计时），`document.hidden` 时 `apply` 完直接报回执。两种都有单测（假的可见性）。Mac 主进程 `unresponsive` 或超时没收到，经 `host.sock` 告诉 host 这个窗口的画布版本可疑；浏览器没有主进程，host 在这个窗口下一次要组时发现「上次发的画布没回执」，按起不来算。
- [ ] 界面系统插件「试用中 → 转正」看上面的「起好了」，不看后台的 90 秒。
- [ ] 软件「起好了」的发送点挪到内核页面根第一次提交（含只出安全模式页的情况），加本机 host 起好。
- [ ] 页面侧 `provide`：只有系统插件能调，别的抛「没有这项权限」；系统插件不能 `provide` `openatelier.shell/*`，标了 `role` 的角色契约除外；页面侧和 host 侧同名、两个系统插件页面侧同名，注册时就拒；打包检查拒非系统插件写 `side: page`。（单测）
- [ ] 插件拿到的 `ctx` 上 `ctx.get('shellServices')`、`ctx.get('windowLayers')` 都拿不到，只能经 `ctx.services.use` 拿门面、经 `ctx.layers` 挂根（0264 审核 S2、0265 一审 S1）。（单测）
- [ ] `layers`：画布层、侧边栏层、整窗面板层，每层只收一个，第二个抛「这一层已经有人了」；非系统插件调被拒。（单测）
  - 每一层套内核自己的错误边界，`render()` 在内核的树里调：插件的根跟着内核的 context（语言、外观、快捷键作用域）走，一层画不出来只换掉这一层。
  - 面板层有人时画布层整块 `inert`，面板撤掉后焦点回到打开前的元素；焦点在 `mount()` 被调那一刻记下，不在 effect 里记（插件的 `autoFocus` 在提交时就把焦点挪走了）。
- [ ] 面板盖着时画布的命令由内核的按键分发自己判断不分发：这一份把判断的位置留好（命令登记表里的 `isCoverable` 加上「面板层有没有人」），0270 用上。
- [ ] `page.js` 不再先整个 `fetch` 一遍再 `import`：改成 `HEAD` 探一下；Mac 主进程转 `/plugins/` 时带上原来的请求方法。
- [ ] 多窗口：一个窗口的界面插件起不来，只重载那一个窗口；host 按窗口记，下次这个窗口要组时用上。
- [ ] 整页重载时正在打字：组件经 `state` 存的草稿重载后还在。（假插件）
- [ ] 设置、侧边栏 10 秒超时也整页重载：提示写清「<名字>没起来，正在重新载入界面」。
- [ ] 合进 alpha 以后软件照常能用：还没有插件带角色，`uiGroup` 是空的，页面照旧由壳子画；「起好了」改在内核页面根第一次提交，现在壳子的根就是内核页面的根，时间点几乎一样，软件自更新照常。
- [ ] 5173 上看不出变化。

## 设计

改了协议（`hello` 多一项、`welcome` 多一项、`openatelier.shell/plugins` 多一个方法、`host.sock` 多一条路由）和 sdk 的页面 ctx（`provide`、`layers`），所以写这一节。

### 协议

```ts
// packages/protocol/src/frames.ts
// hello 多一项：这个窗口是谁。页面放在 sessionStorage 里，整页重载还是它，新开的窗口是新的；只发给本机 host
hello.windowId?: string;

// welcome 多一项（host 当数据下发，页面代码不写插件 id）。只发给带 windowId 的连接，也就是本机 host；没有带角色的插件时 plugins 是空的
welcome.uiGroup: {
  groupId: string;
  plugins: { id: string; version: string; generation: number;
             role: 'canvas' | 'sidebar' | 'settings';
             step: 0 | 1 | 2 }[];            // 现在用的 / 上一个 / 自带的
  requiredRoles: ('canvas' | 'sidebar' | 'settings')[];
  reloadsLeft: number;                       // 这个窗口这一次启动还能整页重载几次（总数），从 2 起
}

// openatelier.shell/plugins：起好、起不来照旧走现有的 reportPageStart（加载器对每个页面插件都报）；只多一个第一帧
reportFirstFrame({ groupId, id, version, generation })
```

- **按窗口记**：host 按连接上的 `windowId` 记这个窗口的组（每个角色的 `step`、`reloadsLeft`、上次发的画布有没有回执）。窗口凭据是整个应用一份（`apps/host/src/launcher.ts:354`），`clientId` 每次整页重载都换（`apps/web/src/main.tsx` 里 `crypto.randomUUID()`），都不能当窗口的键，所以 `hello` 加 `windowId`。`reportPageStart`、`reportFirstFrame` 不用再带窗口：host 从这条连接的 `hello` 认。`windowId` 只放进连本机 host 的 `hello`（`HostConnectionOptions.localWindowId`）：页面只跑本机 host 的插件，远端 host 不该为这个窗口记组、等画布（一审 M2）。
- **重连**：同一个窗口、同一个 `clientId` 又来要组是断线重连，host 原样回上次的组，不判、不扣、不换 `groupId`；`clientId` 变了才是一次新的加载（一审 M1）。
- **一个组最多扣一次重载**：同一次加载里几个插件一起坏，第一个批了重载以后，别的照样换下、回 `reload: true`，不再扣（一审 M3）。
- **算不出组不断连接**：读插件仓出错时记一笔，这次 `welcome` 不带 `uiGroup`，页面照常连上（一审 S2）。
- **角色从哪来**：host 从登记着的插件的产物清单读 `uiRole`（源清单新加的字段，只有 `kind: system` 的能写，别的写了打包、装的时候就拒）；从 `seeds.json`、总清单的 `role` 读随 0268。
- **`step` 怎么算**：换下哪一版沿用 host 现成的状态机（`installed-record.ts` 的 `fail` → `fallBack`：系统插件起不来换回上一版、记跳过的版本、删掉坏的那份），这一份不另写一份。`step` 从插件仓里记的 `fallback` 算：换回过（`fallback.now` 是 `previous`）就是 1，别的是 0；「自带的」那一步（2）随 0268 的种子。
- **`requiredRoles`**：这一份由 host 按装着的、带角色的系统插件算；从 `seeds.json`、总清单的 `role` 算随 0268。
- 协议能力表 `PROTOCOL_FEATURES` 现在是空的（`packages/protocol/src/features.ts:13`），`welcome` 以前加 `safeMode` 也是直接加必填字段；照这个做，不涨协议号、不加能力名。

### 页面这一侧

- **`startup` 触发**：`isPageCondition`（`packages/protocol/src/plugin-manifest.ts:413`）现在只认 `component:`、`extension:`；`activationOf`（同文件 `:432`）已经给每个系统插件写了 `startup`，只是页面不认。这一份让页面认它：触发器（`packages/client-core/src/plugins/page-activator.ts`）登记完本机 host 的注册表（`sync()`）以后触发 `startup`，并行起。现在唯一的系统插件 `openatelier.demo-service` 只有后台部分，所以页面上没有谁因此多起。
- **角色插件**：`uiGroup` 里的插件照样走加载器（10 秒超时、领号作废、`reportPageStart` 都是现成的，`packages/client-core/src/plugins/page-loader.ts`），多的是：结果出来以后按角色决定「提示 + 整页重载」还是「照常开、只缺它」；作废时撤掉它挂的层和 `provide`（这些挂在插件的 fiber 上，fiber 停掉跟着撤）。
- **页面侧 `provide`**：`PagePluginContext.services.provide(契约, 实现)`。页面侧契约的形状照 0264（规则加接口类型，门面就是接口）。0264 的 `ShellServices.provide` 只收 `KERNEL_CONTRACTS` 里 `side: 'page'` 的（`packages/client-core/src/plugins/shell-services.ts`），这一份让它也收：担着那个角色的系统插件给的角色契约（`KERNEL_CONTRACTS` 的 `role` 从 0264 的 `true` 改成写角色名，比如设置入口是 `settings`，这样能核「是不是自己担的那个角色」，一审 S3）、系统插件自己名下的页面侧服务（清单 `provides.services` 里 `side: 'page'` 的）。同名核三处：内核表、本机 host 的服务表（`welcome.services`）、已经有人提供的。
- **把提供方表从插件的 ctx 上藏起来**（0264 审核 S2）：加载器给每个插件建隔离上下文时（`page-loader.ts` 的 `outer.isolate('self')…`）多隔离 `shellServices`、`windowLayers`（后一个是这一份新加的根服务，一审 S1），插件 `ctx.get` 拿到的是空；服务中介照旧从根上取（`page-plugins.ts` 里 `shell: () => root.get('shellServices')`），门面不受影响。根上别的服务（`hosts`、`pluginTable`、`pluginMarket` 等）插件也能 `ctx.get`，属于同一类「不是安全边界」，不在 S2 范围里，这一份不动。
- **`layers`**：`ctx.layers.mount(layer, render)`，内核在 `Workbench` 里画三个空层，交回的元素由内核挂在自己的树上，插件不 `createRoot`（技术验证 `spike/ui-framework-p6` 验过：同一份 React、context 穿得过来）。
- **整页重载**：报了 `failed` 以后等 host 的回答再定：`reportPageStart` 原来回空，这一份让它回 `{ reload: boolean }`（是这个窗口组里的、host 换下了它、`reloadsLeft` 还有才是 `true`），页面照它出提示、停 1.5 秒让用户看清、`location.reload()`。加载器不等这个回答就出结果（插件表的状态照旧马上变），回答作为 `Promise` 带在起不来的结果里，只有版本组等它。不重载时按角色走：画布交给安全模式页（0267 画），别的照常开。这样「没有上一个」时不白重载一次，页面也不用自己算。
- **第一帧回执**：插件调 `ctx.layers.reportFirstFrame()`，内核只认组里担画布的那一代、只认一次；`document.hidden` 时画布 `apply` 完内核直接替它报。host 只在这个窗口报了画布起好了以后才等它的第一帧，回执带的 `groupId` 不是这次的组就当迟到的作废（一审 M1、S4）。
- **15 秒从哪算起**（一审 S6，维护者认了）：原定从内核页面根第一次提交算；实现是从页面拿到带画布的版本组、告诉主进程「在等画布」起算，只在窗口看得见时计。比原定的宽，也把本机 host 起不来的那一段排除在外。
- **界面系统插件转正只看页面**：有后台部分的也一样，后台起好了不计 90 秒，页面报起好（画布报第一帧）才转正、试用一起删掉（一审 S8）。
- **`page.js` 取法**：选 `HEAD`。入口现在先 `fetch` 整个取一遍再 `import`（`apps/web/src/main.tsx` 的 `isReachable`），改成 `fetch(url, { method: 'HEAD' })`。不选「直接 `import` 按失败原因分」：Chromium 里取不到和 404 都只抛一个 `TypeError`（「Failed to fetch dynamically imported module」），跟模块求值抛的 `TypeError` 只能靠比消息分，不稳。

### Mac 主进程

- **`HEAD` 转给 host**：host 的 `/plugins/` 路由认 `HEAD`（`packages/host-core/src/plugins/plugin-files-route.ts:39`、`:178`），开发页面经 Vite 代理也原样转；但 Mac 主进程转发时只传地址（`apps/desktop/src/app-protocol.ts:39`～`:40` 的 `parts.fetch(url)`），`HEAD` 到 host 变成了 `GET`、整个文件读一遍。这一份让它带上原来的请求方法。
- **第一帧**：页面经 preload 告诉主进程「这个窗口在等画布」「画布报了第一帧」。主进程从「在等」起只在窗口看得见时计时，累计 15 秒没收到，或者渲染进程 `unresponsive`，就经 `host.sock` 新的一条路由 `POST /plugins/ui-suspect`（正文 `{ windowId }`）告诉 host，host 把这个窗口现在的画布那一步记成起不来。主进程不知道插件 id，只说哪个窗口。可见性用 `BrowserWindow` 的 `show`/`hide`/`minimize`/`restore` 和页面的 `visibilityState` 判断，单测用假的可见性。
- **软件「起好了」**：现在是 preload 的 `reportWorkbenchReady` → IPC `openatelier:workbench-ready`（`apps/desktop/src/preload.cjs:15`、`:48`，`apps/desktop/src/main.ts:74`、`:392`、`:419`～`:426`）→ `settleAfterStart` 等「host 起好 + 工作台第一次提交」（`apps/desktop/src/install-outcome.ts:196`～`:222`）。这一份改名成「内核页面起好了」（`reportPageReady`、`openatelier:page-ready`、`StartupSignals.pageReady`，旧名不留），发送点从 `LiveWorkbench` 的 effect（`apps/web/src/live-workbench.tsx:22`～`:25`）挪到内核页面的根第一次提交。

### host

- 发组：按 `windowId` 记这一次启动的 `reloadsLeft`、每个角色当前的 `step`；收到 `failed`（`reportPageStart`）或 `host.sock` 的可疑，把那一个插件往下退一步、`reloadsLeft` 减一（同版本跳过、没有可退的就记「没有可退的」）；收到第一帧记回执。连接建在 `packages/host-core/src/connection/connection.ts:224` 发 `welcome` 的地方，组从 `HostPluginReport` 多给的一项取。
- 起不来的那一版记「跳过的版本」，不再推。
- 「试用中 → 转正」：界面系统插件看 `started`（画布另看第一帧），不看后台的 90 秒。

### 测试夹具

三个假界面系统插件（`tests/fixtures/plugins/` 下，`kind: system`、带 `uiRole`）：能配置「`apply` 抛错」「晚 N 秒」「不报第一帧」「挂到哪层」。端到端经测试 host 装上；整页重载以后测试钩子加的 host 会没，要重新加（技术验证 `spike/ui-framework-p5` 提过，跟 0266 的夹具一起看）。

### 开工时定的四条（维护者 2026-12-12 定）

下面四条是开工时读代码以后定的，跟原来的方案不一样。

1. **不新加 `reportUiPlugin`，起好、起不来照旧走 `reportPageStart`，只加 `reportFirstFrame`**。原方案写的是新方法 `reportUiPlugin({ groupId, pluginId, generation, outcome })`；可加载器已经对每个页面插件报 `reportPageStart({ hostId, id, version, generation, outcome: 'started' | { failed } })`（`page-loader.ts` 的 `report`），再加一个会让同一件事报两遍、host 两处收。`reportPageStart` 的回答从空改成 `{ reload: boolean }`（见「整页重载」）。
2. **`hello` 加 `windowId`**。原方案只写「host 按窗口记」，没写拿什么认窗口；窗口凭据、`clientId` 都认不了（见「协议」）。
3. **主进程报可疑带 `windowId`，不带插件**。原方案写的是「告诉 host 这个画布版本可疑」；主进程不知道插件 id，也不该知道，由 host 按这个窗口现在的组去找画布那一个。
4. **页面侧插件服务的使用方怎么拿门面**。0264 的 `ctx.services.use(契约对象)` 要使用方拿到契约的值；内核的契约在 protocol 和 sdk 里，谁都能 import，可系统插件提供的页面侧契约在它自己的包里，别的插件各自打包、拿不到它的值（共享模块只有 React 和 sdk）。定了：插件提供的页面侧服务，规则从提供方的产物清单读（`registrations.services` 里 `side: 'page'` 的那条，跟 host 侧一样），使用方 `use(名字)`、只 `import type` 接口；同一个 `use(名字)` 按提供方清单里的 `side` 决定回页面门面还是 host 门面。这一份只有假插件用，真用法在 0274～0276。

### 考虑过、没选的

- **重载次数给多**：一个插件只有「现在用的 → 上一个 → 自带的」两步可退，多给的重载退不到别处；重载本身百毫秒以内，最坏的时间花在每个插件的 10 秒超时上。
- **第一帧从开窗口算**：冷启动时本机 host 要先起来，那一段不该算到插件头上。
- **面板盖着时靠插件自己拦按键**：插件输入框里按的键照样冒到内核 `window` 上的监听，只能由内核分发判断。
- **`page.js` 直接 `import` 按失败原因分**：见「页面这一侧」，Chromium 下分不稳。
- **按 `clientId` 或窗口凭据记窗口**：见「协议」。

### 留给后面的

| 什么                                                                                                                 | 哪一份                 |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| 安全模式页本身、以安全模式启动                                                                                       | 0267                   |
| 端到端测试 host 夹具（重载后重新加 host）                                                                            | 0266                   |
| `seeds.json`、总清单条目的 `role`，`requiredRoles` 从种子和总清单算                                                  | 0268                   |
| 界面系统插件更新走「重新载入界面」、官方插件照旧热换（V8）                                                           | 0269 起有真插件时验    |
| 「起好了」跟画布分开在打包上验（V35 打包那半）                                                                       | 0269 起                |
| 面板盖着时不分发画布命令真正生效                                                                                     | 0270                   |
| `claimChromeSlot`                                                                                                    | 0275                   |
| 画布可疑、host 回「不重载」时，主进程告诉页面交给安全模式页；可疑而重载窗口时先出一句提示（一审 S5）                 | 0267                   |
| 插件的 `ctx` 改成只放行白名单里的根服务（`hosts`、`pluginTable`、`pluginMarket` 这一份还拿得到）                     | 以后（主对话记进方案） |
| 原型分支 `spike/ui-framework-p5`、`spike/ui-framework-p6` 删掉（本地、远端，连同 worktree `OpenAtelier-spike-uifw`） | 0265 合进 alpha 以后   |

## 验收记录

| 验收标准                                                                                                        | 怎么验的                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 现有单测、端到端原样过                                                                                          | `pnpm check:quick` 全过（单测 358 个文件 3712 条）；端到端全量见下面的条数表                                                                                                                                                  |
| 页面认 `startup`，并行起、各等 10 秒                                                                            | `page-activator.test.ts`「系统插件的前端部分页面一起来就起」；端到端 `ui-group.spec.ts` V3                                                                                                                                    |
| `welcome.uiGroup` 按窗口下发角色、`step`、`requiredRoles`、`reloadsLeft`                                        | `ui-groups.test.ts`（组的内容、多窗口各算各的）；`host-connection.test.ts`（`hello` 带 `windowId`、记下版本组）                                                                                                               |
| 起好报 `started`，只有画布报第一帧，侧边栏晚到不挡                                                              | `ui-groups.test.ts`「画布起好了不算转正」；`page-activator.test.ts`「第一帧只认组里担画布的那一代」；端到端 V3（侧边栏晚 3 秒，第一帧早于它）                                                                                 |
| 一个起不来：提示、整页重载、只退它一个；先后坏共用次数；没有上一个不白重载；到 0 次画布交安全模式页、别的只缺它 | `ui-groups.test.ts` 六条；`page-activator.test.ts`「host 说换下了」「host 说不用重载」；端到端 V4 三条                                                                                                                        |
| 一次启动最多整页重载 2 次                                                                                       | `ui-groups.test.ts`「重载次数用完」                                                                                                                                                                                           |
| 迟到的结果按代数作废、撤掉挂的东西                                                                              | `page-activator.test.ts`「迟到作废：超时报了起不来，它挂上的层跟着撤掉」；加载器原有的领号作废用例                                                                                                                            |
| 第一帧回执：可见时计 15 秒、看不见不算、`document.hidden` 直接报；主进程报可疑；浏览器下次要组按起不来算        | `first-frame-watch.test.ts` 六条；`page-activator.test.ts`「窗口看不见」「窗口看得见时不替它报」；`shell-socket.test.ts`「画布可疑的路由」；`ui-groups.test.ts`「浏览器：上次发的画布一直没报第一帧」「Mac 主进程报画布可疑」 |
| 界面系统插件转正看「起好了」                                                                                    | `ui-groups.test.ts`「画布起好了不算转正、等第一帧；设置起好了就转正」                                                                                                                                                         |
| 软件「起好了」挪到内核页面根第一次提交                                                                          | `install-outcome.test.ts`「等内核页面的根提交了才写起好标记」；Mac 客户端三组                                                                                                                                                 |
| 页面侧 `provide` 的规矩、打包检查拒非系统插件 `side: page`                                                      | `page-activator.test.ts`「页面侧 provide」；`plugin-manifest.test.ts`（非系统插件担角色、写页面侧服务、两侧同名都拒）                                                                                                         |
| 插件的 `ctx` 拿不到内核提供方表                                                                                 | `page-activator.test.ts`「ctx.layers」那条里 `ctx.get('shellServices')`、`ctx.get('windowLayers')` 都是空                                                                                                                     |
| `layers` 每层一个、非系统插件被拒；错误边界、context、`inert`、焦点                                             | `window-layers.test.ts`（client-core 四条）；`window-layers.test.tsx`（workbench 三条）；`page-activator.test.ts`「ctx.layers」                                                                                               |
| 面板盖着时画布命令的判断位置                                                                                    | 内核的 `coveredCanvasScope`，设置开着、面板层有人时都放这一层；0270 换成内核分发自己判断                                                                                                                                      |
| `page.js` 改 `HEAD`，Mac 主进程转发带上方法                                                                     | `app-protocol.test.ts`「请求方法原样带上」；端到端全量走 `HEAD`                                                                                                                                                               |
| 多窗口只重载出事的那个                                                                                          | 端到端 V37                                                                                                                                                                                                                    |
| 整页重载时正在打的字还在                                                                                        | 端到端 V39、V38 那条（便签里打的字）                                                                                                                                                                                          |
| 设置、侧边栏 10 秒超时也整页重载、提示写清                                                                      | `page-activator.test.ts`「设置 10 秒没起来」；端到端 V39                                                                                                                                                                      |
| 合进 alpha 以后照常、5173 看不出变化                                                                            | 没有插件带 `uiRole`，`uiGroup` 是空的；端到端全量照过                                                                                                                                                                         |

端到端条数（Chromium，跑一遍）：改之前 201 条，改之后 207 条，多的 6 条都是 `plugins/ui-group.spec.ts` 新加的；`skip`、`fixme` 都是 0。各组：canvas-shell 118、settings 27、storage 32、plugins 16（原 10）、platform-clipboard 6、appearance 3、plugin-files 2、shared-modules 2、web-entry 1。Mac 客户端 `pnpm test:desktop` 28 条全过。
