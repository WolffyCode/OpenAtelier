# 0122 只动「怎么看」的命令一律标 `read`，只读窗口只按风险拦

> **状态：** 已完成
> **分支：** `refactor/read-risk`

## 背景

命令的风险等级（`read`、`safe`、`destructive`、`privileged`）设计负责人已经定了一套口径：按「这条命令对应用里的东西（画布上的卡片和页签、文件、配置、对话）有什么影响」来定，只读窗口也按它拦。只动「怎么看」的操作（露出或跳到某一行、展开收起、选中、移动焦点、滚动、搜索框和过滤、切页签、切画布、临时放大）都是 `read`；「怎么看」的状态就算顺手存进了画布（滚到哪一列、当前是哪个页签、哪张卡临时放大），也标 `read`，因为只读窗口里改了不存，不吃亏。

现在公共层跟这套口径对不上：

- 画布模型的 `scrollTo`、`maximizeCard`、`activateTab`、`focusTab`，图标栏模型的 `activateCanvas`、`loadCanvases` 都标的 `safe`。
- 为了让只读窗口还能滚动、放大、切画布，`workbench-runtime.ts` 另开了两张放行名单（`CANVAS_COMMANDS_WHEN_READ_ONLY`、`CANVAS_LIST_COMMANDS_WHEN_READ_ONLY`），经 `createModelInstance` 的 `readOnlyAllowed` 选项传进模型实例。只读拦截成了「风险」加「名单」两套机制，切页签不在名单里，只读窗口里点页签切不过去。
- 已经合进 `alpha` 的目录树（0115）、文件选择器（0116）里，展开收起、选中、移动焦点、拷贝剪切的记号这类命令也标的 `safe`，只读窗口里目录树点一行、按方向键都会被拒。

这一份把这些命令改标 `read`，删掉放行名单和 `readOnlyAllowed`，只读拦截只看风险。

## 范围

- 公共层 `client-core`：画布模型、图标栏模型的每条命令按判断问句重新过一遍；删掉 `readOnlyAllowed` 选项和两张放行名单。
- 已合进 `alpha` 的插件：`plugins/files`（目录树、快速打开、看文件）、`plugins/file-picker`（选择器）的每条命令过一遍，只动「怎么看」的改 `read`。每个模型加一张风险表测试。
- `plugins/settings` 已在 0117 按口径核过，有 `command-risks.test.ts` 守着，不动。
- 不动 `plugins/agents`（正拆成对话树和对话卡，归后面的需求）和引擎插件。
- 文档：`protocol` 里 `Risk` 的注释、`docs/plugins.md` 讲命令风险的地方。全仓搜过 `readOnlyAllowed`、`WHEN_READ_ONLY`、`放行名单`，除了上面要删的代码没有别的地方（旧需求文档是历史记录，不改）。
- 不改 `sdk`、`protocol` 的类型，只改 `Risk` 的注释。

## 判断问句

一条命令该不该标 `read`：**「只读窗口里做了、没存下来，用户会不会以为丢了东西」**，会就不是 `read`。另外两条边界：

- 命令风险说的是这条命令本身对应用里的东西有什么影响，不是它用到的服务最多能做什么（`PLUGIN_SERVICES` 的服务风险是另一回事，给安装确认页看，不拦命令）。
- 一个要分几步才做完的操作（新建、改名），进入这个流程的那一步跟落定的那一步同级（目录树的新建、改名两步都是 `privileged`），流程里只动输入框的那几步（改框里的字、取消）是 `read`：只读窗口里进不了这个流程，中间那几步也就碰不到。

## 用户场景

1. 一张画布在另一个窗口里编辑着，这个窗口是只读的。用户在这里点一张卡上的另一个页签，切过去了，看得到它的内容；切画布、滚动、临时放大照旧能用。移动、关卡、新开页签这些照旧被拒。
2. 同样在只读窗口里，用户在目录树里点一行选中它、按方向键走、展开收起文件夹、⌘F 搜完退出搜索，都照常；打开文件（会开页签）、换文件夹、新建改名删除照旧被拒。
3. 用户在只读窗口里切了页签、展开了几个文件夹，然后点「在这里编辑」接管：图标栏停在这个窗口正看着的画布；画布上每张卡的当前页签、滚动位置、放大、目录树展开了哪些，按存储重新读出来（跟接管前的 `scrollTo`、`maximizeCard` 一样：只读窗口里改的不存，接管时以存储为准）。

