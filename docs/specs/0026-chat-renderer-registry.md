# 0026 渲染器登记表

> **状态：** 进行中
> **分支：** `feat/chat-renderer-registry`

## 背景

对话卡（对话内容框）里，时间线的每一类条目、每一种待处理请求、输入区的每个控件，都要由插件提供：第三方插件装上就能替换某一类的显示（比如换一个更好看的 diff），也能新增；自带的显示也是一个插件，跟第三方走同一套接口，没有特殊通道。某个渲染器出错时，只影响它画的那一条，不能把整张卡弄坏。

现在插件能登记的只有组件和卡片类型（`ctx.components`、`ctx.cardTypes`），没有地方登记「这一类条目由谁画」。这一份补上登记表和它的匹配规则，以及画的时候按候选逐个试、出错换下一个的渲染槽。对话卡本身和自带的渲染器是下一份需求，这一份不画任何具体条目。

## 用户场景

1. 用户装了一个第三方插件 `alice.diff-pro`，它登记了 `tool.edit` 的渲染器：对话卡里所有改文件的条目都换成它画，不用另外设置。
2. 用户在配置里指定 `tool.edit` 用自带的：这一类切回自带的显示，插件还装着。
3. 第三方渲染器画某一条时抛错：这一条换成下一个候选（通常是自带的），角上一行小字「alice.diff-pro/edit 出错了，已换用 … 显示」，点开看错误；别的条目、滚动、输入区不受影响。同一个渲染器在这张卡里出错 3 次，这张卡里就不再用它。
4. 一类条目谁都不认（比如以后新加的种类、或者候选全出错了）：外壳的兜底渲染器原样显示：种类、状态、认得出的文字，原始数据能展开。
5. 插件热重载（卸掉再装上）：卡里受影响的条目自动重新匹配，之前的出错计数清零。
6. 第三方插件往输入区的工具栏加一个「插入模板」按钮：在每张对话卡的工具栏里按顺序出现；它出错只隐藏它自己。

## 验收标准

- [ ] 插件经 `ctx.chatRenderers.register(defineChatRenderer({ id, match, priority?, schema?, view }))` 登记条目或待处理请求的渲染器，经 `addComposerControl(defineComposerControl({ id, slot, order?, when?, view }))` 往输入区的插槽加控件；登记是插件的副作用，插件卸掉时自动撤掉；同一个 id 登记两次报错。
- [ ] 匹配按 `match.kind`（条目种类，或 `request.<种类>`）、可选的原始工具名 `toolName`、CLI `cli`，三项都能用 `*` 通配。
- [ ] 候选按这个顺序排，结果对同样的输入总是一样：主人指定的 → 更具体的（写了 `toolName` 或 `cli` 的优先于只写 `kind` 的；同样多时完整的 `kind` 优先于通配）→ 第三方优先于自带（`openatelier.` 开头的插件是自带的）→ `priority` 大的 → id。
- [ ] 数据版本不在 `match.versions` 里、`schema` 不过的渲染器让给下一个候选。
- [ ] 画的时候出错，这一条换下一个候选，条目上方一行小提示写明谁出错了、换成了谁，点开看错误；候选用完了用兜底渲染器。日志只记渲染器 id 和种类，不记条目内容。
- [ ] 同一个渲染器在一张卡里出错 3 次，这张卡里停用它，卡里别的条目跟着重新匹配；别的卡不受影响；重新登记（插件重新加载）后从头计数。
- [ ] 登记、撤销、主人指定的换了，受影响的卡重新匹配。
- [ ] 输入区插槽 `toolbar`、`attachments`、`above-input`：同一个插槽里按 `order` 再按 id 排；`when` 不成立的不出现，`when` 抛错当成不出现；控件画的时候出错只隐藏它自己。
- [ ] 兜底渲染器归外壳，不是插件、不能替换：显示种类、状态、认得出的文字（标题、文字、消息、说明、命令、名字），原始数据能展开。
- [ ] 示例第三方插件 `tests/fixtures/plugins/demo-renderers` 静态装上：替换 `tool.edit`、新增一个 `request.question` 的渲染器和一个工具栏按钮；主人指定自带的能切回去；让它抛错只影响那一条。
- [ ] `sdk`、`client-core` 的行覆盖率不低于 90%；`pnpm check:merge` 通过。

