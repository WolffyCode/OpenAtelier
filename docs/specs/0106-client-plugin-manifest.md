# 0106 插件清单和前端按清单装配

> **状态：** 已完成
> **分支：** `feat/client-plugin-manifest`

## 背景

插件的写法已经是标准的（cordis 插件，登记到各个位置，只依赖 `sdk`、`ui`、`testkit`），差的是「怎么装」和几处认 id 的后门：

- 页面入口 `apps/web/src/main.tsx` 手写 import 每个插件，还给设置插件单传选项 `{ appVersion, keyboardPlatform }`。
- 插件 id 写在每个模块导出的 `name` 里，没有清单：装之前不跑代码就不知道它是谁、什么版本、贡献了哪些组件；画布上一个页签的组件没人登记时，也说不出「需要哪个插件」。
- 设置登记表写死 `'openatelier.settings'` 判断哪组是系统页签；渲染器按 id 前缀 `openatelier.` 认「自带」，第三方插件起个这样的 id 就能冒充。
- 一个插件的代码 import 失败，整个页面起不来；没有地方看每个插件现在是什么状态。
- 软件版本有两处出处（`apps/web`、`apps/host` 各自的 `package.json`），都只是 `0.0.0`，看不出是哪个通道、哪次构建。
- 第三方测试夹具 卡片夹具、`test-settings` 用了只该给出厂插件的 `openatelier.` 命名空间；`plugins/preset-default` 是空壳。

插件机制分两半做：这一份做清单、出厂清单、版本号和前端按清单装配；后台半按清单装（host 的插件服务、`config/plugins.json`、安全模式、`welcome.plugins`）是需求 0107，两份并行，0107 从这一份的第一个提交开出去。

## 用户场景

1. 维护者打开页面：对话树、对话、目录树、文件选择器、设置照常都在；入口里没有一行 import 插件，加一个出厂插件只改 `plugins/bundled.json`。
2. 某个插件的代码有错（import 失败或 `apply` 抛错）：只有它没起来，别的卡、设置照常；它的页签显示「需要插件『目录树』（出错了）」。
3. 第三方插件登记的设置页签出现在「组件」一组；它起名 `openatelier.x` 冒充出厂插件，加载器不装它。
4. 插件要的插件接口级别比这个软件高、或者清单格式比软件新：不装，原因写明要第几级、本机第几级。
5. 插件登记了清单里没写的组件：登记被拒，状态里写明是哪个组件；清单里写了、没登记的也标出来。
6. 测试里停用示例卡片插件：它的卡变成「需要插件『示例卡片』（已停用）」，设置里它的页签没了；再启用，卡恢复。
7. 设置「通用」里的版本写 `0.0.0-alpha+1a2b3c4d`：通道来自构建所在的分支，加号后面是提交号。
8. 插件作者照着清单格式写：编辑器按 `$schema` 补全；以后清单格式升级、加新的贡献种类，老插件照样能装。

## 验收标准

### 清单和出厂清单

- [x] 每个有前端半的插件（`agents`、`chat-renderers`、`file-picker`、`files`、`settings`）和每个示例插件根目录有 `plugin.json`（引擎只有后台半，它的清单在需求 0107）：`formatVersion` 1、`version` `0.0.0`、`engines.api` 1，组件插件在 `contributes.components` 里列出它登记的每个组件的模型类型 id（`[{ "type": "…" }]`）。都能被 `readPluginManifest` 读成能装、没有诊断。
- [x] `sdk` 导出清单的读法、`PLUGIN_MANIFEST_FORMAT`、贡献种类表、出厂清单的 schema、版本函数、插件接口级别、服务表、`ctx.app` / `ctx.self` / `ctx.installedPlugins` 的接口（见「设计」）；`packages/sdk/plugin.schema.json` 是从声明生成的 JSON Schema，清单里 `$schema` 指它，跟声明不一致时单测失败。
- [x] 读清单：格式比本机新 → 不兼容；保留字段（`requires`、`dependencies`、`permissions`）、认识的字段写错、认识的贡献种类里一项不对 → 清单写错；不认识的字段、贡献种类、分类 → 跳过那一处、记诊断、照装；`x-` 开头的字段放过不记。
- [x] 出厂清单 `plugins/bundled.json` 列出六个出厂插件和角色：引擎、设置是 `system`，其余是 `builtin`；严格校验，写错了启动就报。
- [x] 模块只导出 `inject` 和 `apply`，`apply` 只收 `ctx`：仓库里所有插件和示例插件都没有 `export const name`。
- [x] 示例插件改成第三方的 id：`alice.test-cards`、`alice.test-settings`（类型 id 跟着改）；`plugins/preset-default` 删掉。

