# 0248 插件机制骨架：密钥保管

> **状态：** 草稿（三件已定；代码等 K5 合进集成分支再写，主对话 2026-12-11 定）
> **分支：** `feat/skeleton-secrets`（从集成分支 `next/plugin-skeleton` 拉，合回它）

## 背景

插件要存密钥（模型的 API key、Git 的令牌……）。主人 2026-12-10 定第二版就有（划分记录第 2.1 节），存法定成**权限 600 的文件、不加密、不用钥匙串**（设计第 1.2 节第 35 条、第 5.7 节）：没有苹果开发者身份，每次更新钥匙串都会弹框要密码。这份是《插件机制实现方案》块 F 的 K14：`SecretStore`、后台部分的 `ctx.secrets`、删掉 sdk 现在的 `paths.secrets`，外加两个密钥夹具插件（甲存、乙偷）。

接口在需求 0238 冻结：sdk 的 `SecretsApi`、`SecretRef`、`SecretListing` 已经在 `packages/sdk/src/secrets.ts`；密钥文件的格式、名字和引用的规则在 0238「设计」第 7 条，由这份落代码。

## 用户场景

1. 引擎（第四版改造后）存模型密钥：配置页调引擎的服务，引擎 `ctx.secrets.put('anthropic', key)` 拿到引用 `secret:openatelier.engine/anthropic`，配置里只存引用；开对话时 `resolve` 换回明文放进 CLI 的环境变量（设计第 5.7 节「密钥归用它的那个服务」）。
2. 别的插件拿到这个引用（比如从配置里读到）去 `resolve`，回「不是你存的」。
3. 前端部分的代码试着碰 `ctx.secrets`：类型上就没有，运行时访问也抛错。
4. 卸载一个插件时勾了「同时把它的设置和数据移到废纸篓」，它的密钥文件跟着进废纸篓；不勾就留着，装回来还在。

## 验收标准（草稿）

- [ ] A1：`SecretStore`（`packages/host-core/src/secrets/secret-store.ts`）：每个插件一个文件 `$OPENATELIER_HOME/secrets/plugins/<插件 id>.json`，按 0238 冻结的 `secretFileSchema` 读写；文件 600、`secrets/plugins/` 目录 700；先写临时文件再改名（`writeFileAtomically`）；格式号对不上、不是 JSON 当没有（不做兼容）。
- [ ] A2：`ctx.secrets`（只有后台部分有）：`put(name, value)` 存或覆盖、回引用 `secret:<插件 id>/<名字>`；`resolve(ref)` 只有存它的插件换得回明文，别人的回「不是你存的」（`PERMISSION_DENIED`）；`delete(name)` 删掉，本来没有不算错；`list()` 只列自己的、不带明文。名字不合 `secretNameSchema`、引用拆不开回 `INVALID_INPUT`；引用合规但没有这个名字回 `NOT_FOUND`。
- [ ] A3：前端部分的 `ctx` 上没有 `secrets`：类型上没有（0238 已冻结），运行时访问抛「前端部分没有 ctx.secrets」。
- [ ] A4：名字和引用的规则落进 protocol（`secretNameSchema`、拼和拆引用的函数），sdk 和 host 共用这一份。
- [ ] A5：删 sdk 的 `paths.secrets`（`AppInfo.paths.secrets` 和「以后按废弃流程撤掉」那句注释），protocol `config.ts` 里提到 `ctx.app.paths.secrets` 的注释一并改（0238「旧东西由谁删」那一行，设计第 5.7 节）；grep 不到旧名字。
- [ ] A6：卸载时的数据：`SecretStore` 给 K8 的盘上副作用执行（`applyDiskEffects`）加一个「这个插件的密钥文件在哪」的位置（`PluginDataLocator`），`trash-data` 时跟配置、状态一起进废纸篓；不勾就不动。
- [ ] A7：两个密钥夹具插件（个人插件，只有后台部分，`tests/fixtures/plugins/` 下）：甲 `put` 拿到引用、`resolve` 拿回明文；乙拿甲的引用 `resolve`，回「不是你存的」。设计验收 28 的**单测层**：用 `SecretStore.apiFor` 拼的后台 ctx 跑甲、乙，核结果、`list` 只列自己的、文件 600 和目录 700、前端部分的 `ctx` 上没有 `secrets`。〔服务〕那半（甲、乙经服务中介交结果）挪到 K7（主对话 2026-12-11 定，实现方案 K7、K14 两行已改）。

## 设计（草稿）

### 文件和接口

```ts
// packages/protocol（名字和引用的规则，只此一份）
export const secretNameSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/); // 0238 冻结；不含 /
export function secretRefOf(pluginId: PluginId, name: string): string; // `secret:<插件 id>/<名字>`
export function parseSecretRef(ref: string): { pluginId: PluginId; name: string } | undefined; // 去掉 secret: 按第一个 / 拆

// packages/host-core/src/secrets/secret-store.ts（0238 冻结的 SECRET_FILE_FORMAT、secretFileSchema 也在这里）
class SecretStore {
  constructor(options: { home: string; logger: Pick<Logger, 'warn'> });
  apiFor(pluginId: PluginId): SecretsApi; // 给 K5 拼后台部分 ctx 用
  filesOf(pluginId: PluginId): readonly string[]; // 给 applyDiskEffects 的 trash-data 用（K8 的 PluginDataLocator）
}
```

