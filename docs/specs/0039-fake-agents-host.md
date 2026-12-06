# 0039 测试用的假 host：不带引擎的对话和目录服务

> **状态：** 进行中
> **分支：** `feat/fake-agents-host`

## 背景

对话树卡（0027）、对话卡（0038）要在真实页面上验收：列出对话、状态变化、加目录、连不上和重连、新对话打开到对话卡。这些都要一台 host 提供 `agents`、`workspaces` 两个服务。现在能提供它们的只有内部引擎插件，起一次要好几秒，还要本机真实的 claude、codex 和假模型接口；放进每次合并都跑的 Chromium 端到端，会让机器负载和合并排队更重。

所以给 testkit 加一台不带引擎的假 host：协议、握手、订阅、续订都是真的 host-core，只把 `agents`、`workspaces` 换成内存里的假实现，测试从外面摆数据、推状态。要走真实回合的验收（跑完变蓝点、停止、真回复）照旧放主链路验收（`tests/chain/`），不进每次合并。

## 用户场景

1. 对话树的端到端测试在 worker 里起一台假 host，页面经测试钩子接上它；测试摆进两个目录、五个对话，树上列出来。
2. 测试把一个对话的状态改成运行中，树上转圈；再改成空闲并标上要看，树上变蓝点。
3. 测试先把对话服务标成「启动中」再让页面连上，树顶上是黄条；标回可用，列表出来。
4. 测试掐断页面到假 host 的连接，页面红条倒数；恢复以后页面自己连回来，数据都在。
5. 页面点「停止这一轮回复」，假 host 收到 `cancel`，这个对话变回空闲，推给所有客户端。
6. 页面在一个临时目录上「添加项目」，假 host 照真 host 的规则按路径打开目录，同一个路径只有一个目录。

## 验收标准

### 起和停

- [x] `@openatelier/testkit/node` 的 `startFakeAgentsHost()` 起一个真实的 host 进程（经 `startHostProcess`，入口是 `apps/host/src/testing/fake-agents-host.ts`），装上假的对话、目录服务；回 `{ url, hostId, credential, userHome, logFile, control, cut, restore, stop }`。
- [x] `url` 经一个能掐断的转发：`cut` 掐断经它连进来的所有连接、恢复之前新来的也直接关掉，客户端断开、等着重连；`restore` 以后客户端照自己的退避连回来，数据都在。控制用的连接直连 host，不受影响。
- [x] `control` 是测试摆数据、推状态的入口：经一个只在假 host 上有的控制服务调，走真实的协议；`stop` 关掉控制用的连接和转发、停掉 host。
- [x] 假 host 的数据只在内存里，停了就没了。

### 对话服务（照内部引擎插件的行为）

- [x] `agents.list`：开场是整份，之后推 `upsert`、`remove`；默认不列已归档的，`filter.includeArchived` 为真时连已归档的一起列；对话归档后从默认的那份里 `remove`，在带已归档的那份里 `upsert`。
- [x] `agents.get`：有就回这个对话，没有回 `NOT_FOUND`。
- [x] `agents.create`：目录不存在回 `NOT_FOUND`；按入参建出对话（状态运行中、没有标题、最后发消息的时间是现在），推给所有订了列表的客户端；同一个 `agentId` 重放回已有的那个，不建第二个。
- [x] `agents.cancel`：运行中的对话变回空闲并推出去；不在跑的什么都不变；没有这个对话回 `NOT_FOUND`。
- [x] `agents.archive`：记下归档时刻，运行中的先停；回 `{ archivedAt }`。
- [x] `agents.respond`：把那一条待处理请求从对话上去掉并推出去。
- [x] 其余的方法和话题（`send`、`switchProvider`、`fetchTimeline`、`listProviders`、`timeline`、`queue`）给出合乎契约的最简结果：没有历史、排队为空、一个可用的提供方；对话不存在时回 `NOT_FOUND`。对话卡要更多行为时在这里加。
- [x] 每次方法调用都记下来（服务名、方法名、入参），测试能读出来、清空。

### 目录服务

- [x] `workspaces.open`：照真 host，路径规范化（解析符号链接）后同一个路径只有一个目录；路径不存在或不是目录回 `NOT_FOUND`；新目录推给订了列表的客户端。显示名是路径的最后一段。
- [x] `workspaces.list`：开场是整份（带 `ids` 时只列这几个），之后推 `upsert`、`remove`。

### 控制

