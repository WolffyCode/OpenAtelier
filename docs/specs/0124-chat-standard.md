# 0124 对话卡按插件标准做一遍，并验证对话内容显示插件

> **状态：** 进行中
> **分支：** `refactor/chat-standard`

## 背景

插件机制做完以后，现有插件逐个按标准做一遍（0115 目录树、0116 文件选择器、0117 设置）。0119 把原来的对话插件拆成对话树（`plugins/agent-tree`）和对话卡（`plugins/chat`），这一份做对话卡，同时按设计第 9.1 节核一遍对话内容显示插件（`plugins/chat-renderers`，原先排的 0120 并进来）。对话树归 0123，不在这一份里。

设计第 9.1 节给对话卡点了几处不合规，`pnpm check:plugins` 的基线里也记着它两项：

- 每轮底下的「复制」和渲染器经回调交来的拷贝，都在视图里直接写 `navigator.clipboard`（`views/chat-view.tsx:274`，基线 `clipboard|…chat-view.tsx`）。
- `reveal` 的入参是 `z.object({ target: z.unknown(), hints: z.unknown() })`（`models/chat.ts:110`），等于没写。
- 「正在分叉」是命令进行中的状态，放在视图里（`views/turn-fork.tsx:26`）。
- 入口的 `inject` 没写模型用到的 `filePicker`（`models/chat-attachments.ts`）、`open`（`models/chat-fork.ts`），基线 `inject-missing|plugins/chat/src/client/index.ts` 记着 2 处。
- 命令风险是按旧口径标的：只动「怎么看」的命令（露出、展开收起、焦点、搜索）标着 `safe`，只读窗口里会被拒。技术方案第 9.4 节已改成这类命令都标 `read`（0122 改了公共层和已合的插件）。

**总原则：** 这是标准化，不是改功能。用户看到的、能操作的跟现在一样；看得见的变化只有下面「看得见的变化」一节列的几条，每条都有测试。

## 范围

- 只改 `plugins/chat`：拷贝改成模型命令、`reveal` 写严格 schema、「正在分叉」进模型、`inject` 写全、每条命令按新口径重新归类风险，加风险表测试。
- 公共层只动两个小帮手（都在 `sdk`，各一个函数）：
  - `clipboardFailureOf`（`packages/sdk/src/clipboard.ts`）：剪贴板写失败的 `RemoteError` 认成三种失败码。原来目录树、示例计数卡各写一份，对话卡是第三份，按全局原则第 9 条提到 `sdk`（主对话 2026-12-08 同意，提交 `c138455`，0123 也要用）。
  - `revealCommandOf`（下面「设计」一节）：P87 形状的 `reveal` 声明，目录树（0115）、设置（0117）、对话卡是第三份。
- 目录树、设置两个已合的插件只改成用这两个帮手，行为和测试不变。
- 不改 `plugins/agent-tree`（0123）、引擎、`plugins/chat-renderers`（只验证，见「对话内容显示插件的验证」）。
- 不做：`userGestureOnly`（`sdk` 还没有这个字段）、对话卡自己的设置（内容以后再梳理）、任何新功能和界面改动。

## 用户场景

1. 用户在对话卡里点一轮底下的「复制」、自己消息上的「复制」、错误卡上的「拷贝错误」、文件标签：文字进了系统剪贴板，跟现在一样；浏览器不让写时，输入框上方说清是剪贴板的原因（没有剪贴板 / 浏览器拒绝 / 其他错误），下一次操作时清掉。
2. 用户点「分叉」：按钮在分叉进行中灰着、图标转着，完了恢复，跟现在一样。
3. 在另一个窗口正编辑着这张画布、这个窗口只读时，用户还能展开收起条目、工具调用组、改过的文件和子 agent 的过程，还能收走干完的子 agent；发消息、批准、撤回、分叉这些照旧做不了。
4. 插件作者拿对话卡当标准插件的例子看：视图不碰平台、命令都有严格的 schema、入口 `inject` 写全、`pnpm check:plugins` 没有它的存量。

## 现状审计

对照 `docs/plugins.md`、设计第 3、4.5、9.1、9.3 节、技术方案第 9.3、9.4、15 节，核的是 0119 分支 `a494e43`。

