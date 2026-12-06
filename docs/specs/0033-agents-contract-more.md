# 0033 对话契约补齐

> **状态：** 已完成
> **分支：** `feat/agents-contract-more`

## 背景

对话树卡和对话卡要做改名、恢复归档、改模型和模式、清除未读、重开对话、撤回和提前发出排队的消息，还要把 agent 的提问画成表单、在「对话」分区里放不属于任何项目的对话。0016 定契约时把这些都列在「这次不做」里，现在补上。

照 0016、0020 的做法：行为照内部引擎 0.19.1，字段名和语义对齐引擎的协议，比引擎多出来的规则不做；每个新方法对应引擎的一个请求，写在 `plugins/engine/README.md` 的方法对照表里。条目的版本、CLI、原始工具名这次不进协议。

## 用户场景

1. 在对话树卡里给对话改个名字；归档了的对话点「恢复」又回到列表里。
2. 在对话卡里把模型从一个换成另一个、调思考强度、切模式，几项一起改也是一次提交；这期间对话被别处换了提供方，这次修改被拒，界面提示「提供方已经变了」。
3. 看过一个回合结束的对话，未读标记消失，所有客户端一起消失。
4. 对话卡住了，点「重开」：正在跑的回合被打断，对话从引擎存的记录重新载入。
5. 运行中排了几条消息：撤回其中一条；把另一条「现在就发」，它和排在它前面的一起发出。
6. agent 用提问工具问了两个问题：对话卡里弹出表单，回答后，时间线里那一条变成带答案的提问。
7. 不选目录直接开一段对话：host 给它建一个私有目录；对话树「对话」分区里能看到它，不显示路径；断线重发只建出一个。

## 验收标准

### 方法

- [ ] `agents.rename({ agentId, title })` 改对话的标题，回 `{}`；标题去掉首尾空白后为空回 `INVALID_INPUT`；改完经 `agents.list` 推给所有客户端。
- [ ] `agents.unarchive({ agentId })` 恢复归档的对话，回恢复后的 `Agent`（`archivedAt` 为 `null`）；没归档的对话原样返回，不打断它。
- [ ] `agents.applyConfig({ agentId, expectedProvider, model?, thinkingOptionId?, modeId? })` 改模型、思考强度、模式，回改完的 `Agent`；三项一项都不给回 `INVALID_INPUT`；对话的提供方跟 `expectedProvider` 对不上回 `CONFLICT`，什么都不改。
- [ ] `agents.clearAttention({ agentId })` 之后对话的 `requiresAttention` 为假，回 `{}`。
- [ ] `agents.reload({ agentId })` 从引擎存的记录重开对话，回重开后的 `Agent`；正在跑的回合被打断。
- [ ] `agents.withdrawQueued({ agentId, messageId })` 撤回一条排队的消息，回 `{ item }`（撤回的那一条，形状跟 `agents.queue` 里的 `QueuedMessage` 一样）；没有这一条回 `NOT_FOUND`，已经在发了回 `CONFLICT`。
- [ ] `agents.promoteQueued({ agentId, messageId, activeTurnBehavior })` 现在就发出这一条和排在它前面的，回 `{}`；`activeTurnBehavior` 是 `interrupt` 或 `steer`，每次显式交给引擎；没有这一条回 `NOT_FOUND`，已经在发了回 `CONFLICT`。
- [ ] 每个新方法的入参、出参在 `packages/protocol` 里有合法和非法样例；对话不存在时都回 `NOT_FOUND`；引擎的错误文字不往外送。

### 提问条目

- [ ] 新条目类型 `tool.question`：claude 的 `AskUserQuestion`、codex 的 `request_user_input` 工具调用翻成它，`data` 带问题（文字、短标题、选项、能不能多选）和答案（还没答时为 `null`）。
- [ ] 认不出的提问（问题列表解析不了）照旧落到原来的类型（claude 是 `tool.unknown`，codex 是 `tool.text`），不弄坏整条流。

### 不带目录的对话

- [ ] `agents.create` 的 `workspaceId` 可以不给：host 在 `$OPENATELIER_HOME/private/<agentId>/` 建一个空目录，开成目录，在里面建对话；重放同一个 `agentId` 只建出一个目录、一个对话。
- [ ] `Workspace` 多一个 `kind: 'project' | 'private'`，host 按路径是不是在私有目录下算出来；`workspaces.list` 两种都列。

