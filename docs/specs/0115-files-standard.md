# 0115 目录树按插件标准做一遍

> **状态：** 已完成
> **分支：** `refactor/files-standard`

## 背景

插件机制做完以后（清单、服务、`ctx.config`、`ctx.state`、`ctx.clipboard`、`pnpm check:plugins`），现有插件要逐个按标准改一遍。目录树插件（`openatelier.files`：目录树、看文件、⌘P）还有这些不合标准的地方：

- 行菜单的「拷贝路径」「拷贝相对路径」和它们的快捷键在视图里直接写 `navigator.clipboard`，不经模型命令；写失败时视图再派一条 `copyFailed` 回去，提示的原因写的是「读这个文件夹出错了」，跟剪贴板无关。`pnpm check:plugins` 的基线里记着这一处。
- 看文件的 `reveal` 命令入参是 `{ target: z.unknown(), hints: z.unknown() }`，等于没写。
- 「最近打开的文件夹」（需求 0087）和 ⌘P 的「最近打开的文件」（需求 0092）记在页面内存里（模块顶层的一份），刷新就没了，两个窗口也不共用；当时就写明等 `ctx.state` 进来再换。
- 入口的 `inject` 没写模型用到的 `open`、`filePicker`（基线里记着 2 处），这次要用的 `clipboard`、`state` 也得写上。

本份只做标准化，不加新功能，不做目录树的设置页签，不动看文件的卡除 `reveal` 以外的地方。

## 用户场景

1. 用户在目录树里右键一行选「拷贝路径」（或按 ⌥⌘C），路径进了系统剪贴板；浏览器不让写时，树顶上说清是剪贴板的原因，再点一次能成。
2. 用户打开过几个文件夹，刷新页面、重开窗口以后，空着的目录树卡里「最近打开」还在；另一个窗口里打开了文件夹，这边空着的卡跟着列出来。
3. 用户按 ⌘P，空着时列的「最近打开」的文件刷新页面后还在。
4. 插件作者看目录树插件当标准插件的例子：视图不碰平台、命令的入参都写了 schema、入口的 `inject` 写全、`pnpm check:plugins` 没有它的存量。

## 验收标准

