# 0123 对话树插件按插件标准做一遍

> **状态：** 已完成
> **分支：** `refactor/agent-tree-standard`

## 背景

插件机制（清单、服务、`ctx.app`、配置、状态、剪贴板、合规检查 `pnpm check:plugins`）做完以后，现有插件逐个按标准做一遍（0115 目录树、0116 文件选择器、0117 设置）。0119 把原来的 `plugins/agents` 拆成了对话树 `plugins/agent-tree`（`openatelier.agent-tree`）和对话卡 `plugins/chat`（`openatelier.chat`），这一份做对话树；对话卡由 0124 做。

对话树还有这些不合标准的地方（设计第 9.1 节 `agents` 一行里属于对话树的部分）：

- 右键菜单的「拷贝 ›」（对话标题、对话 ID、目录路径）和项目的「拷贝路径」在视图里直接写 `navigator.clipboard`，不经模型命令；写失败时视图再派一条 `copyFailed` 回模型，提示只有一句「没能拷到剪贴板」，说不清原因。基线 `clipboard|plugins/agent-tree/src/client/views/tree-view.tsx` 记着这一处。
- 入口的 `inject` 没写模型用到的 `open`、`filePicker`，基线 `inject-missing|plugins/agent-tree/src/client/index.ts` 记着 2 处。
- 只动「怎么看」的命令（收起展开、选中、搜索、选择模式、已归档视图、在访达中显示等）都标的 `safe`，只读窗口里点一行、按方向键、收起项目都会被拒。命令风险口径见技术方案第 9.4 节和 0122。

这一份只做标准化，不改功能：用户看到的、能操作的跟现在一样，看得见的变化逐条列在「行为变化」里。

## 范围

- 只改 `plugins/agent-tree`、它的端到端 `tests/e2e/conversation-tree/`、`scripts/plugins-baseline.json` 里对话树的两行。
- 不碰 `plugins/chat`（0124）、引擎、设置，不改公共层（`sdk`、`ui`、`client-core`、`protocol`、`testkit`）；审计里要动公共层的写进「没做的和已知问题」。
- 不做对话树自己的设置页签（主人说内容以后再梳理），不做 `userGestureOnly`（`sdk` 还没有这个字段）。

## 用户场景

1. 用户在对话树里右键一个对话，「拷贝 › 对话 ID」，ID 进了系统剪贴板；浏览器不让写时，树顶上说清是剪贴板的哪种原因。项目的「拷贝路径」一样。
2. 一张画布在另一个窗口里编辑着，这个窗口是只读的：用户在这里的对话树上点一行选中、按方向键走、收起展开项目、搜索、看已归档、进出选择模式、拷贝、在访达中显示，都照常；新建对话、打开对话、加项目、改名、归档、置顶这些照旧被拒。
3. 插件作者拿对话树当标准插件的例子看：视图不碰平台、入口 `inject` 写全、每条命令的风险按口径标、`pnpm check:plugins` 没有它的存量。

## 现状审计

对照 `docs/plugins.md`、设计第 3、4.5、9.1 节，核的是 0119 分支 `feat/split-chat-plugins` 的 `a494e43`（本分支的起点）。

### 插件封装

