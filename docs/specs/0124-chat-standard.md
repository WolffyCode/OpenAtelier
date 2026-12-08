# 0124 对话卡按插件标准做一遍，并验证对话内容显示插件

> **状态：** 已完成
> **分支：** `refactor/chat-standard`

## 背景

插件机制做完以后，现有插件逐个按标准做一遍（0115 目录树、0116 文件选择器、0117 设置）。0119 把原来的对话插件拆成对话树（`plugins/agent-tree`）和对话卡（`plugins/chat`），这一份做对话卡，同时按设计第 9.1 节核一遍对话内容显示插件（`plugins/chat-renderers`，原先排的 0120 并进来）。对话树归 0123，不在这一份里。

设计第 9.1 节给对话卡点了几处不合规，`pnpm check:plugins` 的基线里也记着它两项：

- 每轮底下的「复制」和渲染器经回调交来的拷贝，都在视图里直接写 `navigator.clipboard`（`views/chat-view.tsx:274`，基线 `clipboard|…chat-view.tsx`）。
- `reveal` 的入参是 `z.object({ target: z.unknown(), hints: z.unknown() })`（`models/chat.ts:110`），等于没写。
- 「正在分叉」是命令进行中的状态，放在视图里（`views/turn-fork.tsx:26`）。
- 入口的 `inject` 没写模型用到的 `filePicker`（`models/chat-attachments.ts`）、`open`（`models/chat-fork.ts`），基线 `inject-missing|plugins/chat/src/client/index.ts` 记着 2 处。
- 命令风险是按旧口径标的：只动「怎么看」的命令（露出、展开收起、焦点、搜索）标着 `safe`，只读窗口里会被拒。技术方案第 9.4 节已改成这类命令都标 `read`（公共层和已合的插件由 0122 改）。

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

- [x] A1：每轮底下的「复制」、渲染器的拷贝都派发对话卡模型的 `copyText`；模型在第一个 `await` 之前调 `ctx.clipboard.writeText`，写的就是交来的字。视图里没有 `navigator.clipboard`。
- [x] A2：写剪贴板失败（`UNAVAILABLE`、`PERMISSION_DENIED`、`INTERNAL`）时输入框上方按码写字典里的那句，中英文键相同；下一次操作时清掉；不是 `RemoteError` 的错照常抛出。
- [x] A3：端到端：真实页面里点「复制」，真的写进系统剪贴板的就是这一轮的回复（Chromium、WebKit 都核对写入值，Chromium 另外读回剪贴板）。「写入在点击的同一个任务里」没有在端到端里核对，见「没做的和已知问题」。
- [x] A4：`reveal` 的入参用 `sdk` 的 `revealCommandOf(对话卡的 params, 说明)`：外层和 `target` 严格（多了、少了、写错了都拒），`hints` 收任何 JSON 值、一项都不认；新对话照旧把焦点放进输入框。在真实页面里从对话树打开对话、分叉打开新对话，外壳交来的 `reveal` 入参都被收下（没有一条错误日志）。
- [x] A5：`sdk` 的 `revealCommandOf` 有单测（严格、宽收、静态类型、风险和可见性）；目录树、设置改用它，它们原有的 `reveal` 测试不改照过。
- [x] A6：「正在分叉」在模型里：`fork` 进行中那一处在 `forkingBoundaries` 里，完了（成功、失败）去掉；分叉中那个按钮灰着、图标转着，别处的分叉按钮照样能点，完了恢复。
- [x] A7：入口 `inject` 加上 `filePicker`、`open`、`clipboard`；`pnpm check:plugins` 对 `plugins/chat` 没有违规；基线只去掉对话卡的两项（剪贴板 1、`inject-missing` 2 的那一行），对话树的两项不动。
- [x] A8：每条命令的风险照上面的归类表；风险表测试每个模型一张 `toEqual` 表，加了命令没归类就红。
- [x] A9：功能对等：对话卡原有的单测、组件测试、端到端一条不少、一条不弱，对账写清；`chat-renderers` 的测试照过。
- [x] A10：只读窗口里展开收起条目、子 agent 能用，发消息、批准这些照旧不行：靠 A8 的风险表守住每条命令的风险，只读窗口按风险拦的规则由公共层的测试守着（`packages/client-core/src/models/model-instance.test.ts`「只读时 risk 不是 read 的命令都被拒掉，read 的照常」）；只读页面上输入框和发送键禁着由原有组件测试守着。

