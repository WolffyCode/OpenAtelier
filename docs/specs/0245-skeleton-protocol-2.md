# 0245 插件机制骨架：协议基线 2

> **状态：** 待确认
> **分支：** `feat/skeleton-protocol-2`

## 背景

插件机制第二版把协议号从 1 升到 2，2 之前的帧照「不做兼容」一次改到位，从 2 起只加不改（维护者 2026-12-10 定；《插件机制实现方案》块 E 的 K15、第 2.5 节；《代码架构设计》第 18 节）。帧和服务状态的形状已在需求 0238「设计」第 2、3、9 条冻结，这份把它们落成代码，同一次改动删掉协议 1 的东西。

现在不够的地方：

- 握手只认一个协议号，不相等就拒（`packages/host-core/src/connection/connection.ts:186`～`:192`）；拒绝帧只带 host 的一个数字，客户端说不清「要更新的是哪一边」。
- `welcome` 里的 `plugins`、`pluginApi`、`safeMode` 是「老 host 不发」的可选字段（需求 0107 加的），客户端到处要处理「没收到」。
- 服务状态只有 `available` 加三种原因（`frames.ts:36`～`:42`），表达不了以后门面要的「没装」「版本不对」「换代中」。
- 内核服务用短名 `config`、`state`、`host`、`appUpdate`，跟插件的全名服务混在一个名字空间；也没写 `allow`。
- 配置分类不知道自己是「这个客户端的」还是「那台主机的」，多主机那一版没法把调用发对地方。

## 用户场景

1. 页面连上 host：发协议范围 `{ min: 2, max: 2 }`，host 取交集里最高的那个回 `welcome`，字段一个不缺；页面不再有「这台 host 没报插件」的分支。
2. 旧页面（协议 1）连新 host，或者新页面连一台以后只认协议 3 的 host：host 回 `hello.rejected`，带上自己的协议范围和版本，客户端据此提示更新哪一边，然后断开。
3. 凭据不对：照旧回 `hello.rejected`（原因 `bad-credential`），也带上 host 的范围和版本。
4. 一个服务启动中、在线、崩了、被关掉：页面从 `welcome.services` 和 `openatelier.shell/host` 的 `status` 话题拿到新形状的状态，崩了、关掉时带一句给人看的原因。
5. 页面调软件更新、配置、状态这几个内核服务，用的是全名 `openatelier.shell/<名字>`；插件调不该调的内核方法，在调用时被 `allow` 挡掉。
6. 设置改「外观」这类设备范围的配置：照旧存在提供页面的那台主机上（Mac 客户端里就是本机），行为不变；改「模型提供方」这类主机范围的配置：调用写明哪台主机。

## 验收标准

