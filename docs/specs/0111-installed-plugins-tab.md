# 0111 设置「插件」页签：已安装

> **状态：** 进行中
> **分支：** `feat/installed-plugins-tab`

## 背景

插件机制第 ② 步的前两份已经做完：页面按清单装前端半（0106，`ctx.installedPlugins`），host 按清单装后台半并报告每个插件的状态（0107，`welcome.plugins` 和 `plugins.installed` 话题）；0112 让连接统一维护每台 host 的插件表（`ctx.hosts` 的 `HostConnectionInfo.plugins`、`pluginApi`、`safeMode`）。现在差在：

- 用户没有地方看装了哪些插件、各是什么版本和状态、为什么起不来，也没有地方停用一个插件：`config/plugins.json` 只能手改，`ctx.installedPlugins.setEnabled` 只是页面这侧给测试钩子用的一条路，跟 host 的启用状态是两回事。
- `ctx.installedPlugins` 只知道页面这一半：host 上被停用的插件，页面照样起它的前端半；只有后台半的插件（内部引擎）页面一无所知。
- 「通用」页签里只有一行完整版本号，没有通道、插件接口级别、构建信息。

这份把「已安装」做成设置里的「插件」页签，让 `ctx.installedPlugins` 跟着本机 host 走，并补上「关于」。

## 用户场景

1. 主人打开设置，在「系统」组里点「插件」：左边是已安装的插件列表，每行有名字、版本号（三段）、通道小标、角色（系统、自带、第三方）、状态，右边一个开关（系统插件没有开关）。点一个插件，右边开出它的详情。
2. 某个第三方插件的后台半起不来：列表里它的状态是「失败」，详情顶上一条红色提示写原因（比如「后台半起不来：…」，连着失败 3 次就写明本次运行不再自动重试），点「重新加载」再试一次。
3. 主人关掉「目录树」的开关：写进本机 host 的 `config/plugins.json`；页面上目录树的前端半马上停下，画布上它的卡变成「需要插件「目录树」（已停用）」，设置里它的页签没了；打开开关，一切恢复。手改 `config/plugins.json` 同样生效。重新打开应用时，停用的插件从一开始就不起，不会先画出来再变成占位。
4. 某个插件要的插件接口级别比本机高：列表里写「不兼容」，详情顶上写「要第 N 级，本机第 M 级」；更新软件以后自动用上。
5. 主人打开「通用」，「关于」里看到软件版本和通道小标、插件接口级别、（开发构建上）构建的提交号。
6. 用安全模式起的 host：列表顶上一条提示「安全模式：第三方插件没有启动」，第三方插件的状态是「安全模式」，开关点不了。

## 验收标准

### `ctx.installedPlugins` 跟着本机 host

- [ ] A1：`list()` 对本机 host 的插件表（`ctx.hosts.local()` 的 `plugins`）逐个合并：页面装着的插件和只有 host 报的插件（只有后台半的内部引擎）各一项；每一项带 `host`（本机 host 对它的原样报告，没报告是 `null`）和 `clientState`（页面前端半自己的状态，页面没有它的前端半是 `null`）；本机 host 的插件表变了，`subscribe` 通知；不另订 `plugins.installed`。没有本机 host、老 host 没报插件表时，列表就是页面装的那些、`host` 都是 `null`。
- [ ] A2：合起来的 `state`：本机 host 报 `disabled`、`safe-mode` 的以 host 的为准，压过别的；否则取页面和 host 两边里更差的一个（`failed` > `incompatible` > `waiting` > `running`）；host 报了不认识的状态，原样保留在 `state` 里。`state`、`role` 是 `string`，`sdk` 有 `isPluginState`、`isPluginRole` 判断认不认识。
- [ ] A3：页面的前端半跟着本机 host：host 对某个插件报 `disabled` 或 `safe-mode`，页面停它的前端半（登记撤掉、开着的卡变占位）；改报 `running` 就重新起；host 报 `failed`、`waiting`、`incompatible` 时前端半不动，页面照自己的判断起；host 没报的插件（老 host、页面独有的示例插件）用页面自己的默认；`system` 角色的插件不会被停。
- [ ] A4：页面装插件之前先读 `ctx.config` 里 `plugins` 分类（连上 host 之前是上次留在本地的值），写了 `enabled: false` 的非 `system` 插件一开始就不起；连上 host 以后以 host 报的为准。
- [ ] A5：`ctx.installedPlugins` 有 `setEnabled(pluginId, isEnabled)` 和 `reload(pluginId)`，都经本机 host 的 `plugins` 服务；`setEnabled` 没有本机 host 时抛错，host 回的 `NOT_FOUND`、`CONFLICT` 原样抛出，也不自己改页面的状态，等 host 推；`reload`：host 报了这个插件就让 host 重起后台半，页面有它的前端半就重起前端半，两边都没有时抛错。
- [ ] A6：`InstalledPluginsService` 里只改页面、不经 host 的停用路删掉，测试钩子的 `plugins` 只剩 `list()`；原来靠它停用插件的单测、端到端改成让（假）host 报停用，走跟正式一样的路。

