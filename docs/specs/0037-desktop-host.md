# 0037 Mac 客户端拉起 host

> **状态：** 已完成
> **分支：** `feat/desktop-host`

## 背景

host、内嵌引擎、对话主链路、对话树都有了，但打开 Mac 客户端看不到任何对话：客户端不拉起 host，页面也不连任何 host。现在只有测试经测试钩子把 testkit 起的 host 接进页面。这一份让主人打开 Mac 客户端就能直接用对话树：客户端拉起本机的 host（内嵌引擎随它起来），把地址和凭据交给页面，页面连上后对话树里就有对话。开发时用浏览器页面（`pnpm dev:web`）也走同一条路连本机的开发 host。

分支不用带范围的 `feat/app-desktop`：拉起 host 的逻辑放在 `apps/host`（Mac 客户端和开发脚本共用），页面接 host 在 `apps/web`，Mac 客户端在 `apps/desktop`，三个入口都要改。

## 用户场景

1. 主人打开 Mac 客户端：客户端在本机拉起 host，页面连上，对话树里是这台电脑上的对话。
2. host 意外退出（崩溃、被杀）：客户端马上把它重新拉起来，页面自己重连，主人只看到短暂的「连接中」。
3. 本机已经有一个同版本的 host 在跑（比如开发时先用浏览器页面起了一个）：客户端直接接上它，不再起第二个；版本不一样时请旧的退出，再拉起自己这一版。
4. 开发时 `pnpm dev:web`：脚本按同样的规则拉起或接上本机的开发 host，浏览器里打开的页面直接连上。

## 验收标准

拉起和接回（`apps/host` 的启动器，Mac 客户端和开发脚本共用）：

- [ ] 数据目录上没有 host 时拉起一个：用空闲端口，host 报 `READY` 后给出地址和窗口凭据，拿它们 `hello` 能连上。
- [ ] 拉起的 host 意外退出后，按 1、2、4…最长 30 秒退避重新拉起，端口和凭据不变，原来的客户端连接自己重连上；端口被别人占了才换端口，并告诉使用方地址变了。
- [ ] 数据目录上已经有同版本的 host 在跑：不再起新的，经 `$OPENATELIER_HOME/host.sock` 给它登记一份凭据，用它的地址连上；它退出后由启动器拉起自己的。
- [ ] 已经在跑的 host 版本不一样：请它退出（SIGTERM），等它放掉锁，再拉起自己这一版。
- [ ] 使用方停下启动器时，自己拉起的 host 停干净；接上的、别人起的 host 不动。
- [ ] 窗口凭据不出现在 host 的子进程（内部引擎、agent）的环境里，也不写进任何文件。

host：

- [ ] host 的锁和 `RUNNING` 那一行带上版本号。
- [ ] `host.sock` 只有同一个用户能连（数据目录 0700、套接字 0600）；登记凭据的请求格式不对回 400，别的路径回 404；host 停下时删掉它。

Mac 客户端：

- [ ] 启动后拉起 host，页面经 preload 拿到地址和凭据，登记成本机 host；测试钩子里看到它在线。
- [ ] 杀掉 host 进程，测试钩子里看到它先断开、再回到在线，`hostId` 不变、`hostEpoch` 换了。
- [ ] 数据目录：测试时是 `OPENATELIER_HOME`；没打包的开发版是 `~/.openatelier-dev`；正式版是 `~/.openatelier`（技术方案「目录与命名」）。
- [ ] 退出客户端时，它拉起的 host 跟着停干净（关掉后会不会留在后台继续跑是以后定的事，现在跟着退出）。

浏览器页面：

- [ ] `pnpm dev:web` 打开的页面连上本机的开发 host（`~/.openatelier-dev`）；正式构建里没有这段代码。

检查：

- [ ] `pnpm check:merge` 通过；合进 `alpha` 后 `pnpm check:after-merge` 里的 Mac 客户端测试通过。
- [ ] 亲眼看一遍：打开开发版的 Mac 客户端，对话树里有本机的对话；截图不入库。

## 设计

