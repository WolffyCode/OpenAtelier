# 0113 剪贴板平台接口

> **状态：** 已完成
> **分支：** `feat/platform-clipboard`

## 背景

四处插件视图直接写系统剪贴板，模型没有可调用的平台服务。本需求补上写文字的能力，让后续目录树、文件选择器和对话线把拷贝改为模型命令；本份不迁移这四处，也不改剪贴板合规规则和基线。

## 用户场景

1. 插件作者在模型命令中写文字到当前窗口所在设备的剪贴板，无需接触 DOM 或判断入口。
2. 用户点击拷贝，模型在这次点击保留的用户激活期间发起系统写入；失败可由模型明确提示。
3. 插件作者在模型单测里提供假剪贴板，核对写入内容和失败处理，不触碰系统剪贴板。

## 验收标准

- [x] A1：sdk 提供 `Clipboard.writeText(text: string): Promise<void>` 、`ClipboardErrorCode` 和 `ctx.clipboard`，服务登记为客户端服务；插件接口级别保持 1，只提供写文字。
- [x] A2：浏览器和 Mac 共用页面适配，在调用期间直接发起原生写入；文字原样传递（含空串、多行、中文），返回 Promise 在系统写完后才完成。
- [x] A3：API 不可用、权限或焦点导致的拒绝有明确失败；不假报成功、不重试、不使用旧式复制兜底；错误交给调用模型处理。
- [x] A4：现有串行模型派发保持不变；真实点击经过派发的微任务到达平台写入时仍有用户激活，服务内部不增加异步等待。
- [x] A5：testkit 的 `TestServices` 接受剪贴板；记录型假实现可核对所有写入并模拟失败，模型单测不访问系统剪贴板。
- [x] A6：示例后台计数卡增加拷贝计数命令和按钮；无头 Chromium 点击真实按钮，经真实模型和平台适配写入，授予剪贴板权限后读回核对，并验证原生调用仍在可信点击的任务里；只读窗口也能拷贝。
- [x] A7：插件文档说明注入、失败、激活限制；合规规则和四处基线保持不变。SDK、插件加载器和计数模型相关回归通过，完成定向测试、类型、插件合规和引擎名检查。

## 设计

### 接口与装配

`sdk/src/clipboard.ts` 定义只写文字的接口，从 sdk 公开入口导出；Context 增补只写在 `registries.ts`，`PLUGIN_SERVICES` 追加 clipboard。`apps/web` 提供浏览器适配并在装插件前用根上下文的 `provide` 登记，模型通过继承的服务调用。无需在不接触 DOM 的 client-core 再加一层纯转调服务。testkit 按 `createRecordingOpen` 的先例提供记录写入的假实现。

页面入口是浏览器和 Mac 渲染进程共同入口。Mac 已用 `standard`、`secure` 的应用 scheme 加载同一份页面，优先共用 `navigator.clipboard.writeText`；不另引入 Electron clipboard、preload 和 IPC。这样只有一份写入路径，权限、焦点和用户激活限制也一致。真实 Chromium 负责写入验收，Mac 的页面能力保留隐藏窗口的显式手动验收：会修改真实系统剪贴板，所以移出自动检查。先写唯一哨兵、读回确认，再点按钮并读回计数，防止之前留下的 `0` 造成假阳性。

### 命令派发和用户激活

现有 `RunningModel.dispatch` 从 `queueTail.then` 开始执行。设计负责人确认本份不改模型运行时：浏览器用户激活有时间窗口，不要求同一个同步调用栈；一个微任务本身不意味着激活丢失。修改全部模型的重入和执行顺序代价过大，也解决不了忙队列等待过久的问题。