### 插件封装

| 项目                                                            | 结论       | 位置和证据                                                                                                                                                                                                                                                          | 怎么改                                                                                  |
| --------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 清单                                                            | 合规       | `plugins/chat/plugin.json`：`formatVersion`、id `openatelier.chat`、`0.0.0`、名字说明、图标、`engines.api`、组件 `openatelier.chat/chat`；`pnpm check:plugins` 不报                                                                                                 | —                                                                                       |
| `package.json`                                                  | 合规       | 不写 `version`；依赖 `sdk`、`ui`、`react`、`@tanstack/react-virtual`，测试另加 `testkit`                                                                                                                                                                            | —                                                                                       |
| 目录、README                                                    | 合规       | `src/client/{models,views,controls}`、`i18n/`、`e2e/`、`README.md`（职责和需求文档入口）                                                                                                                                                                            | README 的需求文档列表加上 0124                                                          |
| 入口只导出 `inject`、`apply`，不导出 `name`，`apply` 只收 `ctx` | 合规       | `src/client/index.ts:6`、`:17`                                                                                                                                                                                                                                      | —                                                                                       |
| `inject` 写全                                                   | **不合规** | 模型用了 `ctx.filePicker`（`models/chat-attachments.ts:102`、`models/chat.ts:320`）、`ctx.open`（`models/chat-fork.ts:61`），`inject` 没写；基线 2 处。这一份的拷贝命令还要用 `clipboard`                                                                           | `inject` 加 `filePicker`、`open`、`clipboard`；基线去掉对话卡的两项（对话树的两项不动） |
| 不读全局、不碰平台                                              | **不合规** | `views/chat-view.tsx:274` 直接写 `navigator.clipboard`。别的 `window.*`（`views/chat-popover.tsx:28` 量窗口大小放弹层、`views/use-slide.ts:23` 看「减少动态效果」）是视图量布局，不是平台能力，规范不管                                                             | 拷贝改成模型命令（下面「模型驱动」）                                                    |
| 不存浏览器存储；要长期留的走状态                                | 合规       | 没有 `localStorage` 这类；选目录、挑附件时文件选择器的「停在哪」按 `rememberKey`（`openatelier.chat/pick-place`、`/pick-attachment`）由文件选择器存进它自己的 `ctx.state`（`plugins/file-picker/src/client/models/picker-memory.ts:51`、`:52`，0116），对话卡只给键 | —                                                                                       |
| 插件状态在 `apply` 里、不放模块顶层                             | 合规       | 模块顶层只有常量（`models/chat-timeline.ts:83` 的只读集合）；查文件的缓存、读图片的去重都在模型实例里（`models/composer-lookups.ts:124`、`models/chat-attachments.ts:99`）                                                                                          | —                                                                                       |
| 只依赖 `sdk`、`ui`，不认别的插件                                | 合规       | 打开对话用 `sdk` 的 `AGENT_SCENE`（0119），附件经 `ctx.filePicker`，渲染器经 `ctx.chatRenderers`；依赖边界检查不报                                                                                                                                                  | —                                                                                       |
| 对话卡自己的设置                                                | 不做       | 主人说内容以后再梳理                                                                                                                                                                                                                                                | —                                                                                       |

### 模型驱动

