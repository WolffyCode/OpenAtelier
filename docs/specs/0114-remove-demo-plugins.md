# 0114 清掉三个示例插件

> **状态：** 已完成
> **分支：** `refactor/remove-demo-plugins`

## 背景

展示用的卡片、设置和渲染器三个示例已经没有产品用途，但大量测试借它们验证公共机制。删除展示代码的同时，把外壳对插件的承诺留在独立的测试夹具中；保留 `alice.demo-backend` 的两半对接和状态示例。

维护者于 2026-12-07 已决定删除并授权实施；设计负责人确认两个真实夹具插件的边界，不更改插件能用的运行时接口（`testkit` 只加了一个可选参数，见「已定的默认」），不新增第三方依赖。

## 用户场景

1. 开发页面只显示产品，不再出现便签、计数器、链接和设置夹具等展示项目。
2. 开发者修改外壳、存储、设置和插件加载机制时，仍能由独立夹具验证契约，不依赖会持续变化的产品插件。
3. 第三方插件的配置、渲染器优先级、设置分组及启停仍走真实清单和加载器。

## 验收标准

- [x] A1：删除原三个示例目录及其依赖、旧 id、基线条目和文档引用；保留后台示例。旧标识全仓扫描归零，插件基线只降不升，不增加第三方包。
- [x] A2：新增 `alice.test-cards`、`alice.test-settings` 两个真实清单夹具，前者默认启用，后者默认停用；组件声明完整，入口只导出 `inject`、`apply`；只进测试构建，开发和正式构建没有它们。
- [x] A3：画布几何、拖动缩放、页签、焦点、菜单、快捷键、未保存提示、错误隔离和生命周期的断言保留，测试帮手不再以示例命名。
- [x] A4：打开请求按场景路由、绑定与合并、去重与 reveal、后台画布、未知场景拒绝、无接收器提示等原行为全部保留。
- [x] A5：布局与页签内容持久化、修复隔离、版本拒绝、多页面编辑权、写失败、关窗冲刷和性能基准保留，阈值不放宽。
- [x] A6：第三方设置页签在「组件」组；单卡、多列和 `initialPath` / `next` 嵌套路由、出错隔离、停用后返回通用继续验。
- [x] A7：第三方渲染器优先于自带、用户指定回退、单条错误回退、连续三次错误停用、请求回答与输入区控件、卸载撤登记继续验。
- [x] A8：`alice.test-cards` 配置分类由真实 host 登记；页面改值落盘、清缓存冷重开读回、手改热加载、越权拒绝、停用 reset 和再启用读回继续验。
- [x] A9：插件列表身份、版本和贡献，停用占位、恢复、安全模式、失败与不兼容状态继续验，后台示例两半对接不受影响。
- [x] A10：改动测试通过定向验证和必要的反向变异；类型、插件、引擎名和样式门禁通过；验收逐项记具体用例和限制。

## 实施方案

按设计确认的用途分两个夹具，清单与目录均为第三方插件，沿用现有加载器。

- `tests/fixtures/plugins/test-cards`：最小卡片、局部持久状态、模型命令、故障注入、多种打开请求及接收器；同时承载第三方渲染器与配置分类。视图只画测试需要的状态和控件，文案走字典，删除展示说明和装饰。
- `tests/fixtures/plugins/test-settings`：设置页签三种排法、嵌套路由及错误隔离，默认停用。配置保存视图属于前一个夹具，通过前一个插件自己的组件验证归属，不从本插件写另一插件的分类。
- 测试构建清单增加以上两项；开发模式不加载测试构建清单。后台示例 `alice.demo-backend` 也在这张清单里，所以开发页面同样不再装它（设计 11.1：测试用插件只进测试构建）。构建测试分别检查正式、开发和测试产物。
- 普通外壳测试不绑 `files`、`agents` 等具体产品插件。后台示例不改，避免与 0113 的计数卡工作重叠。
- 新增两个工作区包替代三个旧包，锁文件只做相应工作区变化，不增第三方包。这个方案由设计负责人在本需求实施前确认。

