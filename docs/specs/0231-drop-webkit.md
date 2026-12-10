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

| 留下的                                                                                                      | 理由                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CSS 里的 `-webkit-` 前缀（`-webkit-app-region`、滚动条伪元素、`-webkit-line-clamp` 等）和测试里读它们的地方 | Chromium 自己就用这些带前缀的名字                                                                                                                                                     |
| `webkitGetAsEntry`（`plugins/chat` 拖文件夹进来）                                                           | Chromium 照样只提供这个名字                                                                                                                                                           |
| `scripts/check-css-modules.ts` 认 `@-webkit-keyframes`                                                      | 是在解析 CSS 写法，跟跑在哪个浏览器无关                                                                                                                                               |
| 存储的「连接断了」（`connection-lost`）这一类写失败                                                         | Chromium 一样会遇到：连接被浏览器关掉时有 `close` 事件，关掉后再开事务报 `InvalidStateError`；已有的单测就在 Chromium 里跑。只把注释里「WebKit 的存储进程被杀」改成跟浏览器无关的说法 |

**不动：** `plugins/*` 冻结中，一个文件都不改。插件里跟 WebKit 有关的地方原样留着，等插件改造时再清：

| 位置                                                | 是什么                                                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `plugins/chat/e2e/chat-card.spec.ts` 约 531～560 行 | 按 `browserName === 'chromium'` 分的剪贴板分支；只剩 Chromium 后 else 那半边不会再走到                     |
| `plugins/files/src/client/views/row-drag.ts:3`      | 注释说「不用浏览器的拖放：WebKit 的拖放跟 Mac 客户端拖文件进来那一套搅在一起」，理由要按 Chromium 重新核对 |

已经合进去的旧需求文档是历史记录，不改。

## 删除清单

<!-- 实现中逐条补全：删了什么、依据 -->

## 验收标准

- [ ] Playwright 只有一个 `chromium` 项目，Vitest 没有 WebKit 项目；`package.json` 里没有 `test:webkit`、`test:e2e:webkit`。
- [ ] 门禁里没有 WebKit：`check:all` 是 13 项静态检查加单测和覆盖率、Chromium 端到端、引擎契约和主链路验收、Mac 客户端，共 17 项；合并后检查只跑 Mac 客户端，门槛挑着跑时再补全量；`gate-plan.test.ts` 守住这两条。
- [ ] 端到端没有整条重跑这回事：任何失败都直接算挂。
- [ ] 删除清单里的每一项都删了，依据写在清单里；留下的写了理由。
- [ ] 现行文档（`CLAUDE.md`、`README.md`、`docs/testing.md`、`docs/development.md`、`docs/architecture.md`、`lefthook.yml` 的注释、`.agents/skills/`）只写「只支持 Chromium」，不留跟 WebKit 的对照；`docs/decisions/` 加一条浏览器支持的决定。
- [ ] 除了「留」和「不动」两张表里的，仓库里没有别处还提到 WebKit。
- [ ] 删完以后 Chromium 照样稳：`pnpm check:quick` 过，全量 Chromium 端到端过。

## 验收记录

| 验收标准 | 怎么验的 |
| -------- | -------- |
