# 0226 软件更新：安装和退回

> **状态：** 已完成
> **分支：** `feat/update-install`

## 背景

0225 把新版本下好、核过，放在 `<host 数据目录>/app-updates/staging/<版本>/<应用名>.app`。这份接着做「装」：用户点「重启并安装」后应用退出，由一个独立的换包脚本把新包换上去、打开；新版 90 秒内没起好就自动换回旧包。用户也能手动回到上一个版本。更新机制的整体设计见维护者那边的《软件更新机制设计》第 8 节；换包这条路在真机上验过（从「应用程序」里挪包不被系统拦、授权都在），起不来自动退回由这份的无窗口端到端验。

界面（浮岛的更新面板、确认卡、应用菜单、提示文案）是 0227 的事，这份只做到主进程和 preload。

## 用户场景

1. 用户点「重启并安装」：应用写完画布、停掉 host 退出，十几秒后新版打开；之后浮岛提示「已更新到 0.3.1-beta」。
2. 新版有毛病，画布起不来：90 秒后自动换回旧版并打开，提示「0.3.1-beta 没能起来，已回到 0.3.0-beta」，这一版以后不再推荐。
3. 装的时候还有别的 OpenAtelier Beta 窗口开着（比如别的账号也开着）：什么都不动，打开旧版，提示「这次没装上：还有别的 OpenAtelier Beta 窗口开着」；下好的包还在，关掉别的窗口再点一次就行。
4. 用户点「回到上一个版本」：当前和「上一个」对调，旧版打开。
5. 应用不在能换包的位置（没拖进「应用程序」、目录写不进、装在别的磁盘上）：不让装，说明原因。
6. 换包的过程中断电：「应用程序」里留下的不是新版就是旧版；万一两个都不在，照 `docs/releasing.md` 从数据目录里把「上一个版本」拖回去。

## 验收标准

### 能不能装

- [x] 装之前先用 0225 的 `installBlockOf` 看位置（临时位置、目录或包本身写不进、跨卷），不能装就给出原因，不退出。
- [x] 主进程不信页面给的路径，自己按版本找 `staging/<版本>/<应用名>.app`；没有就不装。
- [x] 装之前经 host.sock 再问一次（`confirmAppInstall`）：撤回了、有更新的就不装，把回答交给页面；拿不到（断网、host 不回）按上次核过的装，记一条。
- [x] 装之前再核一遍包（`verifyAppPackage`，含按运行中应用的身份核），不过就不装，给出原因。

### 装

- [x] 照现有的退出流程写完所有窗口、停掉 host；启动时接上的、别人拉起的同版本 host 也停掉（SIGTERM，15 秒还在就 SIGKILL）。
- [x] 把应用包里的 `Resources/update/swap.sh` 拷到系统临时目录（文件名带随机串），用 `/bin/sh` 独立拉起（`detached`、不接输入输出），然后应用退出。
- [x] 换包脚本的参数都由主进程按 0225 的 `appUpdatePaths` 算好传进去，脚本自己不拼文件名。

### 换包脚本（`apps/desktop/update/swap.sh`）

- [x] 等旧进程退出，最多 60 秒；等 `host.lock` 放开（没有锁文件、锁里的进程不在、或者锁是这次开机以前写的），最多 60 秒。超时都中止。
- [x] 认「别的窗口」：单实例锁 `SingletonLock` 里的进程还在、又不是旧进程；或者任何账号下有进程在跑这个包的主程序、后面没跟 `.js`。有就中止。本账号下主程序后面跟着 `.js` 的（残留的 host、supervisor）SIGTERM、10 秒后 SIGKILL，不算别的窗口。
- [x] 中止时什么包都不动、不写 `trial.json`，写 `swap-result.json`（`aborted` 和原因），打开旧版。
- [x] 挪包前一刻写 `trial.json`（`{ mode, version, previousVersion, startedAt, relayPid }`）。
- [x] 装新版时，已有的「上一个」先整个改名挪进 `trash-<随机串>`（同一个卷，一瞬间），新版打开以后在后台删掉；挪不动当前包或新包时把挪过的都挪回去，删掉 `trial.json`，中止。
- [x] 当前包挪成 `previous/app-<版本>`，目录名不带 `.app`；新包挪进原来的位置，打开。
- [x] 等起好标记 `healthy-<新版本>` 最多 90 秒：等到了写 `installed`、删 `trial.json`；等不到就停掉新版的进程、照原样对调回去、打开旧版、写 `rolled-back`。
- [x] `swap-back`（回到上一个版本）：当前包和 `previous/app-<版本>` 对调，等待、起好、退回的规矩跟装新版一样，不动更旧的。
- [x] 结果文件的格式就是 protocol 的 `appInstallResultSchema`，测试拿这个 schema 核脚本写出来的 JSON。
- [x] 每一步记进更新日志（打包的应用是 `~/Library/Logs/<应用名>/update.log`）。
- [x] 脚本里的变量一律写成 `${变量}`：`$变量` 后面紧跟中文时 bash 会把中文当成变量名的一部分，`set -u` 下正好在换到一半时退出。新加门禁 `pnpm check:shell` 查仓库里所有 `.sh`：语法（`sh -n`）、变量写法、开头有 `set -u`。