### 界面零件

- [ ] B1：`@openatelier/ui` 有版本小标 `VersionTag`：三段号加通道小标：`alpha` 橙、`beta` 蓝、`release` 灰，同一通道里的序号写在小标里（`alpha.3`）；比软件的通道更前的小标描边突出（beta 软件上的 alpha 插件），更稳的不突出；颜色只用外观令牌。
- [ ] B2：设置里的开关能灰掉（不可点），读屏读得出。

### 「插件」页签

- [ ] C1：「系统」组里有「插件」页签（由 `openatelier.settings` 登记），起始一张「已安装」列表卡，卡顶写「N 个 · 软件 <版本>」；每行：图标、名字、三段版本号和通道小标、角色、状态，右边开关；`system` 的没有开关。
- [ ] C2：点开关经 `setEnabled` 启用、停用；开关和状态只跟着 host 推回来的状态变；没有本机 host 或 host 不在线时开关灰着；`setEnabled` 抛错时在列表卡顶上写没成功的原因。
- [ ] C3：本机 host 是安全模式时，列表卡顶上有一条提示「安全模式：第三方插件没有启动」（英文 "Safe mode: third-party plugins are not running"）。
- [ ] C4：点一行往右开详情卡：名字、id、状态；版本（三段加通道小标，比软件通道更前的写「比软件（beta）的通道更前」）；插件接口（「要第 N 级，本机第 M 级」；页面没有它的清单的插件不画）；会加的东西（卡片类型、组件、弹层、快捷键等各几个）；用到的服务（`PLUGIN_SERVICES` 里的大白话）；来源（`system`、`builtin` 写「出厂」，第三方写「本地」）；页面和 host 两边状态不一样时多一行「前端：<状态> · host：<状态>」；没有数据的不画行。
- [ ] C5：详情顶上的提示：`failed` 写原因（`apply-failed`、`load-failed`、`invalid-manifest` 等诊断的内容，host 报的连续失败次数）；`incompatible` 写「要第 N 级，本机第 M 级」（取 `api-too-new` 诊断的 `required`、`available`）；`disabled` 写「已停用……」；`waiting` 写在等哪个服务；不认识的诊断码和状态原样显示。
- [ ] C6：详情底下的按钮：停用或启用（`system` 的没有）、重新加载（停用着的灰着）；点了经 `setEnabled`、`reload`，没成功时写原因。
- [ ] C7：列表和详情里所有文字走字典，中英两份；状态、角色、诊断不认识的显示「未知（<值>）」。

### 「通用」的「关于」

- [ ] D1：「关于」画软件版本（三段加通道小标）、插件接口级别（「第 N 级，还认第 M 级起的插件」，M 取本机 host 报的 `pluginApi.min`，host 没报只写第 N 级）、构建（版本号里有 `+` 后面的提交号才画）、许可证。

### 端到端（场景对应设计第 11.2 节）

- [ ] E1（场景 2）：后台半 `apply` 抛错的第三方插件，列表里是「失败」，详情顶上写原因；别的插件照常。
- [ ] E2（场景 4）：要的插件接口级别比本机高的插件，列表里是「不兼容」，详情顶上写「要第 N 级，本机第 M 级」。
- [ ] E3（场景 5）：关掉示例卡片插件的开关：它的卡变「需要插件「示例卡片」（已停用）」；打开开关卡恢复；`system` 的没有开关；手改 `config/plugins.json` 同样生效；设置页签随停用、启用出现和消失。
- [ ] E4（场景 7）：「关于」显示 `0.0.0` 和 `alpha` 小标和提交号；列表里每个插件的版本和通道小标。
- [ ] E5：安全模式的 host：列表顶上有提示，第三方插件状态是「安全模式」。

## 设计