写剪贴板的命令在首次等待异步工作之前调用 `ctx.clipboard.writeText`，平台适配在该调用里立即触发原生写入，不先查权限、不等待远端、不重新排队。忙队列等待、命令先等待网络或弹层，都可能错过激活或失去焦点；系统拒绝后把失败交给模型，用户重新点击。授予写权限的 Chromium 可能不要求激活，Playwright 的 evaluate 和内部检查也会给页面激活，不能只看 `navigator.userActivation.isActive`。端到端在导航前用 `addInitScript` 安装 click 捕获监听：只有 `isTrusted` 的点击才置任务标记，`setTimeout(0)` 清除；原生写入的观察器同步记录该标记和 isActive，并等待真实写入完成。断言标记为真，证明调用仍在那次可信点击的任务里，只经过微任务。两个反例分别用合成点击和写入前跨宏任务，标记必须为假。两浏览器都走同一验收，Chromium 另外授权读回。

### 服务风险、能力查询和失败

设计负责人已确认：服务风险 `safe`，只在客户端提供，标题「往剪贴板里写文字」；以后读剪贴板另开方法并按 `privileged` 设计。本份不预造。拷贝模型命令风险为 `read`：只改变系统剪贴板，不改变应用里的数据，所以只读窗口也允许拷贝；服务表的 `safe` 描述插件整体能力，保持不变。

统一以 `RemoteError` 拒绝 Promise：没有 API 用 `UNAVAILABLE`，原生 `NotAllowedError`（权限、焦点或激活）用 `PERMISSION_DENIED`，其余失败用 `INTERNAL`，消息保留原错误名字和信息。这三种码的类型唯一归属是 sdk 的 `ClipboardErrorCode`，适配、测试替身、模型状态和视图映射都引用它。现有 RemoteError 支持 cause，适配保留原错误。不吞失败、不重试，不使用旧式复制。

能力探测仅一份，放在浏览器适配旁；服务和入口传给工作台的 `browserPlatform.has('clipboard')` 共用，平台能力对象也定义在 `apps/web/src/clipboard.ts`。目前没有视图调用这个查询，不把提供能力说成已有消费者。has 表示 API 存在，不承诺权限已批准；不新增插件 `ctx.platform` 服务。

### 实施与验证顺序

1. 先写服务契约和记录型假实现的失败测试，确认能力缺失时失败；补 sdk/testkit，不修改模型框架。
2. 先写浏览器适配的成功、缺 API、拒绝与错误传播测试，再实现页面适配、入口装配；模型始终不碰 DOM。
3. 先给计数模型写拷贝和失败用例，再添加命令、按钮和中英文提示。改计数卡四个文件，入口 `inject` 追加 `clipboard`；不改示例登记结构和组件清单。
4. 添加真实页面 Chromium 端到端，读回剪贴板并检查调用时的用户激活。对关键行为做变异检查，恢复时从事先保存的副本写回并核对差异。
5. 合入最新 `origin/alpha`，跑授权的回归和静态检查；逐条填验收证据、提交，由协调方审核与合并。

## 已定的默认

- 仅写文字，不读、不做富文本或跨卡数据剪贴板，不新增依赖。
- `PLUGIN_API_LEVEL`、`PLUGIN_API_MIN_LEVEL` 和服务 `since` 均为 1，首次送 beta 前按设计第 3.9 节仍归第 1 级。
- 命令声明尚无 `userGestureOnly`；本份不补字段和权限框架。拷贝应由用户点击直接触发，后续是否标此字段由设计统一决定；浏览器激活校验不能替代框架权限。
- `packages/ui/src/markdown.tsx` 的复制代码按钮直接写剪贴板是已知情况，不属于插件基线，本份不迁移。
- 0114 与本份并行：它另建仅测试构建加载的夹具，本份改 `demo-backend` 计数卡模型、单测、视图和字典，入口的 `inject` 只追加 `clipboard`；不改组件登记结构，0113 先合。
- Mac 系统剪贴板用例只在 `tests/desktop/manual/playwright.config.ts` 下收集；默认桌面配置忽略 `manual/`，Node 测试用 Playwright `--list` 验证。恢复旧剪贴板也可能覆盖用户测试期间新复制的东西，因此选择显式手动，不在自动检查里临时占用剪贴板。手动运行明确允许丢弃当前内容，结束留下计数；命令见 `docs/testing.md`。
- 按协调方要求不跑 `check:quick`，不合并、不推送、不改长期分支；最终合并门槛由协调方在此 worktree 跑 `check:merge`。