| 项目                           | 结论             | 位置和证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 怎么改                                               |
| ------------------------------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 模型用 `defineModel`、不碰 DOM | 合规             | `models/chat.ts:596`；`models/` 走核心类型检查面（`models/tsconfig.json`），lint 和类型检查不报                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | —                                                    |
| 用户的操作都是模型命令         | **不合规**       | 拷贝不经模型（上面）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 加 `copyText` 命令                                   |
| 命令有严格的 schema            | **不合规**       | `reveal` 的入参是 `z.unknown()`（`models/chat.ts:110`）；别的命令都写了                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 用 `sdk` 的 `revealCommandOf(对话卡的 params, 说明)` |
| 命令有说明、可见性、风险       | 合规，风险要重归 | 每条都写了；风险按旧口径，只动「怎么看」的标着 `safe`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 按下面的归类表改，加风险表测试                       |
| 视图不持有业务状态             | **不合规（小）** | 「正在分叉」在视图（`views/turn-fork.tsx:26`）。其余 `useState` 逐个看过，都是视图自己的瞬时状态：弹层开没开（`views/turn-stats.tsx:17`、`views/attach-button.tsx:18`、`views/rewind-menu.tsx:30`、`views/context-ring.tsx:20`、`views/subagent-card.tsx:75`、`views/sent-images.tsx:18`、`views/composer-tracks.tsx:104`、`controls/mode-picker.tsx:47`、`controls/use-model-picker.ts:16`）、悬停和拖着（`views/chat-outline.tsx:16`、`views/file-drop.tsx:33`、`views/fine-scrollbar.tsx:29`～`:66`）、滚动（`views/chat-timeline.tsx:102`、`:148`）、计时（`views/chat-banner.tsx:14`、`views/duration.ts:10`、`views/suggest-menu.tsx:89`）、「已复制」提示（`views/chat-timeline-rows.tsx:188`）、弹层里的搜索框和停在哪一栏（`views/chat-place.tsx:123`、`:164`、`views/picker-columns.tsx:265`）、`@`、`/` 菜单的光标和选中（`views/use-suggest.ts:151`～`:153`）、改名框里的字（`views/chat-rename.tsx:20`）、命令失败的原因（`views/chat-view.tsx:92`，下一次操作时清掉） | 「正在分叉」进模型                                   |
| 输入框的字                     | 合规，不改       | 视图里有一份（`views/chat-composer.tsx:148`），每次改都交回共享草稿（`:160`～`:164`），草稿那边变了才跟过来（`:150`～`:158`）。这是技术方案第 9.3 节的第三类（视图自己的瞬时状态）加上共享草稿，设计第 9.1 节判合规                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | —                                                    |
| 视图不直接调后台               | 合规             | 视图只 `model.dispatch`；数据经模型的 `ctx.agents`、`ctx.workspaces`、`ctx.fs`、`ctx.conversations`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | —                                                    |
| `userGestureOnly`              | 不做             | 批准、拒绝、回答按技术方案第 9.4 节要标，但 `sdk` 的命令声明还没有这个字段                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | —                                                    |

## 设计：`sdk` 的 `revealCommandOf`（动 `sdk` 的公开接口）

能接打开请求的模型都要有标准命令 `reveal`，入参是外壳交来的 `{ target, hints }`：`target` 是外壳按这张卡的 params schema 规范化过的参数（`packages/client-core/src/runtime/open-router.ts` 里 `acceptor.model.params.parse(request.target)`；设置里是 `settings-page.ts` 的 `normalizedTarget`），`hints` 是发起方的建议。P87 定了写法：外层和 `target` 严格、`target` 跟卡的 params 是同一份 schema，`hints` 收任何 JSON 值、只认实际用到的形状。目录树（`plugins/files/src/client/models/text-file.ts`）、设置（`plugins/settings/src/client/models/revealed-row.ts` 的 `revealCommandOf`）各写了一份，对话卡是第三份，提到 `sdk`：

```ts
// packages/sdk/src/open.ts，跟 REVEAL_COMMAND 放在一起，随 index 导出
export function revealCommandOf<Shape extends z.core.$ZodShape>(
  params: z.ZodObject<Shape>,
  describe: string,
) {
  return {
    input: z.object({ target: params.strict(), hints: jsonValueSchema }).strict(),
    output: z.void(),
    describe,
    visibility: 'internal',
    risk: 'read',
  } as const;
}
```

- 就是设置 0117 那一份原样搬过去（泛型保留 `target` 的具体类型，写错的 `target` 编译不过）；设置删掉自己那份，四个模型改从 `sdk` 拿。
- 目录树看文件的 `reveal` 改用它：原来输出是 `z.object({})`、实现回 `{}`，改成 `z.void()`、实现不回东西。外壳调 `reveal` 不看输出（`packages/client-core/src/routing/shown-thing.ts` 的 `revealIn`），没人受影响。风险、可见性原来就是 `read`、`internal`。
- 对话卡的 `reveal` 用它，`target` 是对话卡的 params `{ hostId, agentId }`，提示一项都不认。
- `risk: 'read'`、`visibility: 'internal'` 写死在帮手里：`reveal` 只是露出这张卡（技术方案第 9.4 节「露出或跳到某一行」），只有外壳调。哪张卡要别的风险就不该用这个帮手。
- 单测放 `packages/sdk/src/open.test.ts`：严格的外层和 `target`、`hints` 收任何 JSON、`target` 的静态类型、风险和可见性。`docs/plugins.md` 讲 `accepts` 的地方加一句「`reveal` 用 `revealCommandOf(params, 说明)` 声明」。