### 启动器 `@openatelier/host/launcher`

`apps/host` 导出一个启动器 `LocalHost`，Mac 客户端的主进程和开发脚本共用：

```ts
const localHost = new LocalHost({
  home, // 数据目录
  hostVersion, // 自己这一版 host 的版本，接回时比对
  command: { executable, args, env }, // 怎么跑 host 的入口
});
const endpoint = await localHost.start(); // { address, credential }
const stopListening = localHost.onEndpointChange((next) => {}); // 换了端口时
await localHost.stop();
```

- **凭据由启动器生成**，一次会话一份，32 字节随机数。拉起时经环境变量 `OPENATELIER_WINDOW_CREDENTIAL` 交给 host，host 读到后立刻从自己的环境里删掉，再拉起的子进程（内部引擎、agent）看不到；接回已经在跑的 host 时经 `host.sock` 登记。重新拉起时用同一份凭据、同一个端口，页面手里的地址和凭据都不用换，照常退避重连就回来了；凭据换了的话，页面会收到 `bad-credential` 后不再重连。
- **接回**：host 抢不到锁时打的 `RUNNING` 加上 `version`，启动器据此决定接回还是请它退出。
- **守护**：自己拉起的 host 看子进程退出；接回的 host 每 2 秒查一次进程还在不在，不在了就拉起自己的。

### host

- `host-core` 的 `Host` 加 `allowWindowCredential(credential)`：登记一份窗口凭据，跟启动时那份一样核对。`HostOptions` 加可选的 `windowCredential`（入口从环境变量读到的那份）。
- `apps/host` 在数据目录里监听 `host.sock`（HTTP over Unix socket）：`POST /window-credentials`，正文 `{ "credential": "<至少 32 个字符>" }`，回 204。只给 Mac 客户端的主进程和开发脚本用，窗口和页面开了沙箱，连不了 Unix socket。
- 锁文件和 `RUNNING` 加 `version`。

### Mac 客户端

- 主进程起来先建窗口，同时用 Electron 自带的 Node（`ELECTRON_RUN_AS_NODE=1`）拉起 `apps/host` 的入口，不等 host 好了才开窗口。
- 还没有安装包，开发版的客户端用 `pnpm dev:desktop` 打开：先做一次正式构建的页面，再用 Electron 打开 `apps/desktop`，host 的数据在 `~/.openatelier-dev`，跟 `pnpm dev:web` 是同一个 host。
- preload（`apps/desktop/src/preload.cjs`，开着沙箱，所以是 CommonJS）在页面里放 `openatelierDesktop.localHost()`（等 host 好了给出地址和凭据）和 `onLocalHostChange(listener)`。页面在 `apps/web` 里接：有这个桥就把它登记成本机 host（`isLocal: true`），地址变了先撤旧的再登记新的。

### 浏览器页面的开发 host

`pnpm dev:web` 改成跑 `scripts/dev-web.ts`：用同一个启动器拉起或接上 `~/.openatelier-dev` 的 host，把地址和凭据经 `VITE_OPENATELIER_LOCAL_HOST` 交给 Vite，页面在开发、测试构建里读它登记本机 host。正式构建里这段跟测试钩子一起去掉。没有另造一套配对：配对是多端的需求。

## 已定的默认