## 对话内容显示插件的验证

对照设计第 9.1 节 `chat-renderers` 那一行（「合规：渲染器没有自己的模型，只画对话卡模型给的条目，操作经回调交给对话卡的命令；`models/` 里是纯函数；视图里的 `useState` 都是瞬时状态」「第 ③ 步无」），核的是 `a494e43`（合进 alpha `ecd63a4` 后这个目录没有变）。这一份不改它的代码。

| 项目                       | 结论             | 证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 清单                       | 合规             | `plugins/chat-renderers/plugin.json`：`formatVersion`、id `openatelier.chat-renderers`、`0.0.0`、名字说明、图标、`engines.api`。渲染器是运行时登记的贡献（`packages/sdk/src/plugin-manifest.ts:69` 的 `chatRenderers` 是 `declared: 'runtime'`），清单里不用写；`pnpm check:plugins` 不报                                                                                                                                                                                                                                                                                                                                     |
| 入口和 `inject`            | 合规             | `src/client/index.ts:5` `inject = ['chatRenderers']`，`:8` `apply(ctx)` 只收 `ctx`、只用 `ctx.chatRenderers`；不导出 `name`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 依赖                       | 合规             | `package.json` 只依赖 `sdk`、`ui`、`react`、`mermaid`，测试另加 `testkit`；依赖边界检查不报，不引用别的插件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `navigator.clipboard`      | 合规             | 产品源码里没有；拷贝都经 `actions.copy` 交给对话卡（`views/message-views.tsx:47`、`views/status-views.tsx:72`、`views/content-tags.tsx:46`），这一份起对话卡用模型命令 `copyText` 写剪贴板                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 全局、浏览器存储、平台信息 | 合规             | 产品源码里没有 `globalThis`、`localStorage` 这类、`navigator.platform`（`src/client/renderer-testing.tsx:51` 是测试帮手）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 写死的 id                  | 合规             | `src/client/renderers.ts:28` 的 `PLUGIN_ID` 只用来拼自己渲染器的 id（`<插件 id>/<名字>`，「每个位置都一样的规矩」要求的写法，跟模型类型 id 写字面量一样）；不认别的插件的 id                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 渲染器优先级按身份认       | 合规             | 登记表从加载器挂的身份取角色（`packages/client-core/src/registries/chat-renderer-registry.ts:37`），出厂的记进 `bundled`（`:44`、`:45`）；排序只问 `isBundled`（`packages/client-core/src/registries/chat-renderer-ranking.ts:53`、`:77`），不看 id 前缀                                                                                                                                                                                                                                                                                                                                                                      |
| 没有自己的模型、命令风险   | 合规（不适用）   | 没有 `defineModel`、没有命令；操作经回调交给对话卡（拷贝、展开收起、批准拒绝回答），风险由对话卡的命令定（上面的归类表）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `models/` 是纯函数         | 合规             | `src/client/models/` 走核心类型检查面（`models/tsconfig.json` 继承 `tsconfig.core.json`），11 个文件都是纯函数，各有单测                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 视图的 `useState`          | 合规             | 现在 19 处（设计核的时候 12 处，后来的需求加了），都是视图自己的瞬时状态：展开收起和看全文（`views/command-result.tsx:108`、`views/file-peek.tsx:61`、`:62`、`views/json-tree.tsx:49`、`:50`、`views/lightbox.tsx:61`、`:62`）、表格排序和切成图（`views/data-table.tsx:60`、`:98`）、图表宽度和悬停（`views/data-chart.tsx:54`、`:190`、`:237`）、mermaid 画好的图和看源码（`views/mermaid-view.tsx:27`、`:50`）、「已复制」（`views/content-tags.tsx:21`）、提问和计划卡交出去之前正在填的答案和意见（`views/question-request-view.tsx:90`、`:91`、`views/plan-request-view.tsx:42`、`:105`，交的时候经回调给对话卡的命令） |
| 基线                       | 合规             | `scripts/plugins-baseline.json` 里没有它的条目                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| README                     | **不合规（小）** | 没有 `plugins/chat-renderers/README.md`（`docs/plugins.md`「插件目录规范」要「职责和需求文档入口」）。只记录、没改：不在这一份的改动范围                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 第三方许可                 | 存疑，记下       | 依赖 `mermaid`（打包进页面）。`docs/plugins.md` 说「打包第三方资源时把许可写在 `THIRD_PARTY_NOTICES.md`」，目前只有目录树为图标写了一份；npm 依赖的库算不算「资源」规范没说清（对话卡的 `@tanstack/react-virtual` 同样情况）。交主对话定                                                                                                                                                                                                                                                                                                                                                                                      |