### 起好了、启动时收结果

- [x] 「起好了」= 页面经 preload 报告画布画出了第一帧（工作台第一次提交以后再等两个动画帧），而且本机 host 起好了。不用 `did-finish-load`：画布一启动就报错的版本也会「加载完」。
- [x] 应用启动时：有 `swap-result.json` 就交给 host 记下（`recordAppInstallResult`），记下了才删；没交成留着，下次启动再交。
- [x] `trial.json` 里是自己这一版：起好以后写 `healthy-<版本>`；换包脚本还在（`relayPid` 活着）就等它写结果再交给 host；脚本不在了（换到一半关机、注销）就自己判：删 `trial.json`，记 `installed`。
- [x] `trial.json` 不是自己这一版、换包脚本也不在了：是换到一半断掉留下的，删掉，记一条。
- [x] 结果不是 `aborted` 的，记下以后删掉残留的 `trash-*`；装新版的（装上了或者退回了）再删掉 `downloads/`、`staging/`。回到上一个版本的不动下载（下好的可能是另一个还没装的新版）；`aborted` 留着下好的包，可以再装。

### 回到上一个版本

- [x] 主进程的 `swapBackToPreviousVersion()`：用 `readPreviousRelease` 找「上一个」，没有就给出原因；能不能装、核包（按「上一个」的版本）跟装新版一样，然后走 `swap-back`。

### 页面能调的

- [x] preload 给页面 `openatelierAppUpdate`：`install(version)`、`swapBack()`（装不了时回原因，装得了应用就退出）、`reportFirstFrame()`。界面由 0227 接。

### 测试钩子在构建时就裁掉

- [x] 两个只给自动测试用的开关只在 `pnpm package:app --test` 打的测试包里有：`OPENATELIER_TEST_SKIP_HEALTHY_VERSION=<版本>`（这一版不报起好，用来验自动退回）和 `OPENATELIER_TEST_LAUNCH_DIRECTLY=1`（换包脚本直接执行新包的主程序，不经 `open`：环境变量才带得进去，也不进程序坞）。正式构建打包时把这段代码换成空的，产物里没有这两个名字。
- [x] 打包检查：`app.json` 里 `hasTestHooks` 为 `false` 时，`app.asar` 里不许出现这两个变量名。

### 端到端（无窗口、真签名）

- [x] 测试开始时用 openssl 现生成一张一次性自签名证书（不进仓库、不进钥匙串），打两个 `--test` 包（版本用 `--version` 指定），用 rcodesign 照正式流程签，DR 写这张证书。
- [x] 应用装在测试自己建的临时目录里，数据目录也是临时的，不碰「应用程序」和任何真实数据。
- [x] 旧版起来 → 新包放进 staging → 经页面调 `install` → 换包 → 新版报起好 → 结果 `installed`、「上一个」是旧版。
- [x] **起不来自动退回的验收**：同样的流程，新版被设成不报起好 → 90 秒后换回旧版并打开 → 结果 `rolled-back`。
- [x] 另一张证书签的包被 `verifyAppPackage` 拒掉，不装。

## 设计

### 为什么换包放在脚本里、退回也是脚本判

