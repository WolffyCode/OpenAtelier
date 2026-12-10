# 0231 只支持 Chromium：删掉 WebKit 测试和只为 WebKit 写的代码

> **状态：** 进行中
> **分支：** `test/drop-webkit`

## 背景

OpenAtelier 的 Mac 客户端是 Electron，也就是 Chromium；网页版只认 Chromium 内核的浏览器。维护者 2026-12-10 定下只支持 Chromium，原话是「WebKit 相关的测试和只为 WebKit 写的代码一起删掉」（决定记在 [decisions/0004](../decisions/0004-chromium-only.md)）。

到这次为止，WebKit 占着几样东西：

- 端到端、存储单测、性能测试各有一组 WebKit，合并后检查和 `check:all` 都要跑它们；
- 端到端的帮手里有两套只为 WebKit 加的绕法：负载尖峰时整段收不到鼠标输入就整条重跑一次（0007），以及窗口被系统挪了就重做那一步移动（0097、0230）；
- 合并后检查时不时被这两类 WebKit 偶发挡一下，每次都要人去判是不是偶发。

这些代码不删，就得一直维护。本需求把它们连同测试、门禁、文档一起删干净。产品行为不变。

## 范围

**删：** 下面「删除清单」里的每一项。判断一段代码是不是只为 WebKit 写的，看的是注释、提交记录和当初的需求文档，依据逐条写在清单里。Chromium 也要用的留着。

**留：**

| 留下的                                                                                                                           | 理由                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CSS 里的 `-webkit-` 前缀（`-webkit-app-region`、滚动条伪元素、`-webkit-line-clamp` 等）和测试里读它们的地方                      | Chromium 自己就用这些带前缀的名字                                                                                                                                                                                                                                                                   |
| `webkitGetAsEntry`（`plugins/chat` 拖文件夹进来）                                                                                | Chromium 照样只提供这个名字                                                                                                                                                                                                                                                                         |
| `scripts/check-css-modules.ts` 认 `@-webkit-keyframes`                                                                           | 是在解析 CSS 写法，跟跑在哪个浏览器无关                                                                                                                                                                                                                                                             |
| 0189 镜头动着时页签条 `overflow-x: hidden`（`card.module.css`）和专为它设的 `data-camera-moving` 标记（`canvas-hooks.ts`）、单测 | 当初的理由写的是 WebKit，但 Chromium 一样：无头 Chromium 里 30 个能滚的页签条合成出 64 层，改成 hidden 只有 4 层（设备像素比 1、2 一样，审核时用 CDP LayerTree 量的）。60 Hz 下帧间隔 p95 贴着 16.7 的上限，量不出这多出的约 60 层，120 Hz 的屏和更弱的机器上可能露出来。注释改成跟浏览器无关的说法 |
| 存储的「连接断了」（`connection-lost`）这一类写失败                                                                              | Chromium 一样会遇到：连接被浏览器关掉时有 `close` 事件，关掉后再开事务报 `InvalidStateError`；已有的单测就在 Chromium 里跑。只把注释里「WebKit 的存储进程被杀」改成跟浏览器无关的说法                                                                                                               |

**不动：** `plugins/*` 冻结中，一个文件都不改。插件里跟 WebKit 有关的地方原样留着，等插件改造时再清：

| 位置                                                   | 是什么                                                                                                     |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `plugins/chat/e2e/chat-card.spec.ts` 约 531～560 行    | 按 `browserName === 'chromium'` 分的剪贴板分支；只剩 Chromium 后 else 那半边不会再走到                     |
| `plugins/files/src/client/views/row-drag.ts:3`         | 注释说「不用浏览器的拖放：WebKit 的拖放跟 Mac 客户端拖文件进来那一套搅在一起」，理由要按 Chromium 重新核对 |
| `plugins/agent-tree/src/client/views/cli-icons.tsx:80` | `fill` 属性是给不认 `light-dark()` 的浏览器（Safari 17.5 以前）留的退路                                    |

已经合进去的旧需求文档是历史记录，不改。

## 删除清单

按提交分块，审核时可以一块一块看。

**第一块：测试项目和门禁、整条重跑和重做一步**（`test: 0231 去掉 WebKit 的测试项目和门禁……`）

