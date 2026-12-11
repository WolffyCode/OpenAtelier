# 0258 插件机制骨架：装软件前先停插件队列

> **状态：** 已完成
> **分支：** `feat/skeleton-app-swap-hold`

## 背景

软件换包时（「重启并安装」「回到上一个版本」），主进程退出、连 host 一起停。要是这时 host 正在把某个插件换到新版，插件会换到一半被停。K9（0254）给插件的 `OperationQueue` 留了 `holdForAppSwap()` / `release()`，这份把它接到主进程：换包前经 `host.sock` 先关上插件队列，有正在换的就不装。这是《插件机制实现方案》块 F 的 K19、第 5 节第 4 处（线 A 的代码）；设计依据是《插件机制代码架构设计》第 10.4 节「操作队列和软件更新」。

## 用户场景

1. 点「重启并安装」，这时没有插件在换：主进程先关上插件队列，再照原样问 host、核包、换包。之后排到的插件换上等着，插件列表出「软件正在更新」。
2. 点「重启并安装」，这时演示服务正在换上：不装，提示「插件正在更新，稍后再装」，插件照常换完。
3. 关上队列以后发现这一版撤回了（或者有更新的、包没核过）：不装，打开队列，等着的插件换上接着走。
4. 关上队列以后主进程崩了、没再说话：2 分钟后 host 还活着就自己打开（K9 已有）。
5. 菜单或页面「回到上一个版本」：跟「重启并安装」一样先关队列。

## 验收标准

- [x] B1：`host.sock` 加两个请求：`POST /plugins/hold` 回 200 `{ "answer": "held" | "busy" }`（`OperationQueue.holdForAppSwap()`，不等）；`POST /plugins/release` 回 204（`release()`）。插件仓这次读不出（没有队列）时 `hold` 回 `held`。
- [x] B2：`apps/host/src/launcher.ts` 加 `holdPlugins(home)`、`releasePlugins(home)`，跟 `confirmAppInstall` 走同一个 `postToShellSocket`。
- [x] B3：`prepareInstall`：位置不对照旧先挡（不用关队列）；然后 `holdPlugins`，回 `busy` 不装、原因「插件正在更新，稍后再装」，回 `held` 才 `confirmInstall`、核包；判下来不装（撤回、有更新的、包没核过）发 `releasePlugins`。
- [x] B4：`prepareSwapBack`：同样先 `holdPlugins`，`busy` 不换，判下来不换发 `releasePlugins`。
- [x] B5：判下来要装、但应用这时已经开始退出（`InstallGate.commit` 没过）：也发 `releasePlugins`。
- [x] B6：〔服务〕失败路径表三行：有插件正在换时 `hold` 回 `busy`；关着时主进程决定不装发 `release`，等着的换上接着走；关着没人说话 2 分钟自己打开（真 host 进程，换上等的那一步经 `host.sock` 打开）。主进程单测：`busy` 不装、判下来不装发 `release`、装的时候不发 `release`。
- [x] B7：软件更新现有测试原样过（`apps/desktop`、`apps/host` 的 app-update 相关单测，`update-check-e2e`）；`pnpm test:update-install` 跑一遍，结果记进验收记录。
- [x] B8：顺手修 K9 的偶发：`apps/host/src/plugin-operations.test.ts`「你停用的插件更新、退回以后照旧停着」改成等列表推到期望的版本再断言（等事件，不加 sleep）。

## 已定的默认（主对话 2026-12-11 认可）

| 默认                                                                                                                                | 理由                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `holdPlugins` 拿不到回答：记一条日志、写明是哪一种（连不上 host.sock、超时、回 404 是 0258 以前的 host、回 500 是 host 出错），照装 | 跟 `confirmInstall` 一样尽力而为；软件更新是修好坏掉的 host 的出路，不能被 host 挡住。插件换到一半被停，下次启动由插件仓的状态机收拾（「试用中」、上一个版本都在）；设计第 10.4 节本来就预期主进程会超时照装 |
| 关队列放在位置检查之后、`confirmInstall` 之前                                                                                       | 位置不对用户要先挪应用，关了也白关；`confirmInstall` 最多 10 秒，关上以后再问，排到的插件换上不会在这 10 秒里开始                                                                                            |
| 判下来要装：不发 `releasePlugins`                                                                                                   | 应用马上退出、host 跟着停；换包失败退回旧版时旧版的 host 是新起的，队列本来就开着。判下来要装、应用却没在 2 分钟内退出（比如退出时卡住），靠 host 关着 2 分钟自己打开兜底                                    |

## 跟方案、设计的出入（主对话 2026-12-11 认可）