### 加载器

- [x] 页面入口把出厂清单交给加载器：构建时按 `plugins/bundled.json` 生成一张「插件 id → 清单、按包名 import 前端半」的表（Vite 虚拟模块，仓库里没有生成的文件）；`apps/*` 的源码里不出现任何插件 id、不 import 插件包。开发和测试构建另交一张示例插件的表，当第三方装。
- [x] 每个插件一个 fiber，名字就是清单的 id；插件经 `ctx.self` 拿到自己的 id 和完整版本，经 `ctx.app` 拿到软件的完整版本、通道、接口级别、键盘平台。
- [x] 一个插件 import 失败、`apply` 抛错，只它是「失败」，原因记进诊断；别的插件照常起来。
- [x] 接口级别不兼容（`engines.api` 比本机高）、清单格式比本机新：不装，状态「不兼容」，诊断写要第几级、本机第几级。
- [x] 不在出厂清单里、id 却是 `openatelier.` 开头：不装，状态「失败」，诊断「openatelier. 只给出厂插件」。
- [x] `inject` 了本机还没有的服务：状态「等待服务」，诊断写缺哪几个。
- [x] 登记了清单 `contributes.components` 里没有的组件：这次登记被拒（抛错），诊断写是哪个；清单里写了、插件起好后没登记的：诊断标出来。
- [x] `ctx.installedPlugins.list()` 列出这页上每个插件：id、显示名、完整版本、角色、状态、诊断、清单声明的组件、实际登记了什么（按贡献种类分）、要的服务；状态变了 `subscribe` 通知。
- [x] 停用、启用（这一份只给测试钩子用，`openatelierTest.plugins.setEnabled`）：停用后它登记的都撤掉，它的卡变成占位，设置页签没了；启用后恢复。插件来源能标「一开始就停用」，测试构建里的设置夹具页签就是这样。
- [x] 画布上的页签找不到组件时，占位按清单查出是哪个插件：「需要插件『示例卡片』（已停用）」；查不到的照旧「这个内容现在打不开」。

### 角色和身份

- [x] 设置里「系统」一组是出厂清单里 `system` 角色的插件登记的页签；别的插件（出厂的 `builtin` 和第三方）登记的在「组件」；不看页签 id、不看插件 id，也不能自报。
- [x] 同样具体的渲染器，第三方插件的排在出厂插件的前面：看加载器挂的身份，不看 id 前缀。

### 版本

- [x] 软件版本的三段只写在根 `package.json`；`apps/web`、`packages/*`、`plugins/*`、示例插件的 `package.json` 不写 `version`（`apps/host`、`apps/desktop`、`apps/cli` 归需求 0107）。
- [x] 页面构建时拼出完整版本：三段 + 按分支定的通道（`alpha`、`beta`、`release` 分支原样，别的分支和拿不到分支时是 `alpha`）+ `+<提交号前 8 位>`；`ctx.app.version` 和设置「通用」的版本一行显示它，存储隔离表里记的也是它。
- [x] 插件的完整版本 = 它 `plugin.json` 的三段 + 同一个通道和提交号。

### 文档

- [x] `docs/plugins.md` 改写：一个插件长什么样（清单 + 只导出 `inject`、`apply`）、`ctx.app`、`ctx.self`、出厂清单和角色、加新位置的第 6、7 步；`docs/architecture.md` 的插件结构加上 `plugin.json`。

## 已定的默认

