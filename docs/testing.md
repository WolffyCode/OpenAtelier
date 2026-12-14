# 测试

测试以浏览器为主：前端、模型、两边共用的纯逻辑，都在 Playwright 驱动的真实浏览器里跑；只有跑在 host 进程（Node）里的代码在 Node 里测。浏览器只有 Chromium：OpenAtelier 只支持 Chromium 内核（[decisions/0004](decisions/0004-chromium-only.md)），Mac 客户端的 Electron 也是它。

## 测试通道

| 通道         | 测什么                                                                                                                                 | 在哪跑                                     | 命令                            |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------- |
| 浏览器单测   | `protocol`、`config`、`sdk`、`client-core`、`ui`、`workbench`、`testkit`（Node 半边除外）、浏览器端入口，以及插件的 `client`、`shared` | Vitest 浏览器模式，Chromium                | `pnpm test`（项目名 `browser`） |
| Node 单测    | `host-core`，host、命令行、Mac 客户端这几个入口，插件的 `host`，`testkit` 的 Node 半边（`src/node/`），仓库脚本                        | Vitest，Node                               | `pnpm test`（项目名 `node`）    |
| 浏览器端到端 | 打开真实页面，走完用户能看到的流程                                                                                                     | Playwright Test，Chromium                  | `pnpm test:e2e`                 |
| 性能         | 画布拖动、缩放时的帧率；文件服务列目录、推送变化的延迟和事件循环阻塞                                                                   | Playwright Test，Chromium；Vitest，Node    | `pnpm test:perf`                |
| Mac 客户端   | 窗口、Electron 特有的能力、打包后的应用                                                                                                | Playwright 的 Electron 驱动，只在 macOS 上 | `pnpm test:desktop`             |

Vitest 浏览器模式会把测试装在它自己页面的 iframe 里跑，这只是测试工具的做法，跟产品无关。所以整套前端的流程和性能，都用 Playwright Test 直接打开真实页面来测。

每条通道都有一个守卫用例（文件名是 `environment.test.ts`，或者 `tests/` 下的冒烟测试），通道配置被改错时它会失败，比如浏览器项目被换成了 jsdom，或者核心包的测试被挪进了 Node 项目。

## 测试写在哪

- 单测跟源码放在一起，文件名是 `<被测文件>.test.ts` 或 `.test.tsx`。归哪个通道由所在目录决定，见上表。
- 插件自己的端到端测试放在 `plugins/<名字>/e2e/`，跨插件的放在 `tests/e2e/`，文件名以 `.spec.ts` 结尾。
- host 契约测试（直接收发协议帧验 host）放在 `apps/host/src/`：经 `@openatelier/testkit/node` 的 `startHostProcess` 起真实的 host 进程、`connectProtocolClient` 发帧；测试要多装的插件写一个自己的入口文件传给 `startHostProcess`（照 `apps/host/src/testing/example-host.ts`）。要注入时钟的（握手超时、心跳）在测试进程里直接用 `host-core` 的 `createHost`。
- Mac 客户端的测试放在 `tests/desktop/`。
- 第三方测试夹具及后台示例放在 `tests/fixtures/plugins/`。
- `uninstalled-plugins/` 里卸载了的插件、它们的测试和从真实代码挪出来的壳子代码不跑、不查（需求 0253、0261）。
- 系统插件（画布、侧边栏、设置这类挂在内核窗口层上的）的界面单测用 `@openatelier/testkit/page` 的 `startTestPage({ plugins })`（需求 0284）：在浏览器单测里起一个内核页面（工作台运行时加界面，连一台假本机 host），把插件照页面入口的路子装进去，写了 `uiRole` 的进版本组、能提供自己角色的角色契约；插件起不来就抛。插件经 `ctx.testing` 交的测试接口用 `testApi(插件 id, 认形状的函数)` 拿，工作台日志里的错误用 `errors()` 看，根上的配置是一份内存配置；跟页面入口一样，界面语言、改过的快捷键跟着这份配置变，外观照它算（需求 0269），`appVersion` 换软件版本号、`systemLanguage` 换系统语言。设置的单测都在 `plugins/settings/` 里，壳子的测试要设置入口时用 `@openatelier/workbench/testing` 的 `provideTestSettings`（开着时面板层挂一块全窗的「设置」区域，从别处开到哪只记下来）。内核页面的夹具本身在 `@openatelier/workbench/testing`，workbench 自己的单测也用它，只写这一份。
- 几个插件的浏览器端到端都要的帮手放 `@openatelier/testkit/e2e`（需求 0148）：插件自己的 `e2e/` 只能按包名导入，引用不到 `tests/e2e/` 下的帮手。现在有带测试 host 的 `test`、起测试 host 的 `startTestHost`、把 host 插进浏览器上下文的 `plugLocalHost` / `unplugLocalHost`、接 host 并打开页面的 `connectHost`、开卡的 `createCard`、只验插件文件转发的 `routePluginFiles`；只有 `tests/e2e/` 里用的留在 `tests/e2e/`。
- 查样式跟不跟外观（浅色主题下没有写死的颜色、界面字号最小最大时字不被切）用 `tests/e2e/appearance/token-probes.ts` 的探针，能只查某一张卡，用法写在文件开头（需求 0126）；切主题、字号往 host 数据目录写 `config/appearance.json`，假 host 也交出数据目录 `home`。

