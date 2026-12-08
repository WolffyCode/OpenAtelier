# 0122 只动「怎么看」的命令一律标 `read`，只读窗口只按风险拦

> **状态：** 进行中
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
- 一个要分几步才做完的操作（新建、改名），进入这个流程的那一步跟落定的那一步同级（`privileged`），流程里只动输入框的那几步（改框里的字、取消）是 `read`：只读窗口里进不了这个流程，中间那几步也就碰不到。

## 用户场景

1. 一张画布在另一个窗口里编辑着，这个窗口是只读的。用户在这里点一张卡上的另一个页签，切过去了，看得到它的内容；切画布、滚动、临时放大照旧能用。移动、关卡、新开页签这些照旧被拒。
2. 同样在只读窗口里，用户在目录树里点一行选中它、按方向键走、展开收起文件夹、⌘F 搜完退出搜索，都照常；打开文件（会开页签）、换文件夹、新建改名删除照旧被拒。
3. 用户在只读窗口里切了页签、展开了几个文件夹，然后点「在这里编辑」接管：图标栏停在这个窗口正看着的画布；画布上每张卡的当前页签、滚动位置、放大、目录树展开了哪些，按存储重新读出来（跟接管前的 `scrollTo`、`maximizeCard` 一样：只读窗口里改的不存，接管时以存储为准）。

## 每条命令的归类

「改」是这一份改的；「原来」是改之前就是这个值。

### 画布 `openatelier.core/canvas`（`packages/client-core/src/models/canvas-model.ts`）

| 命令                                                          | 风险           | 理由                                                                     |
| ------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------ |
| `scrollTo`                                                    | `read`（改）   | 滚到哪一列，「怎么看」；存进画布也不吃亏                                 |
| `maximizeCard`                                                | `read`（改）   | 临时放大，不存（`maximizedCardId` 不在布局里）                           |
| `activateTab`                                                 | `read`（改）   | 切页签，「怎么看」；当前页签存进画布也不吃亏                             |
| `focusTab`                                                    | `read`（改）   | 切页签并还原别的卡的放大，同上                                           |
| `createCard`、`addTab`、`fillBlankTab`、`openFromTab`         | `safe`（原来） | 新开卡、页签，或把空白页签换成内容：只读窗口里做了不存，用户会以为卡丢了 |
| `moveCard`、`dropCard`、`resizeCard`、`mergeCards`、`moveTab` | `safe`（原来） | 改布局                                                                   |
| `setCardStatus`、`floatCard`                                  | `safe`（原来） | 普通、固定、悬浮和悬浮的位置是布局，存下来的                             |
| `closeCard`、`closeTab`、`closeOtherTabs`                     | `safe`（原来） | 关卡、关页签；有没有未保存的内容由外壳先问，命令本身不丢数据             |
| `setJumpRules`                                                | `safe`（原来） | 改跳转规则                                                               |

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

| 命令                                                                                    | 风险                  | 理由                                                                                              |
| --------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------- |
| `enter`、`goUp`、`goToPlace`、`reload`、`goBack`、`goForward`、`goToPath`、`switchHost` | `read`（改）          | 换看的目录、电脑（停在哪个目录记进插件状态，下次从这里开始，也是「怎么看」）                      |
| `click`、`moveFocus`、`clearSelection`、`typeAhead`                                     | `read`（改）          | 选中、移动焦点                                                                                    |
| `expand`、`collapse`、`setExpanded`、`enterColumn`、`leaveColumn`                       | `read`（改）          | 展开收起、分栏里走                                                                                |
| `setFilter`、`setQuery`、`showTag`、`leaveTag`                                          | `read`（改）          | 筛选、过滤、按标签看                                                                              |
| `suggest`、`lookUpPath`、`completePath`、`showIcons`                                    | `read`（改）          | 查询；`completePath` 只把补好的字写进搜索框                                                       |
| `setView`、`setOrder`、`setShowHidden`、`setSize`                                       | `read`（改）          | 看法、排序、显不显示隐藏文件、弹框大小：「怎么看」，顺手记进插件状态（见「已定的默认」1）         |
| `copyItems`                                                                             | `read`（改）          | 只记下要拷、要剪的东西，真正改文件的是 `paste`                                                    |
| `reveal`                                                                                | `read`（改）          | 只是在文件管理器里显示                                                                            |
| `cancel`                                                                                | `read`（改）          | 取消、关掉选择器，什么都不交出去                                                                  |
| `copyPath`                                                                              | `read`（原来）        | 拷到系统剪贴板                                                                                    |
| `open`、`confirm`                                                                       | `safe`（原来）        | 交出选中的路径，调用方拿去改东西（目录树换文件夹、存文件）；是这次选择的落定（见「已定的默认」2） |
| `createItem`、`rename`、`paste`、`duplicate`                                            | `privileged`（原来）  | 新建、改名、拷、挪文件                                                                            |
| `resolveConflict`、`trash`                                                              | `destructive`（原来） | 替换同名项、移到废纸篓                                                                            |

