# 0035 插件弹层和文件选择接口

> **状态：** 已完成
> **分支：** `feat/contract-file-picker`

## 背景

文件选择器是独立插件 `plugins/file-picker`（`openatelier.file-picker`），对话树「添加项目」、新对话「选目录」，以后配置里选 skill 目录、选提示词文件、输入区选图片，都调它；Mac 上也不弹系统对话框，因为要能在 A 电脑上选 B 电脑的目录。

现在插件能登记的只有组件和卡片类型，弹层只在 `workbench` 内部（菜单、确认框、提示），插件做不了自己的弹层；别的插件也没有调文件选择器的接口；客户端调 host 的文件服务没有现成的代理。0028 已经把选择器的排序、只画看得见的、键盘表、选中、路径补全、能不能选这些规则做成了纯模型，这份接着补：插件弹层的机制、`ctx.filePicker.pick`、把规则串起来的选择器模型和命令、测试用的假文件服务和最简测试视图。真界面另一条线做，不在这份里。

## 用户场景

1. 对话树卡的模型调 `ctx.filePicker.pick({ hostId, mode: 'directory', title, confirmLabel, disabled })`，选择器弹出来；用户进几层目录、选中一个、点主按钮，Promise 拿到 `{ hostId, paths: [目录] }`，树把它加成项目。
2. 用户按 Esc 或点取消，Promise 拿到 `null`，焦点回到点「添加项目」之前的地方。
3. 这棵树已经加过的目录看得见、点得开，但选中时主按钮不可点，底下写原因。
4. 5000 项的目录，打开到第一屏不超过 200 ms；在过滤框里打字，列表跟着变，每个按键不超过 16 ms。
5. 没有界面时，端到端测试经测试钩子起选择器、驱动它的命令，拿到选中的路径。

## 验收标准

### 插件弹层

- [x] 插件经 `ctx.overlays.register(defineOverlay({ model, result, views, title }))` 登记弹层；登记是插件的副作用，插件卸掉时自动撤掉；同一个 id 登记两次报错。
- [x] `ctx.overlays.open(overlay, params)` 按弹层模型的 `params` 校验参数，建模型、画出弹层，返回 Promise：模型调 `ctx.overlays.resolve(result)` 时按 `result` 校验后兑现成结果，调 `ctx.overlays.cancel()` 时兑现成 `null`；关掉后模型销毁。没登记的弹层、参数不合 schema 时 Promise 失败。
- [x] 同一时间只有一个弹层：已经有一个开着时再 `open`，Promise 失败，开着的那个不受影响。
- [x] 弹层里按 Esc 关掉、兑现成 `null`；弹层自己的视图处理了 Esc（`preventDefault`）时不关，外壳也不拿它去还原放大的卡。
- [x] 关掉后焦点回到打开之前有焦点的元素。
- [x] 弹层开着时它的登记被撤掉，兑现成 `null`。
- [x] `resolve` 的结果不合 `result` schema 时 `resolve` 抛错，弹层不关；不在弹层模型里调 `resolve`、`cancel` 时抛错。

### 文件选择接口

- [x] `ctx.filePicker.pick(options)` 的入参和出参照设计：`hostId`、`lockHost?`、`mode`、`title`、`subtitle?`、`confirmLabel`、`startPath?`、`rememberKey?`、`filters?`、`disabled?`、`allowCreateFolder?`，回 `{ hostId, paths } | null`；接口和类型在 `sdk`，别的插件只依赖 `sdk` 就能调。
- [x] 客户端装上 `ctx.hosts` 时顺带提供 `ctx.fs`（`ctx.hosts.proxy(fsContract)`），跟 `ctx.agents`、`ctx.workspaces` 一样。

### 选择器模型