规模是一个函数，两个已合插件的改动是换引用，测试不改。

## 拷贝命令

- 模型加 `copyText`：入参 `{ text: string }`，输出 `{ failure: 'UNAVAILABLE' | 'PERMISSION_DENIED' | 'INTERNAL' | null }`，`internal`，风险 `read`。实现第一个 `await` 就是 `ctx.clipboard.writeText(text)`；写失败的 `RemoteError` 用 `clipboardFailureOf` 认成失败码交回，别的错照常抛。
- 视图里每轮底下的「复制」、渲染器的 `actions.copy`（自己的消息、错误卡、文件标签、子 agent 卡里的条目）都只派发这一条；交回失败码时，输入框上方按码写字典里的那句，跟别的命令失败用同一个位置、同样在下一次操作时清掉。
- 失败结果放在命令的输出里、不进模型状态：原来失败的原因就是视图的「命令失败的原因」（下一次操作时清掉），放进模型状态反而要另定什么时候清，行为就变了。文件选择器 0116 的拷贝也是回结果（`status: 'copied' | 'failed'`）。
- 「已复制」那个勾还是视图自己的瞬时状态，点了就出、跟原来一样不等结果。

## 「正在分叉」进模型

- 状态加 `forkingBoundaries: readonly (Cursor | null)[]`：正在分叉的那几处的边界（还在跑的那一轮是 `null`，分到此刻）。`fork` 命令开始时加进去，结束（成功或失败）时去掉；不进页签的持久化。
- 分叉按钮看「这一处在不在里面」决定灰不灰、图标转不转（`chat-fork.ts` 的纯函数 `isForkingAt`），点了只派发 `fork`。原来视图里专为分叉留的「等命令跑完」那一份（`RunAndWait`）跟着删掉。
- 跟原来唯一的差别：同一张卡里连着点两处分叉，第二处原来点下去就转，现在要等第一处分完、轮到它执行时才转（命令本来就一条接一条执行，第二次分叉原来也是等第一次完了才真正开始）。分叉一般不到一秒，这个差别只在一秒内连点两处时看得到；写进下面「看得见的变化」。

## 每条命令的风险

判断问句：**「只读窗口里做了、没存下来，用户会不会以为丢了东西」**，会就不是 `read`。另两条边界照 0122：命令风险说的是这条命令本身对应用里的东西（卡片和页签、文件、配置、对话）有什么影响，不是它用到的服务；分几步的操作，进流程那一步跟落定那一步同级，流程里只动输入框的那几步是 `read`。

「改」是这一份改的，「新」是这一份加的，「原来」是之前就是这个值。