| 删了什么                                                                                                                                                                                                                                                                                                      | 依据                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playwright.config.ts` 的 `webkit` 项目；`vitest.config.ts` 的 `browser-webkit` 项目和 `WEBKIT_TEST_FILES`；`package.json` 的 `test:webkit`、`test:e2e:webkit`。性能测试的 WebKit 组跟着没了：`playwright.perf.config.ts` 继承这里的项目                                                                      | WebKit 的测试本身                                                                                                                                              |
| `test:e2e:chromium`、`test:unit`，门禁改用 `test:e2e`、`test`；`test:coverage` 不再带 `--project`                                                                                                                                                                                                             | 只剩一个浏览器项目以后，它们跟 `test:e2e`、`test` 跑的是同一件事。`test:unit` 的 `--project browser --project node` 是 40d0922e 为了把 WebKit 项目排除在外加的 |
| `scripts/lib/gate-plan.ts` 的「WebKit 单测」「WebKit 端到端」两项；`check:all` 从 19 项变 17 项，合并后检查只剩 Mac 客户端（门槛挑着跑时再补全量）；`gate-plan.test.ts` 跟着改，删掉「脚本里的 `--project` 要写成 `--project=…`」那条（那个脚本没了）                                                         | WebKit 的门禁                                                                                                                                                  |
| 负载尖峰时整段收不到鼠标输入就整条重跑：`scripts/e2e.ts`、`scripts/e2e-stall-reporter.ts`、`scripts/lib/pointer-stall.ts` 和它的单测、Playwright 配置里的报告器；`test:e2e` 改成 `node scripts/with-machine-lock.ts playwright test`                                                                          | 0007 的排查记录和 `testing.md` 原文：挂的「每次都在 WebKit」。删完 `e2e.ts` 只剩拿锁、跑 Playwright，跟 `with-machine-lock.ts` 一模一样                        |
| 窗口被系统挪了就重做一步移动：`scripts/lib/pointer-shift.ts` 和它的单测、`scripts/e2e-pointer-shift-reporter.ts`、`tests/e2e/canvas-shell/synced-mouse.spec.ts`，同步鼠标里重做、标注的那部分                                                                                                                 | 0097、0230 的需求文档：见到的全是无头 WebKit                                                                                                                   |
| `apps/web/src/storage/environment.test.ts`「WebKit 项目真的跑在 WebKit 里……」                                                                                                                                                                                                                                 | 守的是 WebKit 项目，项目没了                                                                                                                                   |
| 现行文档里的 WebKit：`CLAUDE.md`、`README.md`、`docs/testing.md`、`docs/development.md`、`.agents/skills/merge-to-alpha`、`lefthook.yml`、`scripts/check.ts` 等的说明、`tests/fixtures/plugins/demo-backend/README.md`；`docs/architecture.md` 写明只支持 Chromium；加 `docs/decisions/0004-chromium-only.md` | 维护者的决定                                                                                                                                                   |

**第二块：只为 WebKit 写的退路和分支**（`refactor: 0231 删掉只为 WebKit 写的退路和分支`）

| 删了什么                                                                                                                                                                                                             | 依据                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `apps/web/src/storage/browser-platform.ts` 没有 `requestIdleCallback` 时「过一秒再做」的退路；`tests/e2e/storage/storage-page.ts` 里对应的退路                                                                       | 注释原文「WebKit 没有 requestIdleCallback」；Chromium、Electron 都有          |
| 端到端里按 `browserName === 'chromium'` 分的剪贴板分支，只留 Chromium 那条（`tree.spec.ts`、`picker-ui.spec.ts`、`file-tree.spec.ts`、`platform-clipboard.spec.ts`）                                                 | 注释原文「WebKit 不能自动授予读剪贴板的权限」                                 |
| `frame-timing.ts` 里 WebKit 的时间戳取整（1 毫秒），`frameLimitOf` 不再收 `browserName`                                                                                                                              | 注释原文：Chromium 0.1 毫秒，WebKit 1 毫秒                                    |
| `workbench-page.ts` 的 `camera()` 里「先留 6 位有效数字」那一步，退回只按小数点后 6 位取                                                                                                                             | c590fcbe：「WebKit 的 transform 矩阵按单精度存……WebKit 上设置那条不再对不上」 |
| 注释里的 WebKit：存储的「连接断了」（`platform.ts`、`indexed-db-storage.ts`，逻辑不动，见上面「留」）、`BOX_TOLERANCE_PX`、`tree-appearance.spec.ts` 的取整（Chromium 布局同样按 1/64 像素）、`open-routing.spec.ts` | 只是说法，Chromium 照样成立的保留                                             |

**第三块：只在 WebKit 上量过的性能优化和 Safari 退路**（`refactor: 0231 删掉只在 WebKit 上量过的性能优化和 Safari 退路`）

| 删了什么                                                                                                   | 依据                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `canvas.module.css` 的 `.snapGuides:empty { display: none }`                                               | bca5c3fb 标题「WebKit 捏合最长一帧从 37 变到 60～70」                                                                      |
| `island.module.css`「不加 backdrop-filter」注释里 WebKit 那半句（本来就没有代码）                          | 0195 的理由只量了 WebKit                                                                                                   |
| `tab-name.tsx` 认输入法选字的 `keyCode === 229`，只看 `isComposing`；单测改成钉住只看 `isComposing` 的约定 | 注释原文「Safari 在输入法选字时按 ↩，keydown 的 isComposing 可能是 false」。Chromium 选字那一下 ↩ 的 `isComposing` 是 true |
| `window-full-screen.ts` 的 `navigator.keyboard?.lock(...)`：类型改成必有、直接调                           | 注释原文「Safari 没有」                                                                                                    |
| `runsInGesture` 的理由（`packages/sdk/src/model.ts`、`docs/plugins.md`）去掉 Safari，功能不动              | Chromium 的用户激活同样只管几秒，这个机制照样要                                                                            |

**第四块：lint 规则 `openatelier/e2e-synced-pointer`**（`chore: 0231 删掉 lint 规则……`）

| 删了什么                                                                     | 依据                                                                                                  |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `scripts/lint-rules/plugin.ts` 的规则和它的单测、`.oxlintrc.json` 的两处配置 | 它逼端到端一律走同步鼠标，同步鼠标下一块删。先删规则，改回 `page.mouse` 的那一块才过得了提交时的 lint |

**第五块：同步鼠标**（`test: 0231 删掉同步鼠标……`）

| 删了什么                                                                                                                                                                                                                                                     | 依据                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `tests/e2e/canvas-shell/synced-mouse.ts`（`SyncedMouse`、`installPointerLog`）、`WorkbenchPage.mouse`；端到端里 `workbench.mouse` 一律改成 `workbench.page.mouse`（这一块共改 19 个文件、94 处调用）；`testing.md`「按坐标操作鼠标走 `workbench.mouse`」那条 | 0007：WebKit 里 `page.mouse` 不等页面处理完就返回，那 10 遍全量挂的 4 次全在 WebKit。Chromium 的 `page.mouse` 等页面处理完才返回 |

**另外一处：** `appearance-tab.spec.ts` 读回界面字体的正则原来单双引号都收（「WebKit 读回来时把引号规范成双引号」），单跑确认 Chromium 原样保留单引号后只认单引号。

## 验收标准

- [ ] Playwright 只有一个 `chromium` 项目，Vitest 没有 WebKit 项目；`package.json` 里没有 `test:webkit`、`test:e2e:webkit`。
- [ ] 门禁里没有 WebKit：`check:all` 是 13 项静态检查加单测和覆盖率、Chromium 端到端、引擎契约和主链路验收、Mac 客户端，共 17 项；合并后检查只跑 Mac 客户端，门槛挑着跑时再补全量；`gate-plan.test.ts` 守住这两条。
- [ ] 端到端没有整条重跑这回事：任何失败都直接算挂。
- [ ] 删除清单里的每一项都删了，依据写在清单里；留下的写了理由。
- [ ] 现行文档（`CLAUDE.md`、`README.md`、`docs/testing.md`、`docs/development.md`、`docs/architecture.md`、`lefthook.yml` 的注释、`.agents/skills/`）只写「只支持 Chromium」，不留跟 WebKit 的对照；`docs/decisions/` 加一条浏览器支持的决定。
- [ ] 除了「留」和「不动」两张表里的，仓库里没有别处还提到 WebKit。
- [ ] 删完以后 Chromium 照样稳：`pnpm check:quick` 过；全量 Chromium 端到端连跑 3 遍、每遍都经机器锁，3 遍全过，不重试。
- [ ] 删掉 `.snapGuides:empty` 以后，`test:perf:canvas` 跟 `alpha` 在同一次机器锁里交替跑（每边至少两趟），Chromium 的 p95 和最长一帧不比 `alpha` 差。
- [ ] 改页签名时用中文输入法选字，按 ↩ 选字不会被当成「确定」，选完字再按 ↩ 才保存。单测钉住只看 `isComposing` 的约定（Chromium 给的事件形状）；合进来以后由维护者在浏览器调试页里用中文输入法手验一次。

## 验收记录

| 验收标准                                  | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 只有 Chromium 项目，没有 WebKit 的命令    | `playwright.config.ts`、`vitest.config.ts`、`package.json` 的改动（第一块提交）；`pnpm test:e2e` 跑出来的每条都是 `[chromium]`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 门禁里没有 WebKit                         | `scripts/lib/gate-plan.test.ts`「check:all：全部，含引擎那一套和 Mac 客户端」（13 项静态检查 + 单测和覆盖率、Chromium 端到端、引擎契约和主链路验收、Mac 客户端，共 17 项）、「门槛是全量跑的：只跑 Mac 客户端」「门槛是挑着跑的……补跑全量……」                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 端到端没有整条重跑                        | `scripts/e2e.ts`、停摆报告器都删了，`test:e2e` 是 `node scripts/with-machine-lock.ts playwright test`，`retries: 0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 删除清单逐项有依据，留下的有理由          | 上面「删除清单」「范围」两节                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 现行文档只写「只支持 Chromium」，加了决定 | 第一、二、三、五块提交里的文档改动；`docs/decisions/0004-chromium-only.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 别处不再提到 WebKit                       | `git grep -n -i 'webkit\|safari'`（去掉 `pnpm-lock.yaml` 和已合进去的旧需求文档）剩下的只有：`-webkit-` 前缀、`webkitGetAsEntry`、`webkitLineClamp`、`check-css-modules.ts` 认 `@-webkit-keyframes`、「不动」表里的三处插件、`plugins/file-picker` 单测里的示例文件名 `Safari.app`、本文和 decisions/0004                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 删完 Chromium 照样稳                      | 全量 Chromium 端到端连跑 3 遍，每遍都经机器锁（`pnpm test:e2e`），都没有重试：第 1 遍 338 条全过，用例 2.5 分钟（开跑到结束 153 秒，负载 8～10）；第 2 遍 338 条全过，2.6 分钟（155 秒，负载 10～13）；第 3 遍 338 条全过，2.8 分钟（311 秒，其中排机器锁等了别的 worktree 的快检，负载 13～20）。`pnpm check:quick` 在分支上全量跑，14 项全过（结果见批次报告）                                                                                                                                                                                                                                                                                                                                                                                                               |
| `.snapGuides:empty` 删掉以后不变差        | `test:perf:canvas` 只跑 Chromium（无头，60 Hz，设备像素比 1；量的时候 0189 那条也删着，审核后恢复了，见「留」），在同一次机器锁里交替跑 alpha 9c59219f、本分支、alpha、本分支（2026-12-10 04:08～04:18，负载 7～28），四趟各 7 条全过。画布三条（拖卡、改大小、平移、捏合；一路平移 9 屏；缩小时卡挂上来），每一项的帧间隔 p95 两边都是 16.7～16.8 毫秒。最长一帧大多是 16.8；偶尔掉一帧到 33 毫秒，两边都有：本分支第 1 趟平移 33.2（负载 27 时）、第 2 趟一路平移 33.4，alpha 第 2 趟目录树 10 万行滚动 33.3，各趟出在不同的项、没有一项连着两趟掉，没超过 50 毫秒的线。另外：目录树 5 万行第一次展开 alpha 18.9 / 17.0、本分支 16.8 / 14.6 毫秒；文件选择器 5000 项第一屏 alpha 49.2 / 42.8、本分支 35.0 / 43.8 毫秒；冷启动中位数 alpha 74 / 75.3、本分支 68.3 / 69.7 毫秒 |
| 输入法选字按 ↩ 不当确定                   | 单测 `tab-name.test.tsx`「输入法选字时按 ↩ 是选字、不算保存；选完字再按 ↩ 才保存（Chromium 给的事件形状）」，测试自己派发合成事件，钉住的是代码只看 `isComposing` 的约定：组字中的 ↩（`isComposing` 为 true）不发命令、焦点还在输入框，`compositionend` 之后的 ↩ 才发 `renameTab`。**合进来以后由维护者在浏览器调试页（5173）里用中文输入法改一次页签名手验**                                                                                                                                                                                                                                                                                                                                                                                                                  |
