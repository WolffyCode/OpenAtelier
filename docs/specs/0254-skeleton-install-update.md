# 0254 插件机制骨架：装上、更新、退回、撤回、卸载

> **状态：** 进行中
> **分支：** `feat/skeleton-install-update`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件机制第二版里，插件从总清单找到、下好、核过以后，要经确认卡、你亲手点确认，才排队换上；换上的版本先「已登记」，起过、撑过 90 秒才转正；系统插件更新起不来自动换回上一版，官方插件起不来停用、不自动退；你也可以回到上一个版本、停用启用、卸载（《插件机制代码架构设计》第 10.4、10.6、10.8、14.3～14.7 节，《插件机制实现方案》块 F 的 K9，维护者 2026-12-10 确认方案）。

现在（需求 0252 合进来以后）前后几块都有了，中间这一段还空着：

- 检索、下载、五关校验有了（需求 0244 的 `PluginCatalog`、`PluginDownloads`、`fetchVerifiedPlugin`），可没人调：`PluginDownloads` 建在 `preparePluginStore` 里、没交出来。
- 插件仓和状态机有了（需求 0239、0250 的 `PluginStore.apply`、`nextInstalled` 的 14 条边），可第 1、9、10、11、13、14 条边没人发事件。
- 注册、触发、换代有了（需求 0250、0252 的 `PluginService.replace`、门面槽的 `markUpdating`），可只有仓库插件重新构建时会换。
- 内核服务 `openatelier.shell/plugins` 除了 `registry`、`activate`、`reportPageStart`，别的方法和 `list`、`confirmCards` 两个话题都回「这一版还没有」（`packages/host-core/src/plugins/plugins-remote.ts`）。
- 停用、启用还跟着 `config/plugins.json` 的停用名单（`pluginsConfig`），不是 `installed.json` 的 `isEnabled`（需求 0250「已定的默认」）。
- 插件的条目、依赖在注册时只是宽松地核（需求 0252：被拒的那一条不登记、`takes` 指的插件不在时照常登记），装的时候整包核还没有。

这份把这一段接上：`PluginOperations`（装、更新、退回、卸载、确认、取消、停用启用、重新加载）、一台主机一个的 `OperationQueue`、确认卡、插件列表、插件提示，以及装的时候的严格核对。本地导入是 K10，「界面插件」页签是 K11，画布上的占位和演示卡建卡是 K7，软件换包前停插件队列（`host.sock` 的两个请求）是 K19。

## 用户场景

1. 空数据目录，总清单里有演示服务 v1、演示卡 v1：装演示卡，确认卡写「要一起装 演示服务」；确认以后不重启，注册表里多了两个，演示服务在跑，演示卡「已登记」、代码没跑（验收 4）。
2. 总清单发了两个 v2：点「检查更新」，插件列表里两个都有新版本（验收 9 的〔服务〕那半）；更新演示卡，确认卡要求再确认多出来的能力（多了后台部分），有一行「往『回声的说法』里插了东西」，还写「要一起更新 演示服务」；确认以后演示卡换成 v2，存着的内容还在（验收 11、12）；选 `loud` 发送，演示服务经口子只叫醒演示卡的后台部分（验收 13）。
3. 总清单发了坏的 v3：更新演示服务，`apply` 抛错，自动换回 v2、出提示、总清单再推 v3 也不提示；更新演示卡，起不来，停用、出提示、不自动退，手动回到上一个版本能用；两个 v3 撤回以后，装着 v3 的出「已撤回」提示（验收 15）。
4. 两个插件各回到上一个版本：先退演示服务时，确认卡列出「演示卡会用不了」；退回以后内容还在（验收 16）。
5. 卸载演示卡：先出确认卡，带「同时把它的设置和数据移到废纸篓」这一勾（默认不勾）；确认以后注册表里没了，两个版本目录进了废纸篓，**它的密钥不管勾没勾都进废纸篓**，不勾时配置、状态还在，勾了也进废纸篓；插件列表里它没装、看得出以前装过，能重新装。个人插件卸载以后留一条「以前装过」，点「不再显示」就没了。系统插件不能卸载（验收 35 的〔服务〕那半）。
6. 装、更新的插件写错了口子或依赖（插了不收它这种插件的口子、`takes` 写的不是占着这一位置的插件、硬依赖往上指、用了不给它这种插件用的服务）：确认卡上列出原因、确认按钮灰掉，什么都没变。
7. 一起装时系统插件装上了、主插件没装上：系统插件留着，提示写清「演示服务 已装上，演示卡 没装上：<原因>」。
8. 软件要换包时（K19 接 `host.sock`），插件队列有正在换的就马上回「忙」；没有就关上，关着时排进来的换上等队列打开，插件列表出「软件正在更新」提示；2 分钟没人打开就自己打开。