- 出厂表用 Vite 虚拟模块生成，不入库生成文件：`apps/*` 里不出现插件 id，以后「公共层不许插件 id」的检查不用开例外。id → 目录按 `openatelier.<名字>` → `plugins/<名字>/`，包名 `@openatelier/plugin-<名字>`，有没有前端半看 `src/client/index.ts` 在不在。
- 出厂清单严格校验（跟着软件一起改、一起发）；插件清单运行时宽容、仓库里的合规检查（需求 0108）严格。
- 停用、启用这一份只在页面这一侧给测试钩子用；经 host 写 `config/plugins.json`、页面跟着 host 的插件话题起停，跟「插件」页签（需求 0111）一起做，到时删掉页面这侧的测试路，不留两条。
- 登记了清单里没写的组件时直接抛错：跟重复登记同一个 id 一样尽早报错，插件的 `apply` 跟着失败、状态里写清是哪个组件。
- `ctx.self.dataDir` 只有后台半有，前端半读它抛错。`ctx.app.keyboardPlatform` 在 host 上按 host 所在的系统给。
- 「重新加载插件」按钮、「已安装」页在需求 0111；这一份只做状态表和占位上的文字。
- 这版 cordis 没有可选注入：`inject` 里写的都是必需的，没提供就一直等。可有可无的服务不写进 `inject`，运行时 `ctx.get('名字')` 看有没有；`inject` 了服务表里没有的名字，诊断记「本机没有这个服务」，跟「本机有、还没人提供」分开。
- 每个出厂插件的前端半单独 `import()`（打成各自的块）：一个插件的代码在加载时出错只坏它自己。入口等插件都有了结果再画界面，页签不会先闪一下「打不开」。
- 弹层的内容也是组件：登记弹层要它的模型类型 id 写在清单的 `contributes.components` 里，加载器记成一次组件登记、一次弹层登记。
- 示例插件在测试构建里装哪些、一开始停不停用，写在 `tests/fixtures/plugins/test-build.json`：示例卡片启用，设置夹具页签停着，示例渲染器不装（它会盖掉自带的 diff 显示，影响对话的端到端测试）。
- 测试钩子的 `settingsFixture` 换成通用的 `plugins`（`list()`、`setEnabled(插件 id, 是否启用)`）：示例插件的 id 写在端到端测试里，`apps/web` 的源码里不出现插件 id。
- 页面的 `ctx.app` 由 `createClientAppInfo({ version, keyboardPlatform })` 建，`WorkbenchOptions` 的 `appVersion` 换成 `app`；测试共用 client-core 导出的 `TEST_APP`（版本 `0.0.0-alpha+test`，正式构建里摇掉）。
- 「通用」的版本一行原来把 `0.0.0` 写成「开发版」；现在版本号总带通道和提交号，直接显示完整版本，「开发版」这条文案删掉。「关于」整块在需求 0111。
- 页签占位上插件名用「」括起来：「需要插件「示例卡片」（已停用）」；状态写成大白话（已停用、出错了、跟这个软件不兼容、还在等它要的服务、安全模式下没起，插件起好了却没登记写「没登记这个组件」）。
- `packages/sdk/plugin.schema.json` 是生成的文件、入库（编辑器要按 `$schema` 找到它）：`pnpm write:plugin-schema` 重新生成，跟 `sdk` 的声明不一致时 `sdk` 的单测失败。JSON Schema 按写清单时的严格写法：不认识的字段算错，`x-` 开头的放过。
- 各插件包的 `exports` 加上 `./plugin.json`，测试里按包名拿清单（`import manifest from '@openatelier/plugin-settings/plugin.json'`）。
- 引擎目录（`plugins/engine`）的清单和 `package.json` 归需求 0107，这一份不动；仓库清单的测试只查有前端半的插件。

## 留给以后扩展的口子

插件机制以后还会加能力，这一份定的格式和接口都按「只追加、老插件不失效」留口子：