1. **请求的写法**：设计只写了 `holdPlugins`、`releasePlugins` 两个名字。照 `host.sock` 现有的两条（`/app-update/confirm-install`、`/app-update/install-result`）写成 `POST /plugins/hold`、`POST /plugins/release`，回答放在 `{ answer }` 里。
2. **判下来要装、但应用已在退出也发 `releasePlugins`**（B5）：设计只写了「问完决定不装」。「不装」以实际结果为准，不看判断：只要最后没换包，就打开队列。
3. **插件仓读不出时 `hold` 回 `held`**：这时没有插件能换，没有可关的。
4. **「关着 2 分钟自己打开」不在〔服务〕层等真 2 分钟**：K9 的 `operation-queue.test.ts` 用假时钟测过（关着时确认的换上没到 2 分钟照样等、到了接着走）；这份〔服务〕层测的是经 `host.sock` 关的就是那个队列（关着时确认的更新排队等、`release` 以后接着走）。真 host 进程用的是系统时钟，等 2 分钟会让这组测试多跑 2 分钟。

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1、B2   | `apps/host/src/shell-socket.test.ts`「插件队列的两条路由」：经启动器 `holdPlugins` 拿到队列的回答（`held`、`busy`）、`releasePlugins` 打开，队列收到的先后对；host 不在时启动器报 `ENOENT`。插件仓读不出回 `held` 的分支是 `host.ts` 的 `NOTHING_TO_HOLD`（这种 host 起不来市场，〔服务〕层搭不出，代码审）                                                                                                                                                                                                                                                                                                                                                                                                      |
| B3       | `apps/desktop/src/app-update-install.test.ts`「换包前先关插件队列」：关上了能装，请求是先 hold 再 confirm、不 release；`busy` 不装、不再 confirm、不 release；撤回、包版本不对都在 confirm 之后 release；位置不对一个请求都不发；0258 以前的 host（没有这条路由）记一条照装                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| B4       | 同上「回到上一个版本：同样先关」：`busy` 不退；包没核过 release                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| B5       | `apps/desktop/src/app-update-install.ts` 的 `decideInstall`（`main.ts` 只剩开发版判断、记下换包参数、退出）。`app-update-install.test.ts`「判这次装不装」：判的时候闸门被关（模拟 ⌘Q），请求依次 hold、confirm-install、release，回「应用正在退出，这次不装」；已经在判时什么都不发、回闸门的原因；要装给出应用和换包参数、队列不打开、闸门再也占不上；不装记一条、闸门放开                                                                                                                                                                                                                                                                                                                                      |
| B6       | `apps/host/src/plugin-operations.test.ts`「软件换包前关插件队列」两条（真 host 进程）：慢起的演示服务 v2（模块顶层等数据目录里出现放行文件，不靠时间）换上中 `holdPlugins` 回 `busy`，测试写放行文件以后换完、再关回 `held`；关着时确认的更新排着队、版本还是 v1、列表有「软件正在更新」，`releasePlugins` 后换到 v2、提示撤掉。2 分钟见出入第 4 条。`app-update-install.test.ts`「没关上、判的时候抛错」：没关上（404）判下来不装不去打开、日志不出「没能打开」；关上以后判的时候抛错照样打开、错照样抛                                                                                                                                                                                                         |
| B7       | 软件更新现有测试原样过：`apps/desktop/src`、`apps/host` 的 app-update/launcher/shell-socket、`packages/host-core/src/updates`、`packages/protocol/src` 都在下面那趟里；`scripts/release/update-check-e2e.test.ts` 2 条过。`pnpm test:update-install` 2026-12-11 在 43753322 上跑一遍，四个场景全过（另一张证书被拒；换上新版，主进程换包前先关了插件队列，日志里没有关不上的记录；起不来 90 秒后退回；缓存的 0.0.1-beta 更新到 0.0.2-beta）。第一遍在 b1ed985f 上前三个场景也过，第 4 个挂了：跑到一半我提交了，脚本取的是新的 HEAD、对不上打包的提交；改成用打包那个提交（43753322）。按审核意见改完以后在 4e479dbc 上又跑一遍，四个场景全过。Mac mini 在 4e479dbc 上 check:quick 15 项、test:desktop 28 个全过 |
| B8       | 「你停用的插件更新、退回以后照旧停着」两处 `confirmed` 后加 `watch.until(() => settled(…))`，等列表推到 v2、v1 再断言                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

单测：`pnpm test apps/host/src/plugin-operations.test.ts apps/host/src/shell-socket.test.ts apps/host/src/app-update.test.ts apps/host/src/launcher.test.ts apps/desktop/src packages/host-core/src/plugins/market packages/host-core/src/updates packages/protocol/src` 774 条全过。
