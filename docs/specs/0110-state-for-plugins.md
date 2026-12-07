# 0110 插件状态 `ctx.state`

> **状态：** 进行中
> **分支：** `feat/state-for-plugins`

## 背景

插件要记住最近使用记录、上次的位置等本机状态。配置面向用户可编辑、可同步的设置，不适合承载这些频繁变化的数据。本需求提供统一状态声明、持久化与订阅，归属沿用框架已有的插件身份。

## 用户场景

1. 插件保存最近使用记录，重开窗口和重启 host 后仍能读到。
2. 两个窗口同时添加记录，双方都收到变化，并保留各自的更新。
3. host 尚未连接时先展示本地缓存；换一台 host 不会读到另一台的状态。
4. 状态文件损坏或声明版本改变时，插件使用默认值继续运行，日志说明读不懂的原因。

## 验收标准

- [ ] 1. `defineState({ name, version, schema })` 支持对象、数组和其他 JSON 值，声明时检查名字、正整数版本和 `schema.safeParse(undefined)` 默认值；错误声明立即失败。
- [ ] 2. `get` 同步返回按声明校验的值；未保存返回默认值；JSON 损坏、schema 不符、版本不一致返回默认值并记日志，读取不覆盖原文件。
- [ ] 3. host 在 `state/<插件 id>/<名字>.json` 原子保存完整状态和 revision；成功写入才更新内存与通知，写入失败保留旧值；重启可读回。
- [ ] 4. `update` 接收同步 updater，整份校验并替换；host 同一状态串行写入，revision 每次成功加一，错误值拒绝且不落盘。
- [ ] 5. 客户端带 `expectedRevision` 更新；冲突后取最新快照重算，最多尝试三次，持续冲突回 `CONFLICT`；两个窗口并发添加的内容都保留。
- [ ] 6. `watch` 返回取消函数，其他窗口和后台半的更新也通知；调用上下文销毁自动取消监听。
- [ ] 7. 客户端跟随本机 host，缓存按 hostId、插件 id、状态名隔离；连接前读缓存，无缓存用默认值；离线更新回 `UNAVAILABLE`。
- [ ] 8. 插件及模型调用按真实 fiber 归属认插件，复用 0109 的 `PluginRoster.identityOf` 和 host 插件服务 `ownerOf`；不允许自报 id，未识别调用回 `PERMISSION_DENIED`。
- [ ] 9. 插件该运行时加载 `shared.states` 登记，只有前端半也支持；停用撤销、保留文件，启用恢复；不该运行的不执行 shared；后台半重起不撤销状态。
- [ ] 10. 协议只允许访问已装、可运行插件声明过的状态；未声明回 `NOT_FOUND`；撤销时订阅 reset，恢复后可重新订阅。
- [ ] 11. `demo-backend` 后台计数用状态保存，通过真实 host 和无头浏览器验证重开保留、两个页面同步；不改该插件的前端半。
- [ ] 12. 插件文档说明 config、state、模型 persisted 的分界；服务登记进 `PLUGIN_SERVICES`，插件接口级别保持 1，分支快检全部通过。

## 设计

### 声明与接口

`sdk` 导出 `defineState`、`StateDefinition`、`StateStore`，在 `registries.ts` 扩展 cordis 的 `Context.state`。声明放在插件 `src/shared/index.ts` 的 `states` 数组。声明本身不带插件 id。默认值来自 schema 对 `undefined` 的解析，作者通过 `.default(...)` 提供；值须能原样表示成 JSON。

`ctx.state.get(definition)` 同步读，`await ctx.state.update(definition, current => next)` 整份替换，`ctx.state.watch(definition, listener)` 通知后由调用方再读。返回值独立于内部存储，直接修改读到的对象不能绕过 update。updater 在冲突时可能重复执行，必须无副作用。

### 协议与并发

`protocol` 增加核心服务 `state`：`get({ plugin, name })` 返回 `{ value, revision }`；`update({ plugin, name, value, expectedRevision })` 返回 `{ revision }`；`changes({ plugin, name })` 的开场和增量均为 `{ value, revision }`，序号由 host 编。读风险为 `read`，更新为 `safe`。协议和插件接口级别不升。

host 按状态串行比较 revision 和写盘。客户端冲突后重新 get 并重新运行 updater，合计最多三次尝试；耗尽后明确失败。客户端更新成功时同步本地快照，返回后 get 可见新值。不选择最后写入覆盖，因为多个窗口同时添加记录会丢更新。

### 持久化与归属

host 文件使用 `{ version, value, revision }`，先写同目录临时文件再改名。声明版本不等于文件版本时，记录日志并使用默认值，不自动迁移、不在读时改写文件。状态登记随插件该不该运行，不随后台 fiber 的重起；接入 0109 的 shared 加载和归属机制，不另建身份表。

客户端由 `WorkbenchRuntime.roster.identityOf(callerFiber)` 填协议的 plugin。后台调用由插件服务 `ownerOf` 认调用方。host 验证插件仍可运行且声明过该状态；未识别的本地调用没有可用的插件目录，拒绝调用。协议中的 plugin 由客户端框架填，受信任客户端与插件仍沿用现有信任模型。

`client-core` 定义平台接口 `StateCache`，浏览器实现在 `apps/web/src/storage/`，只由框架使用平台存储。缓存保留声明版本和 revision，按 hostId、插件 id、状态名分开；缓存不是写入队列，离线 update 明确失败。

## 已定的默认

- 设计负责人确认：默认值用 `schema.parse(undefined)`，不用空对象；声明版本不一致一律回默认值，不做迁移接口。
- 客户端跟本机 host；第一次尚不知道 host 身份时只用默认值，已知身份但未连上时可用对应缓存，不能猜一个 host 或串读缓存。
- 并发更新使用 revision 比较写，最多三次尝试；host 本地 updater 同一状态串行执行。
- 声明名为小写字母开头的小写字母、数字、短横线，不接受路径；文件权限 0600、目录 0700。
- 不实现状态的设置界面、自动生成表单、迁移、离线写、插件安装卸载；不修改 0109 配置分类及 0112 前端对接。
- 复用 0109 host 归属和 shared 加载提交后再接线，合并顺序排在 0109 后面。
- 本分支运行相关单测、单条无头端到端及 `pnpm check:quick`；合并、推送和其他门槛由集成方执行。

## 验收记录

| 验收标准 | 怎么验的           |
| -------- | ------------------ |
| 1～12    | 待实现后逐条填写。 |