## 每条命令的归类

「改」是这一份改的；「原来」是改之前就是这个值。

### 画布 `openatelier.core/canvas`（`packages/client-core/src/models/canvas-model.ts`）

| 命令                                                          | 风险           | 理由                                                                                                       |
| ------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------- |
| `scrollTo`                                                    | `read`（改）   | 滚到哪一列，「怎么看」；存进画布也不吃亏                                                                   |
| `maximizeCard`                                                | `read`（改）   | 临时放大，不存（`maximizedCardId` 不在布局里）                                                             |
| `activateTab`                                                 | `read`（改）   | 切页签，「怎么看」；当前页签存进画布也不吃亏                                                               |
| `focusTab`                                                    | `read`（改）   | 切页签并还原别的卡的放大，同上                                                                             |
| `createCard`、`addTab`、`fillBlankTab`、`openFromTab`         | `safe`（原来） | 新开卡、页签，或把空白页签换成内容：只读窗口里做了不存，用户会以为卡丢了                                   |
| `moveCard`、`dropCard`、`resizeCard`、`mergeCards`、`moveTab` | `safe`（原来） | 改布局                                                                                                     |
| `setCardStatus`、`floatCard`                                  | `safe`（原来） | 普通、固定、悬浮和悬浮的位置是布局，存下来的                                                               |
| `closeCard`、`closeTab`、`closeOtherTabs`                     | `safe`（原来） | 关卡、关页签：只读窗口里关了没存下来，用户会以为卡还在别处丢了；关有未保存内容的卡要不要另标，见「没做的」 |
| `setJumpRules`                                                | `safe`（原来） | 改跳转规则                                                                                                 |

### 图标栏 `openatelier.core/canvas-list`（`packages/client-core/src/models/canvas-list-model.ts`）

| 命令                                                          | 风险                  | 理由                                                                                                                                         |
| ------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `activateCanvas`                                              | `read`（改）          | 切画布，「怎么看」                                                                                                                           |
| `loadCanvases`                                                | `read`（改）          | 整个换成从存储里重新读出来的图标栏，本身就是存储里的东西，不改它；只读窗口跟着别的窗口刷新、接管时重读都靠它（`internal`，只有运行时自己调） |
| `createCanvas`、`renameCanvas`、`setCanvasIcon`、`moveCanvas` | `safe`（原来）        | 新建、改名、换图标、挪位置                                                                                                                   |
| `deleteCanvas`                                                | `destructive`（原来） | 连同上面的卡一起删                                                                                                                           |

### 目录树 `openatelier.files/tree`（`plugins/files/src/client/models/tree-commands.ts`）

| 命令                                                                          | 风险                  | 理由                                                                                                                          |
| ----------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `collapseAll`、`setExpanded`、`expandOrEnter`、`collapseOrLeave`              | `read`（改）          | 展开收起（展开了哪些存进页签内容，也不吃亏）、移动键盘焦点                                                                    |
| `clickRow`、`typeToFind`                                                      | `read`（改）          | 选中                                                                                                                          |
| `moveFocusBy`、`moveFocusTo`                                                  | `read`（改）          | 移动键盘焦点、连选                                                                                                            |
| `closeSearch`、`revealDone`                                                   | `read`（改）          | 退出搜索、界面滚完了要露出的那一行                                                                                            |
| `noteFocused`                                                                 | `read`（改）          | 记下这张卡有焦点（⌘P 先搜它），只在内存里                                                                                     |
| `revealInFileManager`                                                         | `read`（改）          | 只是在访达里显示，不改应用里的东西                                                                                            |
| `copySelected`、`cutSelected`、`clearCut`                                     | `read`（改）          | 只记下或清掉这张卡要拷、要剪的东西，真正改文件的是 `paste`                                                                    |
| `setEditingName`、`cancelEditing`                                             | `read`（改）          | 名字框里的字变了、不要名字框了：不改文件；进名字框的 `beginCreate`、`beginRename` 是 `privileged`，只读窗口里本来就到不了这里 |
| `dismissNotice`                                                               | `read`（改）          | 关掉顶上的提示                                                                                                                |
| `refresh`、`openSearch`、`setSearchQuery`、`setSearchContiguous`、`copyPaths` | `read`（原来）        | 重读、搜索、拷到系统剪贴板                                                                                                    |
| `openFolder`                                                                  | `safe`（原来）        | 换这个页签显示哪个文件夹（存进页签内容），还记进「最近打开的文件夹」（插件状态）：只读窗口里换了没存下来，用户会以为丢了      |
| `openRow`、`openFocused`                                                      | `safe`（原来）        | 文件会开到看文件的卡（新开页签）                                                                                              |
| `forgetRecentFolder`                                                          | `safe`（原来）        | 改「最近打开的文件夹」                                                                                                        |
| `beginCreate`、`beginRename`、`commitEditing`、`paste`、`dropItems`、`undo`   | `privileged`（原来）  | 新建、改名、挪、拷文件                                                                                                        |
| `trashSelected`、`resolveConflict`                                            | `destructive`（原来） | 移到废纸篓、替换同名项                                                                                                        |