- [ ] A1：`negotiateProtocol` 照方案第 2.5 节：客户端发来的不是 `{ min, max }` 的形状（含协议 1 的数字）、`min > max`、跟 host 的范围没有交集，都回 `{ rejected: host 的范围 }`；否则回交集里最高的协议号。每种情况一条单测。
- [ ] A2：`hello`、`welcome`、`hello.rejected` 是 0238「设计」第 2 条冻结的形状，`welcome` 的字段一律必填（`plugins` 是注册表的整份、`pluginApi` 分 `host`、`page` 两级、`safeMode`、`features`）；协议 1 的三个帧、`PROTOCOL_VERSION`、`hostProtocol` 在代码里搜不到。
- [ ] A3：host 握手：范围有交集、凭据对，回 `welcome`（`protocol` 是交集里最高的、`features` 只含 `PROTOCOL_FEATURES` 里的名字，现在是空的）；范围不交或者 `hello` 的协议不是范围的形状，回 `protocol-mismatch` 并带 host 的范围和版本，然后按现在的关闭码断开；凭据不对回 `bad-credential`，同样带范围和版本。协议 1 的客户端发来的 `hello` 收到的是 `protocol-mismatch`，不是「坏帧」。（〔服务〕端到端：`apps/host/src/protocol.test.ts`）
- [ ] A4：客户端收到 `hello.rejected` 时，把 host 的范围和版本交给连接状态，界面按它说「要更新的是 host」还是「要更新的是这个客户端」；`welcome` 不合新形状（缺字段）当连接失败处理，不当成「没报插件」。
- [ ] A5：`hasFeature(welcome, 名字)` 只认 `PROTOCOL_FEATURES` 里的名字（类型上就限定），`welcome.features` 里没有就回 false。表是空的，用单测里的临时表验。
- [ ] A6：`ServiceStatus` 是 0238「设计」第 3 条冻结的联合类型，`welcome.services` 和 `status` 话题都用它；现有的三种情况照下面「设计」第 3 节的对照表换过去，崩了、关掉时 `reason` 是中英两份的 `LocalizedText`。旧的 `serviceStatusSchema`（`available`、`reason`）在代码里搜不到。
- [ ] A7：`config`、`state`、`host`、`appUpdate` 四个契约改成 `openatelier.shell/config`、`openatelier.shell/state`、`openatelier.shell/host`、`openatelier.shell/app-update`，各写了 `allow`（见「设计」第 4 节）；按名字认这几个服务的地方（服务归属、host 的提供方表、客户端代理）跟着改，旧短名在代码里搜不到。插件按 `allow` 调不到的方法回 `PERMISSION_DENIED`，有单测；`openatelier.shell/app-update` 的 `download` 不是亲手点的调用会被挡，有单测。
- [ ] A8：配置分类声明时必须写 `scope: 'device' | 'host'`，不写、写错 `defineConfig` 就抛；五个核心分类各自标好（见「设计」第 5 节）。设备范围的分类，页面内核把调用发给提供页面的那台主机；主机范围的分类，调用必须写明 `hostId`，发给那台。拿设备范围的接口读主机范围的分类（或反过来）在类型上编不过，运行时也抛。
- [ ] A9：`openatelier.shell/app-update` 的调用和订阅都带 `hostId`，只有提供页面的那台 host 提供（现在就是这样，这份只核、不改行为）。
- [ ] A10：`pluginApiSchema`、`PluginApiLevels`（`{ level, min }`）删掉，`welcome.pluginApi` 和 host 的连接上下文都用 `pluginApiRangeSchema`（`{ level, minLevel }`），只此一份。
- [ ] A11：软件更新现有测试原样过；`pnpm test:update-install` 跑一遍（握手改了，装好的新版要能连上自己的 host）。

## 设计

### 1. 握手（`packages/protocol/src/frames.ts`）

照 0238「设计」第 2 条和方案第 2.5 节，不另起：

```ts
export const PROTOCOL_RANGE: ProtocolRange = { min: 2, max: 2 }; // 已有
export function negotiateProtocol(
  client: unknown,
  host: ProtocolRange,
): { protocol: number } | { rejected: ProtocolRange };
```

- `negotiateProtocol` 是纯函数，放在 `frames.ts`，host 的 `Connection` 只调它，不自己比。
- host 先从原始 JSON 里取 `hello.protocol` 交给它（跟现在「先看版本再看格式」的理由一样：别的版本的 `hello` 可能整个不合新形状，也要让它收到 `protocol-mismatch`），过了再按 `clientFrameSchema` 解析整帧。
- 关闭码不变：协议不合用现在的 `CLOSE_INCOMPATIBLE_PROTOCOL`，凭据不对用 `CLOSE_AUTH_FAILED`。

### 2. `welcome` 的字段

| 字段        | 从哪来                                                     | 跟现在比          |
| ----------- | ---------------------------------------------------------- | ----------------- |
| `protocol`  | `negotiateProtocol` 的结果                                 | 现在是常量 1      |
| `features`  | `Object.keys(PROTOCOL_FEATURES)` 里 host 有的，现在是 `[]` | 新加              |
| `plugins`   | K3 换好的注册表整份（`registryEntrySchema[]`）             | 改必填            |
| `pluginApi` | `{ host, page }`，各是 `pluginApiRangeSchema`              | 改必填、换 schema |
| `safeMode`  | 照旧                                                       | 改必填            |

### 3. 服务状态

0238「设计」第 3 条冻结的形状。骨架里 host 只会产生前三种情况，`missing`、`incompatible`、`updating` 等 K6 的门面用：

| 现在                                       | 换成                                                   |
| ------------------------------------------ | ------------------------------------------------------ |
| `{ available: true }`                      | `{ state: 'online', version: 契约版本 }`               |
| `{ available: false, reason: 'starting' }` | `{ state: 'starting' }`                                |
| `{ available: false, reason: 'crashed' }`  | `{ state: 'offline', reason: 「<服务>停了」 }`         |
| `{ available: false, reason: 'disabled' }` | `{ state: 'unavailable', reason: 「<服务>被关掉了」 }` |

客户端里判断「服务能不能用」的地方（连接的状态、sdk `hosts` 给出的 `services`）一律看 `state === 'online'`，判断写在一个函数里，不在各处比字符串。