- **清单有自己的格式版本** `formatVersion`（现在 1，`PLUGIN_MANIFEST_FORMAT`）。同一个格式里只追加可选字段；加必填字段、改字段的含义或类型，格式加一，并在 `sdk` 里写一步转换，旧格式的清单在内存里转成当前格式再用。比本机新的整个不装，写「清单格式比软件新，请更新软件」。我们自己定格式的 JSON（出厂清单、以后的安装记录和产物清单）顶上都带 `formatVersion`。
- **运行时宽容，检查严格**：不认识的顶层字段、贡献种类、分类跳过那一处、记诊断，插件照装；仓库里的合规检查把这些诊断当错误，拦拼写错误。`x-` 开头的字段留给作者和工具，运行时和检查都放过。
- **保留字段名** `requires`、`dependencies`、`permissions`：现在用了就是清单写错，以后定义它们时不会撞上别人先占的意思。
- **贡献种类是开放的表** `CONTRIBUTION_KINDS`：键是种类名，值是对象数组，以后给单项加属性不改形状。每种写从第几级插件接口起有、单项的 schema、是清单里声明还是运行时记下、单项里哪个字段是 id；加载器核对「声明的和登记的对不对得上」按这张表来，不写死组件。核心种类是短名；以后插件给插件开的种类写成 `<插件 id>/<名字>`，现在当不认识。插件用了新种类要把 `engines.api` 提到那一种的级别，老软件先按接口级别拒掉。
- **只追加的表**：服务表 `PLUGIN_SERVICES`（每项带 `since`、风险、说明）、插件状态 `PLUGIN_STATES`、诊断码 `PLUGIN_DIAGNOSTIC_CODES`、分类 `PLUGIN_CATEGORIES`、通道 `RELEASE_CHANNELS`。界面按诊断码选文案，诊断里不放写好的句子。
- **插件接口级别**：追加任何一样（新服务、登记位置、贡献种类、清单可选字段、`ctx.app` / `ctx.self` 的新字段）就加一；删了、改了也加一，并把最老一级抬上去。第一次合到 beta 之前冻结在 1、追加不加（需求 0142 定，那之前没有外置插件），合 beta 前定下级别。

## 设计

