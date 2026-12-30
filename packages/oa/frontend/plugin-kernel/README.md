# OpenAtelier 界面扩展

窗口载入已授权的插件目录，按完整安装包摘要从本机后端服务取得前端模块。只有明确授予 `oa:frontend.run` 的模块才会执行。模块与应用共享页面和浏览器权限，只能批准受信任的代码。接口的撤销机制用于清理合作式扩展，无法隔离有意破坏页面的代码。

## 插件入口

在单文件 `frontend.mjs` 导出同步函数 `activate(context)`。只注册清单列出的贡献，每个标识只注册一次。函数可以返回清理函数。窗口将调用 `context.onDispose` 登记的清理函数并终止 `context.signal`。视图收到自己的 `signal`，卸载视图与停用插件均会终止它。需要的外部库应在发布插件前打进同一个文件。

`context.action(id, handler, available?)` 实现动作。可用性函数是同步且无副作用的谓词。发起方通过贡献项的 `action` 指定需要的能力。多个实现按用户明确指定的可用项、已安装插件优先级与贡献优先级之和、插件标识与贡献标识的顺序选择，官方实现默认兜底。同一个动作按声明方的 `mode` 选择首个、并行收集或顺序调用。执行失败时不会自动换另一个实现重复操作。

## 在空页签中打开示例

在应用使用的数据目录下建 `plugins/notes/`，放入下面两个普通文件。目录和文件都应归当前用户所有，不允许其他用户写入。示例只需要前端执行权限和空页签入口，不提供后台接口。

### manifest.json

```json
{
  "id": "oa:user.notes",
  "name": "便签示例",
  "version": "1.0.0",
  "permissions": ["oa:frontend.run", "oa:canvas.tiles"],
  "frontend": "frontend.mjs",
  "apis": [],
  "contributes": [
    { "kind": "tab", "id": "oa:user.notes.page", "point": "oa:canvas.tiles", "label": "便签示例" }
  ]
}
```

### frontend.mjs

```js
export function activate(context) {
  const kind = 'oa:user.notes.page'
  context.view(kind, ({ root, ui, tab, open, closeSelf }) => {
    const beside = ui.element('button', 'oa-retry', '打开参考页')
    beside.onclick = () => open({ kind, beside: tab.id, id: 'oa:user.notes.reference' })
    const close = ui.element('button', 'oa-retry', '关闭本页')
    close.onclick = closeSelf
    const panel = ui.element('div', 'oa-plugin-body', ui.element('p', '', tab.id), beside, close)
    root.append(panel)
    return () => panel.remove()
  })
}
```

按[插件作者指南](../../contracts/plugin/README.md)启动应用并使用同一数据目录。运行 `oa plugins list --json`，确认 `oa:user.notes` 的来源、内容和权限，把它的 `digest` 填入下方命令：

```sh
oa plugins install --id oa:user.notes --digest '填写核对过的摘要' --grants '["oa:frontend.run","oa:canvas.tiles"]'
oa plugins enable --id oa:user.notes
```

在空页签中点「便签示例」，再点「打开参考页」。右边会出现编号为 `oa:user.notes.reference` 的页签。再点一次不会增加页签。点「关闭本页」只关闭当前页签。试完可以运行 `oa plugins uninstall --id oa:user.notes` 卸载。

## 页签和界面

`context.view(id, mount, available?)` 注册界面。挂载函数接收 `root`、`signal`、`ui`、`api`、`tab`、`open`、`closeSelf`、`notify` 和可用的 `model`。只在 `root` 内绘制，返回清理函数或带 `dispose()` 的对象。

动作和界面都能调用 `open({ kind, state?, beside?, id? })`，返回页签编号：

- `kind` 是用户插件的页签贡献标识，或官方插件编号。打开其他官方插件的页签须声明并获授 `<kind>.new`。
- `state` 是随页签保存的 JSON 数据，不要放入凭据或函数。`beside` 是相邻页签的编号，指定后放到它右侧。
- 不填 `id` 时由宿主分配。相同编号已经打开时只切过去；在关闭记录或已删除画布中时只取回该页签，保留原来的 `state`。不能使用画布或卡片的编号。
- 页签界面的 `closeSelf()` 不询问、不弹撤销提示，最后一个页签关闭时整张卡片关闭。

返回的对象还可以实现 `onShow()` 和 `onHide()`。换到别的页签、卡片移出视野或缩成色块时，显示中的界面会收到一次 `onHide()`。隐藏不是卸载；清理工作放在 `dispose()` 中。

`onZoom(zoom, reason?)` 告诉界面画布现在把它画成几倍，1 是原大。每次 `onShow()` 之前先收到一次，隐藏时不会收到。连续缩放画布时，每帧最多通知一次，只给这一帧最后的倍数，`reason` 为 `undefined`。

放大或还原正在显示的卡片时，界面在动画开始前立即收到最终倍数，`reason` 为 `'resize'`。放大到整个窗口时是 1，还原时是卡片原处的显示倍数。界面可以直接按这个倍数重画，无需等待滚轮停下。只关心倍数的界面仍可只接收第一个参数。

