# 0284 界面框架插件化：系统插件搬家的共用底座

> **状态：** 已完成
> **分支：** `feat/ui-plugin-move-base`

## 背景

0269 要把设置搬成系统插件，0274 要把画布搬成系统插件。插件只能依赖 `@openatelier/sdk`、`@openatelier/ui`、`@openatelier/testkit`，搬家时两份会撞上同样三件事：

- **端到端读不到插件的状态。** 测试钩子 `globalThis.openatelierTest` 由页面入口拿整个工作台运行时拼出来，画布列表、画布、设置的状态都从运行时直接读。东西搬进插件以后，入口拿不到它们。
- **插件的单测起不了内核页面。** 画布、设置的界面测试靠 workbench 的 `renderWorkbench` 起整个内核页面：菜单、确认框、按键分发、组件宿主都在 workbench 里。插件不能依赖 workbench。
- **系统插件在页面上读写不了配置。** 页面的 `ctx.config` 是挂在根上的内核服务，插件的页面 ctx 上没有。host 上的 `openatelier.shell/config` 每次要写 `hostId`，而且是 host 侧的名字，页面侧不能再用。画布启动要读「打开时先看哪张画布」，设置要读写通用、外观、快捷键三类。

这一份把三件都备好，**行为不变**，单独合进 alpha。0269、0274 搬家时直接用。

## 用户场景

1. 用户照常用软件，看不出变化。
2. 写系统插件的人在插件里调 `ctx.testing?.expose(接口)`，端到端测试从 `openatelierTest.plugins['<插件 id>']` 拿到这个接口，读状态、发命令。正式构建里 `ctx.testing` 是 `undefined`。
3. 写系统插件的人在插件的单测里用 `@openatelier/testkit/page` 起一个内核页面，把自己装进去，再从界面和自己交出来的测试接口核对结果。
4. 系统插件经 `ctx.services.use(clientConfigContract)` 读写配置，跟内核用的是同一份；读写的规矩跟 `ctx.config` 一样。

## 验收标准

- [ ] 现有单测、端到端原样过，报改前改后的条数和 `skip` 数。
- [ ] **测试钩子经 ctx**：
  - 页面插件的 ctx 多一项 `testing`（没有时是 `undefined`），只有 `expose(api)` 一个方法，回撤掉的函数。插件停了自动撤。
  - 内核把交上来的接口挂在 `openatelierTest.plugins[<插件 id>]`。packages/ 里不写任何插件 id。
  - 同一个插件交第二次抛错（先撤再交可以）。
  - 只在开发模式、测试构建和单测夹具里有。正式构建里 `ctx.testing` 是 `undefined`，构建产物里找不到它的实现。
  - 约定写进 `docs/testing.md`。
  - 单测：交了读得到、撤了读不到、插件停了读不到、交两次抛；加载器不给这一项时 `ctx.testing` 是 `undefined`。
  - 端到端一条：假界面系统插件交一个接口，测试从 `openatelierTest.plugins` 读到它。
  - `apps/web/build.test.ts`：正式构建里没有这份实现，测试构建里有。
- [ ] **`@openatelier/testkit/page`**：
  - 在浏览器单测里起一个内核页面（工作台运行时加界面，连一台假本机 host）。
  - 把给的插件当系统插件装进去（可以带角色），起的路子跟页面入口一样（加载器、触发器、`startup`）。
  - 插件交的测试接口按插件 id 拿得到，工作台日志里的错误也拿得到。
  - 单测：用一个写在测试里的系统插件往画布层挂根、交一个测试接口，从界面和测试接口都核对得到。
  - 依赖表放开 testkit → workbench（testkit 不直接用 ui，就不加它）。workbench 的设置单测还在用 testkit，这个只在测试里的环在依赖表里写明「0269 删」。
  - `preferReducedMotion` 从 testkit 挪进 ui，workbench 不再为它依赖 testkit。