## 已定的默认

都是按推荐定的：

- **数据版本第一版都是 1**：协议的条目上还没有按类的版本号，`sdk` 里一个常量 `CHAT_DATA_VERSION`。协议给条目带上版本号以后，改读条目上的。
- **`cli` 取条目和请求的 `provider`，`toolName` 取工具调用条目的 `data.name`、请求的 `name`**：协议现在只有这几个字段。以后换了供应商、`provider` 不再等于 CLI 时，由协议决定条目上怎么带 CLI。
- **主人指定的那一级由调用方传进来**：配置分类 `chat` 要等配置框架，登记表先收 `{ 种类: 渲染器 id }`（`createScope({ preferences })`、`setPreferences`），配置框架做好后由对话卡从配置里读了交给它。
- **自带不自带看插件 id**：`openatelier.` 开头的是本仓库自带的插件。
- **出错计数按「一张卡」算**：对话卡开一个渲染范围（`createScope`），计数在范围里，卡关了就没了。
- **兜底渲染器经 React 的上下文交给渲染槽**：它是外壳的界面，不进登记表；不在外壳里（插件自己的组件测试）时没有兜底，那一条什么都不画。
- **条目渲染器和请求渲染器用同一个登记接口，视图分两种**（`chatItemView`、`pendingRequestView`）：两者拿到的东西不一样（请求有批准、拒绝、回答），分开才有类型；包错了的视图当成「不能用」，让给下一个候选。
- **两个第三方渲染器抢同一类时提示主人选，这一份不做**：排序已经稳定（按 `priority` 和 id），提示要等配置界面一起做。
- **渲染器拿到的操作这一份只定最少的**：条目是复制、展开折叠；请求是批准、拒绝、回答；输入区控件是插入文字。取全文、打开、改选择等对话卡用得上时再加。

## 设计

### 要解决的问题

- 插件要有一个地方登记「这一类条目、这一种请求由我画」「输入区这个插槽里加我的控件」，并且能被撤掉。
- 一条条目进来，要按固定的优先级挑出能用的渲染器，结果稳定，第三方装上就生效，主人能指定。
- 渲染器出错不能影响别的条目；反复出错要停用；所有候选都不行时总得有东西显示。
- `sdk` 不带 React 类型，`client-core` 不碰 React 和 DOM，插件只能依赖 `sdk`、`ui`。

### 接口

**`@openatelier/sdk`**（`src/chat-renderers.ts`）

```ts
defineChatRenderer({
  id: 'alice.diff-pro/edit', // <插件 id>/<名字>
  match: { kind: 'tool.edit', versions: [1], toolName: 'Edit', cli: 'claude' }, // 后两项可选，三项都能用 * 通配
  priority: 0, // 可选：第三方之间打平时大的优先
  schema: EditData, // 可选：比协议更严的校验，不过就让给下一个
  view: { web: chatItemView(EditDiffView) },
});
defineComposerControl({
  id: 'alice.templates/insert',
  slot: 'toolbar', // 'toolbar' | 'attachments' | 'above-input'
  order: 50, // 可选，默认 0
  when: (session) => session.cli === 'claude', // 可选
  view: { web: composerControlView(InsertTemplateButton) },
});

interface ChatRendererRegistry {
  // ctx.chatRenderers
  register(renderer): () => Promise<void>;
  addComposerControl(control): () => Promise<void>;
  createScope(options?: { preferences?: Record<string, string> }): ChatRenderScope;
}
interface ChatRenderScope {
  // 一张对话卡一个
  candidatesFor(subject): readonly ChatRendererDefinition[]; // 排好、过滤掉不能用的；不含兜底
  reportFailure(renderer, subject, error): void; // 第 3 次停用
  reportControlFailure(control, error): void;
  controlsFor(slot, session): readonly ComposerControlDefinition[];
  setPreferences(preferences): void;
  subscribe(listener): () => void;
  revision(): number; // 每次通知前加一
  dispose(): void;
}
```