### 测试

- [ ] 单测：每个新方法的服务实现、`tool.question` 的翻译、私有目录。
- [ ] 契约测试（`plugins/engine/contract/agents-service.test.ts`）对着真实引擎走完上面每一条，组名进 `plugins/engine/README.md` 的关注清单和方法对照表。
- [ ] 对话主链路验收 `tests/chain/` 照样过；`pnpm check:merge` 全过。

## 已定的默认

都按推荐定：

- **`applyConfig` 发一个请求，不连发三个。** 引擎有整组改设置的请求 `agent.config.apply.request`，引擎的界面在几项一起改时（换配置档、换提供方后补上改过的设置）用它；连发三个单项请求，中间会被打断、会跟别的客户端的修改交错。顺序和中途失败都照引擎（见设计）。
- **`applyConfig` 的 `modeId` 不能是 `null`**：引擎不收空的模式；`model`、`thinkingOptionId` 给 `null` 表示恢复提供方的默认，照引擎。
- **`applyConfig` 被拒但不是提供方、归档的原因时回 `INVALID_INPUT`**：引擎只给一段错误文字、不给原因码，剩下的原因基本都是提供方不接受这个值（模式不存在、这个模型没有这档思考强度）。
- **`unarchive` 只对已归档的对话发请求。** 引擎恢复归档和「重开」是同一个请求，对没归档、正在跑的对话会打断它；引擎的界面只在归档的对话上给「恢复」按钮。没归档时原样返回当前的对话，重试也安全。
- **`reload` 对归档的对话照引擎一起恢复归档。**
- **标题照引擎去掉首尾空白**，引擎不收空标题，我们在入参校验时就挡掉。
- **codex 的 `request_user_input` 也翻成 `tool.question`**：它的问题和答案在引擎工具调用的 `metadata` 里有结构化的一份；`metadata` 只在 host 里读，照旧不往外送。codex 的提问只在计划模式下才有，这次只写单测，契约测试只走 claude。
- **claude 的答案从工具的回复文字里读。** 引擎只在时间线里留下 claude 回给模型的那段文字（`"问题"="答案"`），没有结构化的答案；按已知的问题全文去找，找不到的那一题答案为 `null`。这依赖 claude 自己的回复格式，记进关注清单的「提问条目」一组，契约测试拿真实的 claude 守住。
- **私有目录 0700，归档、删对话时不删**：引擎归档对话时也不删工作区的目录；清理以后单独写需求。
- **假模型接口多一种回合：按名字调一个工具**（只给 claude 的 Anthropic 接口用），契约测试靠它让 claude 调 `AskUserQuestion`。
- **`withdrawQueued` 回 `{ item }`**，不回 `{}`：理由见设计。
- **`promoteQueued` 的 `activeTurnBehavior` 不收 `queue`**：要提前的这一条本来就在队里，再「排到这一轮之后」等于没提前；引擎的请求也只收 `interrupt`、`steer`（见设计）。
- **`reload`、`unarchive` 只回 `Agent`，不带引擎的 `historyDiverged`**：第一版不弹「历史对不上」的提醒；条目流换了 epoch，订阅方照旧收到 `sub.reset` 整段重来。以后要提醒时在出参上加字段，不改已有的。
- **client-core 里「没有目录不让发」这次不改**（`packages/client-core/src/conversations/conversation-sender.ts`）：这份只改契约和 host。合进去以后由协议负责人在 client-core 上补：草稿没选目录时 `agents.create` 不带 `workspaceId`。
- **对话树「对话」分区怎么取**：不带 `ids` 订 `workspaces.list`，拿整台 host 的目录，`kind === 'private'` 的就是不属于任何项目的对话所在的目录；`Agent` 上不加标记，对话按它的 `workspaceId` 找到目录再看 `kind`。私有目录的路径、名字（就是 `agentId`）界面都不显示。

## 设计

动到 `protocol` 的公开接口（`agents`、`workspaces` 两份契约和条目类型）和 `testkit` 的假模型接口；实现只在 `plugins/engine/src/host/`。客户端代理按契约生成，不另写。

### 新方法

出处都是内部引擎 0.19.1（`a9a803be`）仓库内的路径和行号。