### 快速打开 `openatelier.files/quick-open`（`plugins/files/src/client/models/quick-open.ts`）

| 命令                | 风险           | 理由                       |
| ------------------- | -------------- | -------------------------- |
| `moveHot`、`setHot` | `read`（改）   | 亮着的是哪一项，移动焦点   |
| `setQuery`          | `read`（原来） | 搜索框                     |
| `choose`            | `safe`（原来） | 打开选中的文件（新开页签） |

### 看文件 `openatelier.files/text`（`plugins/files/src/client/models/text-file.ts`）

`reload`、`reveal` 原来就是 `read`，不动。

### 文件选择器 `openatelier.file-picker/picker`（`plugins/file-picker/src/client/models/picker.ts`）

| 命令                                                                                    | 风险                  | 理由                                                                                                                                                |
| --------------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enter`、`goUp`、`goToPlace`、`reload`、`goBack`、`goForward`、`goToPath`、`switchHost` | `read`（改）          | 换看的目录、电脑：只换看的、不记，停在哪个目录由 `confirm` 记                                                                                       |
| `click`、`moveFocus`、`clearSelection`、`typeAhead`                                     | `read`（改）          | 选中、移动焦点                                                                                                                                      |
| `expand`、`collapse`、`setExpanded`、`enterColumn`、`leaveColumn`                       | `read`（改）          | 展开收起、分栏里走                                                                                                                                  |
| `setFilter`、`setQuery`、`showTag`、`leaveTag`                                          | `read`（改）          | 筛选、过滤、按标签看                                                                                                                                |
| `suggest`、`lookUpPath`、`completePath`、`showIcons`                                    | `read`（改）          | 查询；`completePath` 只把补好的字写进搜索框                                                                                                         |
| `setView`、`setOrder`、`setShowHidden`、`setSize`                                       | `read`（改）          | 看法、排序、显不显示隐藏文件、弹框大小：「怎么看」，顺手记进插件状态（见「已定的默认」1）                                                           |
| `copyItems`                                                                             | `read`（改）          | 只记下要拷、要剪的东西，真正改文件的是 `paste`                                                                                                      |
| `reveal`                                                                                | `read`（改）          | 只是在文件管理器里显示                                                                                                                              |
| `cancel`                                                                                | `read`（改）          | 取消、关掉选择器，什么都不交出去                                                                                                                    |
| `copyPath`                                                                              | `read`（原来）        | 拷到系统剪贴板                                                                                                                                      |
| `open`、`confirm`                                                                       | `safe`（原来）        | 交出选中的路径，调用方拿去改东西（目录树换文件夹、存文件）；是这次选择的落定，`confirm` 还把停在哪、最近选过的目录记进插件状态（见「已定的默认」2） |
| `createItem`、`rename`、`paste`、`duplicate`                                            | `privileged`（原来）  | 新建、改名、拷、挪文件                                                                                                                              |
| `resolveConflict`、`trash`                                                              | `destructive`（原来） | 替换同名项、移到废纸篓                                                                                                                              |

选择器原来用一个 `command(describe, input)` 帮手把大多数命令一律标成 `safe`；改成每条命令在声明处写明风险。

## 行为变化

这一份唯一允许的行为变化是只读窗口里多一些命令能用。逐条列出（都是只读窗口里；能编辑的窗口里没有任何变化）：

1. 画布：点页签切过去（`activateTab`），从被拒变成能用：原来点了会弹「操作没成功：现在是只读的，命令 activateTab 不执行」的提示，现在不弹，直接切过去。`focusTab` 在模型这一层也从被拒变成能用，但它唯一的调用方 `OpenRouter.focus`（`ctx.open.focus`）在只读时自己先拒了（`open-router.ts` 的 `focus`），用户没有路径走到它，见「没做的」第一条。
2. 目录树（页签模型，看只读）：点一行选中、⌘ 点和 ⇧ 点、方向键和 Home/End、→ ←、展开收起和全部收起、打字定位、退出搜索、界面滚完露出的那一行、记下有焦点、在访达里显示、拷贝和剪切的记号、关提示，从被拒变成能用。还被拒的：打开文件和文件夹行（`openRow`、`openFocused`，会开页签）、换文件夹、忘掉最近的文件夹、新建改名删除、粘贴拖放、撤销。
3. 滚动、临时放大、切画布、图标栏重读：原来经放行名单放行，现在经 `read` 放行，行为不变。
4. 快速打开、文件选择器都是弹层，建模型实例时不传只读（弹层不写画布），原来在只读窗口里就全能用；改风险对它们只读窗口里的行为没有影响，只影响以后按风险判断的调用方（agent 经 MCP、远程设备）。
5. 接管（「在这里编辑」、锁空出来自动接手）的走法不变：重新读一遍存储，图标栏留在这个窗口正看着的画布上，打开的画布和页签的模型都按存储重建。所以只读窗口里切的页签、展开的文件夹，接管后回到存储里的样子；跟原来 `scrollTo`、`maximizeCard` 在只读窗口里改了、接管后回到存储里的样子一致。

## 已定的默认

拿不准、按默认定了的，请协调方定：

1. 文件选择器的 `setView`、`setOrder`、`setShowHidden`、`setSize` 标 `read`：它们是全局的看法，记进插件状态，下次打开照这个看。按口径是「怎么看」的状态顺手存下来；用判断问句问，看法没记住不会被当成丢了东西。要是觉得「改了下次还在」就算改应用里的东西，就改回 `safe`。
2. 文件选择器的 `open`、`confirm` 留 `safe`：交出路径本身不改东西，但这是选择的落定，调用方拿到就去改（目录树换文件夹、另存为写文件）。`cancel` 什么都不交出去，标 `read`。
3. 目录树的 `beginCreate`、`beginRename` 留 `privileged`（0115 定的）：只是弹出名字框，按字面不改东西；但它是新建、改名这个流程的入口，标 `read` 会让只读窗口进了名字框、提交时才被拒。流程中间的 `setEditingName`、`cancelEditing` 标 `read`。
4. 接管后「怎么看」的状态按存储重读，不沿用只读窗口里改的（见「行为变化」5）：沿用要把内存里的页签、展开、滚动合到新读出来的布局上，而新读出来的布局可能已经被别的窗口改过；原来能用的滚动、放大也是重读的，保持一套走法。

## 验收标准

- [x] A1：画布模型、图标栏模型的每条命令的风险按上表；`packages/client-core/src/models/command-risks.test.ts` 每个模型一张表整表比对，新加的命令没归类就红。
- [x] A2：`createModelInstance` 没有 `readOnlyAllowed` 选项，`workbench-runtime.ts` 没有放行名单；只读时 `risk` 不是 `read` 的命令一律抛 `ReadOnlyError`，是 `read` 的照常执行，这一条只由模型实例按风险判断。全仓 `git grep` 不到 `readOnlyAllowed`、`WHEN_READ_ONLY`（旧需求文档除外）。
- [x] A3：只读窗口里：切页签（`activateTab`；`focusTab` 在模型这一层也能用，见「行为变化」1）、滚动、放大、切画布能用，什么都不写进存储；移动、关卡、新开页签、改名、删画布照旧被拒，抛的是 `ReadOnlyError`、消息里说「只读」和命令名。
- [x] A4：只读窗口里切了页签再接管：转成可编辑，图标栏停在正看着的画布上，每张卡的当前页签按存储重读；接管后再切页签会写进存储。
- [x] A5：目录树、快速打开、文件选择器每个模型的每条命令的风险按上表，各有一张风险表测试整表比对。只读窗口里哪些命令能用只由风险决定（A2），所以风险表就是「目录树的『怎么看』命令能用，打开文件、换文件夹照旧被拒」的证据。
- [x] A6：`protocol` 的 `Risk` 注释、`docs/plugins.md` 照口径写明「只动『怎么看』的也标 `read`，只读窗口按它拦」，跟现有说法不矛盾。
- [x] A7（功能对等）：除了「行为变化」列的这几条，用户可见的行为不变：公共层、工作台、目录树、文件选择器原有的单测一条不少、一条不弱地照过（原来没有断言「只读时切不了页签」「只读时目录树点不了」的用例，没有要改预期的），`pnpm check:quick` 通过。
- [x] A8：插件的风险表测试都用 testkit 的 `commandRisksOf(模型定义)` 读风险（`files`、`file-picker`、`settings`，合 alpha 后加上 0123、0124 的 `agent-tree`、`chat`），不再各写一份读风险的帮手；`client-core` 导入不了 testkit，留它自己那一份并注明；只读拦截按四个风险等级逐级测过。

## 设计

动的公开接口只有 `client-core` 的 `ModelInstanceOptions`：去掉 `readOnlyAllowed`。`ModelInstanceOptions` 经 `index.ts` 导出，但仓库里传 `readOnlyAllowed` 的只有 `workbench-runtime.ts` 两处，插件、testkit 都没用；少的是一个可选字段，没传它的调用方不受影响。

考虑过但没选的做法：留着 `readOnlyAllowed`、把切页签加进名单。那是两套机制，风险标 `safe` 的命令在只读窗口里却能用，对 agent 和远程设备（按风险放行）说的跟对只读窗口说的不一样。

## 没做的和已知问题

- **`ctx.open.focus` 在只读窗口里还是被拒**：打开路由（`packages/client-core/src/runtime/open-router.ts` 的 `focus`）在派发 `focusTab` 之前自己先看只读，回 `{ status: 'rejected', reason: 'read-only' }`（需求 0034，`sdk` 的 `FocusResult` 里有这个原因，`open.ts` 的注释写着「只读的页面不切」）。按这一份的口径它也只动「怎么看」，该放开；但那要改 `sdk` 的公开类型和注释，走协议变更，不在这一份。现在只读窗口里点页签能切，插件经 `ctx.open.focus` 切不过去，两条路不一致。请协调方定要不要另开一份。
- **关有未保存内容的卡、页签，命令该标什么，V2 前请协调方定**：`closeCard`、`closeTab`、`closeOtherTabs` 现在是 `safe`；有没有未保存的内容只由外壳先问（`packages/workbench/src/card/card-actions.ts` 看 `isDirty` 弹确认），直接执行命令（比如 V2 起 agent 经 MCP 调）会不问就关掉。技术方案 9.4 把「关闭有未保存内容的卡」列为 `destructive`；按内容动态定风险，还是拆成两条命令，这一份不定。
- **设置里的卡不看只读**（0117 留下的）：设置里的模型建实例时不传只读，在只读窗口里所有命令都能执行。只读窗口说的是「这个窗口拿不到画布存储的写锁」，设置改的是 host 上的配置，跟画布的写锁无关，所以这一份不拦；设置的风险由它自己的风险表守着。
- **弹层不看只读**：快速打开、文件选择器这类弹层建实例时也不传只读（弹层不写画布），这一份改它们的风险对只读窗口没有影响。
- **只读窗口里目录树按 Enter、双击文件夹行展开不了**：它们走 `openRow`、`openFocused`，文件会开页签所以是 `safe`；文件夹行的展开收起和打开文件是同一条命令。点行前面的箭头（`setExpanded`）、→ ← 能展开收起。要拆成两条命令另开。
- 视图里 `void model.dispatch(...)` 被只读拒掉的命令照旧是没人接的 Promise 失败（原有的），这一份只让「怎么看」的命令不再被拒。

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `packages/client-core/src/models/command-risks.test.ts`「画布：每条命令的风险……」「图标栏：每条命令的风险……」：每个模型的每条命令列成一张表整表比对（`toEqual`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A2       | `git grep -n "readOnlyAllowed\|WHEN_READ_ONLY" -- ':!docs/specs'` 没有结果；`model-instance.ts` 的 `runCommand` 只剩 `spec.risk !== 'read' && this.isReadOnly()` 一处判断。`packages/client-core/src/models/model-instance.test.ts`「只读时 risk 不是 read 的命令都被拒掉，read 的照常」，以及「只读按风险逐级拦（需求 0122）」：四个等级各一条命令，`safe`、`destructive`、`privileged` 各抛 `ReadOnlyError`、不执行，`read` 照常                                                                                                                                                                                               |
| A3       | `packages/client-core/src/storage/persistence.test.ts`「只读时改布局的命令被拒，报只读和命令名；切页签、滚动、切画布、放大照常，什么都不写（需求 0122）」：同一张卡两个页签，只读页面上 `moveCard` 抛 `ReadOnlyError('现在是只读的，命令 moveCard 不执行')`，`closeCard`、新开页签、改名、删画布抛 `ReadOnlyError`；`activateTab`、`maximizeCard`、`focusTab`（先放大另一张卡，`focusTab` 切过去后放大还原成 `null`）、`scrollTo`、`activateCanvas` 都执行了、状态跟着变；最后整个存储跟只读页面打开前一模一样（原来这条只比 `scrollCol`）。这条由原来的「只读时改布局的命令被拒；滚动、切画布、放大照常」改写，原有断言一条没少 |
| A4       | 同一文件「只读时切了画布和页签再接管：图标栏留在正看着的画布，页签按存储重读，接管后再切就写进存储（需求 0122）」：编辑的页面停在另一张画布上，只读页面切到有卡的画布、切了页签，`takeOver` 之后转成可编辑、图标栏还在这张画布上、卡的当前页签回到存储里的那个；再切页签，写进存储的就是新切的                                                                                                                                                                                                                                                                                                                                   |
| A5       | `plugins/files/src/client/models/command-risks.test.ts`（目录树、快速打开、看文件三张表）、`plugins/file-picker/src/client/models/command-risks.test.ts`（选择器一张表），都用 testkit 的 `commandRisksOf` 读出来整表比对；只读拦截只看风险见 A2                                                                                                                                                                                                                                                                                                                                                                                 |
| A6       | `packages/protocol/src/contract.ts` 的 `Risk` 注释、`docs/plugins.md`「每个位置都一样的规矩」加了「命令的风险……」一条，「系统剪贴板」那段改成引用它；两处都写明只读按风险拦的是画布页签里的模型（弹层、设置里的卡不看只读），`Risk` 注释点名「最多能做到什么」说的是 `sdk` 的 `PLUGIN_SERVICES`；跟技术方案 9.4 一致，没有别的地方再讲只读放行                                                                                                                                                                                                                                                                                   |
| A7       | 测试数对账（`vitest run <目录>`）：`packages/client-core` 改前 686 条 → 改后 693 条（改前数是改后减去新加的；加风险表 2 条、接管 1 条、逐级拦 4 条，改写 1 条）；`packages/testkit` 加 `commandRisksOf` 2 条；`plugins/settings` 的风险表 6 条改用 `commandRisksOf`，条数不变；`plugins/files` 116 → 119（加风险表 3 条）；`plugins/file-picker` 294 → 295（加风险表 1 条）；`packages/workbench` 383 条照过。原有用例没有删、没有改弱，原有的 `copyPaths`、`copyPath` 单条风险断言保留。`pnpm check:quick` 见下                                                                                                                 |
| A8       | `packages/testkit/src/command-risks.test.ts`「读出模型定义里每条命令的风险……」「结果的键就是这个模型的命令名：写错了编译不过」（一处 `@ts-expect-error`，类型检查查它）；`files`、`file-picker`、`settings`、`agent-tree`、`chat` 的风险表测试都 `import { commandRisksOf } from '@openatelier/testkit'`，`git grep -n "function risksOf"` 只剩 `packages/client-core/src/models/command-risks.test.ts` 一处（注释写明为什么留）；`docs/plugins.md`「命令的风险」一条写的是用 `commandRisksOf`；逐级拦见 A2                                                                                                                      |

**变异检查**（改坏实现、看对应的测试变红，再改回来）：

| 改坏成                                                                       | 变红的测试                                                                                                                                                                              |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `activateTab` 改回 `safe`                                                    | 画布风险表、只读切页签那条、接管那条                                                                                                                                                    |
| `scrollTo` 改回 `safe`                                                       | 画布风险表、只读切页签那条                                                                                                                                                              |
| `loadCanvases` 改回 `safe`                                                   | 图标栏风险表，以及原有的「只读页面看得到别的页面改的画布名字和图标」「第二个页面只读：内容命令被拒……」「只读的页面：打开请求被拒……（需求 0004）」三条（只读页面跟着别的页面刷新要靠它） |
| 只读只拦 `destructive`（`spec.risk === 'destructive' && this.isReadOnly()`） | 只读切页签那条、`model-instance.test.ts`「只读时 risk 不是 read 的命令都被拒掉……」等 5 条                                                                                               |
| 接管时不留在正看着的画布（`isCurrentKept = false`）                          | 接管那条                                                                                                                                                                                |
| 目录树 `clickRow`、`copySelected` 改回 `safe`；`openFolder` 改成 `read`      | 目录树风险表                                                                                                                                                                            |
| 快速打开 `moveHot` 改回 `safe`                                               | 快速打开风险表                                                                                                                                                                          |
| 选择器 `enter`、`setView`、`reveal` 改回 `safe`；`open` 改成 `read`          | 选择器风险表                                                                                                                                                                            |
| `commandRisksOf` 读成 `visibility`                                           | testkit 两条里的「读出……」、`settings` 风险表 6 条                                                                                                                                      |
| `commandRisksOf` 漏掉第一条命令                                              | testkit「读出……」（类型守卫当场抛错，表也对不上）                                                                                                                                       |
| `commandRisksOf` 的结果类型不带命令名（`Readonly<Record<string, Risk>>`）    | 类型检查报 `command-risks.test.ts` 的 `Unused '@ts-expect-error'`                                                                                                                       |
| 只读只拦 `safe` 和 `destructive`，`privileged` 漏过去（审核员的 M7）         | 「只读时 privileged 的命令抛 ReadOnlyError、不执行」                                                                                                                                    |
| 只读只拦 `safe`                                                              | 「只读时 destructive……」「只读时 privileged……」两条                                                                                                                                     |
| `focusTab` 不还原别的卡的放大（`focusTab` 只调 `activateTab`）               | 只读切页签那条                                                                                                                                                                          |
| 选择器的 `command` 帮手不管传进来的风险、一律 `safe`                         | 选择器风险表                                                                                                                                                                            |

**跑过的检查**：每个实现提交都单独过了 `pnpm typecheck` 和对应目录的单测（`packages/client-core`、`packages/workbench`、`plugins/files`、`plugins/file-picker`）；`pnpm check:engine-name` 过。`pnpm check:quick` 在 c802bce 上：格式、lint、类型、依赖边界、没人用的代码、重复代码、本机路径、引擎名、颜色字号、插件合规、密钥、分支约定都过；单测 3970 条里挂了 3 条，都是 `Frame was detached`，挂在点击那一步，跟这次改动无关（`packages/ui/src/popup-menu.test.tsx`「点一项就是选它……」、`packages/ui/src/settings-parts.test.tsx`「开关是 switch……」、`packages/workbench/src/chat/raw-chat-item.test.tsx`「没有渲染器认这一类时……」，0121 在根治的那一类），当时负载在 6～12 之间；三个文件单独连跑三遍都过（32 条）。端到端（Chromium，`pnpm test:e2e tests/e2e/storage tests/e2e/platform-clipboard.spec.ts tests/e2e/canvas-shell/rail.spec.ts --project=chromium`）42 条全过，含「第二个标签页打开后是只读的……能看、能滚动、能切画布，改不了卡片内容，什么都不写」「第二个点『在这里编辑』接管……」「只读窗口允许拷贝计数，仍禁止加一」。写完验收记录后（d2b727a）又跑一遍 `pnpm check:quick`：静态检查全过，单测 3970 条挂 1 条，还是 `raw-chat-item.test.tsx` 那条，这回报的是 `Cannot find "vitest-iframe" on the page`，跟 0121 记下的「编排页摘掉上一个文件的 iframe，错误记到下一个文件头上」同一类；单独连跑三遍都过。没跑 WebKit 端到端、Mac 客户端、整套 `check:merge`，留给门槛。

**审核后的改动**（审核员审 dcea9e5，结论「需改后复审」，没有阻塞项）：加 testkit 的 `commandRisksOf`、三个插件改用它（6ee3700）；改正选择器风险理由（287c677）；补逐级拦（f2c30e5）和 `focusTab` 还原放大（a929dde）的用例；写明 `loadCanvases` 标 `read` 的前提（573f7f8）；收窄 `docs/plugins.md` 和 `Risk` 注释的说法（7917ddb）；改这份文档里 `focusTab`、关卡、选择器理由几处不准的。每个提交都单独过了 `pnpm typecheck` 和对应的单测（`packages/testkit`、`packages/client-core`、`plugins/files`、`plugins/file-picker`、`plugins/settings`），新加的变异见上表。最终 HEAD 上 `pnpm check:quick` 的结果写在交付回报里。

### 合 alpha 后

分支写完后 `alpha` 又合进了 0119（对话树、对话卡拆成两个插件）、0121（偶发用例两批）、0123（对话树标准化）、0124（对话卡标准化），在分支上 `git merge origin/alpha`（合到 931a73a）。

**冲突怎么解的**：只有 `docs/architecture.md` 的包表冲突：`alpha` 在 `sdk` 一行加了 `AGENT_SCENE`（0119）、整张表重排了列宽，这一份在 `testkit` 一行加了 `commandRisksOf`。取 `alpha` 的表，再把 `testkit` 一行的 `commandRisksOf` 补回去，跟 `alpha` 比只差这一处。`docs/plugins.md`（`alpha` 没动「命令的风险」那几段）、`packages/testkit/src/index.ts`（`alpha` 加了 `createRecordingFilePicker`、`emptyConversationOf`）自动合并，对着两边看过，两边的改动都在。`alpha` 在 `plugins/files` 动的是拷贝失败码改用 `sdk` 的 `clipboardFailureOf`、看文件的 `reveal` 改用 `revealCommandOf`（风险照旧 `read`、`internal`），跟这一份的风险表一致，表没改。

**风险表帮手换用的范围**：0123、0124 在 `plugins/agent-tree/src/client/models/command-risks.test.ts`、`plugins/chat/src/client/models/command-risks.test.ts` 各写了一份本地 `risksOf`，换成 testkit 的 `commandRisksOf(模型定义)`、删掉本地那份，两张表的风险值一条没改（1eac8a0）；临时把对话树的 `select`、对话卡的 `copyText` 改成 `safe`，两张表都红，改回来。全仓 `git grep -n "risksOf"` 只剩 `packages/client-core/src/models/command-risks.test.ts` 一处（导入不了 testkit，注释写明了），按 `Object.entries(…commands)` 读风险的也只有它和 testkit 的 `commandRisksOf`。别处按单条命令断言风险的（`files` 的 `copyPaths`、`file-picker` 的 `copyPath`、`apps/web` 测试钩子、`protocol` 的方法风险）不是读风险的帮手，不动。`docs/plugins.md` 写的就是「用 testkit 的 `commandRisksOf`」，跟现状一致。

**跟 0123、0124 的口径核对**：这一份没动 `agent-tree`、`chat`。两份文档的判断问句、两条边界都照这一份；它们标 `read` 的（展开收起、选中、搜索、选择模式、在访达中显示、关提示、流程里的取消、重连、拷贝）都在这一份的「怎么看」里，开卡、改对话、改项目和置顶标 `safe` 跟目录树的 `openRow` 是同一类；改名两步（`startRename` 和落定那一步）同为 `safe`，符合「同级」，所以把上面边界里的「（`privileged`）」写成了目录树的例子，不是规定。0124 留给设计定的 `cancelQueued`、`reload` 两条不在这一份范围。`ctx.open.focus` 只读被拒那条已知问题仍然准确：`open-router.ts` 的 `focus` 在派发 `focusTab` 之前先拒只读，`sdk` 的 `open.ts` 注释还是「只读的页面不切」，0119–0124 都没改；`focusTab` 唯一的调用方还是它。

**对账**（合并后 `vitest run <目录>`）：`packages/client-core` 693 条、`plugins/files` 119 条、`plugins/file-picker` 295 条，跟合并前一样（`alpha` 在这三处只改了 `shortcut-catalog.test.ts` 的写法，没加减用例）；`packages/workbench` 383、`plugins/settings` 198、`packages/testkit` 90 条；`plugins/agent-tree` 113 条、`plugins/chat/src/client` 231 条，跟 0123、0124 验收记录里的数一样（换帮手不改条数）。都过。

**跑过的检查**：合并提交、换帮手的提交各单独过了 `pnpm typecheck` 和对应的单测。端到端（Chromium）：这一份自己的 `tests/e2e/storage`、`platform-clipboard.spec.ts`、`canvas-shell/rail.spec.ts` 42 条全过；因为切页签等命令改标了 `read`，对话树 `tests/e2e/conversation-tree`（34 条）、对话卡 `plugins/chat/e2e`（11 条）也跑了，45 条全过。`pnpm check:quick` 在 5922a0d 上：12 项静态检查全过；单测 4034 条挂 1 条，是已转缺陷单的偶发 `apps/host/src/config-service.test.ts`「停用 reset 订阅且文件保留……」（真实进程，30 秒超时），这个文件单独连跑三遍都过（8 条）。最终 HEAD 上 `pnpm check:quick` 的结果写在交付回报里。没跑 WebKit 端到端、Mac 客户端、整套 `check:merge`，留给门槛。