选择器原来用一个 `command(describe, input)` 帮手把大多数命令一律标成 `safe`；改成每条命令在声明处写明风险。

## 行为变化

这一份唯一允许的行为变化是只读窗口里多一些命令能用。逐条列出（都是只读窗口里；能编辑的窗口里没有任何变化）：

1. 画布：点页签切过去（`activateTab`）、经 `focusTab` 切页签并还原别的卡的放大，从被拒变成能用。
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

- [ ] A1：画布模型、图标栏模型的每条命令的风险按上表；`packages/client-core/src/models/command-risks.test.ts` 每个模型一张表整表比对，新加的命令没归类就红。
- [ ] A2：`createModelInstance` 没有 `readOnlyAllowed` 选项，`workbench-runtime.ts` 没有放行名单；只读时 `risk` 不是 `read` 的命令一律抛 `ReadOnlyError`，是 `read` 的照常执行，这一条只由模型实例按风险判断。全仓 `git grep` 不到 `readOnlyAllowed`、`WHEN_READ_ONLY`（旧需求文档除外）。
- [ ] A3：只读窗口里：切页签（`activateTab`、`focusTab`）、滚动、放大、切画布能用，什么都不写进存储；移动、关卡、新开页签、改名、删画布照旧被拒，抛的是 `ReadOnlyError`、消息里说「只读」和命令名。
- [ ] A4：只读窗口里切了页签再接管：转成可编辑，图标栏停在正看着的画布上，每张卡的当前页签按存储重读；接管后再切页签会写进存储。
- [ ] A5：目录树、快速打开、文件选择器每个模型的每条命令的风险按上表，各有一张风险表测试整表比对；只读窗口里目录树的「怎么看」命令能用，打开文件、换文件夹照旧被拒。
- [ ] A6：`protocol` 的 `Risk` 注释、`docs/plugins.md` 照口径写明「只动『怎么看』的也标 `read`，只读窗口按它拦」，跟现有说法不矛盾。
- [ ] A7（功能对等）：除了「行为变化」列的这几条，用户可见的行为不变：公共层、工作台、目录树、文件选择器原有的单测一条不少、一条不弱地照过（只改了断言「只读时切不了」的那几条的预期，逐条记在验收记录里），`pnpm check:quick` 通过。

## 设计

动的公开接口只有 `client-core` 的 `ModelInstanceOptions`：去掉 `readOnlyAllowed`。`ModelInstanceOptions` 经 `index.ts` 导出，但仓库里传 `readOnlyAllowed` 的只有 `workbench-runtime.ts` 两处，插件、testkit 都没用；少的是一个可选字段，没传它的调用方不受影响。

考虑过但没选的做法：留着 `readOnlyAllowed`、把切页签加进名单。那是两套机制，风险标 `safe` 的命令在只读窗口里却能用，对 agent 和远程设备（按风险放行）说的跟对只读窗口说的不一样。

## 没做的和已知问题

- **`ctx.open.focus` 在只读窗口里还是被拒**：打开路由（`packages/client-core/src/runtime/open-router.ts` 的 `focus`）在派发 `focusTab` 之前自己先看只读，回 `{ status: 'rejected', reason: 'read-only' }`（需求 0034，`sdk` 的 `FocusResult` 里有这个原因，`open.ts` 的注释写着「只读的页面不切」）。按这一份的口径它也只动「怎么看」，该放开；但那要改 `sdk` 的公开类型和注释，走协议变更，不在这一份。现在只读窗口里点页签能切，插件经 `ctx.open.focus` 切不过去，两条路不一致。请协调方定要不要另开一份。
- **设置里的卡不看只读**（0117 留下的）：设置里的模型建实例时不传只读，在只读窗口里所有命令都能执行。只读窗口说的是「这个窗口拿不到画布存储的写锁」，设置改的是 host 上的配置，跟画布的写锁无关，所以这一份不拦；设置的风险由它自己的风险表守着。
- **弹层不看只读**：快速打开、文件选择器这类弹层建实例时也不传只读（弹层不写画布），这一份改它们的风险对只读窗口没有影响。
- **只读窗口里目录树按 Enter、双击文件夹行展开不了**：它们走 `openRow`、`openFocused`，文件会开页签所以是 `safe`；文件夹行的展开收起和打开文件是同一条命令。点行前面的箭头（`setExpanded`）、→ ← 能展开收起。要拆成两条命令另开。
- 视图里 `void model.dispatch(...)` 被只读拒掉的命令照旧是没人接的 Promise 失败（原有的），这一份只让「怎么看」的命令不再被拒。

## 验收记录

（做完时补）