## 跑法

| 命令                          | 用在                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test`                   | 默认的无头模式，门禁里也这样跑                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pnpm test --project browser` | 只跑浏览器项目；`--project node` 只跑 Node 项目                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm exec vitest run <路径>` | 只跑改到的测试文件；开发时跑一部分不拿机器锁                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm test:headed`            | 弹出真实的浏览器窗口跑浏览器单测，亲眼看过程                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm test:coverage`          | 带覆盖率，门槛见下文                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm test:e2e`               | 端到端测试，无头模式；只跑几个文件也用它（带上路径），不直接调 `playwright`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `pnpm test:perf`              | 量帧率和文件服务的性能：不在任何一套门禁里，合到 `beta` 前在机器空闲时跑；只跑一半用 `test:perf:canvas`、`test:perf:host`                                                                                                                                                                                                                                                                                                                                                                                            |
| `pnpm test:e2e:headed`        | 弹出浏览器窗口，每步放慢 300 毫秒                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `pnpm test:e2e:ui`            | Playwright 的 UI 模式：逐步回放，每一步都能看截图和 DOM                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `pnpm test:trace`             | 打开最近一次端到端测试的报告，失败用例的 trace 在里面                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm test:desktop`           | Mac 客户端测试，会先构建浏览器端页面                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm test:update-install`    | 软件更新「装」这一半的无窗口端到端（需求 0226、0249）：现生成一次性证书打两个测试包，装在临时目录里，验换上新版、身份不对被拒、起不来 90 秒后自动退回；再用本机缓存的 0.0.1-beta 测试包那套钥匙打新版 beta，验装着 0.0.1-beta 的旧包读新总清单（带插件条目）自己更新上去（缓存在 `~/.cache/openatelier/test-packages/`，第一次现打，多几分钟）。要打三个包，二三十分钟，不在任何一套门禁里，改到换包、起好判定、打包、总清单格式时手动跑                                                                             |
| `pnpm test:plugin-package`    | 插件在打好的包里的无窗口端到端（需求 0259）：现生成一次性钥匙打一个 beta 测试包（空壳），两个回声夹具用同一套钥匙签好发到假插件市场；应用装在临时目录、数据目录带中文和空格，验 0 个插件时空白卡写「还没有插件提供卡片」、「去装插件」打开设置的「界面插件」页，在市场里装回声卡，前端部分经 `openatelier://app/plugins/…` 取到、回声回来，整趟页面没报错。不卸载、不撤回，不往废纸篓放东西。要打一个包，一两分钟，不在任何一套门禁里，合回 alpha 前的整体验收跑，改到打包、同源取前端部分、插件仓、插件签名时手动跑 |