## 验收标准

- [ ] A1：**装**（验收 4）。〔服务〕假 GitHub 上有签好的演示服务、演示卡 v1 和总清单；空数据目录的 host 调 `install({ ids: [演示卡] })` 马上回 `operationId`；`list` 里演示卡的 `operation` 依次是 `downloading`（带进度）→ `verifying` → `awaiting-confirm`（带 `cardId`）；`confirmCards` 推出一张卡：两项，演示卡 `reason: asked`、演示服务 `reason: required`，`change: install`，信任说明、能力（按风险排）、`problems` 空。`confirm` 以后排队换上（系统插件先）：`installed.json` 两个都记成「已登记」，演示服务被 `startup` 触发、在跑，演示卡 `activation` 是 `registered`、没 import；注册表推了两条；host 没重启；卡撤掉。
- [ ] A2：**更新**（验收 9、11、12 的〔服务〕那半）。总清单换成两个 v2 后 `check` 触发共用检查，`list` 里两个的 `latest` 是 v2、能装。更新演示卡：卡上演示卡 `change: update`、`current` 是 v1；能力里多出来的标 `isNew`（多了后台部分），有一行「往『回声的说法』里插了东西」；演示服务 `reason: required`（演示卡 v2 要回声 1.1）。确认以后两个都换成 v2，原来的 v1 挪成上一个；演示服务在跑时换代走门面槽（`updating → online`）、注册表换代数；演示卡的状态（`ctx` 存的）还在。另一个空数据目录只装演示卡 v2：卡上写要一起装演示服务（v2）。
- [ ] A3：**口子叫醒**（验收 13）。〔服务〕装着两个 v2：调演示服务 `echo` 选 `loud`，演示卡的后台部分被 `extension:` 触发起来回结果；演示卡前端部分没起（没有页面）也一样。
- [ ] A4：**坏版本和撤回**（验收 15 的〔服务〕那半）。演示服务更新到 v3：`apply` 抛错，换回 v2，`installed.json` 的 `skipped` 是 v3、`fallback` 记下，v3 目录删了；`list` 里 `latest` 是 v3 时不算有新版本（跳过的）；出一条提示。演示卡更新到 v3：起不来，`isEnabled: false`、`disabledReason: problem`、`problem` 记下，`current` 还是 v3（不自动退），出一条提示；`rollback` 以后回到 v2、在跑。总清单把两个 v3 记成撤回后：装着 v3 的那个，`list` 里 `withdrawn` 带原因和时间，出一条「已撤回」提示。
- [ ] A5：**回到上一个版本**（验收 16）。〔服务〕两个都在 v2、上一个是 v1：`rollback(演示服务)` 先出确认卡，`change: rollback`，`breaks` 列出演示卡（它要回声 1.1，v1 只有 1.0）；确认以后演示服务回到 v1、`skipped` 是 v2；演示卡再 `rollback` 回到 v1；两个的状态都还在。
- [ ] A6：**卸载**（验收 35 的〔服务〕那半，加密钥那条）。演示卡卸载：先出确认卡，`change: uninstall`、`canTrashData: true`。确认、不勾：注册表撤掉它，两个版本目录进了（测试里注入的）废纸篓，配置、状态还在，**密钥文件和写到一半的临时文件进了废纸篓**；`installed.json` 的 `uninstalled` 有它（名字、图标、`lastVersion`、时间）；`list` 里它 `version` 没了、`latest` 照常、`uninstalled` 有值；再 `install` 能装回来，装上以后 `uninstalled` 里那条删掉。勾了 `shouldTrashData`：配置、状态、密钥都进废纸篓。个人插件夹具 `tester.greeter-new`（经 `placePluginPackage` 放进去，导入是 K10）卸载以后 `list` 里留一条 `latest: null`、带 `uninstalled` 的；`dismissUninstalled` 以后没了。系统插件 `uninstall` 回拒绝，什么都没变。卸载确认时这个插件下载中、等确认、排队的操作一并取消。
- [ ] A7：**装的时候严格核**。`installChecks`（装、更新、退回共用，K10 导入也调它）按「换上以后的样子」（注册表里装着的，换掉这一批的旧版本、加上这一批的新版本）核这一批里的每个插件，有一项不过整个插件拒，写进卡的 `problems`：① 每条往口子里插的条目，按 sdk `plugin-rules` 的 `checkExtensionEntry` **严格**核——`takes` 写了、这一位置却没人占或占着的不是它，也判 `bad-takes`（注册阶段照 0252 宽松）；② `dependencyViolations` 有违反的；③ `requires.services` 里写的服务（硬的、可选的），提供方在时按它契约的服务级 `allow` 核这种插件能不能用；④ 硬依赖的服务装好以后没人提供、版本不够，或 `requires.extensionPoints` 写的口子没人开、版本不够。`sdk/plugin-rules.test.ts` 里 `register`、`install` 两种都有单测（`takes` 指的插件不在：`register` 照常登记、`install` 判 `bad-takes`），每种拒法一条；〔服务〕用测试钥匙签的官方插件夹具（演示卡的覆盖，各错一样）放进假 GitHub，装时卡上有 `problems`、`confirm` 回拒绝、插件仓什么都没变。
- [ ] A8：**接口级别、缺系统插件**（失败路径表「接口级别不够、缺系统插件」）。条目的接口级别不够、`minApp` 比本机新：`install` 不出卡，`list` 的 `latest.blockedBy` 照 0244 报；硬依赖的系统插件本机没有或不够、总清单里有够的：卡上作为 `required` 一起装；总清单里也没有：卡上 `problems` 写「要先装、先更新 <系统插件>」。单测。
- [ ] A9：**一起装时主插件没装上**（失败路径表那一行，〔服务〕）。演示服务换上了、演示卡换上那一步失败（测试里让放进插件仓出错）：演示服务留着、在跑，演示卡没装，出一条提示，`problem` 写明两个各自的结果。
- [ ] A10：**操作队列**。一台主机一个队列，一次只换一个；同一个插件已经有操作进行中时，再点装、更新、退回、卸载回「正在进行别的操作」（卸载确认除外：它取消那些操作）。`cancel` 在下载中、校验中、等确认、排队中能取消，下载的文件删掉、解开的目录删掉、卡撤掉；换上中取消回拒绝。`holdForAppSwap()`：有正在换的回 `busy`、不等；没有回 `held`，之后排到的换上等着，`list` 出「软件正在更新」提示；`release()` 打开；关着 2 分钟 host 还活着就自己打开。假时钟单测：关着时 `confirm` 了，换上要等到 `release()` 或 2 分钟自己打开之后才发生，等着时 `list` 有「软件正在更新」提示，打开后撤掉。
- [ ] A11：**停用、启用、重新加载**。`setEnabled` 只给官方、个人插件：停用写 `isEnabled: false`、`disabledReason: you`，停掉在跑的、撤掉登记；启用再登记、等触发；对系统插件回拒绝。`reload`：自动停用的，删 `problem`、重新登记；在跑的，同一版换一代重起。`config/plugins.json` 的停用名单整个删掉（`pluginsConfig`、`isPluginDisabledIn`、`PluginService` 跟着配置起停的那条路），现有用它停 `demo-backend` 的测试改调 `setEnabled`；全仓（含文档、夹具、端到端）grep 不到 `plugins.json`、`isPluginDisabledIn`、`pluginsConfig`，附命令和输出。
- [ ] A12：**确认卡**。卡照设计第 14.5 节：`items` 的 `reason`、`change`、`plugin`、`current`、`trust`（有前端部分 `page-code`；有后台部分或 `shared.js` 加 `host-code`；个人插件加 `not-official`）、`capabilities`（跟现在用的这一版比，多出来的标 `isNew`）、`changes`（现在用的到要装的之间的变更记录）、`resets`（拿包里的 `formats` 跟在用的比，变了的回到默认）、`interrupts`；`breaks`；`problems`。更新卡上，别的装着的插件有新版本、跟这一个同一个提交改过的，作为 `changedTogether` 一起列、默认勾上，`confirm` 的 `unchecked` 能勾掉（勾掉 `required` 的回拒绝）。卡出来以后涉及的插件在 `installed.json` 里变了（别的操作换过、停用了），`confirm` 回「情况变了，重新点一次」、卡撤掉。
- [ ] A13：**插件列表和提示**。`list` 话题开场整份、之后推增量，每个插件照设计第 14.4 节拼：`installed.json`（版本、上一个、跳过的、试用、启用、问题、换回）、`PluginCatalog`（`latest`、`withdrawn`）、`PluginService`（`activation`、`hasPage` 这些、`contributes`、`requires`）、门面槽（`capability`）、操作队列（`operation`）；`state` 取设计第 14.6 节的状态集。提示（自动换回、起不来停用、已撤回、系统插件被移除、卸载完、一起装没装全、有文件夹没进废纸篓、软件正在更新）跟着 `list` 推，`dismissNotice` 关掉。
- [ ] A14：「旧东西由谁删」表归 K9 的那行删净：sdk 的 `PLUGIN_STATES`、`PluginState`、`isPluginState`、`isStoppedByHost`，换成 protocol 里插件列表的状态集；`plugins-remote.ts` 的 `notYet` 只剩 `importLocal`（K10）和 `openLog`（见出入第 2 条）。附 grep 命令和输出。
- [ ] A15：现有测试照过；送审前 `pnpm check:quick` 全过。