动到 `sdk`、`client-core`、`ui` 的公开接口，按[协议变更](../development.md#协议变更)的做法写在这里；不改协议帧，不改 `host-core`。

### 数据：本机 host 是插件表的唯一来源

host 的插件表只在 0112 的连接层维护一份（`HostConnectionInfo.plugins`）。`InstalledPluginsService` 不订 `plugins.installed`，只读 `ctx.hosts.local()`，并订 `ctx.hosts.subscribe` 在变了时重算。

**`sdk` 的 `InstalledPlugin`**（0106 定，0112 已加 `contract`）再加：

```ts
readonly state: string;          // 原来是 PluginState；host 可能报更新的值
readonly role: string;           // 原来是 PluginRole
readonly diagnostics: readonly PluginDiagnosticInfo[];  // 原来是 PluginDiagnostic[]；码也是开放的字符串
readonly icon?: string | undefined;          // 页面清单的 icon；页面没有它的清单时不写
readonly requiredApi?: number | undefined;   // 页面清单的 engines.api；页面没有它的清单时不写
readonly clientState: string | null;         // 页面前端半自己的状态；页面没有它的前端半时 null
readonly host: PluginInfo | null;            // 本机 host 对它的原样报告，没报告 null
```

页面和 host 都有的插件，`name`、`version`、`role`、`declared`、`registered`、`inject`、`contract` 取页面的（页面真正跑的、登记表按它分组的），后台这一半的事实（`hasHost`、`failures`、后台契约、host 的状态）只在 `host` 里，不复制一份；只有 host 报的插件，这些从 `host` 里取（`declared` 由 `components` 换成清单的写法，`registered`、`inject` 是空）。诊断是两边合起来、按「码加参数」去重。`state` 的合并规则见 A2，纯函数 `mergedStateOf` 单测。

`sdk` 加 `isPluginState`、`isPluginRole`、`isPluginDiagnosticCode`（跟 `isPluginServiceName` 并排），`PluginRole` 由常量表 `PLUGIN_ROLES` 推出。`InstalledPlugins` 接口加 `setEnabled`、`reload`。host 起后台半连着失败的上限 `PLUGIN_MAX_FAILURES`（3）原来是 `host-core` 里的私有常量，现在放进 `sdk`：host 靠它停、详情卡靠它写「本次运行不再自动重试」，是同一个数，`host-core` 改成从 `sdk` 取。

### 前端半跟着 host

加载器给每个插件算一个「现在该不该起」：本机 host 报了这个插件，看 host 的状态是不是 `disabled`、`safe-mode`；没报，用页面的默认（装插件前读到的 `plugins` 配置，其次是来源表里写的 `isDisabled`）。`system` 角色一律该起。host 的报告变了，加载器按这个结果把前端半停下、或者重新起，起停只经这一条路。

页面启动时握手还没到：先读本地缓存的 `plugins` 配置，停用的直接不起，不等握手、不卡启动。第一次打开（还没有缓存）、安全模式（配置里看不出来）才会「先起后停」。

`setEnabled`、`reload` 经 `ctx.hosts.proxy(pluginsContract)` 调本机 host。不等 host 推回新状态就返回：host 卡住时界面不能一直转。

### 通道小标和「比软件更前」

`ui` 的 `VersionTag`：入参是插件的完整版本号和软件的通道，写三段号加通道小标；由 `parseVersion` 取通道和序号，`isChannelAheadOf` 判断更前（通道的先后只在 `sdk` 的 `RELEASE_CHANNELS` 里写一处）。host 报来的版本号不一定合规，先用不抛错的 `isFullVersion` 判断，不是完整版本号的原样写出、空串不画。颜色只用现有令牌：alpha 用 `warning`，beta 用 `link` 和 `info-soft`，release 用 `fg-muted` 和 `wash-2`。设置的 `Switch` 加 `isDisabled`，用原生的 `disabled`，读屏读得出。

### 「插件」页签的结构

`openatelier.settings` 新增模型 `plugins-list`（列表卡）、`plugin-detail`（详情卡）：

- 列表卡的模型读 `ctx.installedPlugins`、`ctx.app`、本机 host 的 `safeMode`，状态里放排好的一行行数据（纯函数 `pluginRowOf`）；命令 `setEnabled`、`open`（往右开详情，跟「快捷键」同一个场景写法）。
- 详情卡的模型按插件 id 取同一份数据，状态里是排好的行（纯函数 `pluginDetailOf`）和提示；命令 `setEnabled`、`reload`。
- 「会加的东西」从 `registered`（运行时）取，没起的从 `declared` 取；「用到的服务」从 `inject` 取，有后台半的再加 `remote`；这两样都是页面这边看得到的，不是 host 报的。

页签靠 `inject` 加上 `installedPlugins`、`hosts`；「关于」的模型读本机 host 的 `pluginApi`。

### 没选的做法

- 不在设置插件里另订 `plugins.installed`、另存一份 host 的插件表：连接信息只有一个出处（0112）。
- 不在页面这边保留一条「只改页面」的停用路给测试用：测试经（假）host 报停用，跟正式一样。
- 不让 `setEnabled` 等 host 推回新状态再返回：host 卡住时调用方会一直等。

### 怎么验证

`mergedStateOf`、行和详情的排法是纯函数，单测；加载器跟 host 的联动用 `createTestHosts` 的假 host 驱动（握手带插件表、推增量），不 mock 加载器本身；页签视图用浏览器单测；端到端起真实的测试 host（出厂清单读出的真实插件，加示例第三方插件和故意写坏的变体，不带内部引擎），经页面的设置界面点开关、读配置文件。

## 不在这一份里

- 日志位置：设计的失败提示写「原因和日志位置」，页面不知道 host 的日志文件在哪（没有这条数据），只写原因和失败次数。
- 内部引擎版本：设计要求「关于」画这一行，但 `welcome`、`PluginInfo` 里没有这个字段，引擎插件也没报；等协议加了字段再做（要改协议和引擎插件，不在 0111）。
- 出厂版本、上一个版本、更新通道、存的东西、种类、列表上的过滤小条、构建日期：第 ② 步没有数据来源，设计也定了不画。
- 安装、更新、回滚、卸载、插件商店；多 host 的切换（列表只管本机 host）；外壳级的全局安全模式提示条（需要新开登记位置）。
- 协议里加 `engines.api`、`build.api`：留给构建那一份；现在接口级别那一行只用页面清单里的 `engines.api`，只有后台半的插件不画。

## 已定的默认

设计负责人（2026-12-08 答复，已写回设计 3.0、3.8、8.11、10.2）：

| 默认                                                                                                                                                             | 理由                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 页面按 host 报的状态起停前端半归 0111：只有 `disabled`、`safe-mode` 停前端半，`failed`、`waiting`、`incompatible` 不动；host 没报的用页面默认；`system` 不会被停 | 后台半的毛病不该拖垮前端半，0112 的「没在运行」提示要前端半活着 |
| 启动时先看本地缓存的 `plugins` 配置，没缓存、安全模式才「先起后停」，不等握手                                                                                    | 停用的插件代码不该先跑一遍，卡也不该先画出内容再变占位          |
| 安全模式的提示只放在已安装列表卡顶上                                                                                                                             | 外壳级的全局条要新开登记位置                                    |
| 「关于」三行：版本和通道、插件接口级别、构建；构建只在版本号带 `+提交号` 时画，不画日期                                                                          | 页面只有提交号                                                  |
| 详情卡不画出厂版本（第 ② 步等于当前版本）；来源：`system`、`builtin` 写「出厂」，第三方写「本地」                                                                | 没有安装来源记录                                                |
| 接口级别写「要第 N 级，本机第 M 级」，N 取页面清单的 `engines.api`，M 取 `ctx.app.api`；不兼容的提示取 `api-too-new` 诊断的 `required`、`available`              | 照 sdk 现有的诊断定义，不另起名字                               |
| `state`、`role` 放宽成 `string`；认识的查字典，不认识的显示「未知（<值>）」；两边状态不一样时详情多画一行「前端：…· host：…」                                    | 协议里这些是开放字符串；排查时看得出是哪一半的问题              |

实现里定的：

| 默认                                                                                                                                                         | 理由                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 页面和 host 都有的插件，名字、版本、角色取页面的，host 的原样放在 `host`                                                                                     | 一份事实只有一个出处；页面真正跑的是页面这份                                                                   |
| `setEnabled` 在没有本机 host 时抛错，host 不在线由调用代理回 `UNAVAILABLE`                                                                                   | 调用方的界面据此把开关灰掉、写原因                                                                             |
| 插件的图标取页面清单的 `icon`（`InstalledPlugin.icon`），没写或图标表里没有、以及只有后台半的，用拼图                                                        | 清单里本来就有这个字段，不用再造一份                                                                           |
| 列表只有开关能开关：系统插件写「锁定」；安全模式下第三方的开关灰着，但仍显示开着                                                                             | 安全模式下配置里仍是启用，只是这次运行没起                                                                     |
| 详情卡里「会加的东西」每种取「实际登记的」和「清单声明的」里多的那个数；「用到的服务」是 `inject` 的，有后台半的再加「在 host 上跑代码」                     | 起着的按实际登记算，停着的也看得到声明的组件；`inject` 是页面这边看得到的，host 后台半 inject 了什么 host 不报 |
| 「通用」的模型 `createGeneralModel` 收 `{ version, api }`（`ctx.app` 的两项），本机 host 报的最老一级由模型自己从 `ctx.hosts` 读，没有到 host 的连接时当没报 | 模型测试不用凑整个 `ctx.app`                                                                                   |
| 测试里「卸掉一个插件」就是让假本机 host 报它停用，页面把前端半停掉（`createTestLocalHost`、`createTestInstalledPlugins`）                                    | 跟正式一样走 host 的状态，不留只给测试的路                                                                     |
| 来源表里的 `isDisabled` 保留，意思是「host 还没报告这个插件时页面自己的默认」                                                                                | 测试构建里的示例设置插件要一开始停着，别的端到端才不会多出示例页签                                             |

## 验收记录

| 验收标准 | 怎么验的         |
| -------- | ---------------- |
| A1～E5   | 待实现后逐条记录 |
