# 0258 插件机制骨架：装软件前先停插件队列

> **状态：** 进行中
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

- [ ] B1：`host.sock` 加两个请求：`POST /plugins/hold` 回 200 `{ "answer": "held" | "busy" }`（`OperationQueue.holdForAppSwap()`，不等）；`POST /plugins/release` 回 204（`release()`）。插件仓这次读不出（没有队列）时 `hold` 回 `held`。
- [ ] B2：`apps/host/src/launcher.ts` 加 `holdPlugins(home)`、`releasePlugins(home)`，跟 `confirmAppInstall` 走同一个 `postToShellSocket`。
- [ ] B3：`prepareInstall`：位置不对照旧先挡（不用关队列）；然后 `holdPlugins`，回 `busy` 不装、原因「插件正在更新，稍后再装」，回 `held` 才 `confirmInstall`、核包；判下来不装（撤回、有更新的、包没核过）发 `releasePlugins`。
- [ ] B4：`prepareSwapBack`：同样先 `holdPlugins`，`busy` 不换，判下来不换发 `releasePlugins`。
- [ ] B5：判下来要装、但应用这时已经开始退出（`InstallGate.commit` 没过）：也发 `releasePlugins`。
- [ ] B6：〔服务〕失败路径表三行：有插件正在换时 `hold` 回 `busy`；关着时主进程决定不装发 `release`，等着的换上接着走；关着没人说话 2 分钟自己打开（真 host 进程，换上等的那一步经 `host.sock` 打开）。主进程单测：`busy` 不装、判下来不装发 `release`、装的时候不发 `release`。
- [ ] B7：软件更新现有测试原样过（`apps/desktop`、`apps/host` 的 app-update 相关单测，`update-check-e2e`）；`pnpm test:update-install` 跑一遍，结果记进验收记录。
- [ ] B8：顺手修 K9 的偶发：`apps/host/src/plugin-operations.test.ts`「你停用的插件更新、退回以后照旧停着」改成等列表推到期望的版本再断言（等事件，不加 sleep）。

## 已定的默认

（待主对话认可）

| 默认                                                                                                    | 理由                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `holdPlugins` 拿不到回答（连不上、超时、旧 host 没有这条路由回 404、host 出错回 500）：记一条日志，照装 | 跟 `confirmInstall` 一样尽力而为；软件更新是修好坏掉的 host 的出路，不能被 host 挡住。插件换到一半被停，下次启动由插件仓的状态机收拾（「试用中」、上一个版本都在） |
| 关队列放在位置检查之后、`confirmInstall` 之前                                                           | 位置不对用户要先挪应用，关了也白关；`confirmInstall` 最多 10 秒，关上以后再问，排到的插件换上不会在这 10 秒里开始                                                  |
| 判下来要装：不发 `releasePlugins`                                                                       | 应用马上退出、host 跟着停；换包失败退回旧版时旧版的 host 是新起的，队列本来就开着                                                                                  |

## 跟方案、设计的出入

（待主对话认可）

1. **请求的写法**：设计只写了 `holdPlugins`、`releasePlugins` 两个名字。照 `host.sock` 现有的两条（`/app-update/confirm-install`、`/app-update/install-result`）写成 `POST /plugins/hold`、`POST /plugins/release`，回答放在 `{ answer }` 里。
2. **判下来要装、但应用已在退出也发 `releasePlugins`**（B5）：设计只写了「问完决定不装」，这一种也是不装。
3. **插件仓读不出时 `hold` 回 `held`**：这时没有插件能换，没有可关的。

## 验收记录

| 验收标准 | 怎么验的 |
| -------- | -------- |