| 项目                                           | 结论       | 位置和证据                                                                                                                                                                                                                                                                                                                                                                             | 怎么改                                                 |
| ---------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| 清单                                           | 合规       | `plugins/agent-tree/plugin.json`：`formatVersion`、id、`0.0.0`、名字和说明、图标、`engines.api`、组件 `openatelier.agent-tree/tree`；`pnpm check:plugins` 不报                                                                                                                                                                                                                         | —                                                      |
| `package.json`、目录、README                   | 合规       | 不写 `version`；只依赖 `sdk`、`ui`、`react`，测试另加 `testkit`；有 `README.md`（职责和需求文档入口）                                                                                                                                                                                                                                                                                  | —                                                      |
| 入口只导出 `inject`、`apply`，`apply` 只收 ctx | 合规       | `src/client/index.ts`；没有入口选项、没有 `name`                                                                                                                                                                                                                                                                                                                                       | —                                                      |
| `inject` 写全：用到什么写什么                  | **不合规** | 模型用了 `ctx.open`（`models/tree.ts:582`、`:596`）、`ctx.filePicker`（`models/tree.ts:619`），入口 `inject` 没写；基线 2 处。这次要用的 `clipboard` 也得写上                                                                                                                                                                                                                          | 加上 `open`、`filePicker`、`clipboard`，清掉这一行基线 |
| 可有可无的服务用 `ctx.get`                     | 不适用     | 用到的三个服务都是外壳或入口无条件提供的，一直都在：`open`、`filePicker` 是工作台运行时建的核心服务（`packages/client-core/src/runtime/workbench-runtime.ts` 的 `FilePickerRegistryService` 等；`packages/sdk/src/file-picker.ts` 的注释写明「外壳的核心服务」），`clipboard` 由页面入口 provide（`apps/web/src/main.tsx`）。没装文件选择器插件时 `filePicker.pick` 本身失败，服务还在 | —                                                      |
| 不读全局、不碰平台                             | **不合规** | 视图直接写 `navigator.clipboard`（`views/tree-view.tsx:321`）。别的地方没有 `globalThis`、`navigator`、`localStorage`；`document.activeElement`（`views/tree-view.tsx:590`）是视图管焦点，`Date.now()`、`setInterval`（`views/tree-banner.tsx:21`）是视图的时钟（相对时间、撤销倒计时，到点派 `dismissUndo`）                                                                          | 拷贝改成模型命令，见下面「模型驱动」                   |
| 不写死别的插件的 id                            | 合规       | 产品源码里的 id 只有自己的 `openatelier.agent-tree/tree`（`components.ts:127`、`models/tree.ts:1157`）和自己的选择器记忆键 `openatelier.agent-tree/add-project`（`models/tree.ts:153`）；打开对话用 `sdk` 的场景 `AGENT_SCENE`，不认识对话卡（0119）                                                                                                                                   | —                                                      |
| 登记都在 `apply` 里，状态不放模块顶层          | 合规       | `src/client/index.ts` 的 `apply` 登记组件和卡片类型；模块顶层只有 `defineComponent`、`defineModel` 的定义和常量，没有可变状态（`models/test-agents.ts` 的计数是测试帮手）                                                                                                                                                                                                              | —                                                      |
| 记忆换 `ctx.state`                             | 合规       | 对话树自己不记跨页签的东西：项目、收起展开、置顶、搜索词、已归档视图存在页签的 `persisted` 里（`models/tree.ts:62`），是这棵树自己的内容；「添加项目」上次停在哪个目录由文件选择器按记忆键存进它自己的插件状态（0116，`plugins/file-picker/src/shared/index.ts` 的 `lastDirectories`）                                                                                                 | —                                                      |

### 模型驱动