## 验收记录

### 测试先行与变异

先以最小空实现跑适配和假服务测试，9 条全部失败（缺原生调用、没有拒绝、没有记录）；计数卡新增的 4 条在 `copyCount` 尚未实现时全部失败，原有 12 条通过；首条 Chromium 端到端在按钮尚未实现时因找不到「拷贝计数」失败。

逐个移除行为，在保存的副本上记录原文，测试结束后写回原文并核对；未用文件恢复命令、未改提交历史。8 个单测变异均触发预期断言失败：

| 移除或改错              | 变红的测试                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| 不调用原生 writeText    | `apps/web/src/clipboard.test.ts` 的原文/完成时机、两种拒绝、两种未知错误（5 条）             |
| 能力探测恒为 false      | 同文件全部 6 条                                                                              |
| 权限拒绝映射为 INTERNAL | 同文件「原生拒绝（同步抛出：false/true）转成 PERMISSION_DENIED，不重试」（2 条）             |
| 不保留 cause            | 同文件「其他原生错误统一转成 INTERNAL」两条                                                  |
| 假服务不记录写入        | `packages/testkit/src/recording-clipboard.test.ts` 全部 3 条                                 |
| 假服务失败也成功        | 同文件「下一次写入失败 UNAVAILABLE/PERMISSION_DENIED，只失败一次且记录尝试」（2 条）         |
| 计数模型不调剪贴板      | `counter.test.ts` 新增的拷贝场景全部 4 条                                                    |
| 模型失败不保留错误码    | `counter.test.ts` 两条失败恢复及「没有计数时不写剪贴板；未知平台失败明确留在模型里」（3 条） |

另把原生写入移除后重新构建页面，`tests/e2e/platform-clipboard.spec.ts` 两条 Chromium 用例都变红：真实写入完成标记没有出现，失败提示也不出现；不是只测假服务或一个不会失败的点击。

### 浏览器差异

导航前安装的观察器确认：真实可信点击经现有 `queueTail.then` 到原生写入时仍处于该点击任务，两浏览器任务标记都为 true、写入成功；Chromium 授予读写权限后读回 `0`。合成点击即使由 evaluate 带来激活也没有可信任务标记，写入前多隔一个宏任务也没有标记。这里的证据是可信来源与任务标记，isActive 仅作伴随记录，不能单独作证。

WebKit 直接 `readText` 因读权限返回 `NotAllowedError`；这是读取限制，写入已成功，与命令排队无关。无头 Chromium 没授权时可能拒绝写入，不能把权限失败当作丢失激活。设计负责人已按这套测试口径更新依据。

初版 Mac 隐藏窗口曾真实写入并读回 `0`，但审核确认它会覆盖用户系统剪贴板、固定值也不足以独立证明写入；该用例已移出默认桌面检查。本轮只验证自动/手动配置的实际收集结果，不再运行系统剪贴板写入，不把手动配置尚未执行说成通过。
这只证明正常点击与当前微任务派发路径；不承诺长时间忙队列、命令先等待网络后仍有激活。`userGestureOnly` 留后续需求，不修改全局派发。

### 逐条证据