## 覆盖迁移表

以下表格覆盖直接引用及通过画布、存储、设置帮手间接使用的用例；同一文件中的同类用例合列，原断言保留。

| 测试文件                                                            | 用例                                                       | 原来靠示例验什么                     | 怎么处理                                                             |
| ------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------- |
| `apps/host/src/config-service.test.ts`                              | 插件配置生命周期（真实进程、进程内）                       | 撤分类、reset、文件保留、重新读取    | 换卡片夹具的配置分类，原协议及文件断言保留                           |
| `apps/web/build.test.ts`                                            | 正式与测试构建、清单内联                                   | 测试代码隔离和真实加载               | 换新夹具标记，新增开发模式不含夹具断言                               |
| `apps/web/src/storage/indexed-db-storage.test.ts`                   | 页签记录写读及事务                                         | 只借组件 id 作存储值                 | 改用中性 id `alice.req-board/note`，断言不变                         |
| `apps/web/src/test-hook.test.ts`                                    | 插件状态、设置模型命令与写失败                             | 钩子和真实模型身份                   | 状态改用设置夹具；配置风险与失败测试跟随卡片夹具                     |
| `packages/client-core/src/shortcuts/shortcut-catalog.test.ts`       | 卡片类型标题与未列入宫格组件                               | 显示名和回退 id                      | 改用中性 id `alice.req-board/…`                                      |
| `packages/client-core/src/storage/repair.test.ts`                   | 画布修复各用例                                             | 组件 id 仅作样本                     | 改用中性 id `alice.req-board/note`                                   |
| `packages/config/src/definition.test.ts`                            | 插件分类身份、路径及 schema 引用                           | 分类规则                             | 换中性分类 `alice.req-board`，保留所有非法值断言                     |
| `packages/sdk/src/sdk.test.ts`                                      | 合法及非法组件 id                                          | 命名规则                             | 换中性 id `alice.req-board/note`；`type-id.ts` 文档例子同样用中性 id |
| `scripts/check-dependencies.test.ts`                                | 示例目录依赖方向                                           | 插件与正式规则一致                   | 换新夹具路径，违规依赖断言不变                                       |
| `scripts/check-style-tokens.test.ts`                                | 扫描范围                                                   | 夹具也受样式门禁约束                 | 换新夹具路径                                                         |
| `scripts/lib/affected.test.ts`                                      | 公共夹具改动跑全量                                         | 测试选取范围                         | 换新夹具路径                                                         |
| `tests/e2e/canvas-shell/cards.spec.ts`                              | 拖动、缩放、关闭与状态                                     | 外壳几何及交互                       | 最小卡片夹具；原坐标、菜单和状态断言保留                             |
| `tests/e2e/canvas-shell/tabs.spec.ts`                               | 新增、切换、合并、拖拽和关闭页签                           | 外壳页签契约                         | 最小卡片夹具，内容和未保存断言保留                                   |
| `tests/e2e/canvas-shell/canvas.spec.ts`                             | 滚动、网格、默认尺寸和单卡                                 | 画布几何与滚动隔离                   | 最小卡片夹具，保留文本滚动及尺寸断言                                 |
| `tests/e2e/canvas-shell/card-states.spec.ts`                        | 普通、固定、悬浮和最大化                                   | 卡状态与模型存活                     | 最小卡片夹具                                                         |
| `tests/e2e/canvas-shell/rail.spec.ts`                               | 画布导航及编辑                                             | 画布间隔离                           | 最小卡片夹具                                                         |
| `tests/e2e/canvas-shell/locale.spec.ts`                             | 中英文卡片清单                                             | 宫格按登记及语言显示                 | 新夹具字典，保留完整清单断言                                         |
| `tests/e2e/canvas-shell/edit-menu.spec.ts`                          | 文本编辑菜单、选区与输入                                   | 外壳编辑操作                         | 最小文本夹具，保留真实输入和选区                                     |
| `tests/e2e/canvas-shell/card-contracts.spec.ts`（承接原示例端到端） | 未保存标记、菜单、命令、快捷键、五种错误隔离               | 组件对外壳的契约                     | 删除纯展示描述，保留机制用例                                         |
| `tests/e2e/canvas-shell/open-routing.spec.ts`                       | 全部跳转规则用例                                           | 多场景请求、接收、去重、绑定、reveal | 请求与接收器放入卡片夹具，逐项断言不变                               |
| `tests/e2e/canvas-shell/performance.spec.ts`                        | 连续拖动、缩放帧率                                         | 大量卡片外壳性能                     | 最小卡片夹具，数量及阈值不变                                         |
| `tests/e2e/canvas-shell/plugins.spec.ts`                            | 出厂和第三方插件表                                         | 角色、默认启停                       | 精确列出两个新夹具及后台示例                                         |
| `tests/e2e/appearance/shell-tokens.spec.ts`                         | 各场景颜色、字号、裁切                                     | 外壳与卡片跟随令牌                   | 最小夹具继续打开连线、菜单、输入框和数值；展示专属装饰删除           |
| `tests/e2e/storage/restore.spec.ts`                                 | 刷新、隐藏冲刷、异常结束、删除事务                         | 布局和两种内容恢复                   | 保留两种局部 persisted 形状，由卡片夹具提供                          |
| `tests/e2e/storage/repair.spec.ts`                                  | 重叠、越界、坏内容、未知组件、隔离和清扫                   | 存储修复                             | 卡片夹具，未知组件用不存在的测试 id                                  |
| `tests/e2e/storage/multi-tab.spec.ts`                               | 只读、广播、接管和自动接手                                 | 多页面编辑权                         | 卡片夹具，保持实际内容断言                                           |
| `tests/e2e/storage/write-failures.spec.ts`                          | 重试、配额、暂存恢复和事务原子性                           | 写失败处理                           | 卡片夹具，原故障注入和次数不变                                       |
| `tests/e2e/storage/versions.spec.ts`                                | 新版本数据库只读                                           | 版本拒绝                             | 卡片夹具，仍核对不能发模型写命令                                     |
| `tests/e2e/storage/performance.spec.ts`                             | 20 卡每卡 3 页签冷启动                                     | 内容恢复耗时                         | 保留卡片、页签数、计时点和阈值                                       |
| `tests/e2e/settings/settings.spec.ts`                               | 三种排法、next、错误隔离、停用回通用                       | 第三方设置契约                       | 设置夹具；配置失败用例移至卡片夹具配置页                             |
| `tests/e2e/settings/saved-settings.spec.ts`                         | 快捷键焦点和插件配置落盘、冷重开、手改                     | 核心设置及插件分类                   | 焦点用最小卡片；配置由卡片夹具提供                                   |
| `tests/e2e/settings/plugins-tab.spec.ts`                            | 列表、详情、启停占位、安全模式、失败兼容                   | 第三方生命周期                       | 改卡片夹具，恢复后仍核对可用内容                                     |
| `tests/desktop/storage.spec.ts`                                     | 安全上下文、重启、关窗与退出冲刷                           | Electron 与本地存储                  | 最小持久文本夹具                                                     |
| `tests/desktop/window-chrome.spec.ts`                               | 拖动区域及交互浮层                                         | 桌面标题栏                           | 最小卡片夹具，保持区域探测                                           |
| 原渲染示例的组件测试                                                | 优先级、用户指定、故障回退、连续失败、回答、输入控件和卸载 | 真实注册表与渲染槽集成               | 迁入卡片夹具的渲染器契约测试，不删机制断言                           |
| 原卡片示例的模型单测                                                | 示例自身模型实现                                           | 展示实现细节                         | 随旧实现删除；新夹具被公共机制的端到端使用，不复制展示单测           |