- [x] A1：行菜单的「拷贝路径」「拷贝相对路径」和 ⌥⌘C、⌥⇧⌘C 都派发目录树模型的 `copyPaths` 命令（入参 `{ form: 'absolute' | 'relative' }`）；模型在第一次 `await` 之前调 `ctx.clipboard.writeText`，选中几项就一行一个，相对路径去掉打开的文件夹那一截；没选中时不写。视图里没有 `navigator.clipboard`，原来给视图回报失败的 `copyFailed` 命令删掉。验：`plugins/files/src/client/models/edit-commands.test.ts`（记录型假剪贴板）；Chromium 端到端右键一行拷贝路径后读回剪贴板（`tests/e2e/file-tree/file-tree.spec.ts`）。
- [x] A2：写剪贴板失败时树顶上有提示，按失败码分三种说法（没有剪贴板、被浏览器拒绝、其他错误），中英文都走字典；再拷一次成功了提示消失；不是平台失败的编程错误照常抛出。验：`edit-commands.test.ts` 用 `failNext` 逐个模拟三种码；端到端让页面的 `writeText` 拒绝，树顶上出现「被拒绝」那句。
- [x] A3：`copyPaths` 的风险是 `read`（不改应用里的东西，只读窗口里也能拷）。验：`edit-commands.test.ts` 核对命令声明；只读窗口放行 `read` 命令的规则由 0113 的端到端守着。
- [x] A4：看文件的 `reveal` 入参写成 `{ target: 看文件的目标（hostId、path、name）, hints: 任意 JSON }`：外层和 `target` 都是严格的，`target` 多了字段、少了字段、写错了，外层多出字段都拒绝；`hints` 什么都收（`null`、`{ line: 3 }`、字符串），看文件的卡一项都不认、全部忽略，已经读完的照常重读一次，还在读不再读。验：`plugins/files/src/client/models/text-file.test.ts`。
- [x] A5：「最近打开的文件夹」存进插件状态：`src/shared/index.ts` 导出 `states`，其中 `recent-folders`（版本 1）；打开的文件夹读出名字时记进去，点 × 去掉；规矩不变（新的在前、同一个只留一条、最多 5 个）；不进页签的持久化。host 上落在 `state/openatelier.files/recent-folders.json`。验：`plugins/files/src/client/models/recent-folders.test.ts`（testkit 的 `createMemoryState`）；端到端「刷新页面后空卡还列着最近打开的」并读 host 数据目录里的这个文件。
- [x] A6：两个窗口共用最近打开：一个窗口里打开文件夹，另一个窗口里空着的目录树卡跟着列出来。验：端到端用两个浏览器上下文连同一台 host。
- [x] A7：⌘P 的「最近打开的文件」存进插件状态 `recent-files`（版本 1）：按打开的文件夹分开记，每个文件夹最多 20 个、新的在前、同一个文件只留一条；最多记 10 个文件夹，最近在里面打开过文件的在前。**这是行为变化**：原来记在页面内存里、刷新就丢，现在存在本机 host 上，刷新页面、换窗口都还在（设计第 9.1 节「最近打开换 `ctx.state`」本来就包括它，主对话 2026-12-08 确认）。验：`plugins/files/src/client/models/recent-files.test.ts`（规矩、记进状态、写不进去照样打开）；端到端「⌘P 打开一个文件、刷新页面后 ⌘P 空着时还列着它」「另一个窗口记下的，新开的窗口头一回按 ⌘P 就列出来」（`tests/e2e/file-tree/file-tree.spec.ts`）。
- [x] A8：写状态失败（没连上本机 host、host 没登记这份状态等）不弹未处理的错误：记一条警告日志，界面照旧；点 × 没去掉时那一项还在，可以再点。验：`recent-folders.test.ts`、`recent-files.test.ts` 用 `createMemoryState` 的 `failNextUpdate`。
- [x] A9：入口 `inject` 写全（加上 `open`、`filePicker`、`clipboard`、`state`）；`pnpm check:plugins` 对 `plugins/files` 没有违规；`scripts/plugins-baseline.json` 去掉目录树的三项（剪贴板 1、`inject-missing` 2），别的插件的项一个不动。验：`pnpm check:plugins`；基线文件的改动只有这三行。
- [x] A10：目录树原有的单测、端到端照样通过。验：`plugins/files` 的单测、`tests/e2e/file-tree/file-tree.spec.ts`（Chromium）。

## 已定的默认