- [ ] **页面侧读写配置的门面 `openatelier.shell/client-config`**：
  - 只给系统插件，接口就是 sdk 的 `ConfigStore`：直接调的只收设备范围；主机范围的经 `forHost(hostId)` 写明哪台。
  - 现在只跟着本机 host。传别的 `hostId` 抛「要等多主机那一版」，跟 `ctx.config` 一样。
  - 读写的规矩跟 `ctx.config` 一样，按**调用的那个插件**核：只读写自己的分类；核心分类都能读，只有系统插件能写。
  - 单测：读、订、改都转给内核的配置服务；别的插件的分类读不了；主机范围要经 `forHost`；没连上时改回 `UNAVAILABLE`。
- [ ] **服务中介把调用方交给实现**：内核的页面侧服务可以按调用方建实现，门面每次调用时把调用方（插件 id、种类和这一代的版本、代数，内核自己调时没有）交过去。配置门面是第一个用的，0274 的存储分区照用。单测覆盖：两个插件调同一个门面，实现看到的是各自的身份；插件换了一代，种类按新的那一代算。
- [ ] 合进 alpha 以后软件照常能用，5173 上看不出变化。

## 设计

改了页面插件的 ctx（加 `testing`）、内核加了一个页面侧服务（`client-config`），也加了 testkit 的公开入口，所以写这一节。

### 测试钩子经 ctx

```ts
// sdk：页面插件的 ctx
interface PagePluginContext {
  /** 只在开发模式、测试构建和单测夹具里有；正式构建里是 undefined。 */
  readonly testing: PluginTesting | undefined;
}
interface PluginTesting {
  /** 把给测试用的接口交给内核：端到端从 openatelierTest.plugins[<插件 id>] 拿。回撤掉的函数；插件停了自动撤。 */
  expose(api: object): () => void;
}
```

- **谁给 `testing`**：加载器多一个可选的 `testing` 选项，就是「插件交上来的测试接口」那张表（`PluginTestApis`，client-core 的 `createPluginTestApis`）。页面入口只在开发模式和测试构建里建它、交给加载器：建表的那一句在 apps/web 只给测试用的 `testing.ts` 里，跟测试钩子一样，正式构建整个去掉。正式构建里不给，加载器给插件挂的是 `undefined`（cordis 读没提供的成员会抛，所以一律提供，值是 `undefined`）。`build.test.ts` 按表里的一句报错核：正式构建没有，测试构建有。
- **打包时**：打包的「记录登记」照正式构建，ctx 上的 `testing` 是 `undefined`。
- **挂在哪**：`openatelierTest.plugins` 是一个按插件 id 取的只读对象，每次读都是此刻交着的那几份。内核代码不认识任何插件；插件 id 只在端到端里出现。
- **给谁**：所有页面插件都给。测试钩子只在测试里有，不是权限边界。
- **`TestHook` 怎么分**：这一份只加 `plugins`。画布那一半（画布列表、画布、`jumpFeatures`、按名字调画布命令、`createCard`、`canvasView`、页签上的小提示）在 0274 由画布插件交出来，内核这边一起删。内核留下日志里的错误和警告、存储的原始读写、host、共享模块、按页签 id 读内容和调页签命令。

### `@openatelier/testkit/page`

```ts
const page = await startTestPage({
  plugins: [{ id: 'openatelier.canvas', kind: 'system', uiRole: 'canvas', module: { apply } }],
  locale: 'zh-CN', // 可选：keyboard、platform、motion、config
});
page.testApi('openatelier.canvas', isCanvasTestApi); // 插件经 ctx.testing 交的，先认形状
page.errors(); // 工作台日志里的错误
```

- **内核页面的夹具只写一份，放在 workbench**：新加子路径 `@openatelier/workbench/testing`，内容是现在 `renderWorkbench` 里「起运行时、连假本机 host、起加载器、渲染 `Workbench`、用例结束收掉」那一段。workbench 自己的单测和 testkit/page 都用它。画布那几样帮手（建卡、取当前画布）还在 workbench 的 `testing.tsx`，0274 跟画布一起搬走。
- **testkit/page 只加插件那一层**：
  - 把给的插件放进假本机 host 的注册表，种类、角色照写；
  - 欢迎信息里的界面插件版本组带上这些角色；
  - 插件按 `startup` 触发，跟页面入口一样经加载器起；
  - 夹具自己给一张 `PluginTestApis`，所以单测里 `ctx.testing` 一直在。