- `chatItemSubject(item)`、`pendingRequestSubject(request)` 把条目、请求变成匹配用的 `ChatRenderSubject`：`{ kind, version, toolName, cli, data }`。请求的 `kind` 写成 `request.<种类>`；`data` 是交给 `schema` 的部分：条目是它的 `data`，请求是整个请求。
- `ChatSessionInfo`：`{ hostId, agentId, cli, model, cwd, isDraft }`，渲染器和控件只读。

**`@openatelier/client-core`**：`ChatRendererRegistryService`，工作台运行时在构造时跟组件、卡片类型的登记表一起建（`runtime.chatRenderers`），挂成 `ctx.chatRenderers`。排序是一条单独测试的纯规则（`chat-renderer-ranking.ts`）。`schema` 的结果按条目的 `data` 这个对象缓存：条目原地更新时换新对象，缓存不会过期。

**`@openatelier/ui`**

- `chatItemView`、`pendingRequestView`、`composerControlView`：把 React 组件包成视图，跟 `webView()` 一个思路。拿到的东西是 `ChatItemViewProps`（条目、对话信息、是不是最后一条、展开没有、复制和展开折叠）、`PendingRequestViewProps`（请求、对话信息、批准、拒绝、回答）、`ComposerControlViewProps`（对话信息、输入框文字、插入文字）。
- `ChatItemSlot`、`PendingRequestSlot`：对话卡画一条时用它。按候选顺序画，每个候选外面一个错误边界，出错就报给渲染范围、换下一个；都不行用兜底。条目的数据换了（原地更新）就从头再试。
- `ComposerControls`：画一个插槽里的控件，每个控件一个错误边界。
- `ChatFallbackProvider`：外壳把兜底渲染器交给下面的渲染槽。
- `RenderErrorBoundary`：错误边界从 `workbench` 的页签内容挪到这里，页签内容和渲染槽共用一份。

**`@openatelier/workbench`**：兜底渲染器 `RawChatItem`，`Workbench` 用 `ChatFallbackProvider` 交给下面。

**`@openatelier/testkit`**：`createTestChatRenderers()`：一份真实的登记表和装插件的方法，给插件作者测自己的渲染器。

### 为什么这样定

- **渲染范围（`createScope`）而不是登记表直接匹配**：「出错 3 次停用」只在一张卡里算，主人指定的也可能按卡不同（以后的单卡层配置），所以要一个按卡的对象记这些。
- **`revision()`**：同一次提交里，前面的条目出错停用了渲染器，后面的条目这时还没订阅上（React 的订阅在提交之后），只靠通知会漏掉。渲染槽用 React 的外部状态订阅（`useSyncExternalStore`），订阅后再读一次序号，就不会漏。
- **兜底不进登记表**：兜底是外壳的界面，不能卸、不能换；放进登记表就要给它开特例。登记表只管插件登记的，渲染槽在候选后面接上外壳给的兜底。

### 没选的做法

- **一个视图包装器同时给条目和请求用**：props 只能写成两者的并集，渲染器自己判断拿到的是什么，类型帮不上忙。
- **出错计数记在登记表上（全局）**：一张卡里某种特别的数据让它出错，不该让所有卡都停用它。
- **登记时要求 `match.versions` 可以不写（认所有版本）**：数据结构升版本以后，没写版本的渲染器会拿到它不认识的结构；要求写明认哪些版本。

### 怎么验证

浏览器单测（真实的 Chromium）：