## 设计

### 跟方案、0238、0244、0248、0252 的出入（主对话 0cb83fb4 2026-12-11 定）

1. **插件提示跟着 `list` 推**。0238 定了 `pluginNoticeSchema` 和 `dismissNotice`，可没有哪个话题带提示。改成 `pluginListSchema` 加 `notices: PluginNotice[]`，`pluginListChangesSchema` 加可选的 `notices`（变了整份给）；`pluginNoticeSchema` 的 `pluginId` 改成可选：跟哪个插件都无关的提示（软件正在更新、有文件夹没进废纸篓）没有它。提示只在 host 内存里：自动换回、起不来停用、已撤回这几种按 `installed.json` 和总清单算，host 重启后照样出，关掉的这次运行不再出；系统插件被移除、卸载完、一起装没装全、没进废纸篓、软件正在更新这几种是这次运行发生的事，重启就没了。
   - 没选：另开一个 `notices` 话题。只有「界面插件」页签要它，跟 `list` 同一个订阅方，分开要多一套开场和增量。
2. **`openLog`（P10）不在这份**。host 上没有按插件分开的日志文件，插件日志都在 host 的那一份里；「打开这个插件的日志」打开什么、在哪打开（页签里显示、还是交给系统打开文件）是页签的事，归 K11 一起定，K9 先留着「这一版还没有」。
3. **确认卡「另外几行」只做骨架用得到的三种**：插了 `risk` 在中以上的口子（「往 <口子的标题> 里插了东西」）、`takes`（「会顶替内置的 <名字>」，高风险）、触发条件里有 `startupFinished`、`schedule:`（「软件一开就在后台跑」「每 N 秒在后台跑一次」）。会起命令、改地址的静态字段、钩子、给 agent 的工具、agent 部件那几行，跟第一个这样的扩展点一起做（骨架里没有这样的口子，写了也测不到）。
4. **卸载时密钥一律进废纸篓：状态机的副作用拆成两种**。0248 A6 让密钥文件跟配置、状态一起挂在 `dataLocators` 上，`trash-data` 时一起进。现在拆开：`trash-data` 只管配置和状态，新加 `trash-secrets` 管密钥文件和写到一半的临时文件；`dataLocators` 分成 `{ data, secrets }` 两组。卸载（第 13 条）不管勾没勾都回 `trash-secrets`，勾了再回 `trash-data`；移除系统插件（第 12 条）两样都回。这改了 0248 A6 的写法；0248 是那一份的记录，不动；仓库里描述现状的文档写着旧说法的原处改掉。
5. **严格核 `takes`：`checkExtensionEntry` 加一个入参** `strictness: 'register' | 'install'`（sdk 公开函数）。`register` 照 0252：`takes` 指的插件不在、这一位置没人占时照常登记；`install` 时这种也判 `bad-takes`（`by` 是空的）。两种都有单测。
6. **停用、启用搬进 `installed.json` 以后，仓库插件（只在开发版里）不能停用**：仓库插件不进 `installed.json`（设计第 12 节），`config/plugins.json` 整个删掉（不留两条路），开发时要停就不交给开发入口；仓库插件能停用写进「以后」。全仓 grep `plugins.json`、`isPluginDisabledIn`、`pluginsConfig`，文档、夹具、端到端里的引用一起删净。
7. **队列关着（软件换包前）时，新来的操作照常下载、校验、出卡，换上那一步等队列打开**。设计第 10.4 节写「关上插件队列（不再接新的）」，第 14.7 节写「插件的操作等它完成」；取后一种（主对话已把设计第 10.4 节原处改成这个意思）：等着的话软件不装（`releasePlugins`）时接着换、装了软件重启时排着的换上跟着没了（卡也没了，host 重启），两种都不会换一半；关的那一刻有正在换的，照设计马上回 `busy`、不等。等着时 `list` 的提示是「软件正在更新」。
8. **后台部分调不到要亲手点的方法：改的是 K6 的门面（0252）**。核下来：`pluginsContract` 服务级 `allow: ['system']`，`install`、`confirm` 这些方法没写自己的 `allow`；host 侧门面只核 `allow`、不核 `requiresGesture`（`host-services.ts` 的 `assertAllowed`），系统插件的后台部分在 `requires` 里写了它就能直接调，「已定的默认」第一条的前提不成立。改成：host 侧门面上，契约写了 `requiresGesture` 的方法，插件的后台部分一律回 `PERMISSION_DENIED`（「要你亲手点」：后台部分不在任何点击、按键里），对内核契约和插件契约都生效，`openatelier.shell/app-update` 要亲手点的那几个顺带堵上；契约不改。内核自己在进程里调（不经插件门面）不受影响。跟 `allow` 一样只防诚实的插件、不是安全边界（设计第 5.2 节），做到门面这一层为止。
   - 没选：给这几个方法写 `allow: []`。那样页面里的设置（以后的系统插件）也调不到，契约要再改一遍。