1. **端口**：拉起时用空闲端口（`OPENATELIER_PORT=0`），重新拉起时先用原来的端口。固定默认端口（要跟用户自己装的内部引擎默认的 6767 错开）等做浏览器配对、多端时再定。
2. **正式数据目录**：照技术方案，正式版 `~/.openatelier`，没打包的开发版 `~/.openatelier-dev`，测试用 `OPENATELIER_HOME`。Mac 客户端自己的数据（IndexedDB 这些）照旧：测试时在 `OPENATELIER_HOME/desktop`，开发版在系统的应用数据目录下的 `OpenAtelier Dev`。
3. **退出客户端时 host 跟着退出**：技术方案第 5.4 节「退出 Mac 应用」留待以后定（D4）。现在退出前先停掉拉起的 host（等它停完再退），host 的标准输入也接在客户端上，客户端没了 host 就停，不会留下孤儿进程。关掉最后一个窗口时应用照原来的行为退出，host 也跟着停。
4. **凭据不经文件**：没用测试凭据文件（`OPENATELIER_TEST_CREDENTIAL_FILE`），它只给测试和开发、正式包里要去掉。
5. **`host.sock` 不验对方是谁**：技术方案要求 host 校验对方是带我们签名的 Mac 应用，第一版做不到，记为已知缺口：同一个用户的进程也能经 `host.sock` 登记凭据。数据目录 0700、套接字 0600，别的用户连不上。
6. **重启退避**：照内部引擎重启的做法，1、2、4…最长 30 秒；连续跑满 60 秒后退避清零。
7. **锁的心跳**：不做。锁里的进程在不在、是不是这次开机后写的，已经能认出崩溃留下的旧锁；挂住不退的 host 由启动器请它退出时的超时兜底（15 秒后 SIGKILL）。
8. **`ELECTRON_RUN_AS_NODE` 不往下传**：Mac 客户端为了用 Electron 自带的 Node 跑 host 才设它；host 起来后跟不用的 `OPENATELIER_*` 一起从自己的环境里删掉，不然 agent 跑的 Electron 应用（比如 VS Code 的命令行）也会被当成 Node 跑。
9. **测试里应用的 `HOME` 也是临时的**：Mac 客户端测试的帮手原来把测试进程的环境原样交给应用；现在应用会拉起 host 和内部引擎，`HOME` 也指到这条用例的临时目录（`OPENATELIER_HOME/user`），碰不到真实用户的配置和登录信息。

## 这次不做

- 打包、签名、正式包里去掉测试凭据的代码：做安装包时一起做。从访达打开的应用拿不到登录 shell 的 `PATH`，找不到 claude、codex，到时照内部引擎桌面端的做法先读登录 shell 的环境（`packages/desktop/src/login-shell-env.ts`）；`pnpm dev:desktop` 从终端起，没有这个问题。
- 菜单、托盘、关窗口后留在后台：以后定。
- 浏览器页面配对、固定端口：多端时做。

## 验收记录