辅助入口同步调整：`apps/host/src/testing/example-hosts.ts`、`installed-plugins-host.ts`、`packages/testkit/src/test-hook.ts`、`tests/e2e/canvas-shell/workbench-page.ts`、`tests/e2e/storage/storage-page.ts`、`tests/e2e/settings/plugins-host.ts`、`settings-page.ts`。依赖、测试构建清单、knip 动态导入名单与插件基线在对应提交一并清理。

## 覆盖丢失清单

公共机制无丢失：原机制断言在新夹具上保留；下方验收与反向变异记录证明其仍能识别错误。

| 行为                               | 原来的测试                               | 为什么不补                             | 风险                                           |
| ---------------------------------- | ---------------------------------------- | -------------------------------------- | ---------------------------------------------- |
| 展示卡片的专属排版、介绍文案和装饰 | 原卡片示例模型单测与外观场景中的展示元素 | 展示实现本身删除，不再是产品或插件契约 | 无运行时残留；外壳令牌及文字裁切继续验         |
| 示例模型自身的重复单测             | 原卡片示例模型测试文件                   | 原实现删除；保留机制级页面断言         | 新夹具行为必须由使用它的页面测试和变异验证约束 |

## 已定的默认

- 开发页面不装测试构建清单里的任何插件，包括保留的后台示例 `alice.demo-backend`：它跟两个夹具在同一张 `test-build.json` 里，设计 11.1 定了测试用插件只进测试构建。`apps/web/build.test.ts` 核对开发产物里三者都没有。
- 插件只能依赖 `sdk`、`ui`、`testkit`，夹具的渲染器契约测试用不了 `client-core` 的 `startWorkbench`。为了经加载器装夹具真实入口，`testkit` 的 `createTestChatRenderers` 加一个可选的 `services` 参数（入口要等、跟渲染器无关的假服务，比如 `open`、`config`），根上补真实的组件和卡片类型登记表并在返回值里给出；只增不改，原有调用方不用动。
- 公共包（`sdk`、`config`、`client-core`）和页面存储的单测只借插件 id 当样本，统一用中性的 `alice.req-board/…`，不绑夹具名字；host 的配置生命周期测试装的是真夹具，保留 `alice.test-cards` 分类。