| 默认                                                                                                                                                               | 理由                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 「最近打开」原来记在页面内存里，没进页签的持久化，所以页签的 `persistedVersion` 不变，也没有旧数据要丢：换过来以后第一次是空的（原来刷新也是空的）                 | 派活时以为它在页签的持久化里，对过代码不是（主对话 2026-12-08 确认以代码为准）                                                                                                                                                                                                                                                      |
| `copyPaths` 是 `internal` 命令                                                                                                                                     | 跟示例计数卡的 `copyCount` 一样：写剪贴板要用户的点击或按键，给 agent 调也写不进去                                                                                                                                                                                                                                                  |
| ⌥⌘C、⌥⇧⌘C 改由组件的快捷键声明直接派发命令，不再由视图接；没选中时命令什么都不做，键也被这张卡接走（原来交给外层）                                                 | 视图只派发命令；在树里没选中时按它，外层也没有别的用处                                                                                                                                                                                                                                                                              |
| 拷贝成功时，顶上如果是上一次「没能拷贝路径」的提示就清掉，别的提示不动                                                                                             | 用户重新拷成功了，旧的失败提示还挂着会误导                                                                                                                                                                                                                                                                                          |
| 拷贝失败的提示是单独的一种（带失败码），不再借「读文件夹失败」的原因                                                                                               | 原来剪贴板失败一律写成「读这个文件夹出错了」                                                                                                                                                                                                                                                                                        |
| `reveal` 的 `target` 严格、`hints` 收任何 JSON、不认的忽略（设计负责人 2026-12-07 答复，设计第 9.1 节、P87；所有能接打开请求的模型都这样写）                       | 发起方不知道最后由哪个组件接，提示只是建议、不是契约；写死 `null` 的话别的插件一带提示（比如跳到第几行），已经开着的页签就不重读了。以后要认某个提示，在 `reveal` 的实现里单独解析，解析不过当没给                                                                                                                                  |
| 最近打开的文件夹、文件只按路径记，不分 host                                                                                                                        | 跟现状一样；状态本来就存在本机 host 上                                                                                                                                                                                                                                                                                              |
| 最近打开的文件最多记 10 个文件夹（每个 20 个）                                                                                                                     | 原来在内存里不限文件夹数；存进状态要有上限（一份最大 1 MiB），每项带着各级目录，10 × 20 项远在上限以内                                                                                                                                                                                                                              |
| 写状态失败只记警告日志，不在界面提示                                                                                                                               | 记最近打开是打开文件夹、文件顺带的事，失败了不该打断用户；× 没去掉的那一项留着，能再点                                                                                                                                                                                                                                              |
| 单测的内存状态用 testkit 的 `createMemoryState`（0116 加的，提交 `e942d42` 合进本分支），插件里不另写一份                                                          | 主对话 2026-12-08 协调：文件选择器（0116）也要，只留一份                                                                                                                                                                                                                                                                            |
| 读写目录树状态的端到端用例各自起一台 `startPluginsHost`（装出厂插件、登记目录树的状态），不新建 host 入口；其余用例照旧用 `startPickerHost`（0116 把它改成同一台） | 原来的示例 host 不装目录树，登记不了它的状态；状态存在 host 上，同一个文件里共用一台会带着别的用例记下的东西                                                                                                                                                                                                                        |
| `plugins/files/package.json` 的 `exports` 加了 `"./shared"`                                                                                                        | 只为让 knip 把 `src/shared/index.ts` 当入口（去掉它 `check:unused` 报 `states` 没人用）；host 不走包导出，按目录里 `src/shared/index.ts` 的路径加载。照 `demo-backend` 的做法先留着；根上的改法是在 `knip.jsonc` 里把 `plugins/*/src/shared/index.ts` 认作入口，那是公共配置，由主对话统一排（2026-12-08 审核后定），到时去掉这一项 |
| 入口 `apply` 里对 `states` 每一份 `watch`（回调什么都不做），插件装上就订着                                                                                        | 状态第一次 `get`、`watch` 才向 host 订（`docs/plugins.md`「插件自己的状态」，0116 合进来的那条）；⌘P 打开时同步读最近打开的文件，新窗口本地没留过、之前没人订，头一回就是空的。照 `plugins/file-picker` 入口的做法（并入 0116 `ec29e35` 后补，2026-12-08）                                                                          |

## 没做的和已知问题

- `models/active-trees.ts`（⌘P 找「最近得到焦点的目录树卡」）还是模块顶层的一份，不合「插件状态在 `apply` 内创建」：它不是要长期保留的东西，而模型实例挂在外壳建的 fiber 下，从模型到不了插件 `apply` 的上下文，现在没有更好的放法（主对话 2026-12-08 同意先不动）。
- 最近打开的文件夹只记路径：在别的电脑（host）上打开的文件夹也记进本机的列表，点了按本机打开。跟 0087 以来的现状一样，本份不改。
- 「`RemoteError` 的码 → 剪贴板失败码」这一段在 `edit-commands.ts` 的 `clipboardFailureOf` 和示例计数卡 `counter.ts` 各有一份，文件选择器（0116）、对话卡做的时候会是第三、四份。本份不动 sdk，建议以后在 sdk 给一个公共函数（审核 2026-12-08 记下）。
- `forgetRecentFolder` 是 public 命令，离线时什么都没删也照样返回成功（只记日志），agent 调它分不出删没删成。保持现状，由设计来定 public 命令写状态失败时该不该报错（审核 2026-12-08 记下）。
- 设置页签、`userGestureOnly`、看文件的卡的其他改动不在本份范围。