应用自己不能替换正在跑的自己，新版起不来时也没有进程替它退回，所以照 yyvpn 的接力脚本：应用退出前把脚本拷出包外、独立拉起，由它等旧版退干净、换包、打开、等起好标记。脚本用 `/bin/sh`，不用 Electron 的 Node：换包的时候应用包本身正在被挪。

### 结果怎么回到 host

脚本只写文件（`swap-result.json`、`trial.json`、日志），不连 host。主进程每次启动读结果文件，经 host.sock 交给 0225 的检查器（`recordAppInstallResult`）；跳过哪一版、状态怎么变由检查器定。`trial.json` 只有脚本和主进程碰，检查器不碰。

### 测试开关为什么在构建时裁掉

开关要是在运行时读环境变量，正式版里谁设一个变量就能让它不报起好、自己退回去，或者换包时绕开 LaunchServices。所以开关写在 `apps/desktop/src/test-hooks.ts`，正式构建打主进程时由 `scripts/release/bundles.ts` 换成一个什么都没有的模块（判断用的就是写 `hasTestHooks: true` 的那个 `--test`，不另起开关）；打包检查再核一遍正式包里没有这两个名字。没打包的开发版不装更新，用的是原文件，不影响。

### 没选的做法

- 端到端里「起不来的版本」不另打第三个包，用上面的测试开关：打一个包要几分钟，第三个包跟第二个只差「报不报起好」。
- 测试驱动安装不用 Playwright 的 Electron 驱动：它要给应用加调试参数、接管主进程。端到端直接执行打好的主程序，带上 `--remote-debugging-port`，经 CDP 在页面里调 `openatelierAppUpdate.install`，跟用户点按钮走的是同一条路。

## 验收记录