## 实施顺序与验证

1. 先提交本需求和覆盖分类。逐个示例迁移并删除，每步先运行改写测试观察缺失能力，再实现；对迁移后的测试做反向变异，恢复使用文件副本，不改写 Git 历史。
2. 先处理渲染器，再处理卡片及配置，最后处理设置布局；每份提交包括旧目录删除与对应依赖、测试、文档调整。共享接线必要时在前一步建立。
3. 定向跑所有改动测试文件；Chromium 无头跑受影响端到端。性能和桌面通道独立验证，使用临时数据目录，不抢焦点。运行 `pnpm typecheck`、`pnpm check:plugins`、`pnpm check:engine-name`、`pnpm check:style-tokens`，提交前检查引擎名。
4. 本任务由维护者安排最终 `check:merge`，不运行 `check:quick`，不推送、不合入长期分支。0113 先合后，merge 最新 `origin/alpha`，不 rebase；验证后填本节记录并交付审核。

## 验收记录

验证日期：2026-12-07。所有浏览器测试无头，host 与桌面使用临时数据目录；测试日志、变异脚本及性能 JSON 均留在仓库外。

| 验收标准       | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 删除与清理  | 全仓扫描旧目录名、旧插件 id 和旧命名空间零匹配；三个旧目录的跟踪文件全部删除。`pnpm-lock.yaml` 仅替换工作区 importer，无新增第三方包；插件基线删除三项共五处，knip 删除旧卡片动态导入白名单                                                                                                                                                                                                                       |
| A2 构建与清单  | `apps/web/build.test.ts`「开发构建不装测试构建的插件表：没有卡片夹具、设置夹具和后台示例」「正式构建的产物里有对话插件…」「测试构建的产物里有卡片夹具…」；`tests/e2e/canvas-shell/plugins.spec.ts` 精确核对第三方角色、默认启停与出厂列表；插件合规检查核对清单与入口                                                                                                                                             |
| A3 外壳契约    | `tests/e2e/canvas-shell/card-contracts.spec.ts` 未保存标记、保存与关闭确认、清零菜单、焦点快捷键、五种错误隔离；`cards.spec.ts`、`tabs.spec.ts`、`canvas.spec.ts`、`card-states.spec.ts`、`rail.spec.ts`、`locale.spec.ts`、`edit-menu.spec.ts` 原交互断言；`tests/desktop/window-chrome.spec.ts` 两条标题栏及拖动区域用例                                                                                        |
| A4 打开路由    | `tests/e2e/canvas-shell/open-routing.spec.ts` 全部 11 条，包含「默认新增后固定…」「没声明过的场景被拒…」「后台画布发起的打开…」「目标卡在视口外…」；路由拒绝原因被破坏时原断言失败                                                                                                                                                                                                                                |
| A5 存储与性能  | `tests/e2e/storage/restore.spec.ts`、`repair.spec.ts`、`multi-tab.spec.ts`、`write-failures.spec.ts`、`versions.spec.ts` 的全部行为；`tests/desktop/storage.spec.ts` 安全上下文、重启、退出前冲刷、延迟回复及超时四条；两个性能文件三条改前/改后均通过，数值见下表                                                                                                                                                |
| A6 第三方设置  | `tests/e2e/settings/settings.spec.ts`「装上一个登记了设置的插件…」「往右开五张…」；三种页签均核对最近的分组标题为「组件」，保留初始路径、多列几何、出错隔离、Esc 逐层收起和停用回通用                                                                                                                                                                                                                             |
| A7 渲染器契约  | `tests/fixtures/plugins/test-cards/src/client/renderers.test.tsx` 四条，经加载器装夹具真实入口 `./index.ts`，自带替身渲染器 `priority` 更高：第三方替换与用户指定、单条失败回退、三次失败后范围内停用与兜底、answer/insertText 与卸载撤登记；探针限定专用输入，普通对话内容仍交给产品渲染器                                                                                                                       |
| A8 插件配置    | `tests/e2e/settings/saved-settings.spec.ts`「插件设置开关落盘，重开读回，手改文件同步到页面」「第三方插件的配置组件不能写核心分类：被拒，general.json 原样不动」；`settings.spec.ts`「插件配置写入失败显示在卡内，不产生未处理错误」；`apps/host/src/config-service.test.ts` 的真实进程与进程内「停用 reset 订阅且文件保留，重订 NOT_FOUND，再启用读回」；`apps/web/src/test-hook.test.ts` 风险等级及未连接写失败 |
| A9 生命周期    | `tests/e2e/settings/plugins-tab.spec.ts` 的完整列表、详情、启停占位与恢复、手改启停、不兼容、后台失败、安全模式持久化用例；`tests/e2e/plugin-link/halves-link.spec.ts` 回归双 host、契约不匹配、未安装、离线与拒绝，后台示例源码未改                                                                                                                                                                              |
| A10 证据与门禁 | 最终 12 个改动单测文件共 142 条、20 个 Chromium 文件共 170 条通过；桌面两个文件 6 条通过，性能改前/改后各 3 条通过；以下 14 项变异全部失败，随后恢复源码，工作区不保留变异                                                                                                                                                                                                                                        |