| 验收标准                                                                          | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 没有 host 时拉起，READY 后给出地址和凭据，能连上                                  | `apps/host/src/launcher.test.ts`「没有 host 时拉起一个；它被杀掉后重新拉起，地址和凭据不变，换了一次启动」                                                                                                                                                                                                                                                                                                       |
| 意外退出后按退避重新拉起，端口和凭据不变；端口被占才换                            | `launcher.test.ts`「没有 host 时拉起一个；它被杀掉后重新拉起……」「重新拉起时原来的端口被别人占了：换一个端口，告诉使用方地址变了，凭据不变」；Mac 客户端「杀掉 host：主进程重新拉起它，页面先断开、再自己回到在线……」；页面跟着换地址见 `apps/web/src/local-host.test.ts`「host 换了地址：撤掉旧的、登记新的……」                                                                                                 |
| 已经有同版本的 host：经 host.sock 登记凭据接上；它退出后拉起自己的                | `launcher.test.ts`「已经有同版本的 host：接上它、登记自己的凭据；它停了由接上的一方拉起自己的；停下时接上的不动、自己拉起的停干净」                                                                                                                                                                                                                                                                              |
| 版本不一样：请它退出，再拉起自己这一版                                            | `launcher.test.ts`「在跑的 host 版本不一样：请它退出（SIGTERM），再拉起自己这一版」                                                                                                                                                                                                                                                                                                                              |
| 停下时自己拉起的停干净，接上的不动                                                | `launcher.test.ts` 同上第二条（先停的一方是接上的：host 照常；后停拉起它的：进程没了、锁和 `host.sock` 删掉）                                                                                                                                                                                                                                                                                                    |
| 凭据不进子进程环境、不写文件                                                      | `apps/host/src/environment.test.ts`「删掉这次不用的 OPENATELIER_*、读过的窗口凭据和 ELECTRON_RUN_AS_NODE；别的变量不动」：入口读完环境就调它，之后插件拉起的进程都从删过的环境起；启动器只经环境变量和 `host.sock` 交凭据，不落盘                                                                                                                                                                                |
| 锁和 RUNNING 带版本号                                                             | `apps/host/src/host-lock.test.ts`「数据目录不存在时按 0700 建出来，锁里记 pid、启动时间和版本……」「记版本之前的 host 写的锁没有版本……」；`host-process.test.ts`「同一个数据目录已经有 host 在跑：第二个打印它的版本和地址后退出……」；`launch-lines.test.ts` 两条                                                                                                                                                 |
| host.sock：0600；格式不对 400，别的路径 404；停下时删掉                           | `apps/host/src/shell-socket.test.ts` 三条；`launcher.test.ts` 第二条核对 host 停下后套接字文件没了；`packages/host-core/src/identity.test.ts`「再认的凭据跟文件里的一样都能连；太短的不认」                                                                                                                                                                                                                      |
| Mac 客户端拉起 host，页面经 preload 连上                                          | `tests/desktop/local-host.spec.ts`「启动后拉起本机 host，页面经 preload 拿到地址和凭据连上；退出客户端时 host 跟着停干净」                                                                                                                                                                                                                                                                                       |
| 杀掉 host 后页面先断开再回到在线，hostId 不变、hostEpoch 换了                     | `tests/desktop/local-host.spec.ts`「杀掉 host：主进程重新拉起它……」                                                                                                                                                                                                                                                                                                                                              |
| 数据目录：测试 OPENATELIER_HOME、开发版 ~/.openatelier-dev、正式版 ~/.openatelier | `apps/desktop/src/main.ts` 的 `hostHome`；测试那一支由两条 Mac 客户端用例验（host 的锁和日志都在用例的 `OPENATELIER_HOME` 里）；开发版、正式版两支没有自动测试（要碰真实的用户目录）                                                                                                                                                                                                                             |
| 退出客户端时 host 跟着停干净                                                      | Mac 客户端第一条用例；另外 2026-12-05 手动启动开发版客户端（临时 `HOME` 和 `OPENATELIER_HOME`），⌘Q 后 host 进程没了，锁和 `host.sock` 都删掉，没有残留进程                                                                                                                                                                                                                                                      |
| pnpm dev:web 连上本机开发 host；正式构建里没有这段                                | 2026-12-05 手动：临时 `HOME`、`OPENATELIER_HOME` 下跑 `node scripts/dev-web.ts --port 5391`，用 Playwright 打开开发页面，测试钩子里本机 host 在线，`host`、`fs`、`agents`、`workspaces` 都可用；Ctrl+C 后 host 停干净。读这个变量的代码在 `testing.ts` 里，正式构建本来就不装（`apps/web/build.test.ts` 守着）；变量只有开发服务器会设，别的构建里那段代码还会被当成死代码删掉，所以没法、也不用再加一条产物检查 |
| pnpm check:merge 通过；合并后 Mac 客户端测试通过                                  | 合并前在分支上跑 `pnpm check:merge`（静态检查、单测和覆盖率、Chromium 端到端、引擎契约和主链路验收），合并钩子在合并结果上核对或重跑；合并后在 `alpha` 上跑 `pnpm check:after-merge`，Mac 客户端测试的结果用 `pnpm check:last` 看。整套 11 条 Mac 客户端测试在分支上用 `playwright test --config tests/desktop/playwright.config.ts` 跑过                                                                        |
| 亲眼看一遍开发版 Mac 客户端                                                       | 2026-12-05：临时 `HOME` 和 `OPENATELIER_HOME` 下用 `pnpm dev:desktop` 和直接起 Electron 各开过一次，`screencapture -l` 截了窗口：标题栏、红绿灯照旧，画布正常；host 日志里页面连上了；⌘Q 后 host 和 Electron 的进程都退干净。对话树卡还在另一条线上、没合进 `alpha`，画布上暂时看不到对话；连上以后对话服务可用由 `pnpm dev:web` 那次验过                                                                        |