- `packages/sdk/src/chat-renderers.test.ts`：条目、请求变成匹配用的样子；定义时的默认值和报错。
- `packages/client-core/src/registries/chat-renderer-registry.test.ts`：优先级、通配、版本和 `schema` 让位、请求的匹配、3 次停用只在这张卡、日志不带内容、插件卸掉后重新匹配和重新计数、主人指定的换了、插槽的顺序和 `when`。
- `packages/ui/src/chat-slots.test.tsx`：视图包错时跳过、出错报给范围并换下一个、没有兜底时什么都不画、重新匹配、控件出错只隐藏它自己。
- `packages/workbench/src/chat/raw-chat-item.test.tsx`：兜底渲染器的显示。
- `tests/fixtures/plugins/demo-renderers/src/client/demo-renderers.test.tsx`：示例第三方插件经 testkit 静态装上，用真实的登记表和渲染槽画出来。

这一份没有用户能看到的页面（对话卡在下一份需求里）：真实页面上的验收跟对话卡一起做，那时示例第三方插件装进测试构建，端到端测试走一遍替换、切回、出错。

## 验收记录

测试文件路径都相对仓库根；「」里是 `describe` 和测试名。

| 验收标准                                              | 怎么验的                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 登记、加控件、插件卸掉自动撤掉、同 id 报错            | `packages/client-core/src/registries/chat-renderer-registry.test.ts`「出错和重新匹配」插件卸掉时登记撤掉……、同一个 id 登记两次报错……；「输入区插槽」when 抛错的控件……同一个 id 加两次报错；`tests/fixtures/plugins/demo-renderers/src/client/demo-renderers.test.tsx` 经 `ctx.chatRenderers` 登记、卸掉插件后登记撤掉 |
| 按种类、工具名、CLI 匹配，能通配                      | `chat-renderer-registry.test.ts`「渲染器的匹配和优先级」工具名和 CLI 能用 * 通配……                                                                                                                                                                                                                                    |
| 候选的优先级                                          | 同上，主人指定的 → 更具体的 → 第三方先于自带 → priority 大的 → id                                                                                                                                                                                                                                                     |
| 版本、`schema` 不合让给下一个                         | 同上，数据版本不认、schema 不过的让给下一个候选；待处理请求按 request.<种类> 匹配……                                                                                                                                                                                                                                   |
| 出错换下一个、提示、兜底、日志不带内容                | `packages/ui/src/chat-slots.test.tsx`「条目的渲染槽」两条；`demo-renderers.test.tsx` 它画某一条时抛错……；`chat-renderer-registry.test.ts` 出错记日志：带渲染器 id 和种类，不带条目内容                                                                                                                                |
| 一张卡里出错 3 次停用、别的卡不受影响、重新登记从头计 | `chat-renderer-registry.test.ts` 同一个渲染器在一张卡里第 3 次出错就停用……、插件卸掉时……重新装上从头计错；`demo-renderers.test.tsx` 同一张卡里出错 3 次就停用它……（真实的登记表和渲染槽，同一次提交里停用也能让后面的条目重新匹配）                                                                                   |
| 登记、撤销、主人指定的换了重新匹配                    | `chat-slots.test.tsx` 渲染范围通知重新匹配时换成新的候选；`chat-renderer-registry.test.ts` 主人指定的换了通知重新匹配、插件卸掉时……通知重新匹配                                                                                                                                                                       |
| 输入区插槽的顺序、`when`、出错只隐藏自己              | `chat-renderer-registry.test.ts`「输入区插槽」两条；`chat-slots.test.tsx`「输入区插槽」                                                                                                                                                                                                                               |
| 兜底渲染器                                            | `packages/workbench/src/chat/raw-chat-item.test.tsx` 没有渲染器认这一类时原样显示……                                                                                                                                                                                                                                   |
| 示例第三方插件                                        | `demo-renderers.test.tsx`「示例第三方插件静态装上」四条：替换 `tool.edit`、主人指定切回自带的、抛错只影响那一条、请求渲染器的 `answer` 和工具栏按钮的 `insertText`                                                                                                                                                    |
| 覆盖率、`pnpm check:merge`                            | 见下                                                                                                                                                                                                                                                                                                                  |
