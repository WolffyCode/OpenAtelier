# 0107 host 按清单装后台半

> **状态：** 已完成
> **分支：** `feat/host-plugin-loading`

## 背景

插件机制标准化分两份并行做：0106 做插件清单、前端按清单装配，这一份做 host 这一半。现在 host 这边差在：

- 入口手写装配插件的后台半（`apps/host/src/builtin-plugins.ts`），内部引擎插件是个工厂函数，靠入口传 `openatelierHome` 拿数据目录。
- host 按顺序装插件，某个插件的 `apply` 抛错就整个抛出去，host 起不来（`packages/host-core/src/host.ts` 的 `install`）。
- 服务名只许小驼峰，谁都能提供任何名字：第三方插件没法给自己的后台服务起 `<插件 id>/<名字>` 这样的名字，也挡不住冒用 `agents` 这类核心的名字。
- 客户端不知道这台 host 上装了哪些插件、各自什么状态；`welcome.hostVersion` 是 `apps/host/package.json` 里的 `0.0.0`，不是软件的版本。
- 没有地方停用一个插件，也没有安全模式。
- 只有内部引擎一个插件用过 `ctx.remote`，「插件自带后台服务」这条路没被第二个插件验证过，testkit 里也没有给插件作者测前端半用的通用假服务。

## 用户场景

1. 打开 OpenAtelier：host 读出厂清单，按每个插件目录里的 `plugin.json` 起好有后台半的插件（现在只有内部引擎）；客户端一连上就从 `welcome` 知道这台 host 上有哪些插件、各自的版本和状态，以及软件的完整版本号。
2. 某个插件的后台半起不来：host 照常监听，别的插件照常；这个插件标「失败」并写明原因，1 秒、2 秒后自动重起，连着 3 次都失败就停下，等主人「重新加载」。
3. 主人在 `config/plugins.json` 里停用一个插件（以后在设置的「插件」页签里点开关，需求 0111）：它的后台半停掉、提供的服务撤掉；启用回来又起好。系统插件（内部引擎、设置）写了停用不生效，并标出来。
4. 装的某个第三方插件把应用弄坏了：设 `OPENATELIER_SAFE_MODE=1` 起 host，第三方插件一个都不起，`config/plugins.json` 不动；出厂插件照常，客户端知道现在是安全模式。
5. 第三方作者写一个带后台的插件：服务名写成 `<插件 id>/<名字>`，只能提供自己 id 下的；后台半从 `ctx.self` 拿自己的 id、版本、私有数据目录，从 `ctx.app` 拿软件版本；单测前端半时用 testkit 的假服务顶替后台。

## 验收标准

### 按清单装

- [x] `apps/host/src/builtin-plugins.ts` 删掉，正式入口里没有一处写死某个插件；host 读出厂清单 `plugins/bundled.json`，对每一项读 `plugins/<名字>/plugin.json`，有后台半（`src/host/index.ts`）的起后台半。内部引擎照常起，对话主链路照常。
- [x] 内部引擎插件的后台入口只导出 `inject` 和 `apply`，不再收入口选项：自己的数据从 `ctx.self.dataDir` 拿（出厂清单写明 `"dataDir": "engine"`，还是数据目录下原来的 `engine/`，已有的对话不动），不带目录的对话的私有目录、模型提供方密钥的位置从 host 上的 `ctx.app.paths` 拿。
- [x] 每个插件的后台半里，`ctx.self` 是它自己的（`id`、完整版本号、`dataDir`），各插件互不相同、插件自己改不了；`dataDir` 在起后台半之前按 0700 建好。`ctx.app` 给软件的完整版本号、通道、插件接口级别和 `paths`。

### 出错隔离

