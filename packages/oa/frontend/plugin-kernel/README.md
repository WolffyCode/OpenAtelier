# OpenAtelier 界面扩展

窗口载入已授权的插件目录，按完整安装包摘要从本机后端服务取得前端模块。只有明确授予 `oa:frontend.run` 的模块才会执行。模块与应用共享页面和浏览器权限，只能批准受信任的代码。接口的撤销机制用于清理合作式扩展，无法隔离有意破坏页面的代码。

## 插件入口

在单文件 `frontend.mjs` 导出同步函数 `activate(context)`。只注册清单列出的贡献，每个标识只注册一次。函数可以返回清理函数。窗口将调用 `context.onDispose` 登记的清理函数并终止 `context.signal`。视图收到自己的 `signal`，卸载视图与停用插件均会终止它。需要的外部库应在发布插件前打进同一个文件。

`context.action(id, handler, available?)` 实现动作。可用性函数是同步且无副作用的谓词。发起方通过贡献项的 `action` 指定需要的能力。多个实现按用户明确指定的可用项、已安装插件优先级与贡献优先级之和、插件标识与贡献标识的顺序选择，官方实现默认兜底。同一个动作按声明方的 `mode` 选择首个、并行收集或顺序调用。执行失败时不会自动换另一个实现重复操作。

`context.view(id, mount, available?)` 提供内容。挂载函数接收 `root`、`signal`、`ui`、`api`、`open`、`notify` 与可用的 `model`，返回清理函数或带有 `dispose` 的对象。只在传入的根节点内绘制。以 `oa:chat.view` 为扩展点的界面使用原对话的 `getSnapshot()`、`subscribe(fn)`、`setProvider(id)`、`setDraft(text)`、`send()`、`stop()`、`respond(id, decision)` 和 `refresh()`。调用前读取当前快照的 `canSend` 和 `canStop`。传输连接和基础模型始终由所有者管理。

`context.model(id, factory)` 注册自己的模型池。为自定义页签使用该页签标识加 `.model` 声明模型扩展点。模型池实现 `reconcile(tabs)`、`model(tab)` 和 `dispose()`，以 `getSnapshot` 和 `subscribe` 提供只读状态。通过 `context.api.invoke(id,input)` 和 `context.api.subscribe(id,input)` 调已授权的业务能力。订阅是异步迭代器，并提供 `release()`。停止监听时主动释放。

## 贡献

- `oa:canvas.tiles` 的 `tab` 项可在宫格中打开自己的页签，标识须以插件自己的命名空间开头。直接用同一个标识注册视图，或声明同名的视图扩展点。未启用时保留页签记录。
- `oa:canvas.menu`、`oa:card.menu`、`oa:tab.menu` 使用 `menu` 项。`oa:app.bars` 使用 `bar` 或 `button` 项。`oa:app.dialog` 使用 `panel` 项，由插件自己的操作引用。
- `oa:app.settings` 使用 `settings` 页面。`oa:app.search` 使用 `search` 项。`oa:app.commands` 使用 `command` 项。`oa:app.shortcuts` 的 `shortcut` 应给出形如 `Primary+Shift+KeyY` 的物理按键。冲突时保留已有快捷键。
- `oa:app.notifications` 的 `notification` 可以接收已授权的订阅。只发布准备展示给用户的内容。不要发送凭据。
- `oa:tab.links` 的 `link` 项由来源声明，`context.link(id,options)` 提供目标判断和默认行为。视图调用 `openLinked(point,kind)` 打开自己的目标。
- 无需运行代码时，可使用 `text`、`action`、`api` 和 `payload` 提供文字、动作和调用结果。使用已授权的 API，不运行从结果取得的脚本。