### 红灯与反向变异

新渲染器未登记时 3 条失败；新配置分类及组件缺失时 host 生命周期与钩子共 4 条失败；设置布局未登记时页面验收失败；开发构建仍装夹具时产物排除断言失败。越权命令未提供时得到非权限错误；第三方写核心分类 `general` 必须得到 `PERMISSION_DENIED`，且 `config/general.json` 原样不动。

每项变异在已提交代码上进行，先保存在仓库外的副本，再改源码、跑用例，最后原样写回；不用 Git 恢复命令。

| 故意破坏的行为               | 抓住它的测试与结果                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 第三方与自带渲染优先级反转   | `renderers.test.tsx`「装上就替换…」找不到夹具渲染结果，失败                                                                                                |
| 连续失败停用次数从 3 改为 4  | 同文件「同一张卡里出错 3 次…」实际只有 3 条用自带，期望 4 条，失败                                                                                         |
| 第三方设置归入系统组         | `settings.spec.ts`「装上一个登记了设置…」页签分组/排列断言失败                                                                                             |
| 配置写操作跳过身份检查       | `saved-settings.spec.ts` 越权用例得到 `allowed` 而非 `PERMISSION_DENIED`，失败；去掉错误码断言后 `general.json` 多出 `startup`，同样失败（见审核回归记录） |
| 路由拒绝返回错误原因         | `open-routing.spec.ts`「没声明过的场景被拒…」实际与 `undeclared-kind` 不同，失败                                                                           |
| 保存页签内容时改存空对象     | `restore.spec.ts`「刷新后一切照旧…」恢复后的内容对不上，失败                                                                                               |
| IndexedDB 不写页签内容       | `indexed-db-storage.test.ts`「写进去的一批原样读回来…」直接读库不符，失败                                                                                  |
| 快捷键清单不使用卡片类型标题 | `shortcut-catalog.test.ts` 实际 id 与期望「看板」不符，失败（换中性 id 后重跑）                                                                            |
| 修复后总标记为干净           | `repair.test.ts` 两条清扫资格断言失败                                                                                                                      |
| 插件配置误存到核心目录       | `definition.test.ts` 路径与 schema 引用断言失败                                                                                                            |
| 取消组件 id 校验             | `sdk.test.ts` 五条非法输入断言失败                                                                                                                         |
| 放过插件跨包依赖             | `check-dependencies.test.ts` 六条断言失败，含真实脚本退出码                                                                                                |
| 样式扫描跳过测试夹具         | `check-style-tokens.test.ts` 扫描范围断言失败                                                                                                              |
| 测试夹具改动被当成文档       | `affected.test.ts` 该路径必须选择全量的断言失败                                                                                                            |