- [x] 打开时进 `startPath`；同一个 `rememberKey`、同一台电脑上次停在哪就从哪开始；都没有时进主目录（`places` 的 `home`）。
- [x] 进目录先出第一页再拉完剩下的；换目录时取消上一次还没读完的（读请求带取消信号）；读失败（不存在、没权限、超时）时状态里写明是哪种，不关弹层。
- [x] 命令：进入目录、上一级、返回、前进、选中（点击、⌘ 点击、⇧ 点击、方向键，照 0028 的选中规则）、改过滤词、换看法、改排序、显示隐藏文件、新建文件夹（`allowCreateFolder` 时）、确认、取消。
- [x] 列表按 0028 的排序规则排、按过滤词筛（照 0028 的「搜索当前目录」）、按 `filters` 筛扩展名；同一份目录、同样的设置只排一次。
- [x] 能不能选、按主按钮会交出去什么照 0028 的规则：`disabled` 里的路径看得见、点得开、不能选；选目录时什么都没选交出去的是当前目录；有阻碍时「确认」不做事。
- [x] 确认时 `resolve({ hostId, paths })`；记下这个 `rememberKey` 在这台电脑上停在的目录。

### 测试工具

- [x] `testkit` 有假文件服务：按给的目录树回 `list`（分页、排序、隐藏、过滤）、`stat`、`places`、`suggest`、`mkdir`，能设延迟、能被取消信号停下，能造 5000 项的目录。
- [x] `plugins/file-picker` 里有一个最简测试视图（不是界面稿）：列出当前目录、过滤框、主按钮和取消按钮，够测试用。真界面另一条线做，到时换掉它。
- [x] 测试钩子：`openatelierTest.filePicker.pick(options)` 起选择器；`openatelierTest.overlays.current()` 读开着的弹层（id 和模型状态），`openatelierTest.overlays.dispatch(command, input)` 调它的命令。

### 端到端

- [x] 测试构建连上 testkit 起的真 host，经测试钩子起选择器、进到临时目录下建好的子目录、确认，拿到的路径一致；再拿它调 `workspaces.open`，回的目录路径一致。
- [x] 5000 项的目录：从 `pick` 到第一屏画出来 ≤ 200 ms；在过滤框里打字，按键到列表更新 p95 ≤ 16 ms。

## 已定的默认

都按推荐定：

- **`title`、`subtitle`、`confirmLabel`、`filters[].label`、`disabled[].reason` 是 `DisplayText`**（字符串或待翻译的文字）：调用方是模型，拿不到当前语言；弹层的视图按当前语言显示。对话树卡问过这一条。
- **`open` 拿弹层定义，不拿 id**：类型跟着定义走，结果的类型就是 `result` schema 的输出。跨插件调用不直接开别人的弹层，走对方提供的服务（比如 `ctx.filePicker`）。
- **弹层模型怎么交回结果**：模型在命令里调 `ctx.overlays.resolve(result)` / `ctx.overlays.cancel()`，是哪个弹层由框架从调用方的 fiber 认，跟 `ctx.open` 认发起页签一样，模型不用、也不能自报。
- **同一时间只有一个弹层，第二个 `open` 失败**，不排队、不顶掉前一个：弹层是模态的，用户点不到第二个入口；程序里连开两个是调用方的错，要让它马上看见。
- **只读的页面也能开弹层**：弹层不写画布。选完以后调用方要写的（比如树加项目）照常被只读挡住。
- **记住的东西这一版只在内存里**：上次停在哪个目录（每个 `rememberKey`、每台电脑）、看法、排序、显示隐藏文件，刷新就没了。插件还没有自己的存储，等有了再持久化（界面设计第 6 节要的是存在客户端）。「最近使用」归真界面那条线。
- **`lockHost`、换电脑**：模型里有「换电脑」命令，`lockHost` 时它不做事；第一版只有一台 host，界面不出「电脑」一节。
- **`PickMode` 归 `sdk`**：0028 在 `plugins/file-picker` 里定义的 `PickMode` 改成从 `sdk` 拿，不留两份。
- **5000 项的性能用例在最简测试视图上量**：量的是机制（弹层、模型、只画看得见的）的开销，真界面换上以后由界面那条线再量一次。它跟画布帧率一样要独占机器，写成 `performance.spec.ts`，不进合并门槛，用 `pnpm test:perf` 在机器空闲时跑（`docs/testing.md`「性能测试」）。
- **按 `filters` 筛扩展名是「看得见、点不中」**：不合扩展名的文件留在列表里、标成点不中（照界面设计第 3 节和 0028 的 `canClick`），不从列表里删掉；只用 `filters[0]`，换筛选（含「所有文件」）留给界面那条线。
- **弹层视图沿用 `webView()` 和 `ViewProps`**：`size` 是弹层框的像素大小，`cols`、`rows` 为 0（弹层不在格子上，`ContentSize` 的说明里写明了）；`isReadOnly` 恒为假（只读的页面也能用弹层）。点遮罩也算取消，跟 Esc、点「取消」一样兑现成 `null`。
- **端到端分两层**：「连真 host 选目录」在 Chromium 端到端里，host 用只装示例插件的入口（文件服务是 host-core 自带的，不起内部引擎）；「拿它调 `workspaces.open`」要内部引擎，放进主链路验收（`tests/chain/`）：用 `fs.list` 列出项目目录，拿选择器会交出去的路径（选中项的 `path`、当前目录的 `path`）调 `workspaces.open`，回的路径一致。选择器交出去的路径原样来自 `fs`，两层合起来就是整条链路。
- **种类排序先按扩展名**：0028 的种类名要按语言翻，模型拿不到语言，选择器模型先按「文件夹在前、再按扩展名」排；换成翻好的种类名是界面那条线的事。