| 验收标准                  | 测试文件与用例                                                                                                                                                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 接口和注入             | `recording-clipboard.test.ts`「模型注入假剪贴板，逐次记录原文；各份记录互不串」；真实页面端到端经清单加载声明了 clipboard 的插件；`pnpm typecheck`、`pnpm check:plugins` 核对接口与注入；接口级别保持 1                                                                   |
| A2 原文、完成时机和两入口 | `apps/web/src/clipboard.test.ts`「调用时立即发起原生写入，原文不变，系统完成后才完成」；Mac 共用适配；`tests/desktop/manual/clipboard.spec.ts` 为显式手动验收，本轮未执行；`scripts/desktop-test-selection.test.ts` 验证不会进入自动检查                                  |
| A3 失败契约               | `clipboard.test.ts`「缺少 API 时能力为假，写入明确拒绝；能力不缓存」、两条「原生拒绝…转成 PERMISSION_DENIED，不重试」、两条「其他原生错误统一转成 INTERNAL」；`platform-clipboard.spec.ts`「平台拒绝和不可用由模型显示失败，不假报成功」（两浏览器，各覆盖三个错误分支）  |
| A4 激活与派发             | `platform-clipboard.spec.ts`「点击拷贝计数：真实模型派发保留激活并写入，Chromium 读回一致」；原生方法只包观察器、仍调用真实系统方法，导航前安装可信 click 捕获，检查同任务标记并等待真实 Promise 完成；合成点击和跨宏任务反例为 false；模型运行时无改动                   |
| A5 测试替身               | `recording-clipboard.test.ts` 4 条：记录多行中文和空串、两份隔离、下一次 UNAVAILABLE/PERMISSION_DENIED/INTERNAL 只失败一次；经真实 createTestModel 注入                                                                                                                   |
| A6 示例与真实页面         | `tests/fixtures/plugins/demo-backend/src/client/models/counter.test.ts`「拷贝计数经模型写入当前显示值，不调后台加一」、三条失败恢复、无计数、普通异常重抛；浏览器真实点击、只读窗口、失败提示与两个反例；Mac 为显式手动用例；创建计数卡直接走画布命令，不依赖其他示例卡片 |
| A7 文档和门禁             | `docs/plugins.md` 的「系统剪贴板」；规则与基线无改动；最终检查结果见下文                                                                                                                                                                                                  |

2026-12-08 初版提交验证（审核修订后的结果单列在下文）：

- 定向浏览器单测：24 个文件、264 条全部通过，包括 `packages/sdk`、testkit 模型与剪贴板、客户端插件加载器、浏览器适配、计数模型。无跳过、无重试。
- `tests/e2e/platform-clipboard.spec.ts`、`tests/e2e/plugin-link/halves-link.spec.ts`：Chromium/WebKit 共 12 条全部通过，包括已有双 host、契约不匹配、未安装和断线场景。
- 初版隐藏窗口用例执行过，但会影响真实剪贴板；已从自动检查移除，不能再作为数据隔离通过的证据。
- `pnpm typecheck`、`pnpm lint`、`pnpm check:plugins`、`pnpm check:engine-name`、`pnpm check:deps`、`pnpm check:hygiene` 通过；`pnpm check:duplication` 零重复块、`pnpm check:unused` 通过。
- 已 `git fetch origin` 并 `git merge origin/alpha --no-edit`；最新 `origin/alpha` 为 `5e0e614`，结果为已经是最新，无新增合并提交。模型运行时、四处插件写入、剪贴板规则与基线均无差异。
- 测试日志、失败截图和变异报告保留在仓库外。首次红灯测试由测试框架默认生成的忽略目录已移到仓库外，后续端到端明确指定外部输出目录。
- 合并前自查完成：公开接口和文档同步、无新增依赖、无平台分支泄漏到模型、无兼容复制兜底。按协调方指示未跑 `check:quick`、`check:merge` 或 `check:all`；最终合并门槛由协调方执行，未推送或合回长期分支。

### 审核修订验收

