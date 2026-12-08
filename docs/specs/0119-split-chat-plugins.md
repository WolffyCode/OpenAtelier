# 0119 把对话插件拆成对话树和对话两个插件

> **状态：** 已完成
> **分支：** `feat/split-chat-plugins`

## 背景

对话树和对话卡现在同在 `plugins/agents`（插件 `openatelier.agents`）里：一个插件、一个版本号管两样东西。插件要按插件区分版本、各自单独更新和停用，这两样就得拆成两个插件；拆完以后对话树线、对话线在各自的目录上按插件标准往下做（`feat/plugin-agent-tree`、`feat/plugin-chat`）。

插件之间只能依赖 `sdk`、`ui`、`testkit`，不能互相 import（[plugins.md](../plugins.md#每个位置都一样的规矩)）。所以拆之前先断开两边共用的东西：对话树打开对话时用的打开场景就是对话卡的组件类型；还有两边的测试借用了对方的测试数据。

这一份只做拆分：**不改行为、不加功能、不改界面**。拆完以后用户看到的、测试验证的行为跟拆之前一样（例外见「拆分本身带来的、看得见的变化」）。

**总原则（维护者 2026-12-07）**：「插件组件必须区分清楚，功能必须对等咱们之前的实现。」两个插件的边界按依赖分析一刀切开、互不引用；功能对等用测试对账证明（验收标准 A7），做不到对等的地方在文档里如实标出来，不为凑对等去改行为。

## 范围

1. `sdk` 加打开场景「对话」的定义，对话树和对话卡的 `opens`、对话卡的 `accepts`、对话树打开对话和对话卡分叉的 `ctx.open.request` 都改用它。
2. 依赖分析定下来的共享代码按归属搬家（见下一节）。
3. `plugins/agents` 用 `git mv` 搬成 `plugins/agent-tree`、`plugins/chat`，两份 `plugin.json`、`package.json`、`README.md`、tsconfig，出厂清单两行；旧的 `openatelier.agents` 不留（不留空壳、别名、兼容层）。
4. 不做数据迁移：用户存着的画布和配置里按旧 id 存的东西不迁，见「决定：不迁移」。
5. 引用旧名字的地方改掉：脚本（按目录挑测试、合规检查基线、样式令牌基线）、knip、`apps/web`、端到端、各包测试里拿它当例子的、仍在维护的文档（`docs/` 根目录下的、`CLAUDE.md`、各 README）。已完成的需求文档里的旧名字是当时的历史记录，不改（跟 A2 一致）。

## 依赖分析

### 怎么分析的

从对话树的两个入口（`models/tree.ts`、`views/tree-view.tsx`）和对话卡的三个入口（`models/chat.ts`、`views/chat-view.tsx`、`controls/choice-controls.tsx`）沿相对 import（含 CSS Modules）各走一遍，看每个产品源码文件从哪边走得到；测试文件看它 import 了谁。

### 产品代码：谁用谁

| 文件                                                                                                                                                                                                                                                                                                     | 对话树用                                                         | 对话卡用                                                                                       | 归属                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `models/chat-type.ts`（`CHAT_TYPE = 'openatelier.agents/chat'`）                                                                                                                                                                                                                                         | 是：`tree.ts` 打开对话时当 `kind`                                | 是：`chat.ts` 的模型类型、`chat-fork.ts` 分叉时当 `kind`、`components.ts` 的 `opens`/`accepts` | 拆成两样：**打开场景**进 `sdk`（`AGENT_SCENE`）；**对话卡的模型类型**留在 `chat`，只有对话卡自己用 |
| `models/conversation-state.ts`（五档状态）                                                                                                                                                                                                                                                               | 是：`tree.ts`、`tree-rows.ts`、`tree-search.ts`、`tree-menus.ts` | **否**（页签图标是 `components.ts` 里的 `chatIconOf`，四种图标，不用五档）                     | `agent-tree`，不挪 `sdk`（设计 8.12 已按这个核对结果改正：`sdk` 只放跨插件的契约）                 |
| `models/tree*.ts`、`views/tree*.tsx`、`views/tree.module.css`、`i18n/tree-messages.ts`                                                                                                                                                                                                                   | 是                                                               | 否                                                                                             | `agent-tree`                                                                                       |
| `models/chat*.ts`、`composer-*`、`context-usage`、`match-rank`、`model-path`、`model-picker-state`、`picker-geometry`、`place-groups`、`popover-place`、`rewind`、`scroll-thumb`、`stick-to-bottom`、`subagent*`、`turn-changes`；`views/` 里除 `tree*` 以外的全部；`controls/`；`i18n/chat-messages.ts` | 否                                                               | 是                                                                                             | `chat`                                                                                             |
| `components.ts`、`index.ts`                                                                                                                                                                                                                                                                              | 两边各一半                                                       | 两边各一半                                                                                     | 按组件拆成两份，各自的入口只登记自己的                                                             |

产品代码里两边真正共用的只有 `chat-type.ts` 这一个常量；视图、`controls/`、i18n 都只有一边用，不需要往 `ui` 放任何东西。

### 测试代码：谁用谁

| 测试帮手                                    | 谁用                                                                                                                                           | 交叉的地方                                                                               |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `models/test-agents.ts`（对话树的造数据）   | 对话树的单测                                                                                                                                   | 用 `quiet-agent-fields.ts`                                                               |
| `models/test-services.ts`（对话树的假服务） | 对话树的单测；**对话卡的** `chat.test.ts`、`views/chat-view.test.tsx` 只借了其中的 `fakeFilePicker`                                            | 它自己又借了对话卡测试数据的 `agentOf`、`conversationOf`（假的共享对话数据里造一份对话） |
| `models/chat-test-data.ts`                  | 对话卡的单测                                                                                                                                   | 用 `quiet-agent-fields.ts`；被对话树的 `test-services.ts` 借用                           |
| `models/chat-test-services.ts`              | 对话卡的单测；**对话树的** `tree.test.ts` 借了其中的 `createFakeAgents`（只用到 `cancel`、`rename`、`archive`、`unarchive`、`clearAttention`） | —                                                                                        |
| `models/quiet-agent-fields.ts`              | 两边的造数据都用                                                                                                                               | —                                                                                        |
| `components.test.ts`                        | 只测对话卡的页签                                                                                                                               | import 两边都登记的 `components`                                                         |

仓库的重复代码门禁（`jscpd`，阈值 0，测试也扫，10 行 / 70 个记号起算）不许把这些帮手复制一份过去：`agentOf`、`conversationOf`、`createFakeAgents`、`fakeFilePicker`、`QUIET_AGENT_FIELDS` 每一样都过了起算线。怎么分见「测试帮手怎么分」。

### 其余

- `@tanstack/react-virtual`：两边都没用（跟 React 编译器不兼容，虚拟列表在 `ui`），knip 里是「还没用上」的豁免。跟着对话卡走（原本预计给对话的时间线用），不删不加。
- 对话卡的端到端 `e2e/chat-card.spec.ts` 会先摆一张对话树卡再点开对话：它按组件 id 字符串摆卡，不 import 对话树的代码，放到 `plugins/chat/e2e/`。

## 新旧名字对照

命名照插件机制设计第 4.2 节：插件 id `<作者>.<名字>`，目录是名字段，组件和卡片类型 `<插件 id>/<名字>`。

| 东西                   | 旧                                                             | 新                                                                                         |
| ---------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 插件 id                | `openatelier.agents`                                           | `openatelier.agent-tree`、`openatelier.chat`                                               |
| 目录                   | `plugins/agents`                                               | `plugins/agent-tree`、`plugins/chat`                                                       |
| 包名                   | `@openatelier/plugin-agents`                                   | `@openatelier/plugin-agent-tree`、`@openatelier/plugin-chat`                               |
| 对话树的组件、模型类型 | `openatelier.agents/tree`                                      | `openatelier.agent-tree/tree`                                                              |
| 对话树的卡片类型       | `openatelier.agents/tree`                                      | `openatelier.agent-tree/tree`                                                              |
| 对话卡的组件、模型类型 | `openatelier.agents/chat`                                      | `openatelier.chat/chat`                                                                    |
| 打开对话的场景         | `openatelier.agents/chat`（借对话卡的类型）                    | `openatelier.core/agent`（`sdk` 的 `AGENT_SCENE`）                                         |
| 快捷键的完整 id        | `openatelier.agents/tree:<id>`、`openatelier.agents/chat:<id>` | `openatelier.agent-tree/tree:<id>`、`openatelier.chat/chat:<id>`（跟着组件 id 变，不另改） |

两份清单：

| 字段          | `openatelier.agent-tree`                                                             | `openatelier.chat`                                                               |
| ------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `name`        | 对话树 / Conversation tree                                                           | 对话 / Chat                                                                      |
| `description` | 按项目列出对话：新建、打开、归档 / Browse, open and archive conversations by project | 对话卡：看回复、发消息、批准请求 / Read replies, send messages, approve requests |
| `icon`        | `messages-square`                                                                    | `messages-square`                                                                |
| `version`     | `0.0.0`                                                                              | `0.0.0`                                                                          |
| `contributes` | `[{ "type": "openatelier.agent-tree/tree" }]`                                        | `[{ "type": "openatelier.chat/chat" }]`                                          |
| `categories`  | `["chat", "cards"]`                                                                  | `["chat", "cards"]`                                                              |

出厂清单 `plugins/bundled.json` 原来的一行换成两行，角色都是 `builtin`、`update: separate`，位置照设计第 5.2 节（设置之后、渲染器之前）。

## 设计：打开场景「对话」（动 `sdk` 的公开接口）

**要解决的问题**：对话树打开对话时，打开请求的 `kind` 就是对话卡的组件类型。拆开后对话树要写死另一个插件的类型 id，换一个第三方的对话卡就接不住。场景应该是「打开一个对话」这件事本身，由核心定义，谁都能发、谁都能接。

**接口**：`packages/sdk/src/conversations.ts` 在 `ConversationKey` 旁边加（场景的 `target` 就是它）

```ts
/**
 * 打开一个对话的场景（技术方案第 13 节的「对话」）。`target` 是 {@link ConversationKey}：哪台 host 上的哪个对话；
 * 接它的组件按这两项认对话。对话树打开对话、对话卡分叉出新对话都发它，对话卡 `accepts` 它。
 */
export const AGENT_SCENE = 'openatelier.core/agent';
```

- 写成核心保留命名空间里的类型 id，`opens` 的键照旧过 `assertTypeId`，不放开裸短名：场景、组件类型、主题 id 都是「`<命名空间>/<名字>`」一条规则，核心拥有的放在 `openatelier.core/` 下，跟主题 `openatelier.core/light` 一样（设计负责人确认）。
- 对话卡的 `params` 仍是 `{ hostId, agentId }`，就是 `ConversationKey` 的样子；`reveal` 的 schema 不在这一份改（留给对话线）。
- 公共层检查本来就放过 `openatelier.core/…`。
- 不新增服务、不加登记位置，插件接口级别不动（第 1 级冻结前追加的东西都算第 1 级）。`docs/plugins.md`「能注册到哪些位置」后面加一段「核心定义的打开场景」，列 `AGENT_SCENE` 和它的 `target`。

**没选的做法**：把场景放在对话卡插件里、对话树照抄字符串——对话树还是认得对话卡；放进 `protocol`——场景是客户端打开路由的事，不上线。

## 决定：不迁移

**主人 2026-12-08 定：这个版本根本不需要迁移。** 现在是开发阶段，数据丢了就丢了；画布存储不升版本、不写迁移，host 上的配置也不迁。上线前真要迁移时，通用机制的设计见技术方案第 18.7 节（还没实现）。

旧数据直接打开新版本会怎样，实测过（Chromium，经测试钩子把第 1 版的画布种进存储再刷新：一张对话树卡，页签组件 `openatelier.agents/tree`，`jump`、`bound` 按旧场景 `openatelier.agents/chat` 固定住一张对话卡；一张对话卡，页签组件 `openatelier.agents/chat`；两条 `tabStates` 也是旧组件）：

| 看什么                           | 结果                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 会不会崩                         | 不会：页面正常起来，控制台没有错误，日志里没有警告                                                                             |
| 两张旧卡                         | 页签标题是旧组件 id，内容区显示「这个内容现在打不开」和旧组件 id（找不到登记这个组件的插件，不写「需要插件」）                 |
| 隔离表                           | 空的：组件没登记不算坏数据，不进隔离表                                                                                         |
| 存储里的数据                     | 原样留着，不写不删：画布记录（含页签的 `component`、`jump`、`bound`）、两条页签内容记录跟种进去的一字不差                      |
| `jump`、`bound` 按旧场景存的绑定 | 留在旧页签上，没有用处：旧对话树卡本身打不开；新的对话树卡用新场景 `openatelier.core/agent`，跟旧键对不上                      |
| 用户要做什么                     | 重新加一张对话树卡；在新树上点对话，按出厂默认新开一张对话卡（不认旧卡，哪怕旧卡上存的是同一个对话）；旧的两张卡要用户自己关掉 |
| 关旧卡                           | 不弹确认（打不开的页签不算有没保存的内容），关掉以后它的页签内容记录跟着删掉（审核员复审时实测）                               |

这是 0004 已有的「组件没登记」那条路：通用路径由 `tests/e2e/storage/repair.spec.ts`「把页签的组件 id 改成没登记的：页签留着，显示「打不开」和组件 id，内容不写不删；改回来后内容还在」守着，旧 id 的具体形状只有上面的实测，不往仓库里加带旧 id 的用例。

配置里按旧 id 存的两处，看代码：`config/keybindings.json` 的覆盖表按快捷键的完整 id 查（`packages/sdk/src/shortcut.ts`），旧键 `openatelier.agents/tree:<id>`、`openatelier.agents/chat:<id>` 没有快捷键认领，被静默忽略，改过的对话树、对话卡快捷键回到默认；`config/plugins.json` 按插件 id 查启用开关，`openatelier.agents` 那一项不管两个新插件，停用过对话插件的，拆出来的两个新插件都是启用状态。旧键、旧插件 id 那一项都留在文件里，不会自动清掉。

## 拆分本身带来的、看得见的变化

1. 设置「插件」页签里原来的一项「对话」变成「对话树」「对话」两项，各自能停用。这是拆分的目的。英文界面里原来的 `Conversations` 变成了 `Conversation tree` 和 `Chat`；两项图标一样（`messages-square`），说明文字都换了。
2. **「功能对等」的一处例外：文件选择器「记住上次停在哪个目录」会忘一次。** 这份记忆按调用方给的 `rememberKey` 存在文件选择器插件的 `ctx.state` 里（需求 0116），对话这边三个 key 带着旧插件 id：对话树「添加项目」、对话卡选位置、选附件。改名成 `openatelier.agent-tree/add-project`、`openatelier.chat/pick-place`、`openatelier.chat/pick-attachment` 以后，升级后这三处选择器第一次打开从主目录开始，之后照常记。不迁的理由（主对话定）：插件状态按设计是「丢了只是回到默认」，没有迁移接口；这份持久化是 0116 当天（2026-12-07）才加的，之前只在内存里、刷新就忘，几乎没有真实的旧数据要保；留着旧 key 等于留旧名字。输入区两个选择器控件的 id 也改成 `openatelier.chat/model-picker`、`/mode-picker`，不存盘，没有影响。
3. **画布上原来的对话树卡、对话卡打不开了（不迁移，见「决定：不迁移」）：** 两张旧卡显示「这个内容现在打不开」，数据原样留着、不进隔离表、不崩；用户重新加对话树卡，点对话新开对话卡，旧卡自己关掉。
4. **配置里按旧 id 存的不迁：** 改过的对话树、对话卡快捷键回到默认（旧键被静默忽略）；停用过 `openatelier.agents` 的，拆出来的两个新插件都是启用状态；旧键、旧插件 id 那一项留在配置文件里，不会自动清掉。
5. **设置「快捷键」页和设置搜索里，「对话树」一组排到了「对话」前面。** 这两处按快捷键所属的组件 id 排序（`packages/client-core/src/shortcuts/shortcut-catalog.ts`）：旧的 `openatelier.agents/chat` 排在 `openatelier.agents/tree` 前面，新的 `openatelier.agent-tree/tree` 排在 `openatelier.chat/chat` 前面。排序规则不为对等去改（改了就是按具体组件排，外壳不认识组件），如实记在这里。
6. **「联动」面板和页签右键「联动设置…」里，打开对话那一行的名字从 `openatelier.agents/chat` 变成了 `openatelier.core/agent`**（对话树卡、对话卡都有这一行）。这一行的名字取自接这个场景的组件的卡片类型（`packages/workbench/src/links/link-display.ts`），对话卡不登记卡片类型，所以直接显示场景 id：原来显示的是借来的对话卡组件类型，现在是核心场景的 id。这一份不给场景起显示名（那是加功能），记进「没做的和已知问题」。

## 不做的事

- 不改行为、不加功能、不改界面；视图、模型、文案原样搬。
- 下面这些不合规的地方原样搬到新路径，留给拆完以后的对话树线、对话线：拷贝直接写剪贴板（`navigator.clipboard` 两处）、对话卡 `reveal` 入参 `z.unknown()`、「正在分叉」在视图里、输入框的字在视图里有一份、入口 `inject` 没写全、命令风险标注、`userGestureOnly`、对话树自己的设置页签。
- `scripts/plugins-baseline.json` 里原来的四处按新路径改键，按真实情况拆开后是六处（4 → 6）：`clipboard|plugins/chat/src/client/views/chat-view.tsx` 1、`clipboard|plugins/agent-tree/src/client/views/tree-view.tsx` 1；原来 `inject-missing|plugins/agents/src/client/index.ts` 的 2 处，是一个入口里少写了 `filePicker`、`open` 两个服务；拆开以后两边都用了这两个服务（对话树：添加项目弹文件选择器、打开对话；对话卡：选位置和附件弹文件选择器、分叉打开新对话），两个入口各少写这两个：`inject-missing|plugins/agent-tree/src/client/index.ts` 2、`inject-missing|plugins/chat/src/client/index.ts` 2，`inject-missing` 从 2 处变成 4 处，加上剪贴板两处，总数 4 → 6。这是如实拆开、不是新违规（主对话认可）；补上 `inject` 是对话树线、对话线的活。
- 不动引擎插件，不动协议里的 `agents`、`workspaces` 服务契约（那是引擎的服务名，不是这个插件）。
- 不合并两套测试假服务（对话树线记着的「两套假服务合成一套」另做）。

## 验收标准

- [x] A1：`sdk` 导出 `AGENT_SCENE`；对话树、对话卡的 `opens` 键是它，对话卡的 `accepts` 是 `[AGENT_SCENE]`；对话树打开对话（单击、在新卡片中打开）、新对话，对话卡分叉，发出的打开请求 `kind` 都是它，`target` 是 `{ hostId, agentId }`。
- [x] A2：`plugins/agent-tree`、`plugins/chat` 各是一个完整的插件（清单、包、README、前端入口、i18n、单测、端到端），两边的源码和测试都不 import 对方，产品代码里不写对方的 id（对话卡的端到端要先摆一张对话树卡、两份 README 说谁发谁接，写到对方的 id，依赖分析里认可）；`plugins/agents` 不存在；代码、配置、脚本和仍在维护的文档（`docs/` 根目录下的、`CLAUDE.md`、各 README）里搜不到 `plugins/agents`、`openatelier.agents`、`@openatelier/plugin-agents`，除了本需求文档。已完成的需求文档（`docs/specs/` 里状态是「已完成」的）里的旧名字是当时的历史记录，不改。
- [x] A3：出厂清单两行；页面和 host 都装上两个插件、都是 `running`；「插件」页签列出两项。
- [x] A4：搬走的单测、视图单测、端到端全部在新位置跑过，一条不删、不改弱；对话树的端到端（`tests/e2e/conversation-tree/`）、对话卡的端到端（`plugins/chat/e2e/`）、主链路（`tests/chain`）过。
- [x] A5：`pnpm check:quick` 过；合规检查基线照「不做的事」里说的改，没有新增违规；样式令牌基线按新路径改键、数不变。
- [x] A6：变异检查：撤掉打开场景改动、撤掉共享代码的搬家、撤掉按目录挑测试的改动，对应测试或门禁变红（记进验收记录）。
- [x] A7：功能对等（维护者的总原则）：① 搬走的测试一条不少、一条不弱，拆分前后按 vitest 实际统计逐条对账，多出来的每一条说明是什么；② `plugins/chat/e2e`、`tests/e2e` 里对话树和对话卡的用例、`tests/chain` 主链路在新位置原样跑过；③ 对话树、对话卡用户看得见的行为逐项在测试里有覆盖，没覆盖的列出来。
- [x] A8：按目录挑测试：只改对话树、只改对话卡，对话树和对话卡的两组端到端都跑（拆分前改 `plugins/agents` 就是两组都跑）。
- [x] A9：第 1 版的旧数据直接打开新版本：不崩，两张旧卡显示「打不开」，数据不写不删、不进隔离表；配置里的旧键、旧开关被忽略（见「决定：不迁移」）。

## 测试帮手怎么分（主对话已定）

重复代码门禁不许复制，`testkit` 加三样很小的测试工具（都是 `sdk` 类型的造数据或假服务）：

- `createRecordingFilePicker(result)`：假 `ctx.filePicker`，记下每次弹出的选项，照 `createRecordingOpen`、`createRecordingClipboard` 的样子；两边原来的 `fakeFilePicker` 都换成它。
- 造对话时「不关心的字段」（原来的 `QUIET_AGENT_FIELDS`）和一份空的共享对话记录（原来 `conversationOf` 的默认值）；两边各自的造数据函数（对话树 `agentIn`，对话卡 `agentOf`、`conversationOf`）在它上面加自己的默认值，测试用到的值一个不变。
- 对话树单测用的假 `ctx.agents`（`cancel`、`rename`、`archive`、`unarchive`、`clearAttention`）在 `agent-tree` 里自己写，不进 `testkit`、不借对话卡的。

`docs/testing.md` 补一句。

## 没做的和已知问题

- 只停用「对话」、留着「对话树」时，在树上点对话没有任何反应、也没有提示：打开请求被拒，原因是没有组件能接（`no-acceptor`，`packages/client-core/src/runtime/open-router.ts`）。这是拆开以后才有的组合，不是对等问题；以后树上怎么提示另做。
- 「联动」面板里打开对话那一行显示的是场景 id `openatelier.core/agent`（见「拆分本身带来的、看得见的变化」第 6 条）。建议以后给核心场景起显示名，这一份不做。
- 不做数据迁移：画布上原来的对话树卡、对话卡打不开，配置里的旧键、旧开关不再起作用（见「决定：不迁移」）。上线前要迁移时，通用机制的设计见技术方案第 18.7 节（还没实现）。
- 端到端里没有点「拒绝」的用例，拒绝只在模型单测和组件测试里（拆分前就是这样）。
- 合规检查 `inject-missing` 两个入口各 2 处、两处剪贴板，留给对话树线、对话线。

## 验收记录

最后一轮在取消迁移之后的提交上验过，见「审核后和取消迁移」；A1–A7 第一次在 3c32dd1（并入 `origin/alpha` ba68cd7 之后）上验过。

| 验收标准                  | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1 打开场景               | `packages/sdk/src/sdk.test.ts`「核心定义的「打开一个对话」场景在核心保留的命名空间里，组件能拿它当会打开的和能接的场景」；`plugins/agent-tree/src/client/components.test.ts`「声明会打开核心定义的「对话」场景，出厂默认进同一张固定住的卡」；`plugins/chat/src/client/components.test.ts`「能接打开对话的场景……」（`accepts`、`opens` 都是 `[AGENT_SCENE]`）；`plugins/agent-tree/src/client/models/tree.test.ts` 打开对话（单击、在新卡片中打开）、新对话的请求 `kind` 是 `AGENT_SCENE`；`plugins/chat/src/client/views/chat-view.test.tsx`「一轮说完，底下的「分叉」……新对话在新页签里打开」的请求 `kind` 是 `AGENT_SCENE`；端到端 `tests/e2e/conversation-tree/tree.spec.ts`「点一行在对话卡里打开它……」、`plugins/chat/e2e/chat-card.spec.ts`「一轮说完分叉……」走真实的打开路由 |
| A2 两个完整的插件         | 目录 `plugins/agent-tree`、`plugins/chat` 各有清单、包、README、前端入口、i18n、单测；`pnpm check:deps`（插件只依赖 sdk、ui、testkit，跨包相对路径被拦，见变异）；`git grep` 旧名字：代码、配置、脚本、`docs/` 根目录、`CLAUDE.md`、README 里没有；本文档以外的需求文档跟 `alpha` 上一字不差（已完成的历史记录不改）                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A3 出厂和装上             | `apps/web/build.test.ts`（正式构建里有两个插件）；端到端 `tests/e2e/canvas-shell/plugins.spec.ts`（加载器列出 `openatelier.agent-tree`、`openatelier.chat` 都是 `builtin`、`running`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A4 搬走的测试在新位置跑过 | 单测见 A7；端到端（Chromium，机器锁）`tests/e2e/conversation-tree/` 32 条、`plugins/chat/e2e/chat-card.spec.ts` 10 条（真 host、真引擎、脚本化假模型）、`tests/e2e/fake-agents-host.spec.ts` 1 条、`canvas-shell/plugins.spec.ts`、`locale.spec.ts`、`web-entry.spec.ts`，共 50 条全过；主链路 `tests/chain/conversation-chain.test.ts` 见下                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A5 快检和基线             | `pnpm check:quick` 在 3c32dd1 上 13 项全过（第一次单测撞上已知偶发 `packages/ui/src/settings-parts.test.tsx`「开关是 switch……」`Frame was detached`，`packages/ui` 没改，单独重跑 3 遍都过，整份快检重跑通过）；合规检查基线见「不做的事」；样式令牌基线按新路径改键，30 个文件 560 处不变                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A6 变异                   | 见下面「变异检查」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| A7 功能对等               | 见下面「功能对等的对账」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| A8 按目录挑测试           | `scripts/lib/affected.test.ts`「单测跑插件和依赖它的应用……」（改对话树的期望里加回 `plugins/chat/e2e/`）、「对话树和对话卡的端到端互相走对方的界面：改了哪一边，两组都跑」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A9 旧数据直接打开         | 实测见「决定：不迁移」；`tests/e2e/storage/repair.spec.ts`「把页签的组件 id 改成没登记的：页签留着，显示「打不开」和组件 id，内容不写不删；改回来后内容还在」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### 功能对等的对账

单测用 `vitest list` 按「文件 + 用例名」逐条比对（插件目录换成同一个前缀）：

|                                    | 文件 | 用例 |
| ---------------------------------- | ---- | ---- |
| 拆分前 `plugins/agents`（bb7b627） | 36   | 307  |
| 拆分后 `plugins/agent-tree`        | 12   | 105  |
| 拆分后 `plugins/chat`              | 25   | 203  |
| 合计                               | 37   | 308  |

拆分前的 307 条在新位置一条不少、名字不变；多的 1 条是 A1 加的「对话树打开对话：声明会打开核心定义的「对话」场景……」。文件多 1 个是 `components.test.ts` 拆成两份。改过的断言只有两处，都没变弱：打开请求的 `kind` 从对话卡的组件类型换成 `AGENT_SCENE`（A1）；对话卡页签的用例多断言了 `opens`。

插件以外新加的：`sdk.test.ts` 1 条（A1）、`testkit` 的 `recording-file-picker.test.ts`、`test-conversations.test.ts` 各 1 条、`scripts/lib/affected.test.ts` 1 条（A8）。`packages/client-core/src/shortcuts/shortcut-catalog.test.ts`「组件和弹层按 id 排……」换成新 id 后排序翻了过来，期望跟着换，登记先后也反过来，仍然测得出是按 id 排的。

端到端：`plugins/chat/e2e/chat-card.spec.ts` 拆分前后都是 10 条，`tests/e2e/conversation-tree/tree.spec.ts` 都是 32 条，`fake-agents-host.spec.ts` 都是 1 条，主链路 17 条。

用户看得见的行为，逐项对到测试（都在拆分前就有，搬家没动）：

| 行为                     | 测试                                                                                                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 对话树：开对话           | `tree.spec.ts`「点一行在对话卡里打开它……」；`tree.test.ts`                                                                                                                                                                  |
| 新建                     | `tree.spec.ts`「新对话：顶上「新对话」、⇧⌘O……」；`chat-card.spec.ts`「新对话：在树上开……」                                                                                                                                  |
| 归档                     | `tree.spec.ts`「归档：悬停点「归档」……」「归档在跑的：⌘⌫ 先问……」「已归档视图……」「在已归档视图里恢复……」                                                                                                                   |
| 搜索                     | `tree.spec.ts`「搜索：⌘F 打开搜索框……」「搜索框只有一圈框……」；`tree-search.test.ts`                                                                                                                                        |
| 选择模式、批量操作       | `tree.spec.ts`「选择：右键「选择」进选择模式……」「选择后归档……」；`tree-selection.test.ts`                                                                                                                                  |
| 右键菜单                 | `tree.spec.ts`「右键在跑的对话……」「悬停按钮……」「页签菜单中间那段……」「拷贝 ›……」；`tree-menus.test.ts`                                                                                                                    |
| 键盘导航                 | `tree.spec.ts`「键盘：↑↓ 在行之间走……」；`tree-navigation.test.ts`、`tree-keys.test.ts`                                                                                                                                     |
| 拖拽到画布               | 拆分前的对话树没有这个功能（对话树源码里没有拖动），没有要对等的行为                                                                                                                                                        |
| 对话卡：发消息、流式回复 | `chat-card.spec.ts`「在卡里发一条：自己的消息马上出现，回复在卡里一点点长出来」；`chat-view.test.tsx`「自己刚发、还没回声的消息下面写「发送中…」」                                                                          |
| 批准、拒绝               | `chat-card.spec.ts`「要批准时……点「允许一次」……」「它问问题……」；拒绝只在单测：`chat.test.ts`「批准、拒绝、回答都走 respond……」、`chat-view.test.tsx`「请求停在输入框上方……」，端到端没有点「拒绝」的用例（拆分前就是这样） |
| 撤回                     | `chat-view.test.tsx`「选了撤什么就撤……」「只撤文件的不动输入框……」；`rewind.test.ts`                                                                                                                                        |
| 分叉                     | `chat-card.spec.ts`「一轮说完分叉……」；`chat-view.test.tsx` 分叉五条；`chat-fork.test.ts`                                                                                                                                   |
| 附件                     | `chat-view.test.tsx`「＋ 挑图片……」「＋ 挑文件……」「在输入框里粘贴图片……」「把文件拖进对话卡……」等                                                                                                                          |
| @ 文件选择               | `chat-view.test.tsx`「打 @ 出目录里的文件……」；`composer-lookups.test.ts`、`composer-trigger.test.ts`                                                                                                                       |
| 模型切换                 | `chat-card.spec.ts`「对话里换模型、换模式……」；`chat-view.test.tsx` 选模型弹层各条；`model-path.test.ts`、`model-picker-state.test.ts`                                                                                      |
| 上下文用量               | `chat-view.test.tsx`「上下文用量：读得出百分比……」；`context-usage.test.ts`                                                                                                                                                 |
| 大纲                     | `chat-view.test.tsx`「长对话左边一列小横条……」；`chat-outline.test.ts`                                                                                                                                                      |
| 渲染器                   | 渲染器在 `plugins/chat-renderers`，没动；对话卡这边 `chat-view.test.tsx`「一轮里连续的工具调用合成一行……」用真的渲染器登记表                                                                                                |
| 各种提示                 | `chat-view.test.tsx`「连不上后台……」「对话服务还在启动……」「归档的对话……」「对话里换模型被后台拒了……」「建不出来……」；`chat-banner.test.ts`                                                                                 |

没覆盖的：端到端里没有点「拒绝」（只有单测和组件测试）；「拖拽到画布」不是现有功能。

### 变异检查

- 对话树打开对话的 kind 换回对话卡的组件类型：plugins/agent-tree 单测 3 条红（tree.test.ts 打开对话、新对话的请求）。
- 对话卡 accepts 换回自己的组件类型：plugins/chat 的 components.test.ts 1 条红。
- sdk 的 AGENT_SCENE 改成不在核心命名空间的值：sdk.test.ts 1 条红。
- 对话树测试按相对路径借对话卡的测试数据：pnpm check:deps 报「跨出了 plugins/agent-tree，跨包要用包名导入」。
- 对话树那一行去掉对话卡的端到端：affected.test.ts「单测跑插件和依赖它的应用……」「对话树和对话卡的端到端互相走对方的界面……」2 条红。

每一处改完都按原样放回，`git status` 干净。

### 主链路

`pnpm exec vitest run --config vitest.engine.config.ts tests/chain`（机器锁，没设 `TMPDIR`）：`tests/chain/conversation-chain.test.ts` 17 条全过。主链路走无头客户端，不经插件代码，拆分前后都是 17 条。引擎契约测试里没有涉及对话卡的（`plugins/engine` 没引用过对话插件），没另跑。

### 审核后和取消迁移

第一轮审核（审 e62192c）后：00d645c 按目录挑测试加回对话卡的端到端（A8），6f12383 已完成的需求文档还原成当时的写法，文档小处。主人 2026-12-08 定不迁移以后，用 `git revert` 撤掉了画布存储迁移（44bc8d0、e0e31f5、3303bf3）、暂存带版本（cad9a8c）、合规检查给迁移开的口子（382bc40、ba31241、4d8e5de）：存储、暂存、合规检查的代码跟拆分前 bb7b627 一字不差，`WORKBENCH_STORAGE_SCHEMA` 还是第 1 版；全仓搜 `migration-import`、`STORAGE_MIGRATIONS`、`v2-split`、`stashedRecordOf`、`CONFIG_MIGRATION_FAILED` 一处都没有。

最后一轮在 31230a1 上：`pnpm check:quick` 13 项全过（第一次单测撞上两条已知偶发：`packages/host-core/src/fs/directory-watches.test.ts`「目录本身被删了报「不在了」……」、`apps/host/src/config-service.test.ts`「停用 reset 订阅……」30 秒超时，这两处这一份没改，单独重跑都过，整份快检重跑通过）；Chromium 端到端（机器锁）81 条全过：`tests/e2e/conversation-tree/` 32 条、`plugins/chat/e2e/` 10 条、`fake-agents-host.spec.ts` 1 条、`tests/e2e/storage/` 31 条（暂存回到原样），加 `canvas-shell/plugins.spec.ts`、`locale.spec.ts`、`web-entry.spec.ts`；主链路 `tests/chain` 17 条全过；`vitest list` 对账仍是对话树 12 个文件 105 条、对话卡 25 个文件 203 条，拆分前的 307 条一条不少、名字不变。