| 验收标准                                     | 怎么验的                                                                                                                                                                                                                                                                                |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 能不能装：位置不对不装                       | `apps/desktop/src/app-update-install.test.ts`「应用在系统的临时位置跑（没拖进「应用程序」）：不装」；四种位置的判断本身在 host-core `app-update-install.test.ts`（0225）                                                                                                                |
| 只按版本去 staging 找                        | 同上「staging 里没有这一版：不装，也不去问 host」                                                                                                                                                                                                                                       |
| 装前再问一次 host                            | 同上「host 说撤回了、有更新的：不装，带上原因」「host 不在（连不上 host.sock）：按上次核过的装，记一条」（冒充 host.sock 的小服务）                                                                                                                                                     |
| 装前再核一遍包（含身份）                     | 同上「包里的版本跟要装的对不上」；身份不对：端到端 `pnpm test:update-install`「另一张证书签的新包」回「安装包签名校验失败：不是同一个身份签的」                                                                                                                                         |
| 退出时停 host，连接上的一起停                | `apps/host/src/launcher.test.ts`「装更新前停（需求 0226）：接上的、别人拉起的同版本 host 也请它退出」；主进程退出链上用 `stopIncludingAttached` 是代码核对，端到端里旧版退出后换包脚本等到了 host.lock 放开                                                                             |
| 脚本拷到包外独立拉起、参数由主进程算         | `app-update-install.test.ts`「换包脚本的参数」；`swap-script.test.ts` 的参数全部经 `relayArguments` 拼出，脚本和主进程对参数的理解一起钉住；端到端跑的是打进包里的 `Resources/update/swap.sh`                                                                                           |
| 换包脚本：等旧版、等 host.lock、别的窗口     | `apps/desktop/src/swap-script.test.ts`「换包前不满足条件就中止」4 条（旧版不退、锁不放、单实例锁指向活着的进程、还有进程在跑主程序）和「算放开、不算别的窗口的」3 条（锁里进程不在、锁是开机前写的、残留的 host 被停掉）。「别的账号」需要两个账号，单测造不出来，按 uid 分支是代码核对 |
| 中止：不动包、不写试用中、写 aborted、开旧版 | 同上 4 条中止用例都核这几样（`expectAborted`）                                                                                                                                                                                                                                          |
| 挪包前一刻写 trial.json                      | 同上「「试用中」在挪包前已经写好：新版起来时就看得到」                                                                                                                                                                                                                                  |
| 更旧的「上一个」改名后后台删；挪不动就挪回去 | 同上「已有更旧的「上一个」：先改名挪进 trash，新版打开以后在后台删掉」「新包挪不进去」「当前版本挪不走（应用目录写不进）」                                                                                                                                                              |
| 「上一个」不带 .app，新包放回原位并打开      | 同上「换上新版并打开，等到起好」；端到端「「上一个」是旧版，目录名不带 .app」                                                                                                                                                                                                           |
| 等起好 90 秒、等不到换回                     | 同上「新版时限内没报起好」（时限改短）；**起不来自动退回的验收**：端到端「新版不报起好（测试开关）」用的是正式的 90 秒，从点安装到换回旧版并重新打开用了 108 秒，结果 `rolled-back`、「应用程序」里换回旧版、没起来的新包回到 staging                                                   |
| swap-back                                    | `swap-script.test.ts`「回到上一个版本（swap-back）」2 条（对调、起不来对调回去）；`app-update-install.test.ts`「有「上一个」、包核过」「没有「上一个」」                                                                                                                                |
| 结果文件格式就是 appInstallResultSchema      | `swap-script.test.ts` 每条都用 protocol 的 schema 解析脚本写出的 JSON；端到端同样                                                                                                                                                                                                       |
| 每一步记进更新日志                           | `swap-script.test.ts` 核日志里的「报告起好了」「停掉残留的 host、supervisor」；端到端打印了整份 update.log                                                                                                                                                                              |
| 脚本变量写法门禁                             | `scripts/check-shell-scripts.test.ts` 3 条；`pnpm check:shell` 进了静态检查（`scripts/lib/gate-plan.test.ts`）                                                                                                                                                                          |
| 起好了 = 画布第一帧 + host 起好              | `apps/desktop/src/install-outcome.test.ts`「等画布第一帧才写起好标记」；页面一侧 `LiveWorkbench` 第一次提交后等两帧再报，端到端里新版真的报了起好（窗口不显示，动画帧照常走）                                                                                                           |
| 启动时交结果，交成了才删                     | `install-outcome.test.ts`「交上次换包的结果」5 条（交给 host 并清理、中止的留着下载、host 没收下留着、认不出的删掉、host 没起来不动）                                                                                                                                                   |
| 试用中：脚本在就等它，不在就自己判           | 同上「这一版在试用中」：脚本还在、脚本已经不在、别的版本留下的「试用中」                                                                                                                                                                                                                |
| 收尾清理（只装新版清下载）                   | 同上「有结果：……清掉下载、解压和 trash」「回到上一个版本的：只清 trash」「中止的：……下好的包留着」                                                                                                                                                                                      |
| 回到上一个版本（主进程）                     | `app-update-install.test.ts`「回到上一个版本」2 条                                                                                                                                                                                                                                      |
| preload 的 openatelierAppUpdate              | 端到端经 CDP 在页面里调 `openatelierAppUpdate.install`，跟界面要走的是同一条路；Mac 客户端 `launch.spec.ts`、`local-host.spec.ts` 6 条照常过（主进程、preload 改了）                                                                                                                    |
| 测试开关在构建时裁掉                         | `scripts/release/bundles.test.ts`「主进程的测试开关在构建时决定」（真打一遍主进程：正式的没有变量名，测试的都在）                                                                                                                                                                       |
| 打包检查核测试开关                           | `scripts/release/package-checks.test.ts`「主进程的测试开关」2 条；端到端打两个测试包时打包检查「测试包的主进程带着测试开关」通过                                                                                                                                                        |
| 端到端：一次性证书、两个测试包、临时目录     | `pnpm test:update-install`（`scripts/release/update-install-e2e.ts`）2026-12-10 在本分支跑过，全部通过：两套一次性钥匙、0.0.1-alpha 和 0.0.2-alpha 用 rcodesign 签、打包检查全过；应用和数据目录都在系统临时目录，跑完删掉，没留下进程                                                  |
| 端到端：换上新版                             | 同上「换上新版」：新版报了起好、「应用程序」里是 0.0.2、试用中删掉、结果 installed（host 的检查器还没接上，结果文件留着，接上 0225 后交给 host）                                                                                                                                        |

合并前：`pnpm check:quick` 在本分支上过。