9. **能力行少了设计第 5.6 节第 ③ 处「用了哪些风险高的壳子服务（产物清单的 `inject`）」**：壳子服务的风险表 `PLUGIN_SERVICES` 在 K5 删了，没有表判不了哪个风险高。等有了壳子服务的风险表再做（已报主对话）。
10. **状态机第 10 条：起不来被自动停用的，回到上一个版本时一并启用**；你自己停的照旧停着。设计第 10.6 节第 6 条写「你可以手动回到上一个版本」、验收 15 写「手动回到上一个版本能用」，原来这条边不动启用，回去了还停着（已报主对话）。

### host 这一侧（`packages/host-core/src/plugins/market/`）

- `operation-queue.ts`：`OperationQueue`。`begin` 开一个操作（同一个插件已有操作回 `CONFLICT`；卸载用 `isAlongside`，确认时才 `cancelFor` 别的）、`advance` 报走到哪一步、`swap` 排队换上（全主机一次一个；排队时取消马上回 `CANCELED`）、`cancel`（换上中回 `CONFLICT`）、`holdForAppSwap(): 'held' | 'busy'`、`release()`，关着 2 分钟（`HostTimers`）自己打开。
- `install-checks.ts`：`installProblems(batch, world)`、`brokenPlugins(batch, world)`、`requirementProblems`，纯函数；`world` 是换上以后的样子（装着的产物清单，换掉这一批、去掉卸载的），服务的提供方、种类、版本、契约的 `allow` 和口子的说明书都从它来，内核的服务取 `KERNEL_CONTRACTS`。
- `confirm-cards.ts`：`confirmCardOf`、`capabilityLinesOf`、`capabilityFingerprintOf`，纯函数；能力行的 `via` 写它要的服务版本（要的版本升了算多出来的）；`isNew` 拿现在用的这一版的产物清单算（`installed.json` 只存确认过的能力指纹，它跟那一版的能力行算出来的指纹一样，就认这一版的能力行都确认过）；`resets` 比 `formats`。
- `pending-cards.ts`：`PendingCards`，等确认的卡；出卡时记下卡上插件在 `installed.json` 里的样子，确认时变了就作废。
- `plugin-operations.ts`：`PluginOperations`，`openatelier.shell/plugins` 会改东西的方法。装、更新：按条目算要一起装的系统插件、一起改过的 → 逐个 `fetchVerifiedPlugin`（进度进 `operation`）→ `installProblems`、`brokenPlugins` → 出卡 → 等 `confirm` → 排队：系统插件先，每个 `store.place` → `placed` 事件（记确认过的能力指纹）→ `PluginService.useStoreVersion`；一个没换上就停、出「没装全」。退回、卸载先出卡，确认后排队发 `rolled-back`、`uninstalled`；停用启用、重新加载也经队列。
- `plugin-list.ts`：`marketPluginOf`（照设计第 14.4 节拼一条，推出去前照 schema 核）、`listChangesOf`、`PluginListSource`（现拼整份、来源变了通知）；`plugin-notices.ts`：`derivedNoticesOf`、`PluginNotices`。
- `plugin-market.ts`：`createPluginMarket` 搭这一摊（队列、卡、提示、列表、操作），插件仓这次读不出时没有，方法回 `UNAVAILABLE`。
- `plugins-remote.ts` 把这一摊接到契约上，`notYet` 只剩 `importLocal`（K10）、`openLog`（K11）。
- `PluginService` 加 `useStoreVersion`（换上插件仓里的一版，代数在一次运行里只往上加）、`remove`、`activationOf`、`isRegistered`、`capabilityOf`；不再跟着配置起停。`PluginStore` 加只读不核的 `manifestOf`。`preparePluginStore` 交出 `PluginDownloads` 和移除了的系统插件。
- 状态机（`installed-record.ts`）：第 13 条加 `trash-secrets`（出入第 4 条），第 10 条起不来停用的回去就启用（出入第 10 条）。
- `HostOptions.moveToTrash`（`apps/host` 的 `HostEntry.trashOf`）：只给测试入口，`example-host.ts` 一律移进数据目录旁边的临时目录，不碰主人的废纸篓；正式入口不给，用这台电脑的废纸篓。