动到 `sdk`、`client-core` 的导出，按[协议变更](../development.md#协议变更)在这一个分支里把受影响的插件一起改完。`protocol` 不改（`plugins` 服务契约、`welcome.plugins` 在需求 0107）。

### sdk

```ts
/** 清单 */
export const PLUGIN_MANIFEST_FORMAT = 1;
export const RESERVED_MANIFEST_FIELDS = ['requires', 'dependencies', 'permissions'] as const;
export const PLUGIN_CATEGORIES = ['cards', 'chat', 'themes', 'files', 'tools', 'dev'] as const;
export const RESERVED_PLUGIN_NAMESPACE = 'openatelier.';
export interface ContributionKind {
  readonly since: number; // 从第几级插件接口起有
  readonly declared: 'manifest' | 'runtime'; // 清单里声明，还是运行时记下
  readonly item: z.ZodObject; // 单项的 schema
  readonly key: string; // 单项里哪个字段是 id
}
export const CONTRIBUTION_KINDS = {
  components: { since: 1, declared: 'manifest', item: z.object({ type }), key: 'type' },
  cardTypes: { since: 1, declared: 'runtime', item: z.object({ id }), key: 'id' },
  // settingsTabs、overlays、shortcuts、chatRenderers、composerControls、themes 同 cardTypes
};
export interface PluginManifest {
  readonly formatVersion: 1;
  readonly id: string; // <作者>.<名字>
  readonly version: string; // 三段
  readonly name: DisplayText;
  readonly description?: DisplayText;
  readonly icon?: string;
  readonly engines: { readonly api: number };
  readonly contract?: number;
  readonly contributes: PluginContributions; // 声明的种类 → 对象数组
  readonly categories: readonly PluginCategory[];
  readonly license?: string;
  readonly repository?: string;
  readonly homepage?: string;
}
export type ManifestReading =
  | { ok: true; manifest: PluginManifest; diagnostics: readonly PluginDiagnostic[] }
  | { ok: false; state: 'failed' | 'incompatible'; diagnostics: readonly PluginDiagnostic[] };
export function readPluginManifest(raw: unknown): ManifestReading;
export function contributionIdsOf(manifest, kind): readonly string[];
export function apiCompatibilityOf(levels: {
  required: number;
  built?: number;
}): PluginDiagnostic | null;
export function isReservedPluginId(id: string): boolean;

/** 出厂清单 plugins/bundled.json：严格校验 */
export const bundledPluginsSchema; // { formatVersion: 1, plugins: [{ id, role: 'system' | 'builtin', update: 'with-app' | 'separate', dataDir?, provides? }] }

/** 版本 */
export const RELEASE_CHANNELS = ['alpha', 'beta', 'release'] as const;
export function parseVersion(text: string): Version; // 三段 + 通道 + 序号 + 构建信息；格式不对抛错
export function compareVersions(first: string, second: string): number; // 跟 semver 对这种写法的排序一致，构建信息不比
export function fullVersionOf(core: string, release: { channel; build: string | null }): string;
export function releaseChannelOfBranch(branch: string | null): ReleaseChannel;

/** 插件接口 */
export const PLUGIN_API_LEVEL = 1;
export const PLUGIN_API_MIN_LEVEL = 1;
export const PLUGIN_SERVICES: Record<
  string,
  { since; side: ('client' | 'host')[]; risk: Risk; title: LocalizedText }
>;
export const PLUGIN_STATES = [
  'running',
  'disabled',
  'incompatible',
  'failed',
  'waiting',
  'safe-mode',
] as const;
export type PluginRole = 'system' | 'builtin' | 'third-party';
export interface PluginDiagnostic {
  readonly code: PluginDiagnosticCode;
  readonly params?: Record<string, string | number>;
}
export interface AppInfo {
  version: string;
  channel: ReleaseChannel;
  api: number;
  keyboardPlatform: KeyboardPlatform;
}
export interface PluginSelf {
  id: string;
  version: string;
  dataDir: string;
} // dataDir 只有后台半有

/** ctx.installedPlugins：这页上的插件和它们的状态 */
export interface InstalledPlugin {
  readonly id: string;
  readonly name: DisplayText;
  readonly version: string;
  readonly role: PluginRole;
  readonly state: PluginState;
  readonly diagnostics: readonly PluginDiagnostic[];
  readonly declared: PluginContributions;
  readonly registered: Readonly<Record<string, readonly string[]>>;
  readonly inject: readonly string[];
}
export interface InstalledPlugins {
  list(): readonly InstalledPlugin[];
  subscribe(listener: () => void): () => void;
}
```

`ctx.app`、`ctx.self`、`ctx.installedPlugins` 挂进 cordis 的 `Context`。风险档复用协议里已有的 `Risk`（`read` / `safe` / `destructive` / `privileged`），一个词表一个出处。前端这个服务叫 `installedPlugins` 不叫 `plugins`：host 上的 `ctx.plugins` 和协议里的 `plugins` 服务（需求 0107）是另一份契约，同名服务必须是同一份契约。

### client-core

- **插件身份表**（内部）：加载器把「哪个 fiber 是哪个插件、什么角色、清单声明了什么」记在这里；登记表从调用方的 fiber 往上找插件身份，记下谁登记了什么。身份只由加载器写，插件改不了。
- **加载器**（`InstalledPluginsService`，就是 `ctx.installedPlugins`）：收一组「插件来源」（id、角色、清单原文、加载前端半的函数、一开始停不停用），逐个读清单、查格式和接口级别、查命名空间，import 前端半；每个插件起一个外层 fiber（名字是插件 id），在里面 `isolate('self')` 后 `provide('self', …)`，插件模块装在这个隔离的上下文里，fiber 名字也是插件 id。import 失败、`apply` 抛错只记这一个插件失败。另有 `setEnabled(插件 id, 是否启用)`（只给测试钩子用，不进 `sdk`）和 `declaring(模型类型 id)`（按清单查是哪个插件的）。
- **`ctx.app`**：`createClientAppInfo({ version, keyboardPlatform })` 建，`startWorkbench({ app })` 交给运行时，运行时在根上提供一次；`WorkbenchOptions` 的 `appVersion` 换成 `app`，存储隔离表记 `app.version`。
- **登记表**：组件、卡片类型、设置页签、弹层、全局快捷键、渲染器、输入区控件、主题的登记都报给身份表；组件登记时查清单声明。设置分组看身份的角色；渲染器排序看登记方是不是出厂插件。
- **工作台运行时**建身份表和加载器，`runtime.installedPlugins.install(来源)`；页签找不到组件时按清单查是哪个插件、什么状态。

### apps/web

- Vite 插件（`vite.config.ts`，生成源码的纯函数在 `src/boot/plugin-tables.ts`）提供三个虚拟模块：`virtual:openatelier/bundled-plugins` 读 `plugins/bundled.json`，对有前端半的每一项生成 `{ id, role, manifest: <plugin.json 内联>, isDisabled, load: () => import('<包名>') }`；`virtual:openatelier/test-plugins` 只在非 production 模式下 import，按 `tests/fixtures/plugins/test-build.json` 生成测试构建的夹具插件表（需求 0114 起只在测试构建有内容），角色是第三方；`virtual:openatelier/app-version` 是完整版本号。
- 构建时把软件的完整版本（根 `package.json` 的三段 + 分支定的通道 + 提交号）写进页面；入口建 `ctx.app` 后把两张表交给加载器。
- 测试钩子的 `settingsFixture` 换成 `plugins`（`list()`、`setEnabled()`），调加载器的停用、启用。

### 插件

- 每个插件和示例插件加 `plugin.json`，删 `export const name`。
- 设置插件改从 `ctx.app` 拿版本和键盘平台，`apply` 不再收第二个参数。
- 测试和 testkit 里「装一个插件」都按清单起名、挂身份：`@openatelier/testkit` 的 `installTestPlugins(加载器, [{ manifest, module, role }])`，`createTestChatRenderers().install({ manifest, module, role })`；client-core 导出 `testManifestOf(id, 组件)` 给没有 `plugin.json` 的假插件造清单。

### 考虑过、没选的

- 入库一份生成的出厂表：`apps/web` 里就会出现插件 id，要给以后的检查开例外，还要再加一道「生成文件跟出厂清单一致」的检查。
- 插件身份放在 `ctx.self` 上、登记表读 `ctx.self` 认角色：插件自己能 `isolate`、`provide` 一个假的 `self` 冒充系统插件；身份表只由加载器写。
- 运行时也严格校验清单：新软件给清单加了可选字段，老软件就装不了新插件；严格只放在仓库的检查里。
- 角色写在插件自己的清单里：第三方插件就能自称系统插件。

## 验收记录

| 验收标准                                                   | 怎么验的                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 每个有前端半的插件、示例插件有 `plugin.json`，能装、没诊断 | `scripts/plugin-manifests.test.ts`「正式和示例插件遵循同一份合规规则，存量基线没有增长或过期」（复用 check:plugins 核对目录、清单和起始版本）                                                                                                                               |
| `sdk` 的导出、`plugin.schema.json` 跟声明一致              | `packages/sdk/src/plugin-manifest.test.ts`「仓库里的 packages/sdk/plugin.schema.json 跟清单的声明一致…」「写清单时的严格写法…」；`pnpm write:plugin-schema` 生成                                                                                                            |
| 读清单的规矩（格式、保留字段、写错、不认识的、`x-`）       | `packages/sdk/src/plugin-manifest.test.ts`「读插件清单」一组 10 条（不认识的字段 / 种类 / 分类、保留字段、格式比本机新、认识的写错）                                                                                                                                        |
| 出厂清单列六个插件和角色、严格校验                         | `plugins/bundled.json`；`plugin-manifest.test.ts`「出厂清单」两条；`scripts/plugin-manifests.test.ts`「正式和示例插件遵循同一份合规规则，存量基线没有增长或过期」（出厂项必须对应 plugins 下同 id 的清单）；构建时 `vite.config.ts` 用 `bundledPluginsSchema.parse` 读      |
| 模块只导出 `inject`、`apply`                               | `git grep -n "export const name" -- plugins tests/fixtures` 没有结果；设置插件的 `apply` 只收 `ctx`                                                                                                                                                                         |
| 示例插件改第三方 id、删 `preset-default`                   | `tests/fixtures/plugins/test-cards/plugin.json`、`test-settings/plugin.json`；`plugins/preset-default` 已移除（锁文件、knip 跟着改）；端到端里的类型 id 跟着改                                                                                                              |
| 入口按清单装、`apps/*` 不出现插件 id                       | `apps/web/build.test.ts`「插件按出厂清单装：产物里内联着各插件的清单…」；`git grep` 查 `apps/web/src`（测试之外）和 `vite.config.ts` 没有插件 id、不 import 插件包；端到端 `tests/e2e/canvas-shell/plugins.spec.ts`「出厂插件按出厂清单装上、角色照清单…」                  |
| fiber 按 id 起名，`ctx.self`、`ctx.app`                    | `packages/client-core/src/plugins/installed-plugins-service.test.ts`「起好了…fiber 名字就是插件 id」「插件从 ctx.self 拿自己的 id 和完整版本；前端半读 dataDir 抛错」；`apps/web/src/settings.test.tsx` 设置插件经 `ctx.app` 显示版本、按 Mac 的键                          |
| import 失败、`apply` 抛错只坏它自己                        | `installed-plugins-service.test.ts`「一个插件 import 失败、一个 apply 抛错…」「入口模块形状不对」                                                                                                                                                                           |
| 接口级别、清单格式不兼容                                   | `installed-plugins-service.test.ts`「要的接口级别比本机高、清单格式比本机新：不兼容，不装、不 import」                                                                                                                                                                      |
| 第三方冒用 `openatelier.`                                  | `installed-plugins-service.test.ts`「第三方插件用 openatelier. 开头的 id：不装；出厂插件可以」                                                                                                                                                                              |
| 等待服务                                                   | `installed-plugins-service.test.ts`「要的服务本机还没有：等着；不认识的服务名另记一条」                                                                                                                                                                                     |
| 清单声明的组件就是登记的组件                               | `installed-plugins-service.test.ts`「登记清单里没声明的组件：被拒，插件失败；声明了没登记的标出来」                                                                                                                                                                         |
| `ctx.installedPlugins.list()`、`subscribe`                 | `installed-plugins-service.test.ts`「起好了…」「没变时 list 返回同一个数组…」「停用…状态变了通知」                                                                                                                                                                          |
| 停用、启用                                                 | `installed-plugins-service.test.ts`「停用：登记都撤掉；启用：重新起来；一开始就停用的等启用再起…」；`apps/web/src/test-hook.test.ts`「设置夹具页签平时停着；启用就出现在「组件」里，停用就没了」；端到端 `tests/e2e/settings`（经 `plugins.setEnabled` 启停设置夹具页签）   |
| 页签占位写需要哪个插件                                     | `packages/workbench/src/card/tab-body.test.tsx`「组件是某个插件声明的：写出需要哪个插件、它现在怎么了…」；端到端 `tests/e2e/canvas-shell/plugins.spec.ts`「停用示例卡片插件：它的卡写「需要插件「示例卡片」（已停用）」；启用后卡恢复」                                     |
| 设置「系统」组看角色                                       | `packages/client-core/src/settings/settings-tab-registry.test.ts`「system 角色的插件登记的归系统…」「分组看出厂清单给的角色，不看插件 id…自称设置插件的也归组件」                                                                                                           |
| 渲染器「出厂」看身份                                       | `packages/client-core/src/registries/chat-renderer-registry.test.ts`「主人指定的 → 更具体的 → 第三方先于出厂…出厂看加载器挂的身份」；`tests/fixtures/plugins/test-cards` 的组件测试（第三方盖过出厂替身）                                                                   |
| 软件版本只在根 `package.json`                              | `apps/web`、`packages/*`、`plugins/*`（引擎除外，归 0107）、示例插件的 `package.json` 都没有 `version`                                                                                                                                                                      |
| 构建时拼完整版本                                           | `packages/sdk/src/version.test.ts`「通道按分支定」「源码里的三段号加上通道和构建信息」；`apps/web/build.test.ts` 查产物里的版本号形如 `0.0.0-alpha+<8 位>`；`plugins/settings/src/client/models/general.test.ts`、`apps/web/src/settings.test.tsx`「本机构建写完整版本号…」 |
| 插件的完整版本                                             | `installed-plugins-service.test.ts`「起好了…」（`0.0.0-alpha+test`，跟软件同一个通道和构建信息）                                                                                                                                                                            |
| 文档                                                       | `docs/plugins.md`（一个插件长什么样、清单、出厂插件和角色、加新位置第 6、7 步、插件怎么装上）、`docs/architecture.md`（插件的结构）、`docs/testing.md`（测试构建）                                                                                                          |