## 补充：`ctx.filePicker` 是核心服务（合并后发现）

0035 合进 alpha 后，对话树卡发现别的插件的页签模型拿不到 `ctx.filePicker`：页签的模型挂在画布模型下面，不在插件的 fiber 下，插件入口声明的 `inject` 管不到它；而插件自己 `ctx.provide` 的服务，cordis 要求访问方 fiber 声明 `inject`。0035 自己的测试都是从根上下文调的，所以没碰到。

改法：`ctx.filePicker` 做成 client-core 的核心服务 `FilePickerRegistryService`（跟 `ctx.overlays`、`ctx.chatRenderers` 一样在 `WorkbenchRuntime` 里建），文件选择器插件把弹出选择器的实现登记进去（`ctx.filePicker.register(implementation)`，插件卸掉自动撤）。`pick` 的入参出参不变；没装插件时 `pick` 失败。

没选「让模型自己声明 inject」：cordis 的 `inject` 是必需依赖，插件没装时模型根本建不起来、插件一重载模型就跟着重建、状态丢掉；而「选目录」只是一条命令要用的东西，不该决定卡片能不能打开。

## 设计

动到 `sdk`、`client-core`、`workbench`、`testkit` 的公开接口，加 `plugins/file-picker` 的入口，入口 `apps/web` 跟着改装配。

### sdk

```ts
// overlays.ts
interface OverlayDefinition<State, Specs, Result> {
  readonly id: string; // 就是模型的类型 id
  readonly model: ModelDefinition<State, Specs>; // params 就是 open 时的参数
  readonly result: z.ZodType<Result>;
  readonly views: { readonly web: ViewSlot };
  readonly title: (state: State) => DisplayText; // 弹层的无障碍名
}
function defineOverlay(spec): OverlayDefinition;
interface OverlayService {
  register(overlay: OverlayDefinition): () => Promise<void>;
  open<Result>(
    overlay: OverlayDefinition<unknown, CommandSpecs, Result>,
    params: unknown,
  ): Promise<Result | null>;
  resolve(result: unknown): void; // 只能在弹层的模型里调
  cancel(): void; // 同上
}
// file-picker.ts
interface PickOptions {
  hostId;
  lockHost?;
  mode: PickMode;
  title: DisplayText;
  subtitle?;
  confirmLabel: DisplayText;
  startPath?;
  rememberKey?;
  filters?: { label: DisplayText; extensions: string[] }[];
  disabled?: { hostId; path; reason: DisplayText }[];
  allowCreateFolder?;
}
interface PickResult {
  hostId: HostId;
  paths: string[];
}
interface FilePicker {
  pick(options: PickOptions): Promise<PickResult | null>;
}
// declare module 'cordis'：overlays、filePicker、fs（ServiceProxy<typeof fsContract>）
```