### 两侧共用（`packages/protocol/src/`、`packages/sdk/src/`）

- `protocol/plugins.ts`：`PLUGIN_LIST_STATES`、`PLUGIN_ACTIVATIONS`；`pluginListSchema`、`pluginListChangesSchema` 加 `notices`，`pluginNoticeSchema.pluginId` 可选（出入第 1 条）。`protocol/plugin-manifest.ts`：`STARTUP_FINISHED_CONDITION`、`SCHEDULE_CONDITION_PREFIX`（作者写的触发条件，确认卡照它写）。
- `sdk/plugin-rules.ts`：`checkExtensionEntry` 加 `strictness`（出入第 5 条）。
- `sdk/plugin-api.ts`：删 `PLUGIN_STATES`、`PluginState`、`isPluginState`、`isStoppedByHost`；`sdk/config-categories.ts`：删 `pluginsConfig`、`isPluginDisabledIn`（出入第 6 条）。

### 留到以后

- 本地导入（`importLocal`，七种比较结果）是 K10；它调这份的 `installChecks`、`confirmCardOf`，卡的 `change: import`。
- 「界面插件」页签、打开页签超过 10 分钟自动查、设置入口的小点和数字、`openLog`（出入第 2 条）是 K11。
- `host.sock` 的 `holdPlugins`、`releasePlugins` 和主进程两条换包的路是 K19，用这份的 `holdForAppSwap`、`release`。
- 画布上「需要插件（已卸载）」「已停用」「在更新」的占位、演示卡建卡端到端是 K7。
- 装回自带的那份、添加开发中的插件、恢复官方（P13）。
- 确认卡「另外几行」里会起命令、改地址的静态字段、钩子、给 agent 的工具、agent 部件那几种（出入第 3 条）：等第一个这样的扩展点出来再做。
- 仓库插件（只在开发版里）能停用（出入第 6 条）。
- 能力行里「用了风险高的壳子服务」那一行（出入第 9 条）：等有了壳子服务的风险表。