## 验收记录

**环境**：并入 `origin/alpha` `ec29e35`（0116）之后跑。单测 `pnpm test plugins/files apps/web packages/testkit`（`plugins/files` 20 个文件 116 条）；端到端`pnpm exec node scripts/with-machine-lock.ts playwright test tests/e2e/file-tree/file-tree.spec.ts tests/e2e/web-entry.spec.ts tests/e2e/platform-clipboard.spec.ts --project=chromium`：`file-tree.spec.ts` 26 条、`web-entry.spec.ts` 1 条、`platform-clipboard.spec.ts` 5 条，共 32 条全过（并入 0116 后再跑，负载 2.5）。静态检查 `pnpm typecheck`、`pnpm check:plugins`、`pnpm check:engine-name`、`pnpm check:style-tokens`、`pnpm check:unused`、`pnpm check:duplication` 和改动目录的 `oxlint --type-aware` 全过。WebKit 端到端没跑（合并后检查跑）；主对话在 `f69ae56` 上跑的 `check:merge` 全过。

**负载型偶发**：上面那组单测一起跑时，`apps/web/src/window-full-screen.test.ts` 的「⌘↩、⌃⌘F 进网页全屏，进去以后把 Esc 留给页面」偶尔挂（`frame.evaluate: Frame was detached`），本分支 5 次里挂 2 次、单独跑 `apps/web` 4 次全过。在 `origin/alpha` `4ee9617` 的临时 worktree 里跑同一组 4 次也挂 1 次，跟本分支无关，没改它。

审核后在 `cb03b97` 上跑 `pnpm check:quick`（负载 10.6）：12 项静态检查全过，单测 3924 条挂 1 条，是派活时点名的负载型偶发 `apps/host/src/protocol.test.ts`「一条连接没发出去的数据超过 64 MiB：直接断开这条连接、撤掉它的订阅，别的连接照常」（30 秒超时）；单独复跑（负载 12.1）通过。

并入 0116（`ec29e35`）后在 `ae00f89` 上跑 `pnpm check:quick`（负载 2.4，这次按改动跑了全量单测 3938 条）：12 项静态检查全过，单测挂 3 条，都是 Vitest 浏览器测试页 `frame.evaluate: Frame was detached`：上面那条全屏用例，加 `packages/workbench/src/workbench-context.test.tsx`「命令失败的提示」组的「是 Error 时提示它的消息」「抛出来的不是 Error 时，把它转成文字提示」。三个文件本分支都没动；`workbench-context.test.tsx` 单独跑两次 6 条全过。没有再整套重跑去凑一次全绿，交主对话的合并门槛判断。

### 逐条证据