**结论**：设计判的「合规、第 ③ 步无」成立；另有 README 缺一份（小），第三方许可要不要写是规范没说清的地方。两条都只记录，回报主对话。

## 没做的和已知问题

- **端到端没核对「写剪贴板在点击的同一个任务里」**：目录树（0115）的端到端用 `tests/e2e/clipboard-page.ts` 的探针核对写入时激活还在、在可信点击的任务里；插件的端到端不能引用 `tests/e2e` 里的东西（依赖边界检查拦「跨出 plugins/chat」），原样抄一份又过不了重复代码检查。这一份的端到端只核对写进去的值（两个浏览器）和读回（Chromium）；「写入是命令里第一个 `await`」由实现和注释守着（`models/chat-copy.ts`）。根上的改法是把探针挪进 `testkit` 给插件的端到端用，那是公共层，交主对话另排。
- **拷贝排在命令队列里**：对话卡的命令一条接一条执行，正在跑的命令（比如发消息等网络）没完时点「复制」，写剪贴板要等它跑完，等太久浏览器的用户激活会过期，这时按「浏览器拒绝」提示、再点一次能成。跟 `docs/plugins.md`「系统剪贴板」一节说的一样；选附件、选目录时文件选择器盖住整个窗口，点不到「复制」。
- **对话卡里还有两处不是 `read` 但值得再看的风险**：`cancelQueued`（撤回一条排队的消息、不要了）现在是 `safe`，撤掉的那条字就没了，按判断问句更像 `destructive`；`stop` 停掉正在跑的这一轮是 `safe`。这一份只按派活的范围把只动「怎么看」的改成 `read`，别的保持原值，交设计定。
- **对话卡自己的设置、`userGestureOnly`**：不在这一份（上面「范围」）。
- **对话内容显示插件**：缺 README、第三方许可是否要写，见上一节，只记录。

## 验收记录

**环境**：分支 `refactor/chat-standard`，叠在 0119 上；最后并入 `origin/alpha` `ecd63a4`（0119 合进 alpha 的那次）后跑。每个实现提交各自过了 `pnpm typecheck` 和相关单测。

**跑过的**：并入 alpha 后（`52756f2`）：`plugins/chat`、`plugins/chat-renderers`、`plugins/files`、`plugins/settings`、`packages/sdk`、`tests/fixtures/plugins/demo-backend` 的单测 93 个文件 840 条全过；对话卡端到端 `pnpm exec node scripts/with-machine-lock.ts playwright test plugins/chat/e2e/chat-card.spec.ts --project=chromium` 11 条全过（起真引擎，负载 6.7），新加的「复制」那条另在 WebKit 单独跑过。`pnpm check:quick`（负载 5～11）：12 项静态检查里只有格式挂在当时还没排版的这份文档上，别的全过；单测 3991 条挂 3 条，都是 `frame.evaluate: Frame was detached`（`packages/ui/src/settings-font-picker.test.tsx`「点框展开…」、`packages/ui/src/shortcuts.test.tsx`「焦点在范围里时按下它声明的键…」、`plugins/settings/src/client/views/plugins-view.test.tsx`「点开关：经本机 host 的 plugins.setEnabled…」，0121 在根治的那一类），三个文件单独连跑两遍 51 条全过。

