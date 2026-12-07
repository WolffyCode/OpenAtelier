# 0112 插件前后两半对接

> **状态：** 进行中
> **分支：** `feat/halves-link`

## 背景

host 已按清单加载插件，握手和插件话题也能报告后台状态；页面按清单加载前端半。连接层尚未保留每台 host 的插件表，前端调用插件服务时也没有核对两半的契约。需要让调用、订阅和卡片提示使用同一条判断规则，并用第三方计数卡验证多 host 隔离。

## 用户场景

1. 页面同时连接两台 host，各自显示插件安装和运行状态；其中一台停用插件，只影响连到它的计数卡。
2. 停用后卡片提示插件没在运行；启用后原订阅自动续上，可以继续加一。
3. host 没装插件时显示没装；两半契约级别不同时显示双方级别，不把不兼容的请求发到 host。
4. 老 host 没报告插件表时照常连接和调用，保留未知状态，不误判为没有安装。

## 验收标准

- [ ] A1：连接从 `welcome` 保存 `plugins`、`pluginApi`、`safeMode`；`ctx.hosts.get`、`byAddress`、`local`、`list` 读到同一份连接状态，变化由 `subscribe` 通知。
- [ ] A2：`plugins.installed` 开场替换整表，增量按 id 增加、替换和移除；重连采用新的握手数据，旧连接的迟到推送不覆盖新状态；多 host 相互独立。
- [ ] A3：未握手及老 host 未报告的字段为 `null`，空插件表为 `[]`；断线保留最后的信息，是否在线由连接状态判断。
- [ ] A4：`pluginLinkOf` 返回 `linked`、`not-installed`、`not-running`、`contract-mismatch`、`unknown`；所有非 running 状态都归没在运行，缺少契约级别不误报不匹配。
- [ ] A5：插件服务的方法在没装、没运行、契约不匹配时不发请求，抛 `UNAVAILABLE`，详情带 `reason`、`plugin` 及已有的双方契约级别；核心短名和老 host 照常调用。
- [ ] A6：插件话题受相同判断约束；不可用时等待、不回调 `onClosed`，恢复后自动订阅；已有订阅也响应插件状态变化，退订后不再恢复。
- [ ] A7：`demo-backend` 按测试构建清单作为第三方加载，提供 `alice.demo-backend/counter` 卡，参数包含 `hostId`，模型命令 `increment` 调后台并显示订阅计数；中英文提示走字典。
- [ ] A8：无头端到端连接两个独立临时 host，均装假对话插件和示例计数插件；停用 B 后 B 卡提示没在运行、调用被挡，A 仍可加一；重新启用 B 后订阅续上。
- [ ] A9：无头端到端将 host 的示例插件契约设为 2，前端卡显示版本不匹配和双方级别，调用不发；未安装变体显示没装。

## 设计

这份集中修改 `sdk`、`client-core` 的公开接口与使用它们的示例插件，不改协议帧：复用需求 0107 的协议。

### 连接是 host 插件信息的唯一归属

`sdk` 的 `HostConnectionInfo` 新增只读字段：

```ts
readonly plugins: readonly PluginInfo[] | null;
readonly pluginApi: PluginApiLevels | null;
readonly safeMode: boolean | null;
```

类型使用协议已有的 `PluginInfo`、`PluginApiLevels`。握手取初值；仅 `client-core` 的连接层订 `plugins.installed`，开场替换，增量合并。`pluginApi` 和 `safeMode` 是本次启动信息，只从握手更新，插件话题不包含这两项。设置的插件页签直接读 `ctx.hosts`，不另订话题、不另维护 host 插件表。

### 调用与订阅

`sdk` 导出纯函数 `pluginLinkOf(plugins, pluginId, pageContract)` 和结果类型。优先分清未知、未安装、未运行，再比较都有值的契约级别；组件和服务调用共用它。

服务名包含 `/` 时从前缀取目标插件 id，从页面加载器取得目标插件的清单契约。`InstalledPlugin` 新增 `readonly contract?: number | undefined`，由 `InstalledPluginsService.manifestFieldsOf` 直接取页面清单；`ctx.installedPlugins.list()` 是它的读取入口，不另存清单映射。方法在发帧前检查；订阅复用持久订阅登记和服务可用性流程，等待时保留登记，恢复后重新开场。错误详情是机器可读的数据，显示文字由插件字典决定。

页面没装目标插件或一边没有 `contract`，只跳过契约级别的相等比较；host 明确没装或没在运行仍然拦截。

### 示例与验证

示例前端放在 `tests/fixtures/plugins/demo-backend/src/client`，模型和视图分开，契约仍在 `src/shared`；组件在清单声明，测试构建清单加载它。测试构建按包名加载，所以 `apps/web` 声明对示例插件的工作区依赖，示例前端声明已有的 `ui`、React 和测试工具依赖，不引入新的第三方包。新增测试 host 入口组合假对话与示例后台；契约变体只改测试候选的清单，不改正式插件。

连接和规则用浏览器单测覆盖边界及实际发帧；示例模型用假服务测命令、订阅和提示。两个真实 host 进程配无头浏览器验证场景 9、9a，测试数据目录独立，结束等待自己启动的进程退出。

没有选择在设置插件内另维护 host 表，也不让每张卡自行阻止请求：连接信息和调用规则必须各只有一个出处。

## 不在这一份里

设置插件页签、前端半跟本机 host 启停归 0111；插件配置归 0109、持久状态归 0110、合规检查归 0108。计数状态仍使用已有后台实现，不在此增加持久化。安装、更新、构建包和版本目录加载留后续需求。

## 已定的默认

设计负责人确认（第 9.4 节第 3 条、第 3.9 节「插件接口级别什么时候加一」、第 8.7 节）：

- 判断顺序：表为 `null` → `unknown`；表里没有目标 → `not-installed`；不是 `running` → `not-running`；双方都有契约且不相等 → `contract-mismatch`；其余 → `linked`。页面没装目标或缺契约只跳过级别比较。
- 首次送 beta 时才冻结第 1 级；此前本阶段增加的字段、导出和服务仍属于第 1 级，`PLUGIN_API_LEVEL`、`PLUGIN_API_MIN_LEVEL` 和示例清单的 `engines.api` 保持 1。

- 先独立提交连接数据和单测，供 0111 从该提交开始；再做对接规则、示例前端和端到端。
- 未知字段值用 `null`，与明确报告的空表、关闭安全模式区分；断线保留最后报告，重连从新握手替换。
- `plugins.installed` 只在 host 报告插件表时订阅，老 host 不收到新话题请求；重新握手不沿用可能覆盖新表的旧游标。
- 验证只跑本需求相关单测、单条端到端和最终 `pnpm check:quick`；合并、推送和合并后的检查由协调方安排。

## 验收记录

| 验收标准 | 怎么验的         |
| -------- | ---------------- |
| A1～A9   | 待实现后逐条记录 |

连接早期提交验证：`host-plugins.test.ts` 的 4 条新增用例在实现前全部失败；实现后与 `host-connection.test.ts` 共 37 条通过，`pnpm typecheck` 通过。A1～A3 的证据为该 4 条连接数据用例。