| 项目                                  | 结论       | 位置和证据                                                                                                                                                                                                                                                                                                                                                                         | 怎么改                                                                                                                                                     |
| ------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 模型用 `defineModel`，不碰 React、DOM | 合规       | `src/client/models/` 走核心类型检查面（`models/tsconfig.json`），lint 和 tsc 都过；模型不碰定时器，撤销倒计时由视图定时、到点派命令                                                                                                                                                                                                                                                | —                                                                                                                                                          |
| 用户的操作都变成模型命令              | **不合规** | 「拷贝 ›」三项和项目的「拷贝路径」由视图直接写剪贴板（`views/tree-view.tsx:316`～`:322`，注释写着「模型碰不到剪贴板」），失败时才派 `copyFailed`                                                                                                                                                                                                                                   | 模型加 `copyText` 命令（`internal`、`read`），在第一个 `await` 之前调 `ctx.clipboard.writeText`；视图只派发；`copyFailed` 命令删掉；失败提示按失败码分三种 |
| 视图不持有业务状态                    | 合规       | 视图里的 `useState` 只有右键菜单开在哪一行、在哪（`views/tree-view.tsx:333`，弹层开没开）和时钟（`views/tree-banner.tsx:21`）；`useRef` 都是 DOM 元素、焦点和「只交一次」的标记。改名框是不受控的输入框，打的字在框里，↩ 或失去焦点时交给 `renameConversation`（`views/tree-row.tsx:235`），跟设计第 9.3 节「输入框里正在打的字归视图」一致；搜索框每打一个字都派 `setSearchQuery` | —                                                                                                                                                          |
| 视图不直接调后台服务                  | 合规       | 视图只用 `useModelState`、`model.dispatch`；后台都经模型命令里的 `ctx.agents`、`ctx.workspaces`、`ctx.fs`                                                                                                                                                                                                                                                                          | —                                                                                                                                                          |
| 命令都有 schema、说明、可见性、风险   | 合规       | `models/tree.ts:226` 起 38 条命令都写了 `input`、`output`、`describe`、`visibility`、`risk`                                                                                                                                                                                                                                                                                        | —                                                                                                                                                          |
| 命令风险按口径（技术方案 9.4、0122）  | **不合规** | 38 条全标 `safe`，其中只动「怎么看」的也是 `safe`，只读窗口里被拒                                                                                                                                                                                                                                                                                                                  | 按下面「每条命令的风险」逐条改；加风险表测试                                                                                                               |
| 能接打开请求的模型写 `reveal`（P87）  | 不适用     | 对话树没有 `reveal`：组件只有 `opens`（发出打开对话的请求），没有 `accepts`（`components.ts:29`），不接任何场景的打开请求；`sdk` 只要求写了 `accepts` 的组件有 `reveal`（`packages/sdk/src/component.ts:111`）                                                                                                                                                                     | —                                                                                                                                                          |
| 命令要不要标 `userGestureOnly`        | 不做       | `sdk` 的命令声明还没有这个字段；对话树的命令里也没有批准、拒绝这类必须本人亲手点的                                                                                                                                                                                                                                                                                                 | —                                                                                                                                                          |

## 每条命令的风险

判断问句：**「只读窗口里做了、没存下来，用户会不会以为丢了东西」**，会就不是 `read`。另照 0122 的两条边界：风险说的是命令本身对应用里的东西有什么影响；一个分几步做完的操作，进入流程的那一步跟落定的那一步同级，流程里只动界面的那几步（取消、关掉）是 `read`。

对话树只有一个模型 `openatelier.agent-tree/tree`（`plugins/agent-tree/src/client/models/tree.ts`）。「改」是这一份改的，「原来」是改之前就是这个值，「新」是这一份加的。