### 审核回归记录

验证日期：2026-12-07。处理审核意见后在本分支上逐项核对；每项变异都先把源码存到仓库外的副本，改完跑用例，再从副本原样写回，没用 Git 恢复命令，跑完 `git status` 只剩本次要提交的改动。

| 审核意见                     | 改法                                                                                                                                                                            | 去掉保护后哪个测试变红                                                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 渲染器契约测试装的是现拼模块 | `renderers.test.tsx` 改装 `./index.ts`，经 `createTestChatRenderers` 的加载器                                                                                                   | 删掉夹具入口里的 `registerRenderers(ctx)`：「装上就替换 tool.edit 的显示…」「它画某一条时抛错…」「请求渲染器拿到框架给的 answer…」3 条失败      |
| 分不出按角色排还是按 id 排   | 自带替身渲染器 `priority: 100`                                                                                                                                                  | 排序去掉「出厂排在第三方后面」：「装上就替换…」「它画某一条时抛错…」2 条失败；同一变异下去掉 `priority` 则 4 条全绿，证明加优先级之前确实抓不住 |
| 越权用例的文件断言等于没查   | 夹具命令 `writeCoreConfig` 写核心分类 `general`；`saved-settings.spec.ts`「第三方插件的配置组件不能写核心分类：被拒，general.json 原样不动」先写好 `general.json`、最后比对原文 | 客户端配置服务的写权限检查去掉：错误码收到 `allowed`，失败；再在副本里去掉错误码断言，`general.json` 多出 `"startup": "first-canvas"`，失败     |
| 开发构建                     | `build.test.ts` 用例挪进「浏览器端页面的构建」，并核对后台示例                                                                                                                  | `vite.config.ts` 改成非正式构建都生成插件表：「开发构建不装测试构建的插件表…」失败；后台示例的标记由测试构建那条正向核对                        |
| 换中性 id                    | 见「已定的默认」                                                                                                                                                                | 快捷键清单不用卡片类型标题：`shortcut-catalog.test.ts`「组件没起名字：用指向它的卡片类型的名字…」失败                                           |