| 线上名字                | 入参 → 出参                                                                   | 风险        | 引擎的请求 / 客户端方法                                                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agents.rename`         | `{ agentId, title }` → `{}`                                                   | safe        | `update_agent_request` 带 `name`（`packages/protocol/src/messages.ts:1172`）/ `updateAgent`（`packages/client/src/daemon-client-core.ts:3898`）                           |
| `agents.unarchive`      | `{ agentId }` → `Agent`                                                       | safe        | `refresh_agent_request`（`messages.ts:2187`）/ `refreshAgent`（`daemon-client-core.ts:4196`）；引擎界面这样恢复归档（`packages/app/src/hooks/use-unarchive-agent.ts:33`） |
| `agents.applyConfig`    | `{ agentId, expectedProvider, model?, thinkingOptionId?, modeId? }` → `Agent` | privileged  | `agent.config.apply.request`（`messages.ts:2456`，内容 `AgentConfigApplySchema` 在 `:2438`）/ `applyAgentConfig`（`daemon-client-core.ts:5000`）                          |
| `agents.clearAttention` | `{ agentId }` → `{}`                                                          | safe        | `clear_agent_attention`（`messages.ts:3454`）/ `clearAgentAttention`（`daemon-client-core.ts:2684`）                                                                      |
| `agents.reload`         | `{ agentId }` → `Agent`                                                       | destructive | `refresh_agent_request` / `refreshAgent`，同 `unarchive`                                                                                                                  |
| `agents.withdrawQueued` | `{ agentId, messageId }` → `{ item: QueuedMessage }`                          | safe        | `agent.queue.withdraw.request`（`messages.ts:2327`）/ `withdrawAgentQueueItem`（`daemon-client-core.ts:4442`）                                                            |
| `agents.promoteQueued`  | `{ agentId, messageId, activeTurnBehavior }` → `{}`                           | privileged  | `agent.queue.promote.request`（`messages.ts:2334`）/ `promoteAgentQueueItem`（`daemon-client-core.ts:4463`）                                                              |

每个方法先取一次对话，没有回 `NOT_FOUND`（跟现有的方法一样）；引擎的回复按 `translate/engine-shapes.ts` 的白名单解析；回 `Agent` 的方法在引擎回了之后再取一次对话快照翻成协议。

#### `rename`

`title` 是 `z.string().trim().min(1)`。引擎去掉首尾空白，空了就回 `accepted: false`（`packages/server/src/server/agent/lifecycle-command.ts:142`）；我们在入参校验里就挡掉，引擎再拒只可能是别的意外，回 `INTERNAL`。引擎对运行中和已存起来的对话都能改（`packages/server/src/server/agent/agent-manager.ts:4350`），归档的也能改。

#### `unarchive` 和 `reload`

两个都是引擎的 `refresh_agent_request`（`packages/server/src/server/session.ts:5593`）：先清掉归档（`agent-prompt.ts:308` 的 `unarchiveAgentState`）；对话还在内存里就先打断正在跑的回合、从磁盘重新载入，不在内存里就按存下的记录恢复（`session.ts:5665`）。所以：

- `reload` 风险是 `destructive`；对归档的对话一起恢复归档。
- `unarchive` 要是 `safe`，就不能打到没归档、正在跑的对话上：`archivedAt` 为 `null` 时直接返回当前的对话，不发请求。引擎的界面也只在归档的对话上给「恢复」（`packages/app/src/components/archived-agent-callout.tsx:87`）。
- 引擎重载后会回一个 `historyDiverged`（重新导入的历史跟原来的对不上），引擎界面拿它弹一条提醒；这次不往外送，条目流那边换了 epoch 时订阅方照旧收到 `sub.reset` 整段重来。

#### `applyConfig`

- 入参：`expectedProvider` 必填；`model`、`thinkingOptionId` 是 `string | null`，`modeId` 是 `string`，三项都可选、至少给一项（schema 上的 `refine`）。字段名跟 `providerChoiceSchema` 一致，host 交给引擎时 `model` 改名为 `modelId`。
- **发一个请求**：`agent.config.apply.request`，带 `expectedProvider`。引擎在一个请求里按**模型 → 模式 → 思考强度**的顺序改，没给的项不动（`packages/server/src/server/session/agent-config/agent-config-session.ts:206`）：先改模型，因为思考强度要对着它所在的模型才有意义。
- **中途失败照引擎，不回滚**：哪一步被拒就停在那一步，前面已经改了的保留；引擎每改一步都先把对话的新状态推出来，所以客户端经 `agents.list` 看到的就是实际生效的那部分（同一处的注释写明了不做回滚和预检的理由：回滚多半打在已经坏掉的会话上，预检会在提供方之外再写一份会漂移的规则）。
- **引擎怎么拒**：回复只有 `accepted: false` 和一段错误文字（`messages.ts:2380`），客户端方法把它变成普通的异常。拒的原因有：对话被归档（`packages/server/src/server/agent/agent-loading.ts:82`）、提供方跟 `expectedProvider` 对不上（`agent-manager.ts:4801`）、提供方不接受这个值（比如 claude 的模式不在它那几个里、这个模型没有这档思考强度）、对话不存在。
- **错误码**：不读引擎的错误文字，被拒之后重新取一次对话按状态分：没了回 `NOT_FOUND`；已归档回 `CONFLICT`；提供方不是 `expectedProvider` 回 `CONFLICT`；都不是回 `INVALID_INPUT`。错误文字只进 host 日志。重新取对话本身失败（引擎断了）就照常回 `UNAVAILABLE` 或 `INTERNAL`。
- 引擎回的 `notice`（提供方的提示，比如「下一回合才生效」）这次不往外送。

#### `clearAttention`

引擎的 `clear_agent_attention`：对话不存在时引擎只记日志、不回复（`session.ts:5894`），所以必须先取对话、没有就回 `NOT_FOUND`，不然调用会一直等到超时。已归档的对话引擎不动它（`agent-manager.ts:4162`），照引擎。

#### `withdrawQueued`、`promoteQueued`

- 引擎回 `withdrawn` / `promoted`，没成时带原因 `not_found` 或 `already_dispatching`（`messages.ts:5664`）：`not_found` → `NOT_FOUND`，`already_dispatching` → `CONFLICT`；回复带 `error` 时回 `INTERNAL`。
- 撤回成功时引擎回被撤回的那一项，host 按 `queuedMessageSchema` 翻好回 `{ item }`：对话卡的「编辑排队消息」靠它把文字和要切换的提供方放回输入框。只有 host 知道撤回那一刻它还在不在队里，客户端自己从排队镜像里找会跟别的客户端的提前、撤回撞上（引擎界面就是这样用的，`packages/app/src/composer/queue/actions.ts:21`）。
- 「提前」照引擎是**现在就发出这一条和排在它前面的**，不是挪到队头（`packages/server/src/server/agent/agent-messages/delivery.ts:232`、`internal/sqlite-store.ts:422`）。引擎界面的「立即发送」按用户的发送设置传 `steer` 或 `interrupt`（`packages/app/src/composer/queue/actions.ts:47`）。`activeTurnBehavior` 只收这两个：引擎这个请求用的是只有 `interrupt`、`steer` 的 `ActiveTurnBehaviorSchema`（`messages.ts:1469`、`:2334`），不是发消息用的那个带 `queue` 的。
- 撤回、提前之后排队变了，`agents.queue` 照常推新的整份。

### 提问条目 `tool.question`

- **引擎里长什么样。** 提问走待处理请求（`kind: 'question'`），时间线里留下的是那次工具调用：
  - claude 的 `AskUserQuestion`：细节是 `unknown`，`input` 是模型给的 `{ questions }`（`packages/server/src/server/agent/providers/claude/tool-call-detail-parser.ts:218`）；答完后 `output` 里是 claude 回给模型的文字，答案写成 `"问题全文"="答案"`（`providers/claude/agent.ts:6582` 起）。
  - codex 的 `request_user_input`：细节是 `plain_text`（排好版的文字），结构化的问题和答案在工具调用的 `metadata.questions`、`metadata.answers` 里，答案按问题的 id、每题一个字符串数组（`providers/codex-app-server-agent.ts:1396`）。
- **`data` 的形状**照引擎界面的提问表单（`packages/app/src/components/question-form-card-core.ts:1～16`），只留显示要的字段，回答表单要的（`allowOther`、`allowEmpty`、`placeholder`、`dismissLabel`）在待处理请求的 `input` 里，不在条目上：

```ts
{
  callId: string; name: string; status: 'running' | 'completed' | 'failed' | 'canceled'; error: JsonValue | null; // 跟别的 tool.* 一样
  detail: {
    questions: {
      question: string;          // 问题全文
      header: string;            // 短标题
      options: { label: string; description?: string; preview?: string }[]; // 没有选项时是空数组，界面给文本框
      multiSelect: boolean;
    }[];
    answers: (string | null)[] | null; // 跟 questions 按下标对齐；还没答（running）、被拒（failed、canceled）时为 null
  };
}
```

- 多选的答案是一个字符串，选项用 `, ` 连起来，照引擎界面交给提供方的写法（`question-form-card-core.ts:106`）；codex 的数组也这样连起来。
- **怎么认**：工具名是 `AskUserQuestion`（claude）或 `request_user_input`（codex），而且问题列表按上面的形状解析得了；解析不了就照旧落到原来的类型，工具调用结束时还解析不了才记日志。claude 的入参是一段段流进来的，引擎每收到一段就推一行半截的工具调用（`providers/claude/agent.ts:6906` 的 `handleToolInputDelta`），这几行先照旧落到 `tool.unknown`，入参完整以后同一条变成 `tool.question`。
- `detail` 没有 `type` 字段：引擎没有这一类细节，它不进 `toolDetailSchema`（待处理请求的 `detail` 不会是它）。

### 不带目录的对话

- `agents.create` 的 `workspaceId` 改成可选。不给时 host：
  1. 建 `$OPENATELIER_HOME/private/<agentId>/`（`private` 和它下面的目录都是 0700；`agentId` 是 UUID，不会跳出这个目录）；
  2. 取它的真实路径，经 `openProject` 开成目录（同一个路径引擎只开一个）；
  3. 带这个目录 id 照常建对话（幂等键还是 `agentId`）。
     重放同一个 `agentId`：建目录是幂等的，开出同一个目录，引擎按幂等键回同一个对话。
- `Workspace` 加 `kind: 'project' | 'private'`：host 在会话开始时取 `$OPENATELIER_HOME/private` 的真实路径，目录的路径在它下面就是 `private`。不另外存。`workspaces.list` 两种都列；`Agent` 不变，私有对话照常带它私有目录的 id 和 `cwd`，界面按目录的 `kind` 决定不显示路径、放进「对话」分区。
- 引擎给这种目录起的显示名是目录名（就是 `agentId`），界面用对话的标题。

### 假模型接口

`@openatelier/testkit/node` 的 `ScriptedReply` 加一种：`{ kind: 'tool-use', name, input }`，在 Anthropic 接口上回一个指定名字和入参的 `tool_use` 块；请求的工具列表里没有这个工具时回 500，跟现有的命令工具一样让测试看见。OpenAI 接口不支持这种回合，直接报错。

### 跟着契约改的别处

- **测试用的假 host**（0039，`@openatelier/testkit/node`）：七个新方法各给一个最简实现（照引擎插件的规则只改对话的状态，排队总是空的，撤回、提前回 `NOT_FOUND`）；目录照真 host 带 `kind`；`create` 不给目录时同样建私有目录。插件改成 `createFakeAgentsPlugin({ openatelierHome })`，跟引擎插件一样从 host 的数据目录算私有目录的位置。
- **自带渲染器**（0032）：`tool.question` 有自己的渲染器，工具调用的渲染器只接有细节 `type` 的那几类（补丁由渲染器那条线写）。
- 私有目录的子目录名 `PRIVATE_WORKSPACES_DIRECTORY` 放在 protocol，引擎插件和假 host 都从这里拿。

### 没选的做法

- **`applyConfig` 连发三个单项请求**：引擎客户端在服务端不支持整组请求时才这样做（`packages/app/src/composer/provider-switch/store.ts:301`），中间会被打断、跟别的客户端的修改交错；0.19.1 支持整组请求（`packages/server/src/server/websocket-server.ts:2540`）。
- **按引擎的错误文字分错误码**：文字没承诺稳定，而且要往外送就违反「引擎的错误文字不外送」；按状态分不依赖它。
- **host 自己记下 claude 提问的答案**（`agents.respond` 时就知道）：host 重启就丢，而且是引擎没有的状态。
- **私有对话不建目录、直接用 `OPENATELIER_HOME`**：几个对话共用一个工作目录，agent 写的文件会互相看见。

### 怎么验证

- 浏览器单测（`packages/protocol/src/agents.test.ts`）：七个新方法的入参、出参合法和非法样例；`tool.question` 的样例和不合法的；`Workspace.kind`；`agents.create` 不带 `workspaceId`；名单核对。
- Node 单测（`plugins/engine/src/host/`，用 `testing/fake-engine-port.ts`）：每个新方法交给引擎的参数、回的结果、错误码（`applyConfig` 被拒后按状态分的四种）；`unarchive` 没归档时不发请求；`tool.question` 的翻译（claude、codex 的引擎原样数据，答前、答后、被拒、认不出）；私有目录的建法、重放、`kind`。
- 契约测试（`plugins/engine/contract/agents-service.test.ts`，真实引擎、脚本化假模型接口），新加的组：
  - 「改名和恢复归档」：改名后列表里的标题变了；归档再恢复，`archivedAt` 回到 `null`。
  - 「改设置」：claude、codex 各改一次模型、思考强度、模式，读回的对话对得上；`expectedProvider` 对不上回 `CONFLICT`，对话没变。
  - 「清除未读」：回合结束后 `requiresAttention` 为真，清除后为假。
  - 「重开对话」：空闲的对话重开后照常能发消息，历史还在。
  - 「排队的撤回和提前」：停住一个回合，排两条；撤回一条，回的 `item` 是那一条，排队里只剩另一条；提前发出另一条后排队清空、消息发出；撤回不存在的回 `NOT_FOUND`。
  - 「提问条目」：claude 调 `AskUserQuestion` → 出 `kind: 'question'` 的待处理请求 → 回答 → 条目变成带答案的 `tool.question`，实时的跟拉回来的一样。
  - 「私有目录」：不带目录建对话，重放同一个请求，只有一个私有目录、一个目录（`kind: 'private'`）、一个对话、一条用户消息。

## 验收记录

| 验收标准                                                     | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agents.rename`                                              | 浏览器单测 `agents.test.ts`「rename 的入参」（空串、全是空白不合法）「改名的标题去掉首尾空白」；Node 单测 `engine-session.test.ts`「改名原样交给引擎，改完经对话列表看到新标题」「补齐方法的服务实现」（回 `{}`，交给引擎的是去掉空白的标题）；契约「改名和恢复归档」：真实引擎上改名后对话列表里的标题变了                                                                                                                                                                                                                                                                     |
| `agents.unarchive`                                           | 单测「恢复归档：没归档时原样返回、不发请求；归档了才交给引擎，回恢复后的对话」；契约「改名和恢复归档」：归档再恢复，回的和列表里的 `archivedAt` 都回到 `null`；「没归档的对话恢复归档：原样返回，正在跑的回合不被打断」：停住的回合照常写完                                                                                                                                                                                                                                                                                                                                     |
| `agents.applyConfig`                                         | 浏览器单测「applyConfig 的入参」（三项都不给、`modeId: null`、没有 `expectedProvider` 不合法）；单测「改设置」四条：一个请求带着 `expectedProvider`、提供方变了和已归档回 `CONFLICT` 且什么都没改、提供方不接受回 `INVALID_INPUT` 且照引擎不回滚、被拒时对话没了回 `NOT_FOUND`；契约「改设置」：claude、codex 各一次改模型、思考强度、模式，回的和重新取的对话都对得上；`expectedProvider` 对不上回 `CONFLICT`，模型、思考强度、模式都没变                                                                                                                                      |
| `agents.clearAttention`                                      | 单测「清除未读：之后对话的 requiresAttention 为假」；契约「清除未读」：回合结束后 `requiresAttention` 为真、原因 `finished`，清除后列表和重新取的都为假                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `agents.reload`                                              | 单测「重开：不管有没有归档都交给引擎，回重开后的对话」；契约「重开对话」：空闲的对话重开后照常能发消息、前后两条用户消息都在；另加一条「正在跑的对话重开」：停住的回合被打断、那段回复没写完，重开后照常能发消息                                                                                                                                                                                                                                                                                                                                                                |
| `agents.withdrawQueued`                                      | 单测「撤回回撤回的那一条，按协议的排队消息翻好」「撤回、提前：没有这一条回 NOT_FOUND，已经在发了回 CONFLICT」；契约「排队的撤回和提前」：停住回合、排两条，撤回一条回的 `item` 就是那一条，排队里只剩另一条，再撤回同一条回 `NOT_FOUND`，撤回的那条没发给模型                                                                                                                                                                                                                                                                                                                   |
| `agents.promoteQueued`                                       | 浏览器单测「promoteQueued 的入参」（`activeTurnBehavior` 是 `queue` 不合法）；单测「提前：运行中怎么办原样交给引擎」和上面那条的 `NOT_FOUND`、`CONFLICT`；契约「排队的撤回和提前」：提前另一条后排队清空、那条发给了模型                                                                                                                                                                                                                                                                                                                                                        |
| 入参出参样例；对话不存在回 `NOT_FOUND`；引擎的错误文字不外送 | 浏览器单测：七个方法各有入参、出参的合法和非法样例，「三个服务的方法和话题都在」核对名单，「新方法的风险等级」；单测「对话不存在 › 每个新方法都回 NOT_FOUND，不交给引擎」；单测「被拒以后按对话的状态分」核对错误里没有引擎的原文、原文进了日志；别的引擎异常照 0019 在 host-core 里回 `INTERNAL`                                                                                                                                                                                                                                                                               |
| `tool.question`                                              | 浏览器单测「tool.question 的样例合法」（claude 还没答、codex 答完各一个）「提问的细节不合法」（没有问题、答案对不齐、缺短标题）；Node 单测 `question.test.ts`：claude 还没答、答完（问题里带引号和逗号也拆得对）、找不到的那题为 `null`、被拒，codex 还没答、答完（按 id 对上、多选用 `, ` 连起来、`metadata` 不外送）、被拒，投影照引擎浅合并 `metadata`；契约「提问条目」：假模型接口让真实的 claude 调 `AskUserQuestion`，出 `kind: 'question'` 的待处理请求，回答后条目变成 `completed`、答案是 `['Postgres', 'Auth, Search']` 的 `tool.question`，实时的跟拉回来的逐条相同 |
| 认不出的提问落回原来的类型                                   | 单测「问题列表解析不了：照旧落到 tool.unknown；结束时还认不出才记日志」「运行中入参还在流进来：先落到 tool.unknown，不记日志」「metadata 里没有问题：照旧落到 tool.text，记一条日志」                                                                                                                                                                                                                                                                                                                                                                                           |
| `agents.create` 不带 `workspaceId`                           | 浏览器单测「create 的入参」多一个不带目录的合法样例；单测「私有目录」：建 `private/<agentId>/`、根和它都是 0700、按真实路径开成目录、对话的 `cwd` 就是它；重放只有一个私有目录、一个目录、一个对话；对话 id 跳出根目录时不建；契约「私有目录」：真实引擎上重放同一个请求，只有一个私有目录、一个 `kind: 'private'` 的目录（名字是 `agentId`）、一个对话、一条用户消息                                                                                                                                                                                                           |
| `Workspace.kind`                                             | 浏览器单测「workspaces.open 的出参」（缺 `kind` 不合法）「workspaces.list 的增量」（两种都合法、别的取值不合法）；单测「项目目录的种类是 project；私有目录的根本身不算私有目录」；契约「私有目录」里原来的项目目录仍是 `project`                                                                                                                                                                                                                                                                                                                                                |
| 单测                                                         | `pnpm test` 的 browser、node 两个项目里上面列的这些                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 契约测试，组名进 README                                      | `plugins/engine/contract/agents-service.test.ts` 新加七组：改名和恢复归档、改设置、清除未读、重开对话、排队的撤回和提前、提问条目、私有目录；组名写进 `plugins/engine/README.md` 的方法对照表和关注清单，关注清单每组列了上游要看的文件                                                                                                                                                                                                                                                                                                                                         |
| 主链路验收、`check:merge`                                    | 分支上 `pnpm check:merge` 全过：静态检查、单测和覆盖率、Chromium 端到端，加上改动碰到引擎带上的引擎契约测试和 `tests/chain/` 主链路验收                                                                                                                                                                                                                                                                                                                                                                                                                                         |