### 4. 内核服务改全名，写 `allow`

照《插件扩展能力设计》第 2.8 节：

| 契约            | 新名字                         | `allow`                                                                          | 亲手点                        |
| --------------- | ------------------------------ | -------------------------------------------------------------------------------- | ----------------------------- |
| 配置            | `openatelier.shell/config`     | 全部（`system`、`official`、`personal`）；写核心分类只系统，照现在的分类权限检查 | 无                            |
| 状态            | `openatelier.shell/state`      | 全部                                                                             | 无                            |
| host 自己的状态 | `openatelier.shell/host`       | 全部（只有 `status` 话题，只读）                                                 | 无                            |
| 软件更新        | `openatelier.shell/app-update` | `system`                                                                         | `download`（「出入」第 3 条） |

`fs` 第三版随文件服务搬走，引擎的短名服务第四版跟引擎走，这份都不动（《代码架构设计》第 18 节）。

### 5. 配置分类的范围

`ConfigDefinition` 加必填的 `scope: 'device' | 'host'`。五个核心分类：

| 分类                            | 范围     | 理由                            |
| ------------------------------- | -------- | ------------------------------- |
| `general`（语言、打开哪张画布） | `device` | 划分记录第 7.4 节的「设备」例子 |
| `appearance`                    | `device` | 同上                            |
| `keybindings`                   | `device` | 同上                            |
| `models`（模型提供方）          | `host`   | 「主机」例子：引擎和模型提供方  |
| `plugins`（启用、停用）         | `host`   | 「主机」例子：那台的插件        |

设备范围的分类走 `ConfigStore` 现有的四个方法，主机范围的走 `forHost(hostId)`，见「出入」第 2 条。

### 怎么验证

- protocol 的单测：`negotiateProtocol` 每种情况、三个帧的正反例、`ServiceStatus` 四种形状、`hasFeature`、`defineConfig` 没写 `scope` 就抛。
- host 的端到端（`apps/host/src/protocol.test.ts`）：协议范围有交集、不交、协议 1 的数字、凭据不对四种握手。
- client-core：连接收到 `hello.rejected` 时带出 host 的范围和版本；配置按范围发给对的主机。
- `pnpm test:update-install` 跑一遍。

## 跟方案、0238 的出入（主对话 2026-12-11 定）

1. **排在 K3 之后合。** `ServiceStatus` 换形状以后，冻结中的 `plugins/agent-tree`、`plugins/chat`、`plugins/engine` 还在读 `available`，靠 K3 的「待改造插件名单」把它们移出类型检查和测试；`welcome.plugins` 的元素也由 K3 先换成注册表的一条。代码可以先写，送审、合并排在 K3 进长期分支之后，到时变基到它上面（已写进方案的依赖表）。
2. **配置的范围参数用 `forHost(hostId)` 带**（0238 没冻结，方案只写「配置分类带 `scope`」）。`ConfigStore` 现有的 `get`、`problems`、`watch`、`update` 只收设备范围的分类，签名不变；`forHost(hostId)` 返回同样四个方法、只收主机范围的分类。类型靠 `ConfigDefinition` 带上 `scope` 的字面类型来限制，运行时再核一次。设备范围的调用方（大多数）一行不改，主机范围的调用方显式写哪台。没选给每个方法加可选的 `hostId`：漏写了不报错，正是多主机那一版要防的事。host 上的插件拿到的 `ctx.config` 就是「这台」，不带 `hostId`。
3. **`openatelier.shell/app-update` 只给 `download` 写 `requiresGesture`。** 0238 第 9 条要给「会装、换软件」的方法写亲手点，这个契约里没有装和退回（它们在 Mac 客户端主进程里，`apps/desktop/src/app-update-install.ts`，不经这个契约）；维护者早定过「点了『更新』才下载」，下载就是要用户亲手点的那一步。`allow` 限成 `system`，其余方法不写亲手点。
4. **服务状态的 `reason` 由 host 写成 `LocalizedText`**（0238 只冻结了形状）：崩了、关掉两种原因中英各一份，跟 host 报插件显示名一样，文字只在 host-core 产生状态的那一处写一份；页面照 `DisplayText` 按当前语言显示，不再自己把 `crashed`、`disabled` 翻成文字。

## 验收记录

| 验收标准 | 怎么验的 |
| -------- | -------- |
| A1～A11  | 开写后填 |