## 已定的默认

| 默认                                                                                                                                           | 理由                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 「亲手点」在页面那侧的门面挡（需求 0252），经连接来的调用 host 不再核；〔服务〕测试直接调方法。插件的后台部分由 host 侧门面挡掉（出入第 8 条） | 契约是唯一的名单，经连接来的都是页面门面发来的                                           |
| 装的时候核服务的 `allow` 只看服务级的；方法级的 `allow` 每次调用时核（0252 的门面）                                                            | 装的时候不知道它会调哪些方法                                                             |
| 口子的提供方这一批里没有、本机也没装（可选依赖）时，这条条目不核，注册时再核                                                                   | 没有说明书核不了；可选的本来就允许不在                                                   |
| 同一个插件同时只有一个进行中的操作；卸载确认时取消它别的操作                                                                                   | 设计第 10.6 节第 13 条；`PluginDownloads` 同一个插件同时下两次会写同一个 `.part`（0244） |
| 确认卡没有时限，等到你点或 host 重启                                                                                                           | 卡上的东西都在 `staging/`，host 启动时清                                                 |
| 「全部更新」就是 `update` 带所有有新版本的 id，合在一张卡上                                                                                    | 设计第 14.3 节 P3                                                                        |
| 没装的插件在列表里 `state` 是 `running`、没有 `version`，页面按有没有 `version` 认装没装                                                       | 设计第 14.6 节的状态集没有「没装」，不为它加一个                                         |
| 「要先更新软件」「没有给这台机器的包」不出卡，`install` 回 `INVALID_INPUT`；缺系统插件照样出卡、写进 `problems`                                | 前两种确认卡上什么都做不了；缺系统插件要写清缺的是谁（失败路径表那一行）                 |
| 一起装时一个没换上就停，已经换上的留着                                                                                                         | 后面的多半依赖前面的；设计第 10.4 节「已装上的系统插件留着」                             |
| 列表推出去前照 schema 核一遍、去掉没有的字段                                                                                                   | 少一个字段、多一个 undefined 都在 host 这边就挡下，不让页面收到读不懂的整份              |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `apps/host/src/plugin-operations.test.ts`「A1（验收 4）」：假 GitHub 上发演示服务、演示卡 v1，空数据目录的 host `check` 后装演示卡：卡上两项（演示卡 asked、演示服务 required，都是 install），`problems` 空；确认后两个都是 v1、演示服务 `active`、演示卡 `registered`，`echo` 调得通，卡撤掉                                                                                                                                                                                                                                                                                                  |
| A2       | `apps/host/src/plugin-operations.test.ts`「A2、A3（验收 9、11、13）」：发 v2 后 `check`，列表 `latest` 是 v2；更新演示卡：演示卡 update（current v1）、演示服务 required update 到 v2，演示卡多出来的能力标 `isNew`、有「往『回声的说法…』里插了东西」，信任说明两句；换完两个都是 v2、上一个 v1，演示卡存的状态文件还在。「A2（验收 12）」：另一个空数据目录只装 v2，卡上演示服务 v2 required                                                                                                                                                                                                  |
| A3       | 同 A2 第一条：`echo { greeter: 'loud' }` 回 `HELLO`、`by: loud`（演示卡后台部分经口子被叫醒，没有页面）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A4       | `apps/host/src/plugin-operations.test.ts`「A4（验收 15）」：演示服务更新到 v3（演示卡 v3 作为「一起改过的」列在卡上、勾掉）：起不来换回 v2，`fallback` `bad: v3, now: previous`、`skippedVersion` v3、提示 `fallback`；演示卡更新到 v3，照页面报 `reportPageStart` 起不来：停用（`problem`）、版本还是 v3、提示 `disabled-by-problem`；`reload` 重新启用、再报起不来又停用；总清单撤回演示卡 v3 后 `withdrawn` 带原因、提示 `withdrawn`；`rollback` 回到 v2、启用、`skipped` v3。状态机那半：`installed-record.test.ts`「第 10 条：起不来自动停用的回到上一个版本就能用……」                     |
| A5       | `apps/host/src/plugin-operations.test.ts`「A5（验收 16）」：两个都在 v2：退演示服务的卡 `change: rollback`、`current` v2、`breaks` 是演示卡；退完演示服务 v1、`skippedVersion` v2，演示卡 `incompatible`；再退演示卡到 v1，`running`，存的状态文件还在，`echo` 回 v1                                                                                                                                                                                                                                                                                                                            |
| A6       | `apps/host/src/plugin-operations.test.ts`「A6（验收 35）、A11」：卸载演示卡的卡 `canTrashData`；不勾：测试废纸篓里是版本目录 v1 和 `{id}.json` 密钥文件，状态目录还在；列表里没 `version`、带 `uninstalled`、`latest` 照给，提示 `uninstalled`；重新装上后 `uninstalled` 没了；勾了再卸：状态目录也进了废纸篓；系统插件 `uninstall`、`setEnabled` 回 `PERMISSION_DENIED`。「A6（验收 35）：卸载过的个人插件……」：`latest: null`、`uninstalled`，`dismissUninstalled` 后列表里没了。单测：`installed-record.test.ts` 第 13 条、`disk-effects.test.ts`、`secret-store.test.ts`「trash-secrets……」 |
| A7       | `packages/sdk/src/plugin-rules.test.ts`「takes 写的插件不在……注册时接受，装的时候拒」「装的时候：takes 写的不是占着的照样拒……」「装的时候：没写 takes……」；`packages/host-core/src/plugins/market/install-checks.test.ts` 12 条（严格 takes、写错占位、撞了内置、口子不收这种插件、依赖往上、服务级 allow 含内核契约、硬依赖缺和版本不够、只核这一批、breaks）；`apps/host/src/plugin-operations.test.ts`「A7」：演示卡 v2 的 loud 写了不存在的 `takes`，卡上 `problems` 是 `extension-rejected`/`bad-takes`，`confirm` 回 `INVALID_INPUT`，插件仓没有 `store/`                                 |
| A8       | `apps/host/src/plugin-operations.test.ts`「A8」：条目 `minApp` 比本机新，`latest.blockedBy` 有、`install` 回 `INVALID_INPUT`、不出卡；系统插件本机没有、总清单里有的作为 required 一起装见 A1、A2；总清单里也没有的由 `install-checks.test.ts`「硬依赖的服务没人提供……」核出 `service-missing`                                                                                                                                                                                                                                                                                                  |
| A9       | `apps/host/src/plugin-operations.test.ts`「A9」：插件仓里先摆一个同版本号、内容不同的演示卡目录，装演示卡：演示服务换上、在跑，演示卡没装，提示 `partial-install` `{ installed: 演示服务, failed: 演示卡, cause: version-conflict }`                                                                                                                                                                                                                                                                                                                                                            |
| A10      | `packages/host-core/src/plugins/market/operation-queue.test.ts` 6 条（同一个插件一个操作、一次换一个、排队时取消马上生效且不清掉别人的换上标记、换上中取消回 CONFLICT、关着时确认的换上等 release、2 分钟自开）；`apps/host/src/plugin-operations.test.ts`「A10」：等确认时再点回 `CONFLICT`，取消后卡撤掉、操作结束、`staging/downloads` 空、没装上                                                                                                                                                                                                                                            |
| A11      | `apps/host/src/plugins.test.ts`「停用：注册表推撤掉、服务撤掉；启用回来又登记上」、`state.test.ts`「停用：订阅 reset……」、`config-service.test.ts` 都经协议调 `setEnabled`；`plugin-service.test.ts`「撤掉（停用、卸载）……」；重新加载见 A4，系统插件不能停见 A6；全仓 `git grep -n -E 'pluginsConfig                                                                                                                                                                                                                                                                                           | isPluginDisabledIn | config/plugins\.json' -- . ':!uninstalled-plugins' ':!docs/specs'` 没有输出 |
| A12      | `packages/host-core/src/plugins/market/confirm-cards.test.ts` 7 条（服务行的标题、风险和要的版本，插口子、顶替、startupFinished、schedule 几行，内核服务，isNew 按确认过的指纹，指纹对不上全算新，信任说明，卸载卡，breaks 和 problems）；一起改过的、勾掉见 A4；`apps/host/src/plugin-operations.test.ts`「A12」：卡出来以后演示卡起不来被停用，`confirm` 回 `CONFLICT`「情况变了，重新点一次」、卡撤掉、还是 v1                                                                                                                                                                               |
| A13      | `packages/host-core/src/plugins/market/plugin-list.test.ts` 7 条（装着在跑的整条、五种状态、没装的、卸载过的个人插件、增量、按 installed.json 和总清单算的提示 id 不变、发生的事和关掉）；〔服务〕里列表的字段和提示见 A4、A6、A9；「软件正在更新」的提示由 `PluginListSource` 按 `queue.isHeld()` 出（队列关上的单测见 A10）                                                                                                                                                                                                                                                                   |
| A14      | `git grep -n -E 'PLUGIN_STATES                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | isPluginState      | isStoppedByHost                                                             | \bPluginState\b' -- . ':!uninstalled-plugins' ':!docs/specs'` 没有输出；`plugins-remote.ts`的`notYet`只在`importLocal`、`openLog` 两处 |
| A15      | 见下面送审前的快检                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