| 验收标准                  | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 拷贝路径走模型命令     | `plugins/files/src/client/models/edit-commands.test.ts`「拷贝路径（需求 0115）」：「选中几项就一行一个、按行的顺序写进系统剪贴板；相对路径去掉打开的文件夹那一截」「没选中时不写」；`tests/e2e/file-tree/file-tree.spec.ts`「右键「拷贝路径」「拷贝相对路径」、⌥⌘C、⌥⇧⌘C 都经模型写进系统剪贴板；浏览器不让写时树顶上说清楚（需求 0115）」：四个入口按绝对、相对交替拷，每一步写进去的都核对（Chromium 另外读回第一次的绝对路径）；菜单点击那次核对写入在点击的同一个任务里、激活还在（`data-clipboard-trusted-task`、`data-clipboard-active`）；`pnpm check:plugins` 不再报剪贴板，`plugins/files` 里没有 `navigator.clipboard`，`copyFailed` 命令已删（只剩同名的提示种类） |
| A2 失败有提示             | `edit-commands.test.ts`「写不进去（UNAVAILABLE / PERMISSION_DENIED / INTERNAL）时顶上按失败码说一声；再拷成功了提示消失」「拷成功不清掉别的事没成的提示」「不是平台失败的错误照常抛出」；三种码的文案：`plugins/files/src/client/views/failure-text.test.ts`「拷贝路径没写进剪贴板：按失败码各说各的」（提示文字提成纯函数 `noticeTextOf`）；端到端同一条后半段：页面的 `writeText` 以 `NotAllowedError` 拒绝，树顶上出现「没能拷贝路径：浏览器不让写剪贴板…」                                                                                                                                                                                                                |
| A3 风险 read              | `edit-commands.test.ts`「风险是 read：只改系统剪贴板、不改应用里的东西，只读窗口里也能拷」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A4 reveal 的 schema       | `plugins/files/src/client/models/text-file.test.ts`「reveal 的入参（需求 0115）」：「提示（null / {"line":3} / "随便什么"）看文件的卡一项都不认，收下、忽略，已经开着的照常重读」「目标多了字段、少了字段、写错了都拒；外层多了字段也拒」；「看文件」组「打开就读；再打开到它（reveal）时重读一次；刚打开还在读时不重复读」                                                                                                                                                                                                                                                                                                                                                   |
| A5 最近打开的文件夹进状态 | `plugins/files/src/client/models/recent-folders.test.ts`「目录树卡把最近打开记在插件状态里（需求 0087、0115）」前两条；端到端「没打开文件夹的卡列最近打开的文件夹，新的在前；点一下打开，× 从列表里去掉；存在 host 上，刷新页面后还在（需求 0087、0115）」：读 host 数据目录 `state/openatelier.files/recent-folders.json` 的值只剩 recent-b，刷新页面后新开的空卡还列着它、点了能打开                                                                                                                                                                                                                                                                                        |
| A6 两个窗口共用           | 端到端「另一个窗口里打开了文件夹，这边空着的目录树卡跟着列出来（需求 0115）」：另一个浏览器上下文（本地缓存不共用）打开文件夹，这边的空卡列出它                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A7 最近打开的文件进状态   | `plugins/files/src/client/models/recent-files.test.ts`：「一个文件夹里：新的在前、同一个文件只留一条、最多 20 条」「按文件夹分开记：刚在哪个文件夹里打开的排最前，最多记 10 个文件夹」「在树里打开文件就记进状态…」；`active-trees.test.ts`「替 ⌘P 打开：…记进最近打开的文件」；端到端「⌘P 在最近用的目录树卡的文件夹里按名字找文件：↩ 打开、在树里定位；再按 ⌘P 空着时列最近打开的，刷新页面后还在（需求 0092、0115）」、「另一个窗口记下的最近打开的文件，新开的窗口头一回按 ⌘P 就列出来（需求 0115）」（另一个浏览器上下文，本地缓存不共用）                                                                                                                               |
| A8 写状态失败             | `recent-folders.test.ts`「记不进去（没连上本机 host）时不报错、界面照旧；× 没去掉时那一项还在，能再点」；`recent-files.test.ts`「记不进去（没连上本机 host）时文件照样打开，不报错」：两条都核对日志 `files` 记了一条警告「状态 recent-folders / recent-files 没记下」并带着那个 `RemoteError`                                                                                                                                                                                                                                                                                                                                                                                |
| A9 inject 和基线          | `pnpm check:plugins` 通过，`--verbose` 里没有 `plugins/files` 的项；`git diff origin/alpha -- scripts/plugins-baseline.json` 只删了目录树那三行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A10 原有的照旧            | `plugins/files` 单测 20 个文件 116 条全过；`tests/e2e/file-tree/file-tree.spec.ts` Chromium 26 条全过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

### 测试先行与变异

每一步先写测试看它红：拷贝路径的 8 条在 `copyPaths` 实现之前全红；`reveal` 的「拒」那条在 schema 收紧之前红（`z.unknown()` 什么都收）；最近打开的文件夹 3 条在换 `ctx.state` 之前全红（第二条红的原因正是旧的模块顶层内存把上一条用例记的文件夹带了过来）。

