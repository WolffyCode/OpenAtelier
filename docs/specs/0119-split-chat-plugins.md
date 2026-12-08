# 0119 把对话插件拆成对话树和对话两个插件

> **状态：** 待确认
> **分支：** `feat/split-chat-plugins`

## 背景

对话树和对话卡现在同在 `plugins/agents`（插件 `openatelier.agents`）里：一个插件、一个版本号管两样东西。插件要按插件区分版本、各自单独更新和停用，这两样就得拆成两个插件；拆完以后对话树线、对话线在各自的目录上按插件标准往下做（`feat/plugin-agent-tree`、`feat/plugin-chat`）。

插件之间只能依赖 `sdk`、`ui`、`testkit`，不能互相 import（[plugins.md](../plugins.md#每个位置都一样的规矩)）。所以拆之前先断开两边共用的东西：对话树打开对话时用的打开场景就是对话卡的组件类型；还有两边的测试借用了对方的测试数据。组件类型改了名，用户画布里存着的卡片也要跟着迁。

这一份只做拆分：**不改行为、不加功能、不改界面**。拆完以后用户看到的、测试验证的行为跟拆之前一样（例外见「拆分本身带来的、看得见的变化」）。

## 范围

1. `sdk` 加打开场景「对话」的定义，对话树和对话卡的 `opens`、对话卡的 `accepts`、对话树打开对话和对话卡分叉的 `ctx.open.request` 都改用它。
2. 依赖分析定下来的共享代码按归属搬家（见下一节）。
3. `plugins/agents` 用 `git mv` 搬成 `plugins/agent-tree`、`plugins/chat`，两份 `plugin.json`、`package.json`、`README.md`、tsconfig，出厂清单两行；旧的 `openatelier.agents` 不留（不留空壳、别名、兼容层）。
4. 画布存储版本 1 → 2，一步迁移把旧 id 换成新的；`keybindings`、`plugins` 两类配置各升一版，把按旧 id 存的键换成新的（做法待定，见「设计：配置迁移」）。
5. 全仓引用旧名字的地方改掉：脚本（按目录挑测试、合规检查基线、样式令牌基线）、knip、`apps/web`、端到端、各包测试里拿它当例子的、`docs/`（含已完成的需求文档里的路径）。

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

仓库的重复代码门禁（`jscpd`，阈值 0，测试也扫，10 行 / 70 个记号起算）不许把这些帮手复制一份过去：`agentOf`、`conversationOf`、`createFakeAgents`、`fakeFilePicker`、`QUIET_AGENT_FIELDS` 每一样都过了起算线。怎么分见「要主对话定的事」第 1 条。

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

## 设计：画布存储迁移（动 `client-core` 的存储结构版本）

`WORKBENCH_STORAGE_SCHEMA` 从第 1 版升到第 2 版，`migrations` 加一步 `toVersion: 2`，照需求 0004「版本和迁移」：只处理记录的纯函数、同步跑完、抛错就中止升级数据不动；放在 `packages/client-core/src/storage/`。这是按存储版本号走一次的数据迁移，迁完代码里不再认旧 id。

旧 id → 新 id 的对照表写在迁移那一步里，只给迁移用。改这些地方：

| 表          | 字段                              | 怎么改                                                                                                                                  |
| ----------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `canvases`  | 每张卡每个内容页签的 `component`  | `openatelier.agents/tree` → `openatelier.agent-tree/tree`，`openatelier.agents/chat` → `openatelier.chat/chat`                          |
| `canvases`  | 页签的 `jump`（场景 → 规则）      | 键 `openatelier.agents/chat` → `openatelier.core/agent`；`bound` 规则的 `group` 等于旧场景 id 时也换（没写组的场景，组 id 就是场景 id） |
| `canvases`  | 页签的 `bound`（组 → 固定住的卡） | 键 `openatelier.agents/chat` → `openatelier.core/agent`。**不改的话对话树固定住的那张对话卡就丢了，下次点对话会开到一张新卡**           |
| `tabStates` | `component`                       | 同第一行                                                                                                                                |

- 其余字段原样（含 `params`、`state`、`version`、卡片位置、`meta`）；隔离表不迁。
- 记录结构不对（不是对象、没有 `cards` 数组之类）的原样留着不动、不抛：认不出的记录由原来的读时校验和修复处理（进隔离表），迁移不另起一套判断。
- 用户自己用「同一张」多选造出的组（`group_…`）不是场景 id，不动。

## 设计：配置迁移（待主对话定做法）

### 现状

- 每个配置文件最外层有 `version`（`packages/config` 的 `FILE_KEYS`），新建文件时写声明的版本；`keybindings`、`plugins` 都是第 1 版。
- 只认「文件比程序新」：`readConfigText` 报 `newer-version`，认得的项照用，`ConfigCategory` 不许写。
- **没有迁移机制**：`ConfigDefinition` 只有 `category`、`version`、`schema`，没有迁移函数；host 的 `ConfigCategory.load` 读到旧版本的文件不做任何事。需求 0050 写着「先不做迁移：两类都是第 1 版，没有旧版本要升；第一次改结构时一起做」。技术方案第 18.7 节有设计：按顺序跑迁移纯函数，写回前先备份成 `<分类>.json.v<旧版本>.bak`，迁移失败不写、旧文件原样留着。
- 这一份是「第一次改结构」。

### 建议的最小做法（照技术方案第 18.7 节，等主对话定）

1. `packages/config`：`ConfigDefinition` 加可选的 `migrations`，每一步 `{ toVersion, migrate(written) }`，跟画布存储的 `StorageMigration` 一个样子；`migrate` 是纯函数，收文件里写的对象（不含 `$schema`、`version`），交回要做的改动 `ConfigChange[]`（`set`、`remove`），用现有的 `editConfigText` 按项改文字，用户写的注释和排版留着；最后一步把 `version` 改成声明的版本。`defineConfig` 在定义时查：步骤按版本连续、最后一步等于 `version`。
2. `packages/host-core` 的 `ConfigCategory`：读到的文件 `version` 比声明的旧（没写 `version` 的当第 1 版），在同一条读写队列里：先把原文字写成 `<文件>.v<旧版本>.bak`（已有同名的不覆盖），再按顺序算出新文字，用现有的 `files.replace`（先写临时文件再改名、文件中途变了就不换）换上，然后照常读。迁移抛错、写不进去：不改原文件、记日志，这一次照原样读（旧 id 的项读成没写），下次读文件再试。迁完的文件版本是新的，再读不会再迁。
3. `packages/sdk`：`keybindingsConfig`、`pluginsConfig` 升到第 2 版，各加一步迁移，旧 id 对照只写在这两步里：
   - `keybindings`：`mac`、`other` 两张表里键以 `openatelier.agents/tree:`、`openatelier.agents/chat:` 开头的，换成 `openatelier.agent-tree/tree:`、`openatelier.chat/chat:` 开头，值原样；新键已经有了（手改过）就留新键、去掉旧键。
   - `plugins`：`plugins["openatelier.agents"]` 拷给 `openatelier.agent-tree`、`openatelier.chat`（已有的不覆盖），去掉旧的。
4. 测试（一律临时目录）：sdk 两步迁移的纯函数（只有一种前缀、两种都有、混着别的插件的键、没有旧 id、表是空的）；`config` 按改动改文字（注释留着、版本号改对、再迁一次不变）；host-core 的 `ConfigCategory`（备份写出来且是原文、原子替换、迁移抛错或写失败原文件不变、文件不存在不迁不建、迁完再读不再迁）。
5. 动 `config`、`host-core`、`sdk` 的公开接口，按协议变更走，`docs/plugins.md`「插件自己的配置」加一段迁移的写法（插件的配置也能用）。

规模：产品代码约 150 行，加测试。

## 拆分本身带来的、看得见的变化

1. 设置「插件」页签里原来的一项「对话」变成「对话树」「对话」两项，各自能停用。这是拆分的目的。
2. 用户改过的对话树、对话卡快捷键存在 host 的 `config/keybindings.json` 里，键是快捷键的完整 id（`openatelier.agents/tree:search`）；在设置里停用过对话插件，记在 `config/plugins.json` 的 `openatelier.agents` 下。id 一改这两样就对不上了（改过的键回到默认、停用了的插件重新启用），所以也要迁，见「设计：配置迁移」（主对话定：跟画布一样，按文件的格式版本号走一步的一次性数据迁移，迁完不认旧 id，不做兼容层、不做双读）。

## 不做的事

- 不改行为、不加功能、不改界面；视图、模型、文案原样搬。
- 下面这些不合规的地方原样搬到新路径，留给拆完以后的对话树线、对话线：拷贝直接写剪贴板（`navigator.clipboard` 两处）、对话卡 `reveal` 入参 `z.unknown()`、「正在分叉」在视图里、输入框的字在视图里有一份、文件选择器记忆键在内存、入口 `inject` 没写全、命令风险标注、`userGestureOnly`、对话树自己的设置页签。
- `scripts/plugins-baseline.json` 里原来的四处按新路径改键、总数不变：`clipboard|plugins/chat/src/client/views/chat-view.tsx` 1、`clipboard|plugins/agent-tree/src/client/views/tree-view.tsx` 1；原来 `inject-missing|plugins/agents/src/client/index.ts` 的 2 处按拆开后两个入口各自真实缺的数拆开（以 `pnpm check:plugins` 实际报的为准，写进验收记录）。
- 不动引擎插件，不动协议里的 `agents`、`workspaces` 服务契约（那是引擎的服务名，不是这个插件）。
- 不合并两套测试假服务（对话树线记着的「两套假服务合成一套」另做）。

## 验收标准

- [ ] A1：`sdk` 导出 `AGENT_SCENE`；对话树、对话卡的 `opens` 键是它，对话卡的 `accepts` 是 `[AGENT_SCENE]`；对话树打开对话（单击、在新卡片中打开）、新对话，对话卡分叉，发出的打开请求 `kind` 都是它，`target` 是 `{ hostId, agentId }`。
- [ ] A2：`plugins/agent-tree`、`plugins/chat` 各是一个完整的插件（清单、包、README、前端入口、i18n、单测、端到端），两边的源码和测试都不 import 对方，也不写对方的 id；`plugins/agents` 不存在；全仓（除本需求文档的对照表、迁移的旧 id 对照表和它的测试）搜不到 `plugins/agents`、`openatelier.agents`、`@openatelier/plugin-agents`。
- [ ] A3：出厂清单两行；页面和 host 都装上两个插件、都是 `running`；「插件」页签列出两项。
- [ ] A4：存储迁移：第 1 版的数据（有对话树卡、对话卡、一张卡里多个页签混着别的组件、改过跳转规则和固定住的对话卡）迁完组件 id、`jump`、`bound` 都是新的，别的字段原样；画布里没有这两种卡的数据迁完不变；迁移是幂等的（对迁过的记录再跑一次不变）；升级后数据库版本是 2。
- [ ] A9：配置迁移：第 1 版的 `keybindings.json`（只有对话树的旧键、两种旧键都有、混着别的插件的键）、`plugins.json`（停用了 `openatelier.agents`、没有旧 id）迁完键对、别的键原样、版本是 2、再迁一次不变；写之前留了备份，迁移出错或写失败原文件不变；文件不存在时不迁不建。测试一律用临时目录。
- [ ] A5：在真实浏览器里：用第 1 版存储（测试钩子写入旧 id 的画布）打开页面，对话树卡和对话卡都正常显示内容，在对话树点对话开进原来固定住的那张对话卡。
- [ ] A6：搬走的单测、视图单测、端到端全部在新位置跑过，一条不删、不改弱；对话树的端到端（`tests/e2e/conversation-tree/`）、对话卡的端到端（`plugins/chat/e2e/`）、主链路（`tests/chain`）过。
- [ ] A7：`pnpm check:quick` 过；合规检查基线照「不做的事」里说的改，没有新增违规；样式令牌基线按新路径改键、数不变。
- [ ] A8：变异检查：撤掉打开场景改动、撤掉存储迁移、撤掉共享代码的搬家，对应测试变红（记进验收记录）。

## 要主对话定的事（定之前只做不受影响的部分）

1. **测试帮手怎么分。** `jscpd` 不许复制，推荐往 `testkit` 加三样很小的测试工具（都是 `sdk` 类型的造数据或假服务，`testkit` 的本职）：
   - `createRecordingFilePicker(result)`：假 `ctx.filePicker`，记下每次弹出的选项（照 `createRecordingOpen`、`createRecordingClipboard`），约 15 行；对话卡测试用它代替借对话树的 `fakeFilePicker`，对话树也换成它。
   - 造对话的「不关心的字段」（现在的 `QUIET_AGENT_FIELDS`）和一个空的共享对话记录（现在 `conversationOf` 的默认值），约 40 行；两边各自的造数据函数（对话树 `agentIn`、对话卡 `agentOf`、`conversationOf`）在它上面加自己的默认值，测试里用到的值一个不变。
   - 对话树单测用的假 `ctx.agents`（五个方法）在 `agent-tree` 里自己写一份，不进 `testkit`、不借对话卡的。
     不加 `testkit` 的话，对话树只能把借来的那几样按不同写法重写一遍，等于绕门禁，不推荐。
2. **配置迁移的做法。** 配置体系现在没有迁移机制，按「设计：配置迁移」里建议的最小做法（照技术方案第 18.7 节）做，还是另有安排。

## 验收记录

（做完填）

| 验收标准 | 怎么验的 |
| -------- | -------- |