- 自动桌面用例选择：先新增 `scripts/desktop-test-selection.test.ts`，两条均红（默认配置含剪贴板、手动配置不存在）；移动用例并增加独立手动配置后，两条通过。测试实际调用 Playwright `--list`，不靠源码字符串断言，也不启动 Electron。
- 平台能力和错误码：先补 API 缺失、空对象、writeText 非函数、能力恢复与其他能力查询的测试；旧模块没有导出的平台能力对象时测试红，`failNext('INTERNAL')` 在旧类型上编译失败。提取能力对象和 sdk 错误码类型后通过。INTERNAL 场景现在用同一记录型假服务。
- 可信任务和只读：先补测试，旧观察器下 Chromium 的正例、合成点击、跨宏任务都因没有任务标记失败，只读窗口则因按钮禁用失败。修改观察器、命令风险和按钮后，两浏览器各 5 条通过；模型派发语义没有改动。
- 普通错误传播：新增「剪贴板的编程错误向上传递，不变成平台失败状态」，断言 dispatch 拒绝同一个 Error、copyFailure 仍为 null。

审核修订的 8 个变异均实际执行到断言并失败，执行完从保存的副本写回并核对原文：

| 变异                                        | 失败证据                                                                                                               |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 能力探测只看 clipboard 对象                 | `clipboard.test.ts`「平台能力只在 writeText 是函数时可用，随 API 变化且不承诺其他能力」：空对象实际为 true、预期 false |
| copyCount 吞掉普通错误                      | `counter.test.ts`「剪贴板的编程错误向上传递，不变成平台失败状态」：Promise 成功而不是拒绝                              |
| Chromium 正例改用合成 HTMLElement.click     | 正例仍能写入，但可信任务标记预期 true、实际 false                                                                      |
| WebKit 正例改用合成 HTMLElement.click       | 同上                                                                                                                   |
| Chromium 适配在原生写入前增加 setTimeout(0) | 正例可信任务标记预期 true、实际 false                                                                                  |
| WebKit 适配在原生写入前增加 setTimeout(0)   | 同上                                                                                                                   |
| 默认桌面配置不再排除 manual/                | `desktop-test-selection.test.ts` 第一条实际收集到剪贴板用例，被拒                                                      |
| copyCount 的风险改回 safe，按钮仍可点       | 「只读窗口允许拷贝计数，仍禁止加一」无法执行模型写入，失败于写入完成断言                                               |

最初正例变异的 grep 加了开头锚点，没匹配到 Playwright 完整标题，返回「No tests found」；这不算变异证据。改为匹配用例标题片段后，逐个核对了上述四次正例的 true/false 断言，才计入结果。

审核修订最终验证（2026-12-08）：

- 单测 25 个文件、270 条通过，包括新增的两条真实收集范围测试；没有跳过或重试。
- 按协调方通知等性能窗口结束后，用 `pnpm exec node scripts/with-machine-lock.ts playwright test … --project=chromium` 和 `--project=webkit` 顺序跑；`platform-clipboard.spec.ts` 与原有 `halves-link.spec.ts` 各浏览器 9 条，共 18 条通过。
- `pnpm typecheck`、`pnpm lint`、`pnpm check:plugins`、`pnpm check:engine-name` 通过；`pnpm check:unused`、`pnpm check:deps`、`pnpm check:hygiene` 也通过。重复检测发现新增测试的装配重复后，提成同文件的 `clipboardCounter`，再跑为零重复；未豁免规则。
- Mac 系统剪贴板手动用例本轮没有执行；自动检查不收集它的保证由真实 `--list` 测试与移除排除规则的变异验证。手动配置的唯一哨兵读回检查保留，运行前须确认当前剪贴板内容可丢弃。
- `knip` 起初看不到显式手动配置的命令引用，已在它的 Playwright 配置入口表登记真实入口；不是忽略未用文件。
- 本轮公开接口补充只有 `ClipboardErrorCode`；未改协议、插件接口级别、模型派发、剪贴板基线。设计负责人已同步更新可信任务测试依据和命令 read／服务 safe 的口径。