## 模型和命令

用 `context.model(id, ({ api, connection, events }) => pool)` 注册模型池。官方插件和用户插件都用 `api` 调用清单中获准的接口。对话卡读取工作区、读取对话和写入对话分别需要 `oa:app.read`、`oa:agents.read`、`oa:agents.write`。

`connection.online` 表示页面已通过连接检查。`connection.subscribe((online, failure) => …)` 监听变化，返回取消监听的函数。已有连接结果时立即通知，断开后可用 `failure` 判断原因。`connection.reconnect()` 请求页面马上重连。停用插件会撤销监听和订阅。

`events.close(ids)`、`events.patch(ids, fields)`、`events.status(ids, title, status)` 只接受本模型所属类型的已打开页签编号集合。混入别的页签会拒绝整次操作，不能用补丁更换编号、类型或主机。

自定义页签用页签标识加 `.model` 声明模型扩展点。模型池实现 `reconcile(tabs)`、`model(tab)` 和 `dispose()`，用 `exposed` 列出界面能调用的方法或命令组，例如 `['getSnapshot', 'subscribe', 'commands']`。界面卸载后，保留下来的方法和嵌套命令都不能再用。替换界面不替换模型。

可选的 `unfinished(tab)` 返回尚未完成的事项，每项一句话，没有则返回空数组。用户关闭页签、卡片或删除画布时，宿主向模型池收集这些事项，只确认一次。卡片在视野外也会询问。

官方插件的界面扩展点是 `<kind>.view`。替换 `oa:chat.view` 的界面用 `model.getSnapshot()` 读取 `session`、`timeline`、`requests`、`composer`、`choices`，用 `model.subscribe(fn)` 跟踪变化。对话操作由 `model.commands` 提供，如 `composer.setText(text)`、`composer.send()`、`composer.stop()`、`choices.setProvider(id)`、`requests.respond(id, response)` 和 `session.refresh()`。

## 调用已授权的接口

清单中每个 API 都要声明 `type`。调用时使用对应的方法：

| `type` | 调用 | 返回值 |
|---|---|---|
| `call` | `api.invoke(id, input)` | 一次调用的结果，使用 `await` 等待 |
| `subscribe` | `api.subscribe(id, input)` | 订阅流，用 `for await` 读取 |
| `duplex` | `api.connect(id, input)` | 双向流，先 `await port.opened`，再 `port.send(value)`，用 `for await` 接收 |

带 `method` 的直通接口使用位置参数数组，例如 `api.invoke('oa:agents.history', [{ search: '修复' }])`；其他接口使用对象。省略 `input` 时分别传 `[]` 和 `{}`。停止使用时调用 `await port.release()`。界面卸载时，通过该界面的 `api` 打开的流立即释放；插件停用时，它的流全部释放。关闭后不能再写入。接口声明和授权方式见[插件作者指南](../../contracts/plugin/README.md)。

## 贡献

- `oa:canvas.tiles` 的 `tab` 项可在宫格中打开自己的页签，标识须以插件自己的命名空间开头。直接用同一个标识注册视图，或声明同名的视图扩展点。未启用时保留页签记录。
- `oa:canvas.menu`、`oa:card.menu`、`oa:tab.menu` 使用 `menu` 项。`oa:app.bars` 使用 `bar` 或 `button` 项。`oa:app.dialog` 使用 `panel` 项，由插件自己的操作引用。
- `oa:app.settings` 使用 `settings` 页面，出现在设置左栏的“组件”里。清单里可写：
  - `label`：页面的名字，不写就用插件的名字。`order`：同组里的次序，小的在前。
  - `rows`：`[{ anchor, words }]`，页里的一行和找它的词。页面给那一行加上 `data-oa-settings-item="<anchor>"`，用户搜到后会滚到那里并亮一下。
  - `pages`：`[{ id, label }]`，下一级页面。`isTab` 表示它是上级页面的一面，`isUnlisted` 表示左栏不列它，只从上级页面或搜索进去。
  - `opensFirstChild`：打开这一页就是打开它的第一个下级页面。
  - 视图收到 `page`：`current()` 是正显示的下级页面，`onShow` 听它变化，`show(id)` 去设置里任何一页。在下级页面之间切换不会重新挂载视图。
- `oa:app.search` 使用 `search` 项。`oa:app.commands` 使用 `command` 项。`oa:app.shortcuts` 的 `shortcut` 应给出形如 `Primary+Shift+KeyY` 的物理按键。冲突时保留已有快捷键。
- `oa:tab.links` 的 `link` 项由来源声明，`context.link(id,options)` 提供目标判断和默认行为。视图调用 `openLinked(point,kind)` 打开自己的目标。
- 无需运行代码时，可使用 `text`、`action`、`api` 和 `payload` 提供文字、动作和调用结果。使用已授权的 API，不运行从结果取得的脚本。