| 命令                                                              | 风险                  | 理由                                                                                                                                   |
| ----------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `reveal`                                                          | `read`（改）          | 打开到这个对话：只决定要不要把焦点放进输入框                                                                                           |
| `settleInputFocus`                                                | `read`（改）          | 焦点放进去了，记一下不再抢                                                                                                             |
| `setExpanded`                                                     | `read`（改）          | 展开收起条目、工具调用组、改过的文件；展开了哪些存进页签也不吃亏                                                                       |
| `watchSubagent`                                                   | `read`（改）          | 展开收起一个子 agent 的过程，只是订、放它的数据                                                                                        |
| `dismissSubagents`                                                | `read`（改）          | 从输入框上沿的列表里收走干完的子 agent，时间线里照旧画；只记在这张卡上，「怎么看」                                                     |
| `cancelRename`                                                    | `read`（改）          | 收起改名框、不改：流程里取消那一步；进改名框的 `startRename` 不是 `read`，只读窗口里到不了这里                                         |
| `searchFiles`                                                     | `read`（改）          | 只在对话的目录里按名字找文件，结果写进这张卡给 `@` 菜单用；后台的 `workspaces.searchFiles` 也是 `read`                                 |
| `loadCommands`                                                    | `read`（改）          | 列这个对话能用的命令和 skill 给 `/` 菜单用；后台的 `listCommands`、`listDraftCommands` 都是 `read`（草稿要临时起一次 CLI，也只是列出） |
| `copyText`                                                        | `read`（新）          | 只写系统剪贴板，不改应用里的东西；只读窗口里也能拷（原来视图直接写，只读窗口里本来就能拷）                                             |
| `loadOlder`、`readImage`、`refreshProviders`、`retryConnection`   | `read`（原来）        | 往上翻、读图片画缩略图、重取 CLI 列表、马上重连                                                                                        |
| `setDraftText`、`setDraftWorkspace`、`pickDraftWorkspace`         | `safe`（原来）        | 改共享的草稿（字、放进哪个目录；选目录还会在 host 上打开它）：只读窗口里打的字没存下来，用户会以为丢了                                 |
| `cancelSwitch`                                                    | `safe`（原来）        | 去掉暂存的换 CLI，改的是这个对话下一条要带的东西                                                                                       |
| `attachFiles`、`attachData`、`dropAttachment`、`dropForkHistory`  | `safe`（原来）        | 往草稿上加、去附件和带着的那段历史                                                                                                     |
| `stop`、`archive`、`unarchive`、`reload`                          | `safe`（原来）        | 停这一轮、归档、恢复、重新载入：改对话                                                                                                 |
| `startRename`、`rename`                                           | `safe`（原来）        | 改标题；进改名框跟落定同级                                                                                                             |
| `editQueued`、`cancelQueued`                                      | `safe`（原来）        | 撤回排队的消息                                                                                                                         |
| `fork`                                                            | `safe`（原来）        | 建一个带着历史的新对话、开页签                                                                                                         |
| `rewind`、`stopBackgroundWork`                                    | `destructive`（原来） | 撤回到一条之前、停后台任务，可能丢东西                                                                                                 |
| `send`、`setChoice`、`approve`、`deny`、`answer`、`promoteQueued` | `privileged`（原来）  | 给 agent 发消息、换模型和模式（切到免审批这类模式等于绕过审批）、批准拒绝回答请求、现在就发出排队的                                    |

发消息、批准、拒绝、回答、撤回、分叉、附件、换模型和模式、停止、重发这些会改对话或触发引擎的命令都不是 `read`。从 `safe` 改成 `read` 的一共 8 条：`reveal`、`settleInputFocus`、`setExpanded`、`watchSubagent`、`dismissSubagents`、`cancelRename`、`searchFiles`、`loadCommands`。

## 看得见的变化

1. **只读窗口里多了几样能做的**（0122 的口径允许的那一类）：
   - 展开收起条目、工具调用组、改过的文件（`setExpanded`），展开收起子 agent 的过程（`watchSubagent`），收走干完的子 agent（`dismissSubagents`）：原来点了被拒，输入框上方出「现在是只读的，命令 … 不执行」，现在照做。
   - `reveal`：原来只读窗口里外壳调它被拒、记一条错误日志；现在收下。只读窗口里输入框是禁的，不会抢焦点，界面上没有差别。
   - `settleInputFocus`、`cancelRename`、`searchFiles`、`loadCommands`：只读窗口里界面上碰不到（输入框禁着才不抢焦点、才没有 `@`、`/` 菜单；改名框只能经 `startRename` 打开，它还是 `safe`），只是归类按口径改对。
2. **拷贝失败的说法**：原来输入框上方写浏览器的原话（比如英文的 `Write permission denied.`），现在按失败码写中英文字典里的一句；页面上根本没有剪贴板时，原来点了什么都不说（`navigator.clipboard` 是 `undefined`，点击处理里直接抛错），现在说「没有剪贴板」。这是派活时要求的「失败提示按错误码」。
3. **连着点两处分叉**：第二处的按钮要等轮到它执行才转（上面「正在分叉」进模型一节）。
4. **启动条件**：`inject` 写全以后，文件选择器（`filePicker`）、剪贴板（`clipboard`）、打开服务（`open`）任一个没有，对话卡插件就不 `apply`（「等待服务」），对话卡打不开。原来文件选择器插件停用时对话卡照样能开、点「附件」才出错。这是 `inject` 只写必需服务的标准行为：附件、选目录、分叉、拷贝都是对话卡的基本功能。`open` 由外壳提供、`clipboard` 由页面入口提供，一直都在；实际受影响的只有「停用文件选择器插件」这一种情况。

