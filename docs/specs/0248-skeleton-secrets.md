# 0248 插件机制骨架：密钥保管

> **状态：** 已完成
> **分支：** `feat/skeleton-secrets`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件要存密钥（模型的 API key、Git 的令牌……）。主人 2026-12-10 定第二版就有（划分记录第 2.1 节），存法定成**权限 600 的文件、不加密、不用钥匙串**（设计第 1.2 节第 35 条、第 5.7 节）：没有苹果开发者身份，每次更新钥匙串都会弹框要密码。这份是《插件机制实现方案》块 F 的 K14：`SecretStore`、后台部分的 `ctx.secrets`、删掉 `paths.secrets` 剩下的东西，外加两个密钥夹具插件（甲存、乙偷）。

接口在需求 0238 冻结：sdk 的 `SecretsApi`、`SecretListing` 在 `packages/sdk/src/secrets.ts`；密钥文件的格式、名字和引用的规则在 0238「设计」第 7 条，由这份落代码。K5（需求 0250）已经把 `paths` 从 `ctx.app` 整个拿掉、后台部分另给 `ctx.paths = { privateWorkspaces }`，并在「跟 K14、K15 的接口点」一节写明了 K14 挂 `ctx.secrets` 的那几处。

## 用户场景

1. 引擎（第四版改造后）存模型密钥：配置页调引擎的服务，引擎 `ctx.secrets.put('anthropic', key)` 拿到引用 `secret:openatelier.engine/anthropic`，配置里只存引用；开对话时 `resolve` 换回明文放进 CLI 的环境变量（设计第 5.7 节「密钥归用它的那个服务」）。
2. 别的插件拿到这个引用（比如从配置里读到）去 `resolve`，回「不是你存的」。
3. 前端部分的代码试着碰 `ctx.secrets`：类型上就没有，运行时读 `put`、`resolve` 这些都抛「前端部分没有 ctx.secrets」（`await`、`JSON.stringify` 顺手碰一下不抛）。
4. 卸载一个插件时，它的密钥文件一律进废纸篓，连同写到一半留下的临时文件；「保留数据」只管配置和状态（主对话 2026-12-11 定：不然别人做的、id 相同的插件装上就能拿到原来那个的密钥）。卸载流程归 K9，见「以后」。

## 验收标准

- [x] A1：`SecretStore`（`packages/host-core/src/secrets/secret-store.ts`）：每个插件一个文件 `$OPENATELIER_HOME/secrets/plugins/<插件 id>.json`，按 0238 冻结的 `secretFileSchema` 读写；文件 600、`secrets/` 和 `secrets/plugins/` 目录 700；先写临时文件再改名（`writeFileAtomically`）；格式号对不上、不是 JSON、字段不对都当没有（不做兼容）。
- [x] A2：`ctx.secrets`（只有后台部分有）：`put(name, value)` 存或覆盖、回引用 `secret:<插件 id>/<名字>`；`resolve(ref)` 只有存它的插件换得回明文，别人的回「不是你存的」（`PERMISSION_DENIED`）；`delete(name)` 删掉，本来没有不算错；`list()` 只列自己的、不带明文、按名字排。名字不合 `secretNameSchema`、值不是字符串、引用拆不开回 `INVALID_INPUT`；引用合规但没有这个名字回 `NOT_FOUND`。
- [x] A3：前端部分的 `ctx` 上没有 `secrets`：类型上没有（0238 已冻结），运行时读 `put`、`resolve` 这些都抛「前端部分没有 ctx.secrets」（`await`、`JSON.stringify` 顺手碰一下不抛）。
- [x] A4：名字和引用的规则落进 protocol（`secretNameSchema`、`secretRefSchema`、`SecretRef`、`secretRefOf`、`parseSecretRef`），sdk 和 host 共用这一份。
- [x] A5：`paths.secrets` 剩下的删净：protocol `config.ts` 里提到 `ctx.app.paths.secrets` 的注释和 `SECRETS_DIRECTORY` 删掉，密钥目录的位置归 `SecretStore`，`host.ts` 不再自己拼（0238「旧东西由谁删」那一行，设计第 5.7 节）；代码里 grep 不到旧名字。
- [x] A6：卸载、移除时的数据：`SecretStore.filesOf` 报这个插件的密钥文件和写到一半留下的临时文件，加进 host 组装的 `dataLocators`（K8 的 `PluginDataLocator`），`trash-data` 时跟配置、状态一起进废纸篓。「卸载时不管保不保留数据，密钥一律进废纸篓」由 K9 的卸载流程做，见「以后」。
- [x] A7：两个密钥夹具插件（个人插件，只有后台部分，`tests/fixtures/plugins/` 下）：甲 `put` 拿到引用、`resolve` 拿回明文；乙拿甲的引用 `resolve`，回「不是你存的」。设计验收 28 的**单测层**：用 `SecretStore.apiFor` 拼的后台 ctx 跑甲、乙，核结果、`list` 只列自己的、文件 600 和目录 700；前端部分的 `ctx` 上没有 `secrets` 由 A3 的用例验。〔服务〕那半（甲、乙经服务中介交结果）在 K7（主对话 2026-12-11 定，实现方案 K7、K14 两行已改）。