- **依赖**：testkit 多依赖 workbench（不直接用 ui，不加）。workbench 现在还依赖 testkit，因为设置的单测要用它；testkit/dom 的 `preferReducedMotion` 在这一份挪进 ui。剩下的环只在测试里，依赖表放行时写明「0269 把设置测试带走时删」。

### `openatelier.shell/client-config`

| 门面                                  | 方法                                  | 风险 | 接口类型在哪                        |
| ------------------------------------- | ------------------------------------- | ---- | ----------------------------------- |
| `openatelier.shell/client-config` 1.0 | `get`、`problems`、`watch`、`forHost` | 读   | `@openatelier/sdk` 的 `ConfigStore` |
|                                       | `update`                              | 特权 |                                     |

- **为什么不叫 `config`**：host 上已经有 `openatelier.shell/config`，页面侧和 host 侧不许同名。这个门面是「这个客户端看到的配置」，所以叫 `client-config`。
- **为什么接口就是 `ConfigStore`**：它本来就是给页面上的 `ctx.config` 定的，留好了多主机的口子：设备范围的配置存在提供页面的那台主机上，直接调；主机范围的经 `forHost(hostId)` 写明哪台。现在只跟着本机 host，以后连别的主机，接口不用改。
- **`forHost` 回的对象**：门面每次调都核一次 `hostId` 还是不是跟着的那台。结果被存下来以后本机 host 换了，不会悄悄落到另一台上（跟 `ctx.config` 的规矩一样）。
- **权限按调用方核**：分类的规矩是「只读写自己的分类；核心分类都能读，只有系统插件能写」（sdk `assertConfigAccess`）。内核的配置服务按调用方的 fiber 认身份，经门面调时 fiber 是内核的，所以门面的实现先按调用方核一次，再交给配置服务。
- **实现在 client-core 一份**：`clientConfigFacadeOf`，挨着 0283 的 `pluginMarketFacadeOf`、`appearanceFacadeOf`。根上没有配置服务时（只测外壳），读回默认值，改回 `UNAVAILABLE`。

### 服务中介把调用方交给实现

- `ShellServices` 的门面原来只取调用方的种类，现在取「调用方」：插件 id、种类和这一代的版本、代数，内核自己调时没有插件。
- 提供方可以照旧挂一个对象，也可以挂一个「按调用方建实现」的函数（`callerScoped(caller => 实现)`）。
- 门面每次调用时把调用方交给这个函数。同一个门面同一代调用方只建一次；插件换了一代就重建，种类没变也一样（审核 C1：实现可能按这一代的东西建，比如 0274 按它担的角色给存储分区，新版本换了 `uiRole` 不能沿用上一代的）。
- `allow` 照旧按种类核。

### 考虑过、没选的

- **测试钩子挂在 `openatelierTest.<角色名>`**：内核认得角色，可以不经插件 id。但一个角色换了提供的插件（退回上一版、换别的画布）时，测试拿到的接口会悄悄换人，按插件 id 取更直白。
- **把内核页面夹具直接写进 testkit**：workbench 自己的单测也要用。写两份就违反「一样东西只有一个归属」；workbench 又不能为它依赖 testkit/page（会长成永久的环）。
- **配置门面另起一套接口**：`ConfigStore` 已经是页面上读写配置的样子，也留好了主机的口子；另起一套就成了两份。

## 合进 alpha 以后

- **软件为什么还能用**：只加东西。测试钩子多一项 `plugins`；内核多一个页面侧服务；服务中介的门面多交一个参数，已有的实现都不收它。设置、画布还在壳子里，照旧读运行时。
- **5173 上能看到什么**：看不出变化。

## 留给后面的