变异：把源文件拷到仓库外、改一处、跑点名的测试、再从拷贝写回（没用 `git restore`，跑完 `git status` 只剩本来的改动）。第一轮 13 处单测变异、4 处端到端变异，审核后第二轮 2 处单测、4 处端到端，除了下面写明的一处都变红：

| 去掉或改错                                                      | 变红的测试                                                                                                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `copyPaths` 不调 `ctx.clipboard.writeText`                      | `edit-commands.test.ts` 5 条（写入、三种失败码、编程错误照抛）；端到端「右键「拷贝路径」…」                                                |
| 失败码一律当 `INTERNAL`                                         | 「写不进去（UNAVAILABLE）…」「写不进去（PERMISSION_DENIED）…」                                                                             |
| 拷成功不清拷贝失败的提示                                        | 三条「写不进去（…）…再拷成功了提示消失」                                                                                                   |
| 不是 `RemoteError` 的也吞成提示                                 | 「不是平台失败的错误照常抛出」                                                                                                             |
| 命令风险改成 `safe`                                             | 「风险是 read…」                                                                                                                           |
| `reveal` 的 `target` 改回 `z.unknown()`                         | 「目标多了字段、少了字段、写错了都拒；外层多了字段也拒」                                                                                   |
| `hints` 改成 `z.null()`                                         | 「提示（{"line":3}）…」「提示（"随便什么"）…」                                                                                             |
| 外层去掉 `.strict()`                                            | 「目标多了字段…外层多了字段也拒」                                                                                                          |
| 打开文件夹不记进状态                                            | `recent-folders.test.ts`「文件夹读出来（host 给了名字）就记进状态…」；端到端「没打开文件夹的卡列最近打开的文件夹…」                        |
| 不 `watch` 状态                                                 | `recent-folders.test.ts` 3 条；端到端「另一个窗口里打开了文件夹…」                                                                         |
| 写状态失败不接住                                                | 「记不进去（没连上本机 host）时不报错…」（另有未处理的 Promise 失败报错）                                                                  |
| 打开文件不记进状态                                              | `recent-files.test.ts`「在树里打开文件就记进状态…」、`active-trees.test.ts`「替 ⌘P 打开…」；端到端「⌘P 在最近用的目录树卡…刷新页面后还在」 |
| 记的文件夹数不设上限                                            | 「按文件夹分开记：…最多记 10 个文件夹」                                                                                                    |
| 写状态失败不记日志（`logger.warn` 换成 `void error`，审核后补） | `recent-folders.test.ts`「记不进去…能再点」、`recent-files.test.ts`「记不进去…文件照样打开，不报错」                                       |
| 「没有剪贴板」用「其他错误」的文案（审核后补）                  | `failure-text.test.ts`「拷贝路径没写进剪贴板：按失败码各说各的」                                                                           |
| ⌥⌘C 派发 `relative`（审核后补）                                 | 端到端「右键「拷贝路径」「拷贝相对路径」、⌥⌘C、⌥⇧⌘C 都经模型…」                                                                            |
| 菜单「拷贝相对路径」派发 `absolute`（审核后补）                 | 同上                                                                                                                                       |
| `writeText` 之前隔一个宏任务（`setTimeout(0)`，审核后补）       | 同上：`data-clipboard-trusted-task` 变成 `false`                                                                                           |
| 入口 `apply` 里不订状态（并入 0116 后补）                       | 端到端「另一个窗口记下的最近打开的文件，新开的窗口头一回按 ⌘P 就列出来」：先写这条测试时它就是红的，加上订阅才绿                           |

审核员建议的「`writeText` 之前插一个 `await Promise.resolve()`」**没有变红**，这是预期的：微任务跟点击在同一个任务里跑，用户激活和「可信点击的任务」标记都还在，浏览器照样让写（0113 定的「派发多走几个微任务不算丢了激活」，探针也只在 `setTimeout(0)` 之后清标记）。能被这条端到端抓到的是「隔了一个宏任务」，上表最后一行。