## 设计

### 文件和接口

```ts
// packages/protocol/src/secrets.ts（名字和引用的规则，只此一份；sdk 整包转出 protocol，插件照样从 sdk 拿）
export const secretNameSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/); // 0238 冻结；不含 /
export const secretRefSchema = z.string().refine(拆得开).brand<'SecretRef'>(); // 只核写法，不核是谁存的
export type SecretRef = z.output<typeof secretRefSchema>;
export function secretRefOf(pluginId: PluginId, name: string): SecretRef; // `secret:<插件 id>/<名字>`，不合规就抛
export function parseSecretRef(ref: string): SecretRefParts | undefined; // 去掉 secret: 按第一个 / 拆

// packages/host-core/src/secrets/secret-store.ts（0238 冻结的 SECRET_FILE_FORMAT、secretFileSchema 也在这里；secretFileSchema 只在这个文件里用，不导出）
class SecretStore {
  constructor(options: { home: string; logger: Pick<Logger, 'warn'> });
  start(): Promise<void>; // host 启动时：secrets/ 收成 700、查一遍里面文件的权限（原来 host.ts 直接调 secureSecretsDirectory）
  apiFor(pluginId: PluginId): SecretsApi; // 给插件服务拼后台部分的 ctx
  filesOf(pluginId: PluginId): readonly string[]; // 给 applyDiskEffects 的 trash-data（K8 的 PluginDataLocator）
}
```

- **只认调用方自己的 id**：`apiFor(id)` 闭包里记着插件 id，`put`、`delete`、`list` 只碰这个 id 的文件；`resolve` 先拆引用，前半不是这个 id 就回「不是你存的」，不去读别人的文件。插件不能自报身份：id 是插件服务装这个候选时给的（`PluginService.install`，跟 `ctx.self` 同一处）。
- **同一个插件的读写排队**：按插件 id 一条队，`put`、`delete` 读、改、原子写一个接一个做，`resolve`、`list` 也排在里面，两次 `put` 不会互相盖掉。队挂在 `SecretStore` 上，同一个插件换代以后拿到的新 `apiFor` 跟旧的同一条队。
- **目录**：`start()` 把 `secrets/`（照旧用 `secureSecretsDirectory`）和 `secrets/plugins/` 收成 700，插件的密钥文件收回 600，上次写到一半崩了留下的 `*.tmp`（明文）删掉——启动时没有写在跑；写之前 `secrets/`、`secrets/plugins/` 不在就按 700 建（`ensurePrivateDirectory`，不连数据目录一起建）。`filesOf` 同步列 `secrets/plugins/`，把这个插件的 `<id>.json.<uuid>.tmp` 也报出来（`PluginDataLocator` 是同步的）。
- **读不出**：文件不在当没有、不记警告；不是 JSON、格式号不对、字段不对，当这个插件没有密钥（`list` 回空、`resolve` 回 `NOT_FOUND`、`delete` 不动文件），记一条警告（不带内容）；下一次 `put` 整份盖掉。读盘本身出错（没权限、位置是个目录）原样抛，不盖掉。
- **按名字取用 Map**：`constructor` 这类名字合规，可普通对象上本来就有，读出来的条目放进 `Map` 再按名字取。

### 挂在 ctx 上的那几处（照 0250「跟 K14、K15 的接口点」）