**没跑的**：WebKit 的整套端到端、Mac 客户端、引擎契约和主链路验收、整套 `check:merge`，留给合并门槛和合并后检查。

### 逐条证据

| 验收标准                    | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 拷贝走模型命令           | `plugins/chat/src/client/models/chat.test.ts`「拷贝（需求 0124）」：「交来的字原样写进系统剪贴板，回没有失败」（testkit 的 `createRecordingClipboard`）；`plugins/chat/src/client/views/chat-view.test.tsx`「时间线」组「…每轮底下「复制」把回复写进剪贴板…」（原来 spy `navigator.clipboard`，改成核对记录型假剪贴板写进去的字）、「拷贝（需求 0124）」组「渲染器交来的拷贝也经模型写进剪贴板」；`pnpm check:plugins` 不再报对话卡的剪贴板，`plugins/chat` 里没有 `navigator.clipboard` |
| A2 失败按码提示             | `chat.test.ts`「写不进去（UNAVAILABLE / PERMISSION_DENIED / INTERNAL）时把失败码交回界面，再拷能成」「不是平台失败的错误照常抛出」；`chat-view.test.tsx`「写不进去（UNAVAILABLE / PERMISSION_DENIED / INTERNAL）时输入框上方说清楚；再复制成了就不说了」（按码各核一句中文）；中英文键：`plugins/chat/i18n/chat-messages.ts` 的 `copyUnavailable`、`copyDenied`、`copyFailed`，`defineMessages` 要两边键相同，类型检查守着；失败码转换：`packages/sdk/src/clipboard.test.ts`             |
| A3 端到端写入值             | `plugins/chat/e2e/chat-card.spec.ts`「每轮底下「复制」经模型写进系统剪贴板（需求 0124）」：Chromium、WebKit 各跑一次都过，核对页面真的写进去的字（只记录、不替换原生 `writeText`），Chromium 另外读回剪贴板                                                                                                                                                                                                                                                                              |
| A4 对话卡的 reveal          | `chat.test.ts`「reveal 的入参（需求 0124）」两条；新对话焦点：`chat-view.test.tsx`「外壳打开到它时焦点进输入框，只放一次…」（`target` 从 `null` 改成真的 params）；真实路径：`chat-card.spec.ts`「新对话：在树上开…」（焦点进输入框靠 reveal，另断言页面没记错误日志）、「一轮说完分叉…」（分叉打开新对话后页面没记错误日志）                                                                                                                                                            |
| A5 sdk 的 `revealCommandOf` | `packages/sdk/src/open.test.ts`「标准命令 reveal 的声明（需求 0124）」4 条（静态类型那条带 `@ts-expect-error`，`pnpm typecheck` 的核心检查面查它）；目录树 `plugins/files/src/client/models/text-file.test.ts`、设置 `plugins/settings/src/client/models/revealed-row.test.ts`、`command-risks.test.ts` 一行没改，照过                                                                                                                                                                   |
| A6 正在分叉                 | `chat.test.ts`「正在分叉（需求 0124）」：「分叉进行中那一处记在状态里，分完了去掉」「没分成也去掉，原因照常交给界面」「不存进页签」；`plugins/chat/src/client/models/chat-fork.test.ts`「哪一处在分叉按边界认…」；`chat-view.test.tsx`「分叉进行中那个按钮灰着、图标转着，别的分叉照样能点；分完了恢复（需求 0124）」（先在旧视图上写、旧视图上就过，守的是行为不变）；原有的分叉用例照过                                                                                                |
| A7 inject 和基线            | `pnpm check:plugins` 通过、`--verbose` 里没有 `plugins/chat` 的项；`scripts/plugins-baseline.json` 跟 `origin/alpha` 比只删了对话卡那两行，对话树的两项还在                                                                                                                                                                                                                                                                                                                              |
| A8 风险表                   | `plugins/chat/src/client/models/command-risks.test.ts`「对话卡：每条命令的风险…」：对话卡只有一个模型，38 条命令列成一张表整表 `toEqual`；先写的时候正好在改的那 8 条上红                                                                                                                                                                                                                                                                                                                |
| A9 功能对等                 | 见下面「功能对等的对账」                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A10 只读窗口                | A8 的风险表；`packages/client-core/src/models/model-instance.test.ts`「只读时 risk 不是 read 的命令都被拒掉，read 的照常」；`chat-view.test.tsx`「只读的页面上能看不能发：输入框和发送键都禁掉」照过                                                                                                                                                                                                                                                                                     |