除了这四条，用户看到的、能操作的都跟原来一样。

## 已定的默认

| 默认                                                     | 理由                                                                                                                                            |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `copyText` 是 `internal` 命令，入参是要拷的字            | 跟目录树的 `copyPaths`、示例计数卡的 `copyCount` 一样，写剪贴板要用户的点击；渲染器交来的字（消息、错误、文件位置）模型算不出来，只能由视图带上 |
| 拷贝失败回在命令输出里，视图写进「命令失败的原因」       | 见上面「拷贝命令」一节：保持原来「下一次操作时清掉」的行为                                                                                      |
| `reveal` 的输出统一成 `z.void()`                         | 外壳不看输出；设置原来就是 `z.void()`                                                                                                           |
| `forkingBoundaries` 按边界认是哪一处在分叉，不是一个布尔 | 原来每个分叉按钮各管各的：分着第一处时别的分叉按钮照样能点；一个布尔会把所有分叉按钮都灰掉                                                      |
| 失败码的三种说法放在对话卡自己的字典里                   | 跟目录树、示例计数卡一样，文案归各插件                                                                                                          |

## 验收标准

- [ ] A1：每轮底下的「复制」、渲染器的拷贝都派发对话卡模型的 `copyText`；模型在第一个 `await` 之前调 `ctx.clipboard.writeText`，写的就是交来的字。视图里没有 `navigator.clipboard`。
- [ ] A2：写剪贴板失败（`UNAVAILABLE`、`PERMISSION_DENIED`、`INTERNAL`）时输入框上方按码写字典里的那句，中英文键相同；下一次操作时清掉；不是 `RemoteError` 的错照常抛出。
- [ ] A3：端到端：真实页面里点「复制」，系统剪贴板里是这一轮的回复，写入在点击的同一个任务里、激活还在。
- [ ] A4：`reveal` 的入参用 `sdk` 的 `revealCommandOf(对话卡的 params, 说明)`：外层和 `target` 严格（多了、少了、写错了都拒），`hints` 收任何 JSON 值、一项都不认；新对话照旧把焦点放进输入框。在真实页面里从对话树打开对话、分叉打开新对话，外壳交来的 `reveal` 入参都被收下（没有一条错误日志）。
- [ ] A5：`sdk` 的 `revealCommandOf` 有单测（严格、宽收、静态类型、风险和可见性）；目录树、设置改用它，它们原有的 `reveal` 测试不改照过。
- [ ] A6：「正在分叉」在模型里：`fork` 进行中那一处在 `forkingBoundaries` 里，完了（成功、失败）去掉；分叉中那个按钮灰着、图标转着，别处的分叉按钮照样能点，完了恢复。
- [ ] A7：入口 `inject` 加上 `filePicker`、`open`、`clipboard`；`pnpm check:plugins` 对 `plugins/chat` 没有违规；基线只去掉对话卡的两项（剪贴板 1、`inject-missing` 2 的那一行），对话树的两项不动。
- [ ] A8：每条命令的风险照上面的归类表；风险表测试每个模型一张 `toEqual` 表，加了命令没归类就红。
- [ ] A9：功能对等：对话卡原有的单测、组件测试、端到端一条不少、一条不弱，对账写清；`chat-renderers` 的测试照过。
- [ ] A10：只读窗口里展开收起条目、子 agent 能用，发消息、批准这些照旧不行：靠 A8 的风险表守住每条命令的风险，只读窗口按风险拦的规则由公共层（`packages/client-core/src/models/model-instance.ts`，0122）的测试守着；只读页面上输入框和发送键禁着由原有组件测试守着。

## 对话内容显示插件的验证

（验完写在这里。）

## 没做的和已知问题

（做完写在这里。）

## 验收记录

（做完写在这里。）
