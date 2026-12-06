# 插件规范

所有功能组件都是插件，自带的和第三方的用同一套写法：对话树、对话、文件选择器、系统的设置页签都是这样登记进来的，以后的目录树、编辑器、终端、Git 也一样。外壳只提供能注册的位置，不认识任何具体的组件。

目录怎么分见 [architecture.md](architecture.md#插件的结构)，这里讲一个插件怎么写、能注册到哪些位置、以后怎么加新的位置。

## 一个插件长什么样

插件的前端半导出三样东西：

```ts
/** 插件 id：<作者>.<名字>。 */
export const name = 'carol.regex';

/** 要用 ctx 上的哪些服务；它们就绪了才调 apply。 */
export const inject = ['components', 'cardTypes', 'settingsTabs'];

export function apply(ctx: Context): void {
  // 画布上的卡
  ctx.components.register(regexCard);
  ctx.cardTypes.register(regexCardType);
  // 它自己的设置
  ctx.components.register(regexSettings);
  ctx.settingsTabs.register(regexSettingsTab);
}
```

后台半也是一个插件，`inject: ['remote']`，在 `apply` 里提供服务。两半都可以没有。

## 能注册到哪些位置

| 位置                             | 怎么注册                                                                | 例子                                    |
| -------------------------------- | ----------------------------------------------------------------------- | --------------------------------------- |
| 组件：一张卡里的内容             | `ctx.components.register(defineComponent(…))`                           | `plugins/agents`                        |
| 「新增卡片」宫格里的一格         | `ctx.cardTypes.register(defineCardType(…))`                             | `plugins/agents`                        |
| 快捷键                           | 写在组件、弹层的 `shortcuts` 里；自动出现在设置的「快捷键」里，用户能改 | `plugins/agents`、`plugins/file-picker` |
| 卡片标题栏的右键菜单             | 写在组件的 `menus` 里                                                   | `plugins/agents` 的对话卡               |
| 点一项打开别的东西，或者接住它   | 写在组件的 `opens`、`accepts` 里，命令里调 `ctx.open.request`           | `plugins/agents`                        |
| 设置页签                         | `ctx.settingsTabs.register(defineSettingsTab(…))`                       | `tests/fixtures/plugins/demo-settings`  |
| 盖在整个窗口上的弹层             | `ctx.overlays.register(defineOverlay(…))`                               | `plugins/file-picker`                   |
| 对话里某类条目、待处理请求怎么画 | `ctx.chatRenderers.register(defineChatRenderer(…))`                     | `plugins/chat-renderers`                |
| 对话输入区的控件                 | `ctx.chatRenderers.addComposerControl(…)`                               | `plugins/agents`                        |
| 文件选择器的实现                 | `ctx.filePicker.register(…)`，同一时间只有一个                          | `plugins/file-picker`                   |
| 后台服务                         | `ctx.remote.provide(契约, 实现)`，在后台半里                            | `plugins/engine`                        |

不登记卡片类型、只靠打开请求打开的组件，用 `defaultSize` 说新开的卡想要多大（对话卡就是这样）。画待处理请求的按钮展开 `requestKeyProps('Enter')` 这类键，输入框空着时按键等于点它。

设置里的卡和画布上的卡是同一种组件：同一个 `defineComponent`、同一张登记表，只是摆在哪由设置页签写。三种摆法（一张卡、点一项往右开、自己摆左右上下）在 `demo-settings` 里都有。

## 每个位置都一样的规矩

- **先 `define…`，再 `register`。** `define…` 在定义时就查写法，错了当场报错；`register` 只管登记。
- **id 写成 `<插件 id>/<名字>`**，同一个 id 登记两次报错。
- **登记跟着插件走。** 插件卸掉，它登记的东西自动撤掉，开着的卡变成「打不开」，装回来又好了；插件不用自己清理。
- **是谁登记的、谁发起的，由框架从 `ctx` 认**，不能自报。比如设置里「系统」和「组件」两组就是这样分的。
- **模型和视图分开。** 状态和操作都在模型里，视图只负责画；卡片、弹层、设置都是这样。
- **出错只影响自己。** 一张卡的模型建不起来、视图画不出来，只在那一张里提示。
- **只依赖 `@openatelier/sdk` 和 `@openatelier/ui`**（测试另加 `@openatelier/testkit`），不引用别的插件。要用别的插件的能力，走它放在 `ctx` 上的服务或者打开请求。

## 加一个新的位置

想让插件能注册到一个新地方（比如状态栏、命令面板）时，照现有的登记表加一张，不在外壳里给某个组件开后门：

1. 在 `sdk` 里写 `define…` 和登记表的接口，挂到 `Context` 上。
2. 在 `client-core` 里写登记表的实现，照 `registries/card-type-registry.ts`：登记用 `ctx.effect`，变了通知界面。
3. 在 `workbench` 里把登记了的画出来；外壳自己要放在那里的东西，也经同一张表登记。
4. 在 `tests/fixtures/plugins/` 里放一个用它的示例插件，测装上、卸掉。
5. 在上面「能注册到哪些位置」里加一行。

这动的是公开接口，按 [development.md 的协议变更](development.md#协议变更)走。

## 还没有的

组件还存不了自己的设置：配置现在只有系统的两类（`general`、`keybindings`，见 [architecture.md](architecture.md#配置)）。第一个要存设置的组件来做时，按上面的步骤加一个登记配置分类的位置。

插件现在由入口静态装上（前端在 `apps/web/src/main.tsx`，后台在 `apps/host/src/builtin-plugins.ts`）。插件清单、从目录安装、热重载随插件机制一起做；做好以后换的是怎么装，上面的写法不变。