- [x] 一个插件的后台半 `apply` 抛错（同步、异步都算）：host 照常监听，别的插件照常起；这个插件状态 `failed`，诊断 `apply-failed` 带原始错误信息。
- [x] 失败后 1 秒、2 秒自动重起，连着 3 次都失败就停在 `failed`、不再自动重起；`plugins.reload` 清零后重新起；起好以后跑满 60 秒，失败计数清零。
- [x] 后台半 `inject` 了本机没有的服务（`PLUGIN_SERVICES` 里没有的，或者现在没人提供的）：状态 `waiting`，诊断 `missing-service` 写明是哪个，host 不报错；服务有了自动起。
- [x] 清单格式比本机认得的新（`format-too-new`）、要的插件接口级别比本机高（`api-too-new`）的不装，状态 `incompatible`；清单读不出或不合格式的不装，状态 `failed`，诊断 `invalid-manifest`；清单里不认识的字段、贡献种类只记诊断，照装。出厂清单本身读不出、格式不对或格式比本机新，host 启动报错退出（那是打包出了错）。

### 启用和停用

- [x] `config/plugins.json` 写 `{ "plugins": { "<id>": { "enabled": false } } }`（手改或经 `plugins.setEnabled`）：这个插件的后台半停下，它提供的服务从 `host.status` 里撤掉，状态 `disabled`；改回启用（或删掉这一项）就起回来。
- [x] `system` 角色的插件写了停用不生效：照常运行，诊断 `system-cannot-disable`；`plugins.setEnabled` 对它回 `CONFLICT`。
- [x] 安全模式：`OPENATELIER_SAFE_MODE=1` 起的 host，第三方插件状态 `safe-mode`、不起，`config/plugins.json` 不变；出厂插件照常；`welcome.safeMode` 为真。

### 协议

- [x] `welcome` 带上 `plugins`（每个插件：`id`、显示名、完整版本号、角色、状态、契约级别、有没有前端半和后台半、贡献的组件、诊断、连续失败次数）、`pluginApi: { level, min }`、`safeMode`；`hostVersion` 是软件的完整版本号（从源码跑是 `<三段>-alpha+<提交号>`）。
- [x] `plugins` 服务：`installed` 话题开场是整份，之后每次变化推 `{ changed, removed }`；`setEnabled`、`reload` 两个方法。
- [x] 服务名可以写成 `<插件 id>/<小驼峰>`，方法、话题照常调得到；插件只能提供自己 id 下的；`host`、`fs`、`config`、`plugins` 只有核心能提供；别的短名只有出厂清单 `provides` 里写了它的那个出厂插件能提供；冒用的 `provide` 抛错，这个插件 `failed`，诊断 `service-not-owned`。
- [x] 不认识的会长的值不让解析失败：插件的状态、角色、诊断的码在协议里是字符串，`welcome.plugins` 每项不认识的字段丢掉；协议里列出现在的取值。

### 示例插件和测试工具

- [x] 示例第三方插件 `alice.demo-backend`（`tests/fixtures/plugins/demo-backend/`）：后台半提供 `alice.demo-backend/counter`（方法加一、话题当前计数），契约级别 1。在 host 上当第三方插件装得上、服务调得通，停用后服务撤掉，冒用别人的服务名被拒。
- [x] testkit 的 `createFakeService(契约, 实现)`：插件作者用它在单测里给前端半一个假的后台服务，入参出参照契约校验，话题照实现推，能改可用状态。

### 版本

- [x] host 锁和启动器认「同一版 host」只比三段加通道，不比 `+` 后面的提交号：同一个号、不同提交的开发 host 不会互相请退。

## 不在这一份里

- 前端半调服务前比对两半的契约级别、`demo-backend` 的前端卡、两个 host 的端到端：归需求 0112。
- 设置里的「插件」页签、页面按 host 报的状态起停前端半、安全模式的提示条：归需求 0111。
- 插件自己的配置分类、`ctx.state`、合规检查：归需求 0109、0110、0108。
- 构建产物、按版本加载、安装、更新、回滚、卸载：插件机制的后面一段。

## 已定的默认

设计（工作区的插件机制设计和设计负责人 2026-12-07 的答复）没写到、按推荐定下的：