| 命令                                                       | 风险           | 理由                                                                                                                                                                                   |
| ---------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setCollapsed`、`setProjectsCollapsed`、`setExpanded`      | `read`（改）   | 收起展开、「显示更多」：怎么看；收起了哪些存进页签内容，也不吃亏                                                                                                                       |
| `select`、`moveSelection`                                  | `read`（改）   | 选中、键盘走动，只在内存里                                                                                                                                                             |
| `openSearch`、`setSearchQuery`、`closeSearch`              | `read`（改）   | 搜索框和过滤。`setSearchQuery` 只改搜索词，结果是视图从已有的列表里筛出来的（`models/tree-search.ts` 是纯函数），不调后台；`openSearch` 顺带退出已归档视图和选择模式，也都是怎么看     |
| `startSelection`、`pressInSelection`、`exitSelection`      | `read`（改）   | 选择模式只记选上了哪些；`pressInSelection` 不做批量操作（加上、去掉、⇧ 连选），真正归档的是 `archiveSelected`。两条顺带关掉改名框（`renamingKey: null`），只读窗口里进不了改名，碰不到 |
| `openArchived`、`closeArchived`、`showMoreArchived`        | `read`（改）   | 进出已归档视图、多列 12 个：怎么看；在不在已归档视图存进页签内容，也不吃亏。`openArchived` 顺带退出搜索、选择模式、改名框，同上                                                        |
| `revealFolder`                                             | `read`（改）   | 在访达里显示，不改应用里的东西（跟 0122 目录树的 `revealInFileManager` 一样）                                                                                                          |
| `dismissNotice`                                            | `read`（改）   | 关掉顶上的提示；只读窗口里拷贝、在访达中显示没成也会出提示，得能关（跟 0122 目录树的 `dismissNotice` 一样）。**清单外，自己加的**                                                      |
| `cancelRename`                                             | `read`（改）   | 改名流程中间的「不改了」：只收起输入框。进流程的 `startRename` 和落定的 `renameConversation` 都是 `safe`（跟 0122 目录树的 `cancelEditing` 一样）。**清单外，自己加的**                |
| `cancelArchive`                                            | `read`（改）   | 「停止并归档？」里点取消：只收起确认条，什么都不归档。进流程的 `archiveConversation`、`archiveSelected` 和落定的 `confirmArchive` 都是 `safe`。**清单外，自己加的**                    |
| `dismissUndo`                                              | `read`（改）   | 底部「撤销」到点收起：只收起那一条，不恢复也不归档；撤销本身 `undoArchive` 是 `safe`。**清单外，自己加的**                                                                             |
| `retryConnection`                                          | `read`（改）   | 连不上本机后台时马上重连，不改应用里的东西（跟 0122 目录树的 `refresh` 同类）。**清单外，自己加的**                                                                                    |
| `copyText`                                                 | `read`（新）   | 写系统剪贴板，不改应用里的东西（`docs/plugins.md`「系统剪贴板」）；取代原来的 `copyFailed`                                                                                             |
| `openConversation`                                         | `safe`（原来） | 在对话卡里打开：按跳转规则会新开卡、页签                                                                                                                                               |
| `newConversation`、`forkConversation`                      | `safe`（原来） | 建草稿、开对话卡                                                                                                                                                                       |
| `addProject`、`removeProject`                              | `safe`（原来） | 改这棵树有哪些项目；`addProject` 还经后台打开目录                                                                                                                                      |
| `startRename`、`renameConversation`                        | `safe`（原来） | 改名流程的入口和落定；改名经后台，所有树、对话卡一起变                                                                                                                                 |
| `archiveConversation`、`archiveSelected`、`confirmArchive` | `safe`（原来） | 归档流程的入口和落定；归档经后台。`archiveSelected` 是批量归档                                                                                                                         |
| `undoArchive`、`unarchiveConversation`                     | `safe`（原来） | 恢复对话，经后台                                                                                                                                                                       |
| `stopConversation`                                         | `safe`（原来） | 停掉正在跑的回合，经后台                                                                                                                                                               |
| `setPinned`、`unpinAll`                                    | `safe`（原来） | 置顶是用户自己整理的内容，只读窗口里置顶了没存下来，用户会以为丢了                                                                                                                     |
| `markRead`、`markProjectRead`                              | `safe`（原来） | 清掉对话的「待查看」「失败」提醒，经后台，所有客户端一起变                                                                                                                             |
| `copyFailed`                                               | 删掉           | 由 `copyText` 自己处理失败                                                                                                                                                             |

合计：38 条命令删 1（`copyFailed`）加 1（`copyText`），还是 38 条；21 条 `read`（从 `safe` 改 `read` 20 条：派活清单 15 条 + 自己加的 5 条；加上新的 `copyText`），17 条留 `safe`。

## 已定的默认

| 默认                                                                                                                                                          | 理由                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 拷贝命令叫 `copyText`，入参 `{ text }`，要拷的字由菜单给（菜单项本来就带着要拷的值，子菜单右边还要显示它）；`internal`                                        | 跟文件选择器的 `copyPath({ path })` 一样由界面给值；四项拷贝（标题、ID、目录路径、项目路径）一条命令。写剪贴板要用户的点击或按键，给 agent 调也写不进去，所以 `internal`（0115 的 `copyPaths` 同理）                                                                                                                                               |
| 拷贝的失败提示按失败码分三种（没有剪贴板、被浏览器拒绝、其他错误），前面都是原来那句「没能拷到剪贴板」                                                        | 派活要求照 0115 的做法；原来一句话说不清原因。不是平台失败的编程错误照常抛出                                                                                                                                                                                                                                                                       |
| `RemoteError` 转剪贴板失败码用 `sdk` 的公共函数 `clipboardFailureOf`（0124 加在 `packages/sdk/src/clipboard.ts`，本分支合进它那个提交），不在对话树里另写一份 | 这段在目录树、示例计数卡、对话卡已经有三份，对话树是第四份；主对话 2026-12-08 协调由 0124 在 `sdk` 里给一份，大家用它                                                                                                                                                                                                                              |
| 拷贝成功时不去清顶上的提示（0115 的目录树会清掉上一次「没能拷贝路径」）                                                                                       | 对话树的别的提示都是点「知道了」才关，原来拷贝失败的提示也是；按「功能对等」不另加这条行为                                                                                                                                                                                                                                                         |
| 原来的 `copyFailed` 命令删掉，不留                                                                                                                            | 它只给视图回报失败用，失败改在 `copyText` 里处理（改在根上）；它是 `internal`，没有别的调用方                                                                                                                                                                                                                                                      |
| `inject` 写全（补上 `open`、`filePicker`、`clipboard`）只是声明，启动行为不变                                                                                 | 三个服务都由外壳或入口无条件提供（见「现状审计」），加载器判断「等待服务」只看服务在不在（`packages/client-core/src/plugins/installed-plugins-service.ts` 的 `scope.get(name)`），所以对话树照旧马上 `apply`。派活时以为补上以后「文件选择器插件停用时对话树起不来」，审核（2026-12-08）核过不成立；`cd51bcb` 的提交说明里那句同样不对，以这里为准 |

## 行为变化

能编辑的窗口里，用户看到的、能操作的跟原来一样，除了下面第 2 条。

1. **只读窗口里多一些只动「怎么看」的命令能用**：上表里从 `safe` 改 `read` 的 20 条——点一行选中、方向键走、→ ← 收起展开、「显示更多」「收起」、项目的全部收起展开、搜索（打开、打字、退出）、选择模式（进、点、⇧ 连选、退出）、已归档视图（进、出、再列 12 个）、在访达中显示、关掉顶上的提示、改名框的取消、「停止并归档？」的取消、底部「撤销」到点收起、立即重连，从被拒变成能用。拷贝原来由视图直接写剪贴板、不经模型，只读窗口里本来就能拷；改成模型命令后标 `read`，照旧能拷。还被拒的：打开对话（会开卡）、新对话、分叉、加项目、移除项目、改名、归档（一个、一批、确认）、撤销归档、恢复、停止、置顶、标为已读。只读窗口里改的收起展开、搜索词、已归档视图跟原来只读窗口里的一切一样不写进存储，接管时按存储重读（0122「行为变化」5）。
2. **拷贝失败的提示说清原因**：原来一律「没能拷到剪贴板」，现在是「没能拷到剪贴板：这里用不了系统剪贴板」「……：浏览器不让写剪贴板，检查剪贴板权限、让窗口在前台后再拷一次」「……：写剪贴板出错了，再拷一次试试」三种（英文同样三种）。原来页面上根本没有剪贴板 API 时，视图里 `navigator.clipboard.writeText` 直接抛错、树上什么都不说；现在说「这里用不了系统剪贴板」。

## 验收标准

- [x] A1：「拷贝 ›」的对话标题、对话 ID、目录路径和项目的「拷贝路径」都派发对话树模型的 `copyText` 命令（入参 `{ text }`）；模型在第一个 `await` 之前调 `ctx.clipboard.writeText`，写的就是菜单项带的值；视图里没有 `navigator.clipboard`，原来的 `copyFailed` 命令删掉。
- [x] A2：写剪贴板失败时树顶上有提示，按失败码分三种说法，中英文都走字典；点「知道了」关掉；不是平台失败的编程错误照常抛出。
- [x] A3：端到端：右键对话「拷贝 › 对话 ID」，原生 `writeText` 在这次按键的任务里、激活还在时写进 ID（Chromium 读回比对）；项目「拷贝路径」写进项目路径；页面的 `writeText` 拒绝时树顶上出现「浏览器不让写剪贴板」那句。
- [x] A4：入口 `inject` 写全（加上 `open`、`filePicker`、`clipboard`）；`pnpm check:plugins` 对 `plugins/agent-tree` 没有违规；`scripts/plugins-baseline.json` 只去掉对话树的两行（`clipboard`、`inject-missing`），对话卡的两行不动。
- [x] A5：每条命令的风险按「每条命令的风险」那张表；`plugins/agent-tree/src/client/models/command-risks.test.ts` 把这个模型的每条命令列成一张表整表比对（`toEqual`），新加的命令没归类就红。
- [x] A6：只读窗口里（同一张画布在另一个窗口编辑着）：对话树上点一行选中、收起展开项目、方向键走、搜索、拷贝能用；新对话、加项目、打开对话、置顶被拒，报只读，也没开出对话卡。只读窗口什么都不写进存储是存储层的保证（0122 的 A3），这里不另验。
- [x] A7（功能对等）：除了「行为变化」列的两条，用户可见的行为不变。对话树原有的单测、端到端一条不少、一条不弱地照过（对账写进验收记录）；跟拷贝有关、跟风险有关的旧用例改写的，写明改写前后各验什么。
- [x] A8：`pnpm check:quick` 在分支最终的提交上通过。

## 没做的和已知问题

- **公共层没动**：本分支只合进了 0124 的 `sdk` 提交 `c138455`（`clipboardFailureOf`，0124 负责），没有改别的公共接口。
- **快捷键拷贝**：对话树没有拷贝的快捷键（只有菜单），跟原来一样，本份不加。
- **拷贝的「激活还在」只由端到端验**：模型命令排在 `ModelInstance` 的队列后面（`queueTail.then`），派发到写剪贴板之间隔着微任务，单测里看不出「同一个任务」；`copyText` 里写剪贴板前没有别的 `await`，激活由端到端的探针（`data-clipboard-active`、可信点击的 `data-clipboard-trusted-task`）核对。键盘选菜单项（按字母）不是点击，探针的可信点击标记只认 `click`，那一条只核对激活。
- **只读窗口里视图的 `void model.dispatch(...)` 被拒照旧是没人接的 Promise 失败**（0122 记过，原有的）：点一个对话会先选中（`read`，能用），再打开（`safe`，被拒）。本份不改。
- **清单外多标 `read` 的五条**（`dismissNotice`、`cancelRename`、`cancelArchive`、`dismissUndo`、`retryConnection`）：主对话 2026-12-08 同意。`retryConnection` 让本机 host 的连接马上重试，作用在整个页面的连接上、不只这棵树，但不改应用里的东西，只读窗口里也该能重试；另四条都有 0122 的同类先例。
- **`messageOf`、`withKey` 在对话树和对话卡各有一份**（`plugins/agent-tree/src/client/models/tree.ts`、`plugins/chat/src/client/models/chat.ts` 的 `errorText`、`withKey`，0119 搬家时就这样）：两个插件之间只能经 `sdk` 共用，两份还在「复制不超过两次」以内，本份不动。这一段在重复代码门槛的边上（10 行左右），本份原来把风险的说明写在 `withKey` 和命令表之间，行数撑过了门槛，已挪进命令表里面。
- **文件选择器插件停用时，点「添加项目…」什么都不说**（原有的，本份不改）：`addProject` 里 `pickProjectFolder` 在 `try` 外面（`models/tree.ts` 的 `projectCommands`），`ctx.filePicker.pick` 报「没有装文件选择器」时命令失败，视图 `void` 派发吞掉了，树上没有提示。审核（2026-12-08）指出。
- **拷贝排在模型命令的队列后面**：原来视图在点击处理里同步写剪贴板；现在派发排在 `ModelInstance` 的 `queueTail` 后面，前面要是有没跑完的命令（分叉在等对话取到、批量归档、项目全部标为已读），拷贝要等它们跑完，用户这次点击的激活可能已经过了，会提示「浏览器不让写剪贴板」，再拷一次就行。这是 0113 和 `docs/plugins.md`「系统剪贴板」定的做法（模型的派发不为它改成同步），目录树也一样。审核（2026-12-08）指出。
- 对话树自己的设置页签、`userGestureOnly` 不在本份范围。

## 验收记录

**环境**：本分支起点是 0119 的 `a494e43`，中间合进 0124 的 `c138455`。Node 24.23，Chromium 端到端。

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1       | `plugins/agent-tree/src/client/models/tree.test.ts`「分叉、在访达中显示、拷贝 > 拷贝：把菜单项带的字原样写进剪贴板，顶上原来的提示不动」（testkit 的 `createRecordingClipboard`；先让在访达中显示失败造出一条提示，拷两次以后提示还是那条）；`git grep navigator plugins/agent-tree/src` 没有结果；`TREE_COMMANDS` 里没有 `copyFailed`（风险表整表比对，多一条少一条都红）；视图 `views/tree-view.tsx` 的 `runMenuEntry` 只派 `copyText`。端到端见 A3                                                  |
| A2       | `tree.test.ts`「拷不进剪贴板（UNAVAILABLE / PERMISSION_DENIED / INTERNAL）：顶上按失败码说原因，再拷一次照样写，提示留着」（`failNext` 逐个模拟三种码；再拷成功了提示还在，守「已定的默认」里拷贝成功不清提示那一条）、「拷贝时出的不是剪贴板的失败（编程错误）：照常抛出，不当成拷不进」；`plugins/agent-tree/src/client/views/notice-text.test.ts`「拷不进剪贴板：按失败码各说各的」「英文界面的拷贝失败也是三种」「别的事没成：哪件事加上原因」；「知道了」关掉见 A3 的端到端                       |
| A3       | `tests/e2e/conversation-tree/tree.spec.ts`「拷贝 ›：子菜单是对话标题、对话 ID、目录路径……选「对话 ID」经模型拷进剪贴板（需求 0123）」（原有用例加了原生写入探针：写进的是 ID、写时激活还在，Chromium 读回比对）；新加「项目的「拷贝路径」经模型写进项目路径；浏览器不让写时树顶上说清是被拒绝了，点「知道了」关掉（需求 0123）」（探针核对写入值、激活、可信点击任务，Chromium 读回；再让页面的 `writeText` 抛 `NotAllowedError`，树顶上出现「没能拷到剪贴板：浏览器不让写剪贴板」，点「知道了」消失） |
| A4       | `plugins/agent-tree/src/client/index.ts` 的 `inject` 加了 `open`、`filePicker`、`clipboard`；`pnpm check:plugins` 通过，只剩对话卡的两条基线；`git diff a494e43 -- scripts/plugins-baseline.json` 只删了 `clipboard\|plugins/agent-tree/…/tree-view.tsx`、`inject-missing\|plugins/agent-tree/…/index.ts` 两行。删基线行、还没补 inject 时 `check:plugins` 报「inject-missing\|plugins/agent-tree/src/client/index.ts：发现 2 处，基线只允许 0 处」                                                    |
| A5       | `plugins/agent-tree/src/client/models/command-risks.test.ts`「对话树：每条命令的风险——只动怎么看的 read，开卡、经后台改对话、改项目和置顶的 safe」：38 条命令一张表 `toEqual`；改标注之前跑是红的（20 条 `safe` ≠ `read`）                                                                                                                                                                                                                                                                             |
| A6       | `tree.spec.ts`「只读窗口里：点一行选中、收起展开、方向键走、搜索、拷贝都能用；新对话、加项目、打开对话、置顶被拒，报只读（需求 0123）」：第一个窗口建树、加项目、摆对话、把存储写下去，同一个浏览器上下文开第二个窗口（只读）：点项目行选中并收起、→ 展开、↓ 选中对话、⌘F 搜到它、Esc 两下退出、右键项目「拷贝路径」写进剪贴板（探针核对写入值）；`newConversation`、`addProject`、`openConversation`、`setPinned` 都抛「只读」，画布上没有对话卡页签                                                  |
| A7       | 见下面「功能对等的对账」                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A8       | 见下面「跑过的检查」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

### 功能对等的对账

- **单测**（`vitest run plugins/agent-tree`）：改前 12 个文件 105 条 → 改后 14 个文件 113 条。加：`command-risks.test.ts` 1 条、`views/notice-text.test.ts` 3 条、`tree.test.ts` 拷贝 5 条（原样写入 1、三种失败码 3、编程错误照抛 1）；删：`tree.test.ts`「拷不进剪贴板时顶上说一声」1 条（它派的 `copyFailed` 命令删了；它验的「拷不进时顶上有提示」由三种失败码那 3 条接着验，还多验了失败码和再拷一次）。105 + 1 + 3 + 5 − 1 = 113。别的用例一条没改。
- **端到端**（`tests/e2e/conversation-tree/tree.spec.ts`，Chromium）：改前 32 条 → 改后 34 条，加「项目的拷贝路径……」「只读窗口里……」两条；原有的「拷贝 › ……」改名带上（需求 0123），原有断言一条没删，加了原生写入探针的两条断言。34 条全过。
- **对话卡那边用到对话树的端到端**（`plugins/chat/e2e/chat-card.spec.ts`）没改，见「跑过的检查」。
- **用户可见行为清单**：右键菜单各项、子菜单的值、拷贝、键盘、搜索、已归档视图、选择、归档撤销、置顶、标为已读、分叉、页签菜单——原有 32 条端到端逐项覆盖，全过；这次的两条行为变化：只读窗口（A6、A5）、拷贝失败的说法（A2、A3）。

### 变异检查

| 改坏成                                                              | 变红的测试                                                               |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `pressInSelection` 改回 `safe`、`openConversation` 改成 `read`      | 风险表（两处都报出来）                                                   |
| `setCollapsed` 改回 `safe`                                          | 风险表；端到端「只读窗口里……」（点项目行后 `aria-expanded` 还是 `true`） |
| 失败码不经 `clipboardFailureOf`、一律 `INTERNAL`                    | `tree.test.ts` 拷不进剪贴板（UNAVAILABLE）、（PERMISSION_DENIED）两条    |
| 拷贝的 `catch` 不分是不是 `RemoteError`、一律当拷不进               | `tree.test.ts`「拷贝时出的不是剪贴板的失败（编程错误）……」               |
| 拷贝成功后清掉上一次「没能拷到剪贴板」（照 0115 目录树，审核的 C4） | `tree.test.ts` 拷不进剪贴板三条（「提示留着」）                          |
| 拷贝成功后清掉顶上任何提示                                          | 同上三条，加「拷贝：……顶上原来的提示不动」                               |
| `copyText` 改成 `safe`                                              | 风险表；端到端「只读窗口里……」（只读窗口里拷不进，探针的写入值是空的）   |
| 删掉对话树的两行基线、不补 `inject`                                 | `pnpm check:plugins`                                                     |

### 跑过的检查

每个实现提交都单独过了 `pnpm typecheck`、`vitest run plugins/agent-tree`；拷贝那个提交另过了 `pnpm check:plugins`、`oxlint --type-aware plugins/agent-tree`。

合进 alpha（`ecd63a4`，0119 已合）以后：

- `pnpm check:quick` 在 `3c628cd` 上（负载 7～11）：12 项静态检查里「重复代码」没过（见「没做的和已知问题」里 `messageOf`、`withKey` 那条），`606bda6` 挪了说明以后 `check:duplication` 过；单测 3978 条挂 1 条，是 `plugins/settings/src/client/views/plugins-view.test.tsx`「点开关：经本机 host 的 plugins.setEnabled，不自己改状态」，`frame.evaluate: Frame was detached`（0121 在根治的那一类，本分支没动设置），单独连跑两遍 35 条全过。
- 端到端 `pnpm exec node scripts/with-machine-lock.ts playwright test tests/e2e/conversation-tree/tree.spec.ts plugins/chat/e2e/chat-card.spec.ts --project=chromium` 在 `606bda6` 上 44 条全过（对话树 34、对话卡 10）。
- 没跑：WebKit 端到端、Mac 客户端、整套 `check:merge`，留给合并门槛和合并后检查。

审核（2026-12-08，看的是 `231e85d`）后改了三处：文档里「文件选择器停用时对话树起不来」的行为变化不成立、删掉（补 `inject` 不改启动行为）；命令数改成 38 条（21 条 `read`、17 条 `safe`）；「拷贝……原来的提示不动」那条单测原来测不到提示（树建出来时本来就没有），改成先造出提示再拷（`9e28c00`），审核的 C4 变异（拷贝成功后清掉「没能拷到剪贴板」）现在会红。另按建议在只读窗口的端到端里加了拷贝（`876975c`），已知问题里补了「拷贝排在命令队列后面」「文件选择器停用时添加项目没有提示」两条。单测数不变（113 条，只改了两条的内容和名字）；端到端还是 34 条。改完在 `876975c` 上跑 `tree.spec.ts` Chromium 和 WebKit 共 68 条全过（负载 6～8）。