- **只认调用方自己的 id**：`apiFor(id)` 闭包里记着插件 id，`put`、`delete`、`list` 只碰这个 id 的文件；`resolve` 先拆引用，前半不是这个 id 就回「不是你存的」，不去读别人的文件。插件不能自报身份（id 由 K5 拼 ctx 时给）。
- **同一个插件的写排队**：同一个文件上的 `put`、`delete` 一个接一个做（读、改、原子写），两次 `put` 不会互相盖掉。
- **目录**：`secrets/` 照旧由 `secureSecretsDirectory` 收成 700；`secrets/plugins/` 第一次写时按 700 建（`ensurePrivateDirectory`），不连数据目录一起建。
- **读不出**：文件不在、不是 JSON、格式号不对、字段不对，都当这个插件没有密钥（`list` 回空、`resolve` 回 `NOT_FOUND`），记一条警告；下一次 `put` 写一份新的（坏文件被盖掉、不留底，见「已定的默认」）。

### 跟 K5 的接口点（K14 等 K5 合进集成分支再写的原因）

| 接口点                | K5 给什么                                                                                                            | K14 做什么                                                                                                                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 后台部分的 ctx 在哪拼 | K5 的触发 / 装载（`HostActivator`、`HostLoader`）每次起一个插件的后台部分时拼 `HostPluginContext`，带着这个插件的 id | 在那一处加 `secrets: secretStore.apiFor(id)`；`SecretStore` 由 host 启动时建一个、交给拼 ctx 的那一处                     |
| 前端部分的 ctx        | K5 的 `PageLoader` 拼 `PagePluginContext`                                                                            | 访问 `secrets` 抛「前端部分没有 ctx.secrets」（一个抛错的 getter，或者 K5 的 ctx 本来就对不认识的成员抛错——看 K5 怎么拼） |
| `ctx.app`             | K5 落 `app.pluginApi`，把旧的 `AppInfo` 换成 0238 的 `app` 形状（没有 `paths`）                                      | 删 `paths.secrets`；要是 K5 换 `AppInfo` 时已经整个去掉了 `paths`，K14 只删剩下的（注释、`host.ts:199` 拼的那一项）       |
| 卸载、移除时的数据    | K9 的卸载、K8 的启动时移除都经 `applyDiskEffects`，数据位置由调用方传 `PluginDataLocator` 列表                       | 在 host 组装处（K3 接线的那一处）把 `secretStore.filesOf` 加进列表                                                        |

### 两个密钥夹具插件

- 甲 `tester.secret-keeper`、乙 `tester.secret-thief`：个人插件，只有后台部分，放 `tests/fixtures/plugins/secret-keeper`、`secret-thief`，测试时用 0243 的 `packPluginFixture` 现打、不签名。
- 验收要从外面看到它们做了什么。草稿推荐：两个夹具各提供一个服务（甲 `tester.secret-keeper/vault`：`store(value)` 回引用、`reveal(ref)` 回明文、`names()`；乙 `tester.secret-thief/thief`：`steal(ref)` 回明文或者原样回被拒的错误），〔服务〕层的测试经门面调它们。这要用 K6 的服务中介，所以这半在 K7 验；K14 里甲、乙的 `apply` 直接用 `SecretStore.apiFor` 拼的 ctx 跑（见「出入」）。

## 跟方案、设计的出入（主对话 2026-12-11 定）

| 出入                                                                                     | 为什么                                                                                                           |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 引用拼、拆的函数（`secretRefOf`、`parseSecretRef`）跟 `secretNameSchema` 一起放 protocol | 0238 只冻结了名字规则和「按第一个 / 拆」的说法；sdk（插件拿到引用）和 host（核引用）都要用，放 protocol 只此一份 |
| 验收 28 的〔服务〕那半挪到 K7；K14 只做单测层                                            | 甲、乙要经服务中介交结果，服务中介是 K6；K7 本来就排在 K6、K9 之后，夹具也是线 2 写的，K14 不用排到 K6 后        |

## 待定（开写时看 K5 合进来的样子）

- **前端部分访问 `ctx.secrets` 怎么抛**：看 K5 拼 ctx 的写法（严格对象 / 普通对象）。
- **`AppInfo.paths` 谁删**：0238 说 `paths.secrets` 归 K14，可 K5 换 `ctx.app` 形状时可能整个换掉，到时以 K5 合进来的样子为准。
- 跟 K5 的四个接口点主对话已转给线 1（2026-12-11）。

## 已定的默认

| 默认                                                                                                                                                                        | 理由                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 读不出的密钥文件（不在、不是 JSON、格式号不对、字段不对）当这个插件没有密钥，记一条警告；下一次写时盖掉，不像 `installed.json` 那样先给坏文件留底（主对话 2026-12-11 同意） | 留底就是多一份明文密钥放在别处；格式号对不上本来就照「不做兼容」处理 |

## 验收记录

| 验收标准 | 怎么验的 |
| -------- | -------- |