| 默认                                                                                                                                              | 理由                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 内部引擎的数据这次不挪：出厂清单引擎那一项写 `"dataDir": "engine"`                                                                                | 挪不挪数据由维护者在第 ③ 步定；出厂清单本来就能定出厂插件的属性，这不是兼容层。挪了就删这一项           |
| 自动重起的退避：第 1 次失败后 1 秒、第 2 次后 2 秒，第 3 次失败停下                                                                               | 「连着 3 次失败停」：三次尝试之间只有两段等待                                                           |
| 失败计数在「起好后跑满 60 秒」清零；`reload`、改启用配置也清零                                                                                    | 照启动器重启 host 的做法；主人手动处理过就该重新给机会                                                  |
| `dataDir` 在起后台半之前建好（0700），不等插件第一次用                                                                                            | `ctx.self.dataDir` 是个字符串，拿到时目录就该在                                                         |
| 只有前端半的插件，host 也报它：启用就是 `running`（说的是 host 这边）                                                                             | 客户端要从同一处知道全部插件和启用状态                                                                  |
| `setEnabled` 写进配置文件就返回，起停的结果经 `installed` 话题推                                                                                  | 跟手改配置走同一条路；起一个插件可能要好几秒                                                            |
| `reload` 对停用的插件回 `CONFLICT`；对只有前端半的插件什么都不做                                                                                  | 停用的要先启用；前端半由客户端重新加载                                                                  |
| 从源码跑的 host 按所在分支定通道（`alpha`、`beta`、`release` 原样，别的分支、分离的 HEAD 算 `alpha`），提交号取 `HEAD` 前 8 位，取不到就不带 `+…` | 跟 0106 页面构建用同一个 `releaseChannelOfBranch`；功能分支上就是设计第 8.6 节的 `0.0.0-alpha+<提交号>` |
| 第 ② 步只查 `engines.api`，不查 `api-too-old`                                                                                                     | 源码里的清单没有 `build.api`，构建做好后才有                                                            |
| host 停插件的时限 `HOST_STOP_TIMEOUT_MS` 挪进 `sdk`                                                                                               | 插件停下要在这之内做完，是给插件的承诺；内部引擎自己的测试拿它核对停引擎的预算，入口不用再依赖引擎的包  |
| 后台半还在起（加载模块、等 `apply`）时报 `waiting`                                                                                                | 协议里没有「起动中」这一档；起一个插件很快，正式启动时 host 等它们都有了结果才监听                      |
| 清单读不出时，`welcome.plugins` 里这一项的 `version` 是空串、显示名用 id                                                                          | 不知道版本和显示名，又要让客户端知道有这么个插件、为什么没起                                            |
| 密钥目录名 `secrets` 放进 `protocol`（`SECRETS_DIRECTORY`，跟 `PRIVATE_WORKSPACES_DIRECTORY` 同类）                                               | host 拼 `ctx.app.paths.secrets`、引擎契约测试摆密钥文件都要它，一处定义                                 |
| `apps/host` 不再依赖内部引擎的包；启动器运行时要用 `sdk`，`sdk` 从开发依赖挪到依赖                                                                | 正式入口按目录 import 引擎的后台半；拼版本号要 `sdk` 的函数                                             |

## 设计