参数的 zod schema（`pickOptionsSchema`）也在 `sdk`，弹层模型的 `params` 直接用它；结果的 schema `pickResultSchema` 也在 `sdk`（`PickResult` 由它推出），选择器弹层的 `result` 用它。`DisplayText` 的 schema `displayTextSchema` 放在它的归属地 `messages.ts`，`pickOptionsSchema` 里的文字都用它。

### client-core

- 弹层登记表和「当前弹层」：登记、撤销、`open` 建模型实例（挂在根上，不挂在哪张画布下）、认调用方 fiber、兑现 Promise、销毁；运行时给界面一个订阅（开了、关了）。
- `HostsService` 顺带提供 `ctx.fs`。

### workbench

- 浮层里画当前弹层：遮罩、居中、取弹层视图渲染；Esc（视图没处理时）取消；记下打开前的焦点，关掉后还回去。滚动条照统一规则：平时隐藏，悬停才出 6px 半透明细条。

### plugins/file-picker

- `src/client/index.ts`：入口 `apply(ctx)`，登记选择器弹层，提供 `ctx.filePicker`。
- `src/client/models/picker.ts`：选择器模型，状态和命令见验收标准，数据经 `ctx.fs`，规则用 0028 的那些纯函数。
- `src/client/views/`：最简测试视图。

### testkit、apps/web

- 假文件服务（给 `ctx.fs` 用的代理）`createFakeFileService`，造大目录的 `manyFiles`；`createTestModel` 的 `TestServices` 多 `fs`、`overlays`。
- 测试钩子多 `filePicker`、`overlays`。
- `apps/web` 装上 `plugins/file-picker`。

## 验收记录

浏览器单测（`pnpm exec vitest run --project browser <文件>`）、Chromium 端到端（`tests/e2e/file-picker/pick.spec.ts`）、主链路验收（`pnpm check:engine`）、性能（`pnpm test:perf`）：