- `client-config` 的 `forHost()` 回的那个对象上也有 `update`：契约里 `update` 标的是特权，`forHost` 标的是读，从 `forHost` 回的对象改配置就绕开了门面那一层的标记。现在页面侧门面的风险只是标签，运行时不按它拦，所以不出事。以后真按风险拦（比如只读窗口只放行读）时，要让 `forHost` 回的对象也走门面，或者把 `forHost` 标成特权。
- 页面入口交给加载器的选项现在是整份 `...parts` 交（省得一项项抄漏掉新加的），多给的字段加载器不读，拼错名字的选项也不会报错。
- 0269：设置改用 `client-config` 读写通用、外观、快捷键；设置的界面测试改用 testkit/page；带走设置单测时删掉依赖表里那条临时放行。
- 0274：画布改用 `client-config` 读 `general.startup`；画布经 `ctx.testing` 交测试接口，`TestHook` 里画布那一半删掉；画布的单测改用 testkit/page；存储分区按调用方的角色给，用这一份的「按调用方建实现」。

## 验收记录

| 验收标准                 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 现有单测、端到端原样过   | `pnpm check:quick` 全量（15 项静态检查 + 全部单测）通过。端到端跑了改到的几组：插件、设置、安全模式、`test-host.spec.ts`、`shared-modules.spec.ts`，改前 51 条、改后 52 条（多的一条是下面新加的），全过，`skip`、`fixme` 都是 0。只改了 import 的单测：workbench 六个文件的 `testWorkbenchOptions`、`asUserGesture` 改从 `kernel-page-testing.tsx` 引；`kernel-contracts.test.ts` 的页面侧契约表加上 `client-config`                                                                                                                                                  |
| 测试钩子经 ctx           | 单测 `page-activator.test.ts`「ctx.testing：交的接口按插件 id 记着；撤了、插件停了就没了；同一个插件交两次抛」「加载器没给测试接口表（正式构建）时是 undefined，读它不抛」；端到端 `tests/e2e/plugins/ui-group.spec.ts`「测试钩子经 ctx：界面系统插件经 ctx.testing 交的接口，从 openatelierTest.plugins 按插件 id 拿得到」（假界面系统插件 test-canvas 交 `label`）；`apps/web/build.test.ts` 正式构建里没有接口表那句报错、测试构建里有（另外临时核过正式构建里中文串原样留着，这条检查不是空的）；约定写进 `docs/testing.md`「插件交的测试接口」、`docs/plugins.md` |
| testkit/page             | `packages/testkit/src/page/test-page.test.ts`：写在测试里的系统插件往画布层挂根、交测试接口，界面上看得到根、`testApi` 拿得到、日志没有错误；没交或形状不对 `testApi` 抛；插件起不来 `startTestPage` 抛并带原因。内核页面夹具只有 `workbench/src/kernel-page-testing.tsx` 一份，workbench 的 `renderWorkbench` 也用它。依赖表 `scripts/check-dependencies.ts` 放开 testkit → workbench，workbench → testkit 那条注明 0269 删；`preferReducedMotion` 在 `ui/src/motion.ts`，跟 `prefersReducedMotion` 用同一条媒体查询                                                  |
| 配置门面                 | `client-core/src/plugins/kernel-facades.test.ts`「配置门面」五条：系统插件读、订、改核心分类转给配置服务；别的插件的分类读不了改不了、内核自己调不限；主机范围经 `forHost`、不是本机 host 抛；配置服务不在时读默认值、改回 `UNAVAILABLE`；官方插件调被拒                                                                                                                                                                                                                                                                                                               |
| 服务中介把调用方交给实现 | `client-core/src/plugins/page-services.test.ts`「按调用方建实现」：两个插件调同一个服务，实现看到各自的身份、同一个调用方只建一次、内核自己调时没有调用方；插件换了种类按新的那一代重建，提供方换了也重建                                                                                                                                                                                                                                                                                                                                                              |
| 合进 alpha 以后照常能用  | 上面这些；只加东西，设置、画布照旧读运行时                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