其余意见是注释、标题、导入和文档：构建注释改成仅测试构建装夹具插件；插件表的标识符按 `test-build.json` 改成 `test-plugins` 一族（虚拟模块、导出、常量、函数），全仓搜旧名零残留；`test-hook.test.ts` 配置写失败用例按真实验的卡片夹具改标题、去掉用不上的参数；渲染器视图的两个常量改回由视图导出；`settings.spec.ts` 两条导入合并；夹具入口的注释按现在登记的东西写；夹具配置模型两条命令直接写全；0002、0007、0029 引用的用例名按真实名字改对。

期间合入最新 `origin/alpha`（0113，`b55d748`），`docs/architecture.md` 的包表冲突两边都留；并入后 `pnpm typecheck`、`pnpm check:plugins`、`pnpm check:engine-name` 通过，0113 的 `tests/e2e/platform-clipboard.spec.ts` 在 Chromium 上 5 条通过。

处理完的检查：`pnpm typecheck`、`pnpm check:plugins`、`pnpm check:engine-name`、`pnpm check:style-tokens`、`pnpm check:unused`、`pnpm check:duplication`、`pnpm check:deps` 通过；浏览器单测 119 个文件 1137 条（`packages/testkit`、全部 `plugins`、`tests/fixtures/plugins` 及本轮改到的公共包和页面单测）、Node 单测 5 个文件 41 条（`apps/web/build.test.ts`、`packages/testkit`）通过；Chromium 端到端 `saved-settings.spec.ts`、`settings.spec.ts`、`plugins.spec.ts`、`card-contracts.spec.ts`、`plugins-tab.spec.ts`、`platform-clipboard.spec.ts` 共 42 条通过。性能用例本身没改；它们依赖的 `apps/web/vite.config.ts` 只做了标识符的机械改名，测试构建生成的插件表内容不变，所以没有重跑性能，要不要重跑由维护者定；没有跑 `check:quick`、合并门槛和 WebKit，由维护者执行。没遇到负载型偶发。

### 性能对照

改前为 `origin/alpha` 的 `5e0e614`，使用仓库外 `git archive` 副本并正常离线安装依赖；改后为本分支 `9ee6699`。均为 Chromium 无头、单 worker，未修改阈值或卡片/页签数量。改前开跑负载 2.03，改前结束后 4.17，等待回落至 2.28 才跑改后。

| 指标                           | 改前           | 改后           |
| ------------------------------ | -------------- | -------------- |
| 拖动帧间隔 p95 / 最长          | 16.7 / 16.8 ms | 16.8 / 16.8 ms |
| 缩放帧间隔 p95 / 最长          | 16.7 / 16.8 ms | 16.7 / 16.8 ms |
| 跨 8 屏滚动帧间隔 p95 / 最长   | 16.8 / 16.8 ms | 16.7 / 16.8 ms |
| 20 卡、每卡 3 页签冷启动中位数 | 41.6 ms        | 41.8 ms        |

帧间隔判断沿用既有空闲基线和时间戳精度余量，最长帧门槛 50 ms，冷启动门槛 300 ms。改前带文件路径的锁包装实际取轻锁，但开始前确认无其他测试进程，并与其他开发线明确独占窗口；改后改用同样三条用例的名称筛选，取得机器重锁。两轮各三条通过，结束后已通知协调方和并行开发线释放窗口。

### 合并前自查

- 夹具配置只有自身一类；越权测试写的是真实存在的核心分类 `general`，不新增或登记别人的配置。
- 模型、视图、声明和测试各在其归属位置，旧展示实现和基线项删除，无兼容层、无 lint 豁免。
- 不增加第三方依赖，不更改性能门槛，公共机制断言不削弱。
- 本任务按协调安排不运行 `check:quick`、不推送、不合入长期分支；最终 `check:merge` 由维护者执行。

最终检查：`pnpm typecheck`、`pnpm check:plugins`、`pnpm check:engine-name`、`pnpm check:style-tokens`、`pnpm check:deps`、`pnpm check:unused`、`pnpm check:duplication`、`pnpm check:hygiene` 全部通过。每次提交均经过格式化、lint、密钥、空白字符及提交信息钩子。没有运行 `check:quick`、完整合并门槛或 WebKit；合并门槛由维护者执行。未遇到需单独复跑的负载型偶发。