| 接口点                     | 做法                                                                                                                                                                                                                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ① 后台部分的 `ctx.secrets` | `PluginService.install` 给每个有后台部分的候选建隔离上下文时，`isolate('self').isolate('secrets')`，挂 `self` 的下一行 `provide('secrets', secrets.apiFor(候选的 id))`。`SecretStore` 经 `PluginServiceParts.secrets` 交进来；`HostLoader` 收到的 `scope` 里已经挂好，不用另加构造参数 |
| ② 前端部分读 `ctx.secrets` | `PageLoader` 挂 `self` 那一处同样多隔离一层 `secrets`，挂一个读 `put`、`resolve` 这些就抛中文的值（Proxy；符号属性放行，cordis 取服务时要查它上面的标记；`then`、`toJSON` 放行，`await`、`JSON.stringify` 不抛）。不挂的话 cordis 也会抛，可只有英文的「cannot get property」          |
| ③ `paths`                  | K5 已整个拿掉 `ctx.app.paths`；这份删 protocol `config.ts` 的注释和 `SECRETS_DIRECTORY`，`host.ts` 改成 `secrets.start()`                                                                                                                                                              |
| ④ 卸载、移除的数据位置     | `createCoreServices` 的 `dataLocators` 加 `(id) => secrets.filesOf(id)`；`SecretStore` 在那里建、`start()`，再交给插件服务                                                                                                                                                             |

sdk 给 cordis 的 `Context` 补的成员表（`registries.ts`）加 `secrets: SecretsApi`，跟 `self`、`paths` 并列。

### 两个密钥夹具插件

- 甲 `tester.secret-keeper`、乙 `tester.secret-thief`：个人插件，只有后台部分，放 `tests/fixtures/plugins/secret-keeper`、`secret-thief`，登记进 testkit 的 `PLUGIN_SOURCES`（`secretKeeper`、`secretThief`），K7 用 0243 的 `packPluginFixture` 现打、不签名。
- 两个各提供一个服务，契约在各自的 `shared`：甲 `tester.secret-keeper/vault`（`store({ name, value })` 回 `{ ref }`、`reveal({ ref })` 回 `{ value }`、`names()`），乙 `tester.secret-thief/thief`（`steal({ ref })` 回 `{ value }`，被拒时 `ctx.secrets` 的错误原样交给调用方）。引用在契约里用 `secretRefSchema`，拆不开的经服务调用时就在入参校验被拒。
- 单测层（`packages/host-core/src/secrets/secret-fixtures.test.ts`）按仓库里的路径现 import 夹具后台部分的源码、跑 `apply`：`secrets` 是 `SecretStore.apiFor` 给的真东西，`services.provide` 只记下实现、测试直接调。夹具是插件、不是 host-core 的依赖，所以不写进 host-core 的依赖、按路径 import。

## 跟方案、设计的出入

| 出入                                                                                                                                                                         | 为什么                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 引用拼、拆的函数（`secretRefOf`、`parseSecretRef`）跟 `secretNameSchema` 一起放 protocol（主对话 2026-12-11 定）                                                             | 0238 只冻结了名字规则和「按第一个 / 拆」的说法；sdk（插件拿到引用）和 host（核引用）都要用，放 protocol 只此一份                                                                                                                                                                   |
| `SecretRef` 品牌类型从 sdk 的 `secrets.ts` 挪到 protocol，改成 `secretRefSchema` 的输出；sdk 整包转出 protocol，插件照样 `import { type SecretRef } from '@openatelier/sdk'` | 引用的写法归 protocol，品牌只该由它打：留在 sdk 的话 host 和夹具都得写 `as SecretRef`，lint（`no-unsafe-type-assertion`）不让；挪过去以后 `secretRefOf` 直接回 `SecretRef`、契约里用 `secretRefSchema` 校验入参，一处断言都没有。0238「已经落进代码的」表和「设计」第 7 条原处改了 |
| 验收 28 的〔服务〕那半挪到 K7；K14 只做单测层（主对话 2026-12-11 定）                                                                                                        | 甲、乙要经服务中介交结果，服务中介是 K6；K7 本来就排在 K6、K9 之后，夹具也是线 2 写的，K14 不用排到 K6 后                                                                                                                                                                          |
| 前端部分读 `ctx.secrets` 本身不抛，读它的 `put`、`resolve` 这些才抛                                                                                                          | cordis 取服务时会查值上的标记，挂的值得是个对象；插件真要用总得读 `put`、`resolve` 这些，到那一步就抛                                                                                                                                                                              |

## 以后

- **卸载时密钥一律进废纸篓（K9）**：主对话 2026-12-11 定，「保留数据」只管配置和状态，密钥文件不管勾没勾都进废纸篓；K11 页签上的文案跟着写。K14 的 `filesOf` 已经把密钥文件和临时文件交出去，K9 卸载时按这条调就行。起因（一审 c）：密钥只按插件 id 认人，卸载时留着密钥，再导入一个别人做的、id 相同的个人插件，它就能拿到原来那个插件的全部密钥。

## 已定的默认