### 功能对等的对账

| 测试                                                 | 改动前（`a494e43`）      | 改动后                                             | 说明                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------- | ------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 对话卡单测和组件测试（`plugins/chat/src/client`）    | 25 个文件，实际跑 203 条 | 26 个文件，实际跑 220 条                           | 原有的一条没删；新加 17 条：模型的拷贝 5、正在分叉 3、reveal 2，`chat-fork.test.ts` 1，风险表 1，视图的拷贝 4、分叉进行中 1。改了两条原有用例的写法，都没变弱：「每轮底下「复制」…」从 spy `navigator.clipboard` 改成核对记录型假剪贴板（断言的还是写进去的那句）；「外壳打开到它时焦点进输入框…」的 `reveal` 入参从 `target: null` 改成真的 params（严格的 schema 下 `null` 本来就不该收） |
| 对话卡端到端（`plugins/chat/e2e/chat-card.spec.ts`） | 10 条                    | 11 条                                              | 新加「复制」一条；「新对话：在树上开…」「一轮说完分叉…」各加一句「页面没记错误日志」，其余没动。Chromium 11 条全过                                                                                                                                                                                                                                                                          |
| 对话内容显示插件（`plugins/chat-renderers`）         | 13 个文件，实际跑 72 条  | 13 个文件，72 条                                   | 没改，照过                                                                                                                                                                                                                                                                                                                                                                                  |
| 目录树、设置、示例计数卡                             | —                        | 测试文件没改                                       | 只换成用 `sdk` 的两个帮手，`plugins/files`、`plugins/settings`、`tests/fixtures/plugins/demo-backend` 的单测照过                                                                                                                                                                                                                                                                            |
| `sdk`                                                | —                        | 新加 `clipboard.test.ts` 2 条、`open.test.ts` 4 条 |                                                                                                                                                                                                                                                                                                                                                                                             |

用户可见行为清单（每项都有测试守着）：每轮底下「复制」、渲染器的拷贝（A1、A3）；拷贝失败的提示和清掉（A2）；新对话打开焦点进输入框（A4）；分叉按钮进行中的样子、⌥ 点新开一张卡、分到哪一条、失败时说一句（A6 和原有的「分叉」组）；只读页面禁输入（A10）；其余发消息、批准、排队、撤回、附件、子 agent、选模型的行为这一份没碰，由原有的 203 条单测、组件测试和 10 条端到端守着。

### 测试先行与变异

每一步先写测试看它红：`sdk` 的 `clipboardFailureOf`（导入不到）；模型的拷贝 5 条、视图的拷贝 4 条（视图那条原有的 spy 用例也红：不再经 `navigator.clipboard`）；正在分叉的模型 3 条、`isForkingAt` 1 条；风险表（在改的那 8 条上红）；`open.test.ts`（导入不到）、对话卡 reveal「都拒」那条（`z.unknown()` 什么都收）。视图的「分叉进行中那个按钮…」是在旧视图上先写的，旧视图上就过，守的是搬进模型以后行为不变。