- [x] 摆一个对话（整份）、改一个对话的几个字段、删一个对话：订了列表的客户端收到对应的 `upsert`、`remove`。
- [x] 把 `agents` 或 `workspaces` 标成可用、启动中、崩了：客户端经 `host.status` 看到，跟引擎插件一样。
- [x] 读、清空调用记录。
- [x] testkit 给一个造对话的帮手：只给要关心的字段，其余填合法的默认值。

### 测试

- [x] Node 单测（`packages/testkit/src/node/`）起假 host、用无头客户端走一遍上面每一条。
- [x] 一条浏览器端到端（`tests/e2e/`）：页面经测试钩子接上假 host，连上，对话服务和目录服务都可用。
- [x] `docs/testing.md` 写明：端到端要对话和目录服务时用假 host；要真实回合的放主链路验收。

## 已定的默认

都按推荐定：

- **单独起进程，不在测试进程里建 host**：`testkit` 按依赖边界不能依赖 `host-core`；`docs/testing.md` 也定了端到端的 host 一律经 `startHostProcess` 起，假 host 跟它走同一条路，握手、凭据、数据目录、子进程环境变量白名单都一样。
- **测试经协议控制假 host**：进程隔开了，摆数据只能走一条通道；用一个只在假 host 上装的控制服务（`fakeAgentsControl`），测试拿 testkit 的无头客户端生成的代理调，入参出参照样按 schema 校验。正式的 host 入口不装它。
- **假服务和控制契约放 testkit 的 Node 半边，入口放 `apps/host/src/testing/`**：假服务只用 `sdk`，跟插件作者测自己插件要用的工具放在一起；入口要用 `apps/host` 的 `runHostProcess`，跟现有的示例入口（`example-host.ts`）放一处。`startFakeAgentsHost` 按路径找这个入口，跟 `startHostProcess` 找默认入口是同一种写法。
- **新建的对话状态是运行中**：照引擎，`create` 连同第一条消息一起发出，回合马上开始；之后变不变由测试经控制服务推。
- **假 host 不跑回合、不出回复**：回复、工具调用、条目流的增量都不模拟，要这些的验收放主链路验收。
- **「连不上」用掐断转发造，不用停了再起**：host 每次启动都重新签窗口凭据，页面拿着旧凭据连新起的 host 会被拒、不再重连；掐断转发时 host 一直在，凭据、数据都不变，跟真实的「网络断了一会儿」一样。
- **转发挪进 testkit**：主链路验收里原来就有一份能掐断的转发（`tests/chain/relay.ts`），挪到 `@openatelier/testkit/node`（`startRelay`），主链路验收改从 testkit 引入，不留两份。因为动到了 `tests/chain/`，这次合并会连带跑一次引擎契约测试和主链路验收。

## 设计

动到 `testkit` 的公开导出（`@openatelier/testkit/node`）；协议、`sdk`、`client-core`、`host-core` 都不改。

```ts
interface FakeAgentsHost {
  readonly url: string; // 经能掐断的转发
  readonly hostId: HostId;
  readonly credential: string;
  readonly userHome: string; // 测试在里面建目录
  readonly logFile: string;
  readonly control: FakeAgentsControl;
  cut(): void;
  restore(): void;
  stop(): Promise<void>;
}

interface FakeAgentsControl {
  putAgent(agent: Agent): Promise<void>;
  patchAgent(agentId: AgentId, patch: AgentPatch): Promise<Agent>; // 除了 id 都能改
  removeAgent(agentId: AgentId): Promise<void>;
  setServiceStatus(service: 'agents' | 'workspaces', status: ServiceStatus): Promise<void>;
  calls(): Promise<FakeCall[]>; // { service, method, input }
  clearCalls(): Promise<void>;
}

function startFakeAgentsHost(): Promise<FakeAgentsHost>;
function startRelay(targetPort: number): Promise<Relay>; // 从 tests/chain 挪过来
function fakeAgent(fields: Pick<Agent, 'id' | 'workspaceId' | 'cwd'> & Partial<Agent>): Agent;
```

- 进程里：`apps/host/src/testing/fake-agents-host.ts` 照 `example-host.ts` 调 `runHostProcess`，只装 testkit 的假服务插件 `createFakeAgentsPlugin()`。插件在 `ctx.remote` 上提供 `agents`、`workspaces` 和 `fakeAgentsControl` 三个服务，数据在一份内存里的存储上，三个服务共用。
- 存储：对话、目录各一份按 id 的表；订阅按过滤条件登记，表一变就对每个订阅算出该推 `upsert` 还是 `remove`（对话从「匹配」变成「不匹配」推 `remove`），跟引擎插件的过滤集合同一个意思。
- 测试进程里：`startFakeAgentsHost` 调 `startHostProcess`，在它前面起一个转发，再起一个直连 host 的无头客户端，`control` 的每个方法就是控制服务代理的一次调用。