| 默认                                                                                                                                                                  | 理由                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 读不出的密钥文件（不是 JSON、格式号不对、字段不对）当这个插件没有密钥，记一条警告；下一次写时盖掉，不像 `installed.json` 那样先给坏文件留底（主对话 2026-12-11 同意） | 留底就是多一份明文密钥放在别处；格式号对不上本来就照「不做兼容」处理                               |
| 文件不在不记警告                                                                                                                                                      | 没存过密钥的插件每次 `list` 都会碰到，记了全是噪音                                                 |
| 读盘本身出错（没权限、位置是个目录）原样抛，调用方收到 `INTERNAL`；不当没有、不盖掉                                                                                   | 照插件仓「读盘出错原样抛，只有内容坏才算读不出」：读不了的文件不一定是坏的，盖掉就把能用的密钥丢了 |
| 密钥文件不缩进（一行 JSON）                                                                                                                                           | 不是给人改的文件；省一份 `JSON_INDENT`                                                             |
| 删到一个也不剩时照样留一份 `secrets: {}` 的文件，不删文件                                                                                                             | 卸载勾了数据才把文件挪进废纸篓，平时只改内容，路子只有一条                                         |
| 值只要求是字符串，空字符串、多长都不拦                                                                                                                                | 0238 冻结的 `SecretsApi` 没有这一条；值是插件自己的事                                              |
| 报错不带传进来的名字、引用，包括 `NOT_FOUND` 和 protocol 的 `secretRefOf`（只说该怎么写）                                                                             | 插件把名字和值传反了，明文就会跟着错误回给调用方、进日志                                           |
| `secretFileSchema` 不导出（0238 第 7 条原处改）                                                                                                                       | 只有 `SecretStore` 读写密钥文件，导出了没人用，knip 不让过                                         |

## 验收记录

| 验收标准 | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1       | `packages/host-core/src/secrets/secret-store.test.ts`「文件 600、secrets/ 和 secrets/plugins/ 目录 700，没先 start 也按 700 建；按 0238 的格式存；不留临时文件」「start：secrets/、secrets/plugins/ 收回 700，插件的密钥文件收回 600；写到一半留下的临时文件删掉……」「读不出（不是 JSON / 格式号不对 / 字段不对）：当没有、记警告；下次存整份盖掉，不留底」「读盘本身出错（文件位置是个目录）：原样抛，不盖掉」；数据目录带中文和空格 |
| A2       | `secret-store.test.ts`「存、换回、列、删……」「覆盖……」「别的插件的引用：回 PERMISSION_DENIED，不去读那个文件（甲的文件改成 000 照样回这个）；只列自己的」「入参不合规回 INVALID_INPUT……constructor 这类名字也只是没有」（含报错里不带传进来的名字、引用）「同一个插件同时存几个：一个也不丢」；`packages/host-core/src/plugins/plugin-service.test.ts`「ctx.secrets 按候选的 id 给……」（经插件服务真起后台部分）                      |
| A3       | `packages/client-core/src/plugins/page-activator.test.ts`「前端部分的 ctx（需求 0248 A3）」：两个插件经 `PageLoader` 起，`self` 各是自己的，读 `self.dataDir`、`ctx.secrets.put(...)`、`ctx.secrets.list()` 都抛中文，`await ctx.secrets`、`JSON.stringify` 不抛，没有错误日志                                                                                                                                                        |
| A4       | `packages/protocol/src/secrets.test.ts`：名字合规、不合规的各 7、9 个；拼出来拆回去一样；拼不出（报错不带传进来的值）、拆不开的 9 种写法                                                                                                                                                                                                                                                                                              |
| A5       | `git grep -nE "paths\.secrets\|SECRETS_DIRECTORY\|app\.paths\|AppInfo\['paths'\]" -- ':!docs' ':!uninstalled-plugins'` 没有输出；`pnpm typecheck` 过；`apps/host/src/config-service.test.ts`（真实进程、进程内各起 host）照过                                                                                                                                                                                                         |
| A6       | `secret-store.test.ts`「trash-data 时密钥文件跟着进废纸篓，别的插件的不动；没有 trash-data 就不动」（真的 `applyDiskEffects`、`PluginStore`，废纸篓换成临时目录）；「filesOf 报这个插件的密钥文件……连同写到一半留下的临时文件；别的插件的不报……」                                                                                                                                                                                     |
| A7       | `packages/host-core/src/secrets/secret-fixtures.test.ts`「甲存拿到引用、换回明文；乙拿甲的引用去换，回『不是你存的』；各列各的；文件 600、目录 700」「乙拿自己 id 下没有的名字、拆不开的引用去换……」；`packages/host-core/src/plugins/package/demo-packages.test.ts` 两个密钥夹具不签名打得出、按签名算个人插件                                                                                                                       |