快检（`pnpm check:quick`，交给攒批之前在分支上跑）：14 项静态检查、单测（不带覆盖率，比合并门槛少了覆盖率和端到端）。快检和合并门槛都按改动挑着跑，见下面「按改动挑测试」。哪些进合并门槛（攒批时在批次分支上一批跑一遍）：14 项静态检查、单测和覆盖率、Chromium 端到端。Mac 客户端测试要起真窗口、跑得慢，移出了合并门槛，合进 `alpha` 之后跑 `pnpm check:after-merge`（它在主检出旁边的 `OpenAtelier-after-merge` worktree 里检出刚合的提交跑，主检出马上能接着合；攒批一批跑一次），结果用 `pnpm check:last` 看。合到 `beta` 之前要用 `pnpm check:all` 把全部跑一遍，再加 `pnpm test:perf`。细则见 [development.md 的合并门槛和合并后检查](development.md#合并门槛和合并后检查)。

端到端测试按 worktree 的路径算出一个固定端口（4173～5172）来起浏览器端页面，几个 worktree 同时跑也不会抢端口；要指定端口，设环境变量 `OPENATELIER_E2E_PORT`。端口已经被占用时测试直接报错，不会去测别人起的页面。

**按改动挑测试（需求 0098）。** 快检和合并门槛先看这次改了哪些文件（往长期分支上合并时在合并钩子里跟 `HEAD` 比，其余跟和比较基准的合并基点比，含没提交的改动；比较基准默认是 `alpha`，从集成分支拉的需求是那个集成分支，`--base <分支>` 手动指定，见 [development.md 的集成分支](development.md#集成分支)），挑着跑，输出第一段写明挑了什么；规则只写在 `scripts/lib/affected.ts`：

- **跑全量**：改到 `packages/` 下的包、`vendor/`、`apps/` 下的应用、`scripts/`、测试用的插件（`tests/fixtures/plugins/`）、仓库根目录的非 Markdown 文件（配置、锁文件、`package.json`），或者规则不认识的路径；`pnpm check:all` 和加了 `--full` 时也是全量。
- **只改了插件**：单测跑这个插件和照工作区依赖图依赖它的应用（不带覆盖率）；Chromium 端到端跑全量（插件的用例不按插件分组，挑不出来）；lint 查同样的包，格式只查改到的文件。
- **只改了端到端用例**：跑它所在的那一组加两条冒烟（页面能打开且控制台没报错、英文界面列出所有插件登记的卡片）；改到端到端共用的辅助代码就跑全量端到端。Mac 客户端的用例门槛里本来就不跑。
- **只改了文档**：只跑静态检查，不跑单测和端到端。
- **只改了 `uninstalled-plugins/`**：什么都不跑，格式和 lint 也不查（需求 0253）。
- 类型检查、依赖边界、没人用的代码、重复代码、本机路径、引擎名、写死的颜色和字号、CSS 模块类名、shell 脚本、密钥、分支约定、插件合规这 12 项静态检查一直查整个仓库。

挑选只看 `package.json` 里写的依赖，运行时才连上的关系看不到，会漏：两个插件登记了同一个快捷键或命令、外壳的用例里出现某个插件登记的菜单项、用例在运行时读别的包的文件、覆盖率掉到门槛以下。冒烟用例接住注册时报错和卡片清单这两类；其余的由合并后检查接住：凭据里记着这一轮是不是挑着跑的，挑着跑的树（或者找不到凭据的）合进 `alpha` 以后，`pnpm check:after-merge` 再补跑全量的格式、lint、单测和覆盖率、Chromium 端到端，挂了照常马上拉 `fix/` 分支修。怀疑挑漏了，随时 `pnpm check:merge --full`。

重的测试一台机器同一时间只跑一套：门禁（`pnpm check`、`check:quick`、`check:merge`、`check:all`、`check:after-merge`）整趟（静态检查和测试，需求 0156）、整套单测（`pnpm test`、`pnpm test:coverage`）、`pnpm test:e2e`、`pnpm test:perf`、`pnpm test:desktop`（需求 0221：构建浏览器端页面在锁外，跑用例才拿锁）开跑前先拿机器级的锁（`scripts/lib/machine-lock.ts`）。锁文件是系统临时目录里的 `openatelier-heavy-tests.lock`，所有 worktree 共用。**按先来后到排队（需求 0099）**：等锁的先在锁旁边的队列目录（`openatelier-heavy-tests.lock.queue/`）里领一个号，只有排在最前面的去拿锁，后来的不会插队；排队时打印「排队中：前面还有几个；锁在哪个目录手里、从几点起在跑什么」。拿着锁或者领了号的进程意外退出（包括等的时候被 Ctrl+C），后面的人发现那个进程不在了就把锁接过来、把号清掉。门禁里套着跑的命令（已经拿着机器锁）不会自己等自己。**只跑一部分的走轻锁**：`pnpm test`、`pnpm test:e2e`、`pnpm test:desktop` 这类命令参数里带了仓库里的文件或目录（`--config` 的值不算）时，拿 `openatelier-light-tests.lock` 这把轻锁，不等机器锁上的门槛、也不挡它；轻锁同样按先来后到、一次一个。开发时 `pnpm test:watch`、`pnpm exec vitest run <路径>` 不拿锁。

**并发上限（需求 0156）。** 单测最多同时跑 4 个文件（`vitest.config.ts` 的 `maxWorkers`；它是每个池子各算各的，所以 Node 项目用 `sequence.groupOrder` 排在浏览器项目后面跑，不然两边同时跑就是 8 个），端到端最多 3 个 worker（`playwright.config.ts` 的 `workers`），写在配置里，任何跑法都照这个来。不用默认值（单测是核数减一、端到端是核数一半）：机器锁只排得住门禁和整套测试，轻锁上只跑一部分的、开发时不拿锁的、别的工作区的任务都会同时在跑；每个端到端 worker 还要起一个 host 和一个浏览器，默认值叠上这些能把 10 核机器的负载推到 40～55，用例一片超时。用例照样要做到机器再忙也不挂（见下面「测试纪律」），上限是为了不把整机打满，不是为了让用例过。

**开发时怎么跑。** 只跑改到的测试：单测 `pnpm exec vitest run <文件…>`，端到端 `pnpm test:e2e <文件或目录…>`。端到端一律经 `pnpm test:e2e`，它按上面的规矩拿锁排队；直接调 `playwright test` 不排队，会跟门槛抢机器。整套和门禁留到交给攒批之前跑 `pnpm check:quick`。

## 测试纪律

- **时限只用来抓真的卡死的用例，不用来卡快慢。** Node 项目统一 30 秒（`vitest.config.ts`），几个 worktree 同时跑门槛时，算密码哈希、读大目录、起进程这些会慢十倍。要更久的（真等 15 秒握手超时）再在用例上单独写。
- **几个插件的单测都要的假服务和造数据放 `@openatelier/testkit`，插件之间不借。** 假的打开服务、剪贴板（`createRecordingOpen`、`createRecordingClipboard`）记下每次调用。只有一个插件用的留在插件里。
- **界面字号最小、最大时的样子在浏览器单测里用 `@openatelier/testkit/dom` 的 `pasteTestAppearance({ uiFontSize })` 贴外观。** 它经外观运行时同一套公式算令牌，返回换回默认外观的函数；不自己往根上写 `--oa-text-*` 这类变量（故意用超出范围的值测极端情况的除外），公式改了测试会跟着变（需求 0164）。
- **能用真实实现就不用 mock。** 只 mock 外部的、结果不确定的边界，比如 agent 背后的模型。
- **断言核对真实结果。** 重新读一遍文件、重新查一遍状态，不信被测对象自己的汇报。
- **测真实的入口。** 用户能看到的行为，最后都要有一条经过真实页面或真实应用的测试。
- **不碰真实的用户数据。** host 的数据目录一律用临时的 `OPENATELIER_HOME`，测试结束时删掉；`~/.openatelier` 和用户自己装的引擎的数据都不能碰。
- **不往主人的废纸篓里放东西。** 移进废纸篓由入口交给 host（`HostOptions.moveToTrash`，没有默认值）：测试入口一律交数据目录旁边的临时目录（`apps/host/src/testing/test-trash.ts`），正式入口交这台电脑的废纸篓。只有测真实废纸篓函数的 `packages/host-core/src/fs/trash.test.ts` 例外：它只放带 `openatelier-trash-test-` 前缀的临时文件，验完清掉，清不掉就挂。打包测试版就是正式的二进制，用的是真废纸篓，所以 Mac 客户端测试（`test:desktop`）和测试包的端到端（`test:update-install`、`test:plugin-package`，跑的是正式的 host 入口）不做卸载、移除插件、「移到废纸篓」这类会进废纸篓的操作；要做先定办法（需求 0254）。
- **不在用户屏幕上弹窗、不抢焦点、不动鼠标（需求 0069）。** 测试跑的时候人还在用这台电脑。浏览器单测、端到端默认无头，只有显式设 `OPENATELIER_HEADED=1`（`pnpm test:headed`、`pnpm test:e2e:headed`）才弹浏览器窗口。Mac 客户端测试经 `tests/desktop/desktop-app.ts` 起应用时带 `OPENATELIER_TEST_HIDDEN=1`：主窗口不显示，应用不进程序坞、不当前台应用；没显示过的窗口里页面照样算可见、动画帧照常走（`tests/desktop/launch.spec.ts` 有一条用例守着）。按键经 `focusOnWebView` 只在应用里给页面焦点，不要系统焦点。别用真鼠标、`CGEvent`、`show()`、`focus()`、`app.focus()` 去够窗口；哪条用例真要看得见的窗口才测得了，写明原因，不进 `check:merge` 和 `check:after-merge`，改成手动跑的命令。
- **端到端每条用例一台测试 host（需求 0266）。** 整次运行开头（`playwright.config.ts` 的 `globalSetup`，`tests/e2e/global-setup.ts`）把 `plugins/` 下 `kind: system`、带 `uiRole` 的插件用这次运行的测试钥匙打一次包，钥匙和包清单经环境变量交给 worker。页面要连的 host 一律经 `@openatelier/testkit/e2e` 的 `startTestHost` 起：插件仓里放好这些包，再加用例自己要的插件，画布、侧边栏、设置搬成插件以后照样有；放这些包时同时带上它们的种子目录（需求 0283，开头一起写好，跟发版的 `seeds` 作业同一个 `writeSeedsDirectory`，测试钥匙签），host 当它们是安装包带的：接假市场也不删、版本组要它们担的角色，跟正式安装包一样；要别的种子给 `seedsDirectory`；用假界面系统插件担角色的用例给 `shouldPlaceUiSystemPlugins: false`；`isSafeMode: true` 以安全模式起（只起系统插件，需求 0267）。从 `@openatelier/testkit/e2e` 拿的 `test` 每条用例起一台、跑完停掉（`test.use({ testHostPlugins })` 再加插件）。页面连 host 只有一种接法：`plugLocalHost` 在浏览器上下文上、页面脚本跑之前交本机 host（跟 Mac 客户端 preload 给的一样），整页重载、同一个上下文新开的页面照样连着；验「还没连上后台」先 `unplugLocalHost`。host 进程都由 `@openatelier/testkit/node` 的 `startHostProcess` 直接运行 `apps/host` 的入口，不经命令行；它给每个 host 一个临时数据目录、端口 0、测试凭据，子进程只带白名单里的环境变量（加上调用方经 `env` 给的），`HOME` 也指到临时目录，测试之间不共享状态。数据目录、`HOME`、端口、凭据文件这几个变量由它自己按选项定，`env` 里给了就抛错。
- **测试凭据。** host 启动时设了 `OPENATELIER_TEST_CREDENTIAL_FILE` 就签一份窗口凭据写进那个文件，`startHostProcess` 读出来交给测试。浏览器页面的配对是以后的需求；正式包里去掉这段代码随打包一起做。
- **不靠重试过关。** 测试不自动重试。只有单独跑才过、或者重试才过的测试，是测试本身有问题，要修。
- **端到端先等到状态再操作、再量。** 不写固定等待，等界面或模型到了要的状态再做下一步；机器忙时一切都变慢，按时间猜的写法就时过时挂：
  - 读卡框、抓取点、页签的位置都经 `WorkbenchPage` 的帮手，它们先等元素和它所在的卡的过渡播完；`expectCardAt` 等卡停在世界里的那一块上（按界面上的镜头换算），差一点、还在滑不算到。摆卡、加页签的帮手还等页签的内容建好，页签条的宽度这时才定下来。
  - **不让 Playwright 替用户滚动。** 点、悬停、拖（`click`、`dblclick`、`hover`、`tap`、`check`、`uncheck`、`setChecked`、`dragTo`、`dragAndDrop`）一律带 `WITHOUT_SCROLLING`，点的是卡片里的东西还是菜单、确认框都一样。元素没停稳或被挡住时，Playwright 会重试，从第 2 次起依次按 end、center、start 对齐自己调 `scrollIntoView`，把卡里能滚的地方滚走，后面按位置算的屏幕坐标就全错了。
  - `fill`、`press`、`focus` 这类会聚焦的操作没有这个选项，它们调的 `focus()` 会把没整个露出来的元素滚进视野。改用 `WorkbenchPage` 的 `fillWithoutScrolling`、`focusWithoutScrolling`，按键用 `page.keyboard`。按坐标操作鼠标不会滚。要挪镜头，显式调 `setCamera`。〔门禁：`openatelier/e2e-no-auto-scroll`，管 `tests/e2e`、`tests/desktop` 和插件的 `e2e/`。它按方法名查：在 `evaluate` 里直接调 DOM 的 `click()` 也会被拦，改用 `dispatchEvent`；DOM 的 `focus()` 要带 `{ preventScroll: true }`〕
  - 结果取决于「眼前这一屏」的用例（在眼前找空位），在那一步之前用 `camera()` 核对镜头停在预期的位置，免得错在别处、报在这里。`camera()` 读的是界面上世界层的 `transform`，模型里的镜头要停 220 毫秒才写。
  - 世界坐标和屏幕坐标之间用 `screenPointOf`、`screenBoxOf` 换，都按界面上此刻的镜头算。
  - 浏览器把元素摆在小数像素上。拖出来、右键点出来的位置用 `expectRectNear` 核对，差一个多像素以内算对。
- **测试描述行为。** 测试名写清楚「什么情况下会怎样」；行为改了就改测试，并在需求文档里说明为什么。

## 手动系统剪贴板验收

Mac 原生剪贴板没有测试隔离区，真实写入会覆盖维护者刚复制的内容；保存再恢复旧值也可能盖掉测试期间用户新复制的东西。因此 `tests/desktop/manual/clipboard.spec.ts` 仅供显式手动验收，默认桌面配置忽略 `manual/`，不进入 `test:desktop`、`check:after-merge` 或 `check:all`。`scripts/desktop-test-selection.test.ts` 通过 Playwright 的真实 `--list` 守住两个配置的收集范围。

确认当前系统剪贴板内容可丢弃、测试期间不复制其他东西时，手动运行：

```sh
pnpm --filter @openatelier/web run build:test
pnpm exec node scripts/with-machine-lock.ts playwright test --config tests/desktop/manual/playwright.config.ts --output=/tmp/openatelier-desktop-manual --reporter=list
```

它仍用隐藏窗口和临时应用数据；先写唯一哨兵并读回，点击真实计数卡后再读回计数，防止固定值残留造成假阳性。**测试结束会留下计数，不自动还原旧剪贴板。** 浏览器自动测试使用隔离剪贴板，正常覆盖点击链路与失败处理。

## 截图比对

不同系统的字体渲染不一样，截图基线按平台分开存，放在测试文件旁边的 `__screenshots__/<平台>/` 里，在本机生成、在本机比对。新增或更新基线：`pnpm test:e2e --update-snapshots`，然后亲眼看一遍新截图，确认无误再提交。界面有意改动时才更新基线，在需求文档的验收记录里写明。

## 覆盖率

按包设门槛，`pnpm test:coverage` 会检查；合并门槛跑全量时包含它，按改动挑着跑时不算覆盖率，合进 `alpha` 以后由合并后检查补跑：

| 范围                                       | 行覆盖率门槛 |
| ------------------------------------------ | ------------ |
| `protocol`、`config`、`sdk`、`client-core` | 90%          |
| 其他                                       | 70%          |

行覆盖率只能证明代码被执行过，证明不了功能是对的。覆盖不到的代码，先想想它是不是该删。

## 浏览器上的线上验收

合并前，在真实页面上把需求文档里的验收标准逐条走一遍（[development.md](development.md#浏览器验收)）。界面由测试构建里的模型调用钩子驱动；以后各个版本也一直用它，不改用命令行。

- **测试构建**：`pnpm --filter @openatelier/web run build:test`（`vite build --mode test`）按 `tests/fixtures/plugins/test-build.json` 走真实加载器装第三方插件。`alice.test-cards` 提供外壳、持久化、路由与渲染器契约夹具，只编进测试构建、不打包（它要的渲染器、打开登记表第 2 版 ctx 里没有，入口自己经 `ctx.inject` 拿）；`alice.config-toggle` 是配置夹具，配置分类 `alice.config-toggle`，配置组件只读写自己的分类；`alice.demo-backend` 保留两半对接和状态示例。后两个要后台的测试由 testkit 的 `startHostWithPlugins` 现打包、放进 host 的插件仓；手改配置或点开关均走本机 host。
- **测试钩子**：页面上的 `globalThis.openatelierTest`，接口写在 `@openatelier/testkit` 的 `TestHook` 里：读画布列表、画布、页签的模型状态，按名字调模型命令，用卡片类型新建卡片，读页面上插件的状态，读日志里的错误。端到端测试经它摆好场景，再从界面核对。
- **插件交的测试接口**（需求 0284）：内核只知道内核自己的状态，插件里的状态（画布、设置这类搬成插件的）由插件自己交。约定：
  - 插件在 `apply` 里调 `ctx.testing?.expose(接口)`，交一个对象，里面是读状态、调命令的函数，长什么样插件自己定；回撤掉的函数，插件停了自动撤。同一个插件同时只能交一份，交第二份抛错。
  - 端到端从 `openatelierTest.plugins['<插件 id>']` 拿，插件的单测从 testkit/page 的 `testApi` 拿。接口的类型由插件导出，测试 `import type`；拿到以后先认一下形状再用。
  - `ctx.testing` 只在开发模式、测试构建和单测夹具里有，正式构建和打包时的记录登记里是 `undefined`，所以一律写 `ctx.testing?.`。正式构建里没有这块代码，`apps/web/build.test.ts` 守着。
  - 内核代码不认识任何插件：插件 id 只在端到端里出现。
- **构建隔离**：开发和正式构建不加载测试插件表；开发模式仍提供测试钩子并连接开发 host。`apps/web/build.test.ts` 分别验证正式、开发、测试三种产物，正式构建也没有测试钩子。

## 性能测试

画布的帧率用 Playwright 打开测试构建来测（`tests/e2e/canvas-shell/performance.spec.ts`，量法在 `frame-timing.ts`）：每拖一步等一帧，用 `requestAnimationFrame` 的时间戳记帧间隔。机器忙时空闲的帧间隔也会被拉高，所以先在同一个浏览器里量一段空闲时的帧间隔，要求拖动时不超过「指标值（16.7 毫秒）和空闲值加 1 毫秒，取大的那个」，再加两个时间戳取整单位的余量（0.2 毫秒）。空闲值多给的 1 毫秒是留给负载的：机器忙时空闲的帧间隔本身就可能超过指标，这时比的是拖动有没有比空着更卡，不是这台机器此刻有多忙。真掉一帧是 33 毫秒以上，照样抓得到。

性能用例要独占机器，所以不在 `pnpm test:e2e` 和任何一套门禁里，合并钩子也不跑它：跟别的用例并行跑时，几个浏览器一起抢 CPU，空闲基线和拖动时量到的负载不一样，结果跟着别的进程时好时坏。它用 `pnpm test:perf` 单独跑（`playwright.perf.config.ts`，只跑性能用例，一次一个），在机器空闲时、合到 `beta` 之前跑，把量到的帧间隔写进验收记录（[development.md](development.md#分支和发布)）。阈值不因为机器忙而放宽。

host 的性能基准放在 `apps/host/src/` 的 `*.perf.ts`，由 `vitest.perf.config.ts` 跑（`pnpm test:perf:host`，`pnpm test:perf` 里也有）：在测试进程里直接起 host，经协议帧计时，事件循环的阻塞用 `monitorEventLoopDelay` 量的就是 host 自己的。现在有文件服务的一份（`file-service.perf.ts`：列 1 万项、10 万项目录的第一页，翻完 5000 项，`watchDir` 推送，10 万个文件建清单、按名字找、清单占的内存）。量到的数打印在输出里，抄进需求文档的验收记录；跟帧率一样要独占机器，同样在合到 `beta` 之前跑。