## 验收记录

| 验收标准                             | 怎么验的                                                                                                                                                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 起假 host、回的字段                  | `packages/testkit/src/node/fake-agents-host.test.ts`：全文件的 `beforeAll` 经 `startFakeAgentsHost` 起、各用例经它的 `url`、`credential`、`userHome`、`control` 用；浏览器端到端 `tests/e2e/fake-agents-host.spec.ts` 同样起一台接进页面 |
| 掐断和恢复                           | `packages/testkit/src/node/fake-agents-host.test.ts`「掐断以后经转发连着的客户端断开、等着重连，控制照常能用；恢复以后自己连回来，数据都在」                                                                                             |
| 控制走协议、`stop`                   | `packages/testkit/src/node/fake-agents-host.test.ts`：每个用例的摆数据都经 `control`（控制服务的代理）；`afterAll` 调 `stop`                                                                                                             |
| 数据只在内存里                       | 假服务的数据放在 `fake-agents-plugin.ts` 的 `FakeData` 里，进程停了就没了；没有写盘的代码                                                                                                                                                |
| `agents.list`                        | `packages/testkit/src/node/fake-agents-host.test.ts`「列表：开场是整份；摆进、改、删推给订阅方；默认不列已归档的，归档后只留在带归档的那份里」                                                                                           |
| `agents.get`                         | `packages/testkit/src/node/fake-agents-host.test.ts`「get：有就回这个对话，没有回 NOT_FOUND；改不存在的对话也回 NOT_FOUND」                                                                                                              |
| `agents.create`                      | `packages/testkit/src/node/fake-agents-host.test.ts`「create：建出运行中、没有标题的对话并推给列表；同一个 agentId 重放回同一个；目录不存在回 NOT_FOUND」                                                                                |
| `agents.cancel`                      | `packages/testkit/src/node/fake-agents-host.test.ts`「cancel：运行中的变回空闲并推出去，不在跑的不变；没有这个对话回 NOT_FOUND」                                                                                                         |
| `agents.archive`                     | `packages/testkit/src/node/fake-agents-host.test.ts`「列表：……」里归档的那一段：回 `archivedAt`，运行中的变空闲                                                                                                                          |
| `agents.respond`                     | `packages/testkit/src/node/fake-agents-host.test.ts`「respond：把那一条待处理请求从对话上去掉」                                                                                                                                          |
| 其余方法和话题                       | `packages/testkit/src/node/fake-agents-host.test.ts`「其余方法和话题给出合乎契约的最简结果」：`send`（发出、运行中排队）、`switchProvider`、`fetchTimeline`、`timeline`、`queue`、`listProviders`                                        |
| 调用记录                             | `packages/testkit/src/node/fake-agents-host.test.ts`「调用记录：按先后记下服务、方法、入参；能清空」                                                                                                                                     |
| `workspaces.open`、`workspaces.list` | `packages/testkit/src/node/fake-agents-host.test.ts`「open：解析符号链接后同一个路径只有一个目录……带 ids 只列这几个」「open：路径不存在、不是目录回 NOT_FOUND」                                                                          |
| 控制：摆、改、删对话                 | `packages/testkit/src/node/fake-agents-host.test.ts`「列表：……」                                                                                                                                                                         |
| 控制：服务的可用状态                 | `packages/testkit/src/node/fake-agents-host.test.ts`「起来以后对话、目录服务都可用；把对话服务标成启动中，客户端经 host.status 看到，标回可用又恢复」                                                                                    |
| 造对话的帮手                         | `fakeAgent`：`packages/testkit/src/node/fake-agents-host.test.ts` 里每个摆进去的对话都用它造，假服务的 `agents.create` 也用它                                                                                                            |
| Node 单测                            | `packages/testkit/src/node/fake-agents-host.test.ts`，11 个用例，`pnpm exec vitest run packages/testkit/src/node/fake-agents-host.test.ts`                                                                                               |
| 浏览器端到端                         | `tests/e2e/fake-agents-host.spec.ts`「页面经测试钩子接上假 host：连上，对话服务和目录服务都可用」                                                                                                                                        |
| `docs/testing.md`                    | 「测试纪律」加了一条「要对话和目录服务的端到端用假 host」                                                                                                                                                                                |