这一份动 `protocol`、`sdk`、`host-core`、`testkit` 的公开接口，按[协议变更](../development.md#协议变更)走：受影响的插件（内部引擎、testkit 的假对话插件）在这个分支里一起改完。

### protocol

**插件 id 和服务名**（`ids.ts`、`contract.ts`）

- 插件 id、类型 id 的写法（`isPluginId`、`isTypeId`，0106 写在 `sdk` 的）挪到 `protocol` 的 `ids.ts`：服务名和 `welcome` 都要认插件 id，`protocol` 不能依赖 `sdk`。`sdk` 照常转导出，`assertTypeId` 留在 `sdk`。插件 id 是给人看的名字，不做品牌类型。
- 服务名：核心和出厂插件的短名照旧是小驼峰（`agents`）；插件自己的写成 `<插件 id>/<小驼峰>`（`alice.demo-backend/counter`）。`defineService` 两种都收，别的报错。
- 线上名照旧是 `<服务名>.<方法或话题>`：`alice.demo-backend/counter.increment`。方法、话题名里没有点，host 按最后一个点拆。

**显示名**：`displayTextSchema`（一个字符串，或者中英各一份）从 `sdk` 挪到 `protocol`，`welcome.plugins` 的显示名用它，`sdk` 照常转导出。一样东西一个出处。

**插件信息**（`plugins.ts`）

```ts
pluginDiagnosticSchema = z.object({
  code: z.string().min(1),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});
pluginInfoSchema = z.object({
  id: z.string().refine(isPluginId),
  name: displayTextSchema,
  version: z.string(), // 完整版本号；清单读不出时是空串
  role: z.string().min(1), // 现在 system、builtin、third-party
  state: z.string().min(1), // 现在的取值是 sdk 的 PLUGIN_STATES
  contract: z.number().int().positive().optional(),
  hasClient: z.boolean(),
  hasHost: z.boolean(),
  components: z.array(z.object({ type: z.string().min(1) })),
  diagnostics: z.array(pluginDiagnosticSchema),
  failures: z.number().int().nonnegative(),
});
```

- 状态（`PLUGIN_STATES`）、角色（`PluginRole`）、诊断码（`PLUGIN_DIAGNOSTIC_CODES`）的取值表只在 `sdk` 写一份（0106），是本机产出的那一套；协议里收的是字符串。这几样都会长：老客户端碰到新值显示「未知（<值>）」，不会整帧解析失败。
- host 产出的状态：`running`（后台半起好了；没有后台半的是启用着）、`disabled`、`incompatible`、`failed`、`waiting`、`safe-mode`。host 产出的诊断码：清单的那些（`readPluginManifest` 给的；`plugin.json` 读不出、不是 JSON、id 跟出厂清单对不上也记成 `invalid-manifest`，`params` 是 `field`、`message`）、`api-too-new`、`reserved-namespace`、`load-failed`（后台半 import 失败、模块不是 `inject` + `apply` 的样子）、`apply-failed`（`message`）、`waiting-for-service`（`services`：表里有、现在没人提供）、`missing-service`（`service`：表里没有，可能要更新软件）、`service-not-owned`（`service`）、`system-cannot-disable`。界面按码查字典、把 `params` 填进去，不认识的码原样显示。

**`plugins` 服务**（核心服务，host-core 提供）

| 成员             | 入参 → 出参                                                                                   | 风险         | 说明                                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------- |
| `installed` 话题 | `{}`；开场 `{ plugins: PluginInfo[] }`，增量 `{ changed: PluginInfo[], removed: PluginId[] }` | —            | 序号由 host 编；`changed` 里是变了的插件的整条信息，按 `id` 换掉；`removed` 现在一直是空的，卸载做了以后用 |
| `setEnabled`     | `{ id, enabled }` → `{}`                                                                      | `privileged` | 写 `config/plugins.json`；没有这个插件 `NOT_FOUND`，`system` 的 `CONFLICT`                                 |
| `reload`         | `{ id }` → `{}`                                                                               | `safe`       | 清零失败计数、停掉再起后台半；没有这个插件 `NOT_FOUND`，停用着的 `CONFLICT`                                |

**`welcome` 帧**追加三个可选字段（老 host 不发，新客户端照常连）：`plugins: PluginInfo[]`、`pluginApi: { level, min }`、`safeMode: boolean`。`hostVersion` 的写法不变，值换成软件的完整版本号。协议主版本不加（加字段、加服务都不加）。

### sdk

- **`pluginsConfig`**、`isPluginDisabledIn`：核心配置分类 `plugins`，文件 `config/plugins.json`，`{ plugins: { [id]: { enabled?: boolean } } }`；顶层留给以后总的更新通道、商店地址，每一项以后还会有 `channel`。
- **`SECRETS_DIRECTORY`**（`protocol`）：密钥文件放在数据目录下的 `secrets/`。
- **`ctx.app`、`ctx.self`** 的接口由 0106 定在 `sdk`，host 上多两样：`ctx.app.paths`（`privateWorkspaces` 不带目录新建的对话的私有目录的根，`secrets` 放密钥文件的目录，都是核心约定的位置）、`ctx.self.dataDir`。前端没有这两样。
- **`HOST_STOP_TIMEOUT_MS`**（10 秒，在 `remote.ts`）：host 停的时候最多等这么久，插件的清理要在这之内做完；从 `apps/host` 挪来。
- 清单的声明、出厂清单的声明（加两个只有出厂项能写的字段：`dataDir` 相对数据目录、不许 `..` 和绝对路径；`provides` 能提供的核心短名）、版本的拼法、`PLUGIN_API_LEVEL`、`PLUGIN_SERVICES` 都用 0106 在 `sdk` 里的那一份，这一份不另写。

### host-core

**`createHost` 和插件服务**

```ts
createHost({
  home, userHome, testCredentialFile, windowCredential, timers,
  appVersion: '0.0.0-alpha+1a2b3c4d',   // 原来的 hostVersion：软件的完整版本号
  plugins: readonly PluginCandidate[],  // 要装的插件，按这个顺序起、倒着停
  isSafeMode: boolean,
}) → Host
host.startPlugins(): Promise<void>      // 代替 install：按候选逐个起后台半，单个插件失败不抛
```

- `PluginCandidate`：一个要装的插件——读到的 `plugin.json`（原样，插件服务按 `sdk` 的声明校验）、出厂清单里的那一项（第三方没有）、有没有前端半、怎么加载后台半的模块（没有后台半不给）。
- `readPluginCandidates({ bundledFile, pluginsRoot })`：读出厂清单（读不出、不合格式、格式比本机新都抛错，host 起不来），按每一项的 id 找 `<pluginsRoot>/<名字>/`。插件目录里有 `src/host/index.ts` 就有后台半、`src/client/index.ts` 就有前端半。清单读不出的出厂项照样给一个候选，状态 `failed`、诊断 `invalid-manifest`。
- `readPluginDirectory(目录)`：读一个第三方插件的目录（开发和测试用，测试入口交 `demo-backend` 用）；清单读不出、认不出 id 就抛错（连是哪个插件都不知道）。
- 每个插件一个隔离的上下文：在里面登记它自己的 `ctx.self`，后台半的模块（`{ name: <插件 id>, inject, apply }`）装在这个上下文上；`ctx.app` 在根上登记一次。模块要导出 `inject`（服务名的数组，或者 cordis 的 `{ 名字: { required } }` 写法）和 `apply`，形状不对记 `load-failed`。
- 状态跟着 cordis 的 fiber 走：`apply` 抛错（`fiber.await()` 失败）是 `failed`；没抛错时要的服务都在就是 `running`，缺了停在 `waiting`；之后 fiber 的状态变了（服务来了、走了、重新 `apply` 抛错）再认一遍。失败按上面的退避自动重起；计时用 host 的计时器，测试里能手动推进。cordis 的 `plugin()` 返回的是包了一层能 `await` 的对象，跟插件上下文里的 `ctx.fiber` 不是同一个，认归属时按里面那个比。
- 盯着 `config/plugins.json`：启用的变了就起或停；停的时候先撤掉 fiber，服务跟着撤。
- `welcome.plugins`、`installed` 话题的数据都来自插件服务的同一张状态表。

**服务名归属**：`ctx.remote.provide` 按调用方的 fiber 往上找到它属于哪个插件（插件在 `apply` 里再起的子 fiber 也算它的）：

| 谁在提供               | 能提供                                                               |
| ---------------------- | -------------------------------------------------------------------- |
| 核心（不属于任何插件） | 任何名字；`host`、`fs`、`config`、`plugins` 只有核心能提供           |
| 出厂插件               | 自己 id 下的 `<id>/<名字>`，加上出厂清单这一项 `provides` 里写的短名 |
| 第三方插件             | 只有自己 id 下的 `<id>/<名字>`                                       |

不合的抛错，错误写明是哪个服务、哪个插件，插件服务把它记成诊断 `service-not-owned`。

### apps/host

- `main.ts` 只做一件事：按仓库的出厂清单读出候选，交给 `runHostProcess`。出厂清单和插件目录按仓库里的位置找（跟 testkit 按位置找 host 入口同一个做法）；打包以后从安装包里找，随打包一起做。
- 软件版本（`app-version.ts`）：根 `package.json` 的三段 + 按分支定的通道 + `+<提交号>`，用 `sdk` 的 `fullVersionOf`、`releaseChannelOfBranch`。host 锁里记完整版本号；启动器认同一版时用 `compareVersions`，不比 `+` 后面的提交号。
- `OPENATELIER_SAFE_MODE=1` 读成 `isSafeMode`，读完跟窗口凭据一样从环境里删掉，插件拉起的进程不跟着进安全模式。
- 停插件的时限用 `sdk` 的 `HOST_STOP_TIMEOUT_MS`；停引擎的预算在它之内的测试挪到引擎自己那里。
- 测试入口用 `testing/test-candidates.ts` 的 `testCandidate` 拼候选：契约测试的示例插件（`openatelier.example`，提供 `example`、`exampleControl`）、端到端的假对话插件（`openatelier.fake-agents`，提供 `agents`、`workspaces`、`fakeAgentsControl`）在里面当 `system` 的出厂项，`provides` 写明短名，id 和服务名都不改；插件机制的契约测试入口 `plugin-lab-host.ts` 再装 `alice.demo-backend`（从它的目录当第三方插件读）和两个故意写坏的第三方插件（冒用 demo-backend 的服务名、`apply` 一定抛错）。

### 内部引擎插件

- 后台入口只导出 `inject`（`remote`、`config`、`self`、`app`）和 `apply`；`createEnginePlugin`、`EnginePluginOptions` 删掉。
- 引擎的数据目录 = `ctx.self.dataDir`，上传文件的目录在它下面；私有目录的根 = `ctx.app.paths.privateWorkspaces`；模型密钥文件 = `ctx.app.paths.secrets` 下的 `model-providers.json`。
- 插件目录加 `plugin.json`（0106 给别的插件加，引擎的这一份在本需求加）。
- 引擎契约测试按出厂清单找引擎的数据目录（`contract/support/engine-home-in.ts` 读 `plugins/bundled.json` 里引擎的 `dataDir`），私有目录、密钥文件按 `PRIVATE_WORKSPACES_DIRECTORY`、`SECRETS_DIRECTORY` 摆。

### testkit

- `createFakeService(contract, implementation)`：给一个契约和它的实现，返回一个跟 `ctx.hosts.proxy(契约)` 同样接口的假代理——入参、出参照契约校验，话题的开场和增量照实现推，测试能改它的可用状态。插件作者单测前端半时用它顶替后台；浏览器和 Node 里都能用（不碰 DOM 和 Node）。
- 假对话插件改成模块形状（`inject` + `apply`），私有目录的根从 `ctx.app.paths.privateWorkspaces` 拿。

### 示例插件 `alice.demo-backend`

`tests/fixtures/plugins/demo-backend/`（`tsconfig.host.json` 加上示例插件的 `src/host`）：`plugin.json`（`contract: 1`）；`src/shared/index.ts` 导出契约 `alice.demo-backend/counter`（方法 `increment`，话题 `count`）；`src/host/index.ts` 提供它，计数放在内存里。它是第二个用 `ctx.remote` 的插件，也是第一个服务名带插件 id 的。

### 留的扩展口子

主人要求插件机制预留扩展。host 这一半照「只追加、老的不失效」留了这些口子：

| 会长的东西                                     | 怎么长                                                                                                 | 老的怎么办                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `plugins` 服务                                 | 只追加方法和话题（以后的 `inspect`、`install`、`uninstall`、`rollback`、`update`），不改已有的入参出参 | 老客户端不调新方法；新客户端调老 host 的新方法回 `NOT_FOUND`，按「这台 host 太老」处理 |
| `welcome.plugins` 每项、`installed` 话题的数据 | 只追加字段                                                                                             | 客户端的解析不用 strict，不认识的字段丢掉                                              |
| 插件状态、角色、诊断码、以后的来源种类         | 协议里是字符串，列出现在的取值                                                                         | 不认识的显示「未知（<值>）」                                                           |
| `welcome` 本身                                 | 新字段都是可选的                                                                                       | 老 host 不发，新客户端照常连                                                           |
| 插件的增删                                     | `installed` 的增量已经有 `removed`                                                                     | 卸载做了以后直接用                                                                     |
| 服务名                                         | 第三方只用 `<插件 id>/<名字>`，核心的短名由核心和出厂清单定                                            | 以后核心加服务不会跟第三方撞名                                                         |
| 插件能用的服务                                 | `PLUGIN_SERVICES` 只追加；后台半要了本机没有的服务停在 `waiting`、写明缺什么                           | 新插件装在老软件上不报错退出，告诉主人可能要更新软件                                   |
| 清单和出厂清单                                 | 带格式版本；不认识的字段、贡献种类记诊断照装；格式比本机新的不装                                       | 老软件读新清单不至于整个装不上                                                         |
| `ctx.app.paths`                                | 以后有了 `ctx.secrets`，`paths.secrets` 按废弃流程标废弃，下一次抬最老一级时再删                       | 用它的插件在那之前照常                                                                 |
| 插件的生命周期                                 | 状态表在插件服务一处，以后的更新、回滚、卸载在这张表上加状态和事件                                     | —                                                                                      |

### 考虑过、没选的

- **`ctx.self` 用 `ctx.extend` 挂成普通属性**：cordis 的 `inject` 只认登记成服务的名字，写进 `inject` 的插件会一直等不到；改成每个插件一个隔离的上下文登记 `self`。
- **`ctx.app` 给整个数据目录**：插件就能随手去读写核心和别的插件的东西；只给核心约定的两个位置，以后要别的再加。
- **启用停用存进 `plugins/installed.json`**：那是软件自己记的安装事实；启用停用是主人的选择，主人会手改、会想同步，进配置。
- **把示例插件、假对话插件改成第三方、服务名改成带 id 的**：几十个协议用例和端到端都按 `example`、`agents` 调，为了测试改名不值；测试入口自己交一份出厂清单就能把它们当出厂插件装。

### 怎么验证

- `host-core` 插件服务的单测（进程内建插件服务和真的配置服务，退避的计时器手动触发）：起好、`apply` 抛错和退避、3 次停、`reload`、60 秒清零、缺服务等待和自动起、清单格式太新、接口级别太高、`system` 不能停用、手改配置停用和启用、安全模式、服务名归属的每一行。
- `apps/host` 的 host 契约测试（真进程）：`welcome` 里的 `plugins`、`pluginApi`、`safeMode`、完整版本号；`installed` 话题的开场和增量；`setEnabled`、`reload`；`demo-backend` 的服务能调、停用后撤掉；冒用服务名被拒；正式入口按出厂清单装上内部引擎（引擎契约测试和主链路验收由合并门槛跑）。
- `protocol` 的单测：服务名两种写法、线上名按最后一个点拆、`welcome` 不带新字段也能解析、状态和角色不认识的值照样解析。
- `testkit` 的 `createFakeService` 单测；`apps/host` 的 `app-version` 单测（同一版不看提交号）。
- 引擎契约（只跑改到的几份）：正式入口按出厂清单装上内部引擎（`host-plugin.test.ts`）、启动、隔离、自配模型提供方的密钥路径。

## 验收记录

单测、host 契约测试都是在分支上用 `pnpm exec vitest run` 单跑过的；引擎契约只跑了改到的四份，整套引擎契约和主链路验收由合并门槛跑。

| 验收标准                                                                                          | 怎么验的                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 按出厂清单装，删掉手写装配，内部引擎照常起                                                        | `plugins/engine/contract/host-plugin.test.ts`（起正式入口 `apps/host/src/main.ts`，按 `plugins/bundled.json` 装上内部引擎，4 条全过）；`packages/host-core/src/plugins/plugin-candidates.test.ts`「按 id 的名字段找插件目录……」       |
| 内部引擎只导出 `inject`、`apply`，数据目录、私有目录、密钥位置从 `ctx.self`、`ctx.app` 拿         | `plugins/engine/contract/startup.test.ts`、`isolation.test.ts`、`custom-providers.test.ts`（16 条全过，数据还在 `engine/`）；`plugins/engine/src/host/config/custom-providers.test.ts`「只读不建……」                                  |
| `ctx.self` 各是各的、`dataDir` 0700 建好，`ctx.app` 有                                            | `plugin-service.test.ts`「起好：状态 running，ctx.self 是它自己的……」「出厂清单写了 dataDir 的……」                                                                                                                                    |
| `apply` 抛错只坏它自己                                                                            | `plugin-service.test.ts`「apply 抛错：它 failed……」「异步的 apply 失败也算」「模块不是 inject + apply 的样子：load-failed」；`apps/host/src/plugins.test.ts`「apply 抛错的插件……」                                                    |
| 退避 1 秒、2 秒，3 次停；`reload` 清零；跑满 60 秒清零                                            | `plugin-service.test.ts`「apply 抛错……连着 3 次失败就停下」「重新加载：失败次数清零、再起；起好跑满一分钟失败次数清零」；`plugins.test.ts`「apply 抛错的插件：写明原因，自动重起，连着 3 次失败停下；重新加载清零再起」（真实计时器） |
| 缺服务停在 `waiting`、服务来了自动起                                                              | `plugin-service.test.ts`「要了本机没有的服务……」「要的服务后来有了，自动起好」                                                                                                                                                        |
| 清单格式太新、接口级别太高不装；读不出 `invalid-manifest`；不认识的字段照装；出厂清单坏了启动报错 | `plugin-service.test.ts`「清单」一组；`plugin-candidates.test.ts`「出厂插件的清单读不出、不是 JSON、id 对不上……」「出厂清单%s：启动报错」                                                                                             |
| 停用、启用（`setEnabled` 和手改配置）                                                             | `plugin-service.test.ts`「停用：后台半停下、服务撤掉……」「手改配置文件停用也认」；`plugins.test.ts`「停用：installed 推变化、服务撤掉……」                                                                                             |
| 系统插件停不了                                                                                    | `plugin-service.test.ts`「系统插件不能停用……」；`plugins.test.ts` 同上一条（`CONFLICT`）                                                                                                                                              |
| 安全模式                                                                                          | `plugin-service.test.ts`「安全模式：第三方插件 safe-mode……」；`plugins.test.ts`「安全模式起的 host……」；`apps/host/src/environment.test.ts`「OPENATELIER_SAFE_MODE 是 1 才是安全模式」「删掉……读过的窗口凭据和安全模式……」            |
| `welcome` 带插件、接口级别、安全模式，`hostVersion` 是完整版本号                                  | `plugins.test.ts`「welcome 报这台 host 上的插件……」；`packages/protocol/src/frames.test.ts`「带插件的 welcome」「老 host 的 welcome（不报插件）」                                                                                     |
| `plugins` 服务：`installed`、`setEnabled`、`reload`                                               | `plugins.test.ts`「停用：……」「apply 抛错的插件……」；`packages/protocol/src/plugins.test.ts`「plugins 服务」一组                                                                                                                      |
| 服务名 `<插件 id>/<名字>`、归属检查                                                               | `packages/protocol/src/contract.test.ts`「服务名」「线上名」「插件自己的服务写成……」；`plugin-service.test.ts`「服务名归属」一组；`plugins.test.ts`「冒用别人服务名的插件起不来……」「第三方插件带插件 id 的服务……」                   |
| 不认识的会长的值不让解析失败                                                                      | `packages/protocol/src/plugins.test.ts`「不认识的状态、角色、诊断码照样收……」「以后追加的字段丢掉、不报错」；`frames.test.ts`「welcome 里的插件状态是以后才有的值」                                                                   |
| 示例插件 `alice.demo-backend`                                                                     | `plugins.test.ts`「welcome 报……」（第三方、契约级别 1）「第三方插件带插件 id 的服务：方法调得通，话题订得上」「停用：……服务撤掉」「冒用别人服务名的插件起不来」                                                                       |
| testkit 的 `createFakeService`                                                                    | `packages/testkit/src/fake-service.test.ts`（6 条：校验入参出参、不可用和别的 host、取消、订阅编号和退订、恢复后重订）                                                                                                                |
| host 锁和启动器认同一版不看提交号                                                                 | `apps/host/src/app-version.test.ts`「认同一版 host：……」；`apps/host/src/host-process.test.ts`「同一个数据目录已经有 host 在跑……」                                                                                                    |