| 验收标准                                                                                                                      | 怎么验的                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 弹层：登记、插件卸掉时撤掉、同一个 id 登记两次报错                                                                            | `packages/client-core/src/overlays/overlay-service.test.ts`「插件弹层的登记」三条                                                                                                                      |
| 弹层：`open` 校验参数、建模型、`resolve` 按 `result` 校验后兑现、`cancel` 兑现 `null`、关掉后模型销毁；没登记、参数不合时失败 | `overlay-service.test.ts`「打开和交回结果」前三条（含外壳关掉）、「打不开的情况」两条                                                                                                                  |
| 弹层：同一时间只有一个                                                                                                        | `overlay-service.test.ts`「同一时间只有一个」三条：开着时再开失败、同一刻连开第二个马上失败、关掉以后能再开                                                                                            |
| 弹层：Esc 关掉兑现 `null`；视图处理了的 Esc 不关，外壳也不拿它去还原放大的卡                                                  | `packages/workbench/src/overlay/plugin-overlay.test.tsx`「按 Esc 关掉」「视图自己处理了 Esc」「放大着卡时」三条；`apps/web/src/file-picker.test.tsx`「过滤框筛当前目录；有字时 Esc 先清空」            |
| 弹层：关掉后焦点回到原处                                                                                                      | `plugin-overlay.test.tsx`「按 Esc 关掉、兑现成 null；焦点回到打开之前的地方」「弹层的模型交回结果关掉时，焦点同样回到原处」                                                                            |
| 弹层：开着时登记被撤，兑现 `null`                                                                                             | `overlay-service.test.ts`「插件卸掉时登记撤掉，开着的弹层关掉、兑现成 null」「模型还在建的时候登记就撤了」                                                                                             |
| 弹层：`resolve` 的结果不合 schema 时抛错、弹层不关；不在弹层模型里调时抛错                                                    | `overlay-service.test.ts`「结果不合 result schema」「不在弹层的模型里调 resolve、cancel 都抛错」；只读页面照常能开：「只读的页面也能开弹层」                                                           |
| `ctx.filePicker.pick` 的入参出参，接口和类型在 sdk                                                                            | `packages/sdk/src/file-picker.test.ts` 四条；`apps/web/src/test-hook.test.ts`「filePicker.pick 起选择器……确认时拿到路径」「取消时拿到 null」；插件只依赖 sdk、ui、testkit 由 `pnpm check` 的依赖边界查 |
| `ctx.hosts` 顺带提供 `ctx.fs`                                                                                                 | `packages/client-core/src/hosts/host-connection.test.ts`「装上 ctx.hosts 时顺带提供 ctx.agents、ctx.workspaces、ctx.fs 三个代理」                                                                      |
| 选择器：从哪开始（`startPath`、`rememberKey` 记下的、主目录）                                                                 | `plugins/file-picker/src/client/models/picker.test.ts`「打开时从哪开始」三条                                                                                                                           |
| 选择器：先第一页再拉完、换目录取消上一次、读失败写明是哪种                                                                    | `picker.test.ts`「读目录」三条：5000 项先出 200 项再拉到 5000、上一次的 `list` 结局是 canceled、not-found / permission-denied / timeout 写进状态且弹层不关                                             |
| 选择器：各条命令                                                                                                              | `picker.test.ts`「导航」两条、「选中」两条、「列表：排序、过滤、看法」三条、「新建文件夹、换电脑」两条、「取消交给弹层服务」                                                                           |
| 选择器：排序、过滤词、`filters`、只排一次                                                                                     | `picker.test.ts`「按过滤词筛当前目录……只排一次」（过滤词清空后拿回同一个数组）、「改排序、显示隐藏文件、换看法」、「按 filters 筛扩展名」                                                              |
| 选择器：能不能选、会交出去什么                                                                                                | `picker.test.ts`「能不能选、交出去什么」：当前目录、`disabled` 看得见点得开不能选、没权限、别台电脑的同一路径不算                                                                                      |
| 选择器：确认时 `resolve`、记下停在哪                                                                                          | `picker.test.ts`「什么都没选时交出去的是当前目录；确认时交回结果、记下停在哪」                                                                                                                         |
| 假文件服务                                                                                                                    | `packages/testkit/src/fake-file-service.test.ts` 十二条：分页、排序、隐藏、过滤、`stat`、`places`、`suggest`、`mkdir`、延迟、取消、5000 项                                                             |
| 最简测试视图                                                                                                                  | `apps/web/src/file-picker.test.tsx` 三条：列出目录、双击进目录、过滤框、主按钮和取消、不能选的原因                                                                                                     |
| 测试钩子 `filePicker`、`overlays`                                                                                             | `apps/web/src/test-hook.test.ts` 两条；端到端经它驱动                                                                                                                                                  |
| 端到端：连真 host 选目录                                                                                                      | `tests/e2e/file-picker/pick.spec.ts`「连真 host：起选择器、进到建好的子目录、确认，拿到的就是那个目录」                                                                                                |
| 端到端：拿选到的目录调 `workspaces.open`                                                                                      | 主链路验收 `tests/chain/conversation-chain.test.ts`「文件选择器交出的路径拿去 workspaces.open：回的目录路径跟 fs 给的一致」（见「已定的默认」的端到端分两层）                                          |
| 端到端：5000 项的目录，第一屏 ≤ 200 ms、按键 p95 ≤ 16 ms                                                                      | `tests/e2e/file-picker/performance.spec.ts`（`pnpm test:perf` 里跑，Chromium，2026-12-05 开跑时一分钟负载 15.1）：从 `pick` 到第一屏画出来 44.3 ms，过滤框按键到列表更新 p95 2.5 ms（24 下）           |