变异：把源文件拷到仓库外、改一处、跑点名的测试、再从拷贝写回（没用 `git restore`，每轮跑完 `git status` 只剩本来的改动）。全部变红：

| 去掉或改错                                                                       | 变红的测试                                                                                                                                                              |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clipboardFailureOf` 把没有剪贴板、被拒绝也算成 `INTERNAL`                       | `clipboard.test.ts`「没有剪贴板、被浏览器拒绝：照原样」，目录树 `edit-commands.test.ts`「写不进去（UNAVAILABLE / PERMISSION_DENIED）…」两条                             |
| `clipboardFailureOf` 照原样那一支一律回 `INTERNAL`                               | `clipboard.test.ts`「没有剪贴板、被浏览器拒绝：照原样」                                                                                                                 |
| `copyText` 不写剪贴板                                                            | 模型 5 条、视图 5 条；端到端「每轮底下「复制」…」（写进去的是空的）                                                                                                     |
| `copyText` 的失败码一律 `INTERNAL`                                               | 模型「写不进去（UNAVAILABLE / PERMISSION_DENIED）…」、视图同名两条                                                                                                      |
| 不是 `RemoteError` 的也吞成失败码                                                | 「不是平台失败的错误照常抛出」                                                                                                                                          |
| 「没有剪贴板」用「其他错误」的说法                                               | 视图「写不进去（UNAVAILABLE）时输入框上方说清楚…」                                                                                                                      |
| 复制成了不清提示                                                                 | 视图三条「…再复制成了就不说了」                                                                                                                                         |
| 视图不派发拷贝                                                                   | 视图 5 条（时间线的「复制」、渲染器交来的拷贝、三种失败）                                                                                                               |
| `fork` 不把那一处记进状态                                                        | 模型 3 条、视图「分叉进行中那个按钮…」                                                                                                                                  |
| `fork` 失败时不去掉                                                              | 「没分成也去掉，原因照常交给界面」                                                                                                                                      |
| 边界一律算同一处                                                                 | 「哪一处在分叉按边界认…」、视图「…别的分叉照样能点…」                                                                                                                   |
| 分叉按钮不看 `isForking`                                                         | 视图「分叉进行中那个按钮…」                                                                                                                                             |
| `send` 标成 `read`；`setExpanded`、`searchFiles` 改回 `safe`；加一条没归类的命令 | 风险表（每种各红一次）                                                                                                                                                  |
| `revealCommandOf` 的 `target` 不 `.strict()`                                     | 7 条「目标多了字段…都拒」（`sdk`、对话卡、看文件、设置四个模型）                                                                                                        |
| `revealCommandOf` 外层不 `.strict()`                                             | 同上 7 条                                                                                                                                                               |
| `hints` 只收 `null`                                                              | 9 条：`sdk`、对话卡、设置四个模型的「提示收任何 JSON 值…」，看文件的两条「提示（…）…」，设置的「不认识的提示收下、不动…」                                               |
| `revealCommandOf` 的风险改成 `safe`                                              | `open.test.ts`「只动「怎么看」…」、对话卡风险表、设置风险表四条                                                                                                         |
| `revealCommandOf` 不泛型（收 `z.ZodObject`）                                     | `tsc -p tsconfig.core.json` 报 3 处 `Unused '@ts-expect-error'`（`open.test.ts` 1、设置 `revealed-row.test.ts` 2）                                                      |
| 对话卡的 `reveal` 用了别的 params                                                | 对话卡「reveal 的入参」两条                                                                                                                                             |
| 入口 `inject` 去掉 `open`、`filePicker`、`clipboard` 中的一个                    | `pnpm check:plugins` 各报一处 `inject-missing`（「基线只允许 0 处」），检查失败                                                                                         |
| 对话卡的 `reveal` 一律拒（端到端）                                               | 「新对话：在树上开…」（焦点没进输入框）；只跑「一轮说完分叉…」时停在日志断言（页面记了「页签 … 的 reveal 出错了」）。端到端是串行的，前一条挂了后面不跑，所以两条分开跑 |
