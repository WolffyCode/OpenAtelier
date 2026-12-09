# 0164 testkit 补两个帮手：新对话的输入框、按界面字号贴外观

> **状态：** 已完成
> **分支：** `test/testkit-input-and-appearance`

## 背景

- `@openatelier/testkit/e2e` 的 `chatInput`、`focusInput` 只认已有对话的输入框（「接着聊」「也可以直接说…」），认不出新对话的（「说说要做什么」）。agent对话框的端到端里聚焦新对话的输入框只好自己写一段 `focus({ preventScroll: true })`（`plugins/chat/e2e/chat-card.spec.ts`），外观端到端借 `tests/e2e/` 里 `WorkbenchPage` 的帮手。
- 浏览器单测要看「界面字号最小、最大时」的样子，没有现成的帮手：`plugins/chat/src/client/views/chat-view.test.tsx` 自己挑了三个令牌（`--oa-text-sm`、`--oa-text-xs`、`--oa-row`）往根上写，「提供方最短 4.5em」又照字号公式算了一遍。外观运行时多贴一个令牌、公式换了，这里不会跟着变。

## 用户场景

1. 写 agent对话框端到端的人，用 `draftInput(page)` 找新对话的输入框，用同一个 `focusInput` 不滚动地聚焦新对话或已有对话的输入框，不再自己写聚焦。
2. 写浏览器单测的人要看界面字号 20 时的样子，调 `pasteTestAppearance({ uiFontSize: 20 })`，拿到的令牌跟页面上外观运行时贴的一样，测完调它交回的函数换回默认外观。

## 验收标准

- [x] testkit 新增新对话输入框的定位 `draftInput`，`focusInput(page, input?)` 能聚焦它；`chat-card.spec.ts`、`tests/e2e/chat-appearance/chat-scenes.ts` 里自己写的聚焦换成 `focusInput`，自己写的「说说要做什么」定位换成 `draftInput`。
- [x] testkit 新增浏览器单测用的 `pasteTestAppearance(written)`：按外观配置的写法给值，经外观运行时同一套解析和 `appearanceStyleText` 贴整份令牌，返回换回原来那份的函数；贴几次页面上都只有一个测试外观 `<style>`。浏览器单测默认贴的那份外观也走它。
- [x] `chat-view.test.tsx` 的 `sizeTokensAt`、`applySizeTokens` 删掉，改用 `pasteTestAppearance`；「提供方最短」按元素自己的字号量，不再照公式算。
- [x] `docs/testing.md`、`docs/architecture.md` 写明新帮手在哪、什么时候用。

## 按推荐定的

| 问题                                    | 定为                                                                                                                                                                                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 新对话的输入框另起一个定位帮手          | 另起 `draftInput`，`chatInput` 还是只认已有对话的。试过让 `chatInput` 三种提示字都认：分叉的用例里原对话和分叉出的新对话同时在页面上，一下认出两个、用例挂了；分开认，用例写的就是自己要的那一个 |
| `focusInput` 怎么认新对话               | 加第二个参数 `input`，不给是 `chatInput`：现有调用不用改                                                                                                                                         |
| 贴外观的帮手放哪                        | testkit 新开子路径 `@openatelier/testkit/dom`：它要碰 `document`，主入口会被插件模型的测试带进核心类型检查面（没有 DOM）。只放「浏览器单测里碰页面」的帮手                                       |
| 叠一个新 `<style>` 还是换原来的         | 换原来那个（浏览器单测启动时贴的默认外观）：同一层级的 `:root{…}` 叠两份要看先后，换文字只有一份；交回的函数把文字换回去                                                                         |
| 只贴字号还是贴整份                      | 整份：跟页面一样经 `appearanceStyleText` 拼，令牌多了少了都跟着走；系统深浅固定深色（只做深色）                                                                                                  |
| `blank-tab.test.tsx` 里往根上写超大字号 | 不换：那条测的是「字号大到离谱时名字不撑破」，用的是故意超出范围的值，不是某个界面字号下的外观                                                                                                   |

## 验收记录

| 验收标准                              | 怎么验的                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `draftInput`、`focusInput` 聚焦新对话 | `plugins/chat/e2e/chat-card.spec.ts`「从 agent对话树开的新对话选了目录、没发就刷新…（需求 0136）」改用 `focusInput(page, input)` 后照常发出第一条；同文件四处「说说要做什么」和 `tests/e2e/chat-appearance/chat-scenes.ts` 的空对话场景改用 `draftInput`，`chat-card.spec.ts` 全部和 `tests/e2e/chat-appearance/chat-box.spec.ts` 在 Chromium 上过。「一轮说完分叉…（需求 0063）」守住了 `chatInput` 只认已有对话的（试过三种都认时它认出两个、挂了） |
| `pasteTestAppearance`                 | `packages/testkit/src/dom/test-appearance-style.test.ts`：贴上的 `--oa-text-sm`、`--oa-row` 跟外观运行时在界面字号最大时算的一样，换回后是默认的；贴两次页面上只有一个测试外观 `<style>`。浏览器单测的默认外观（`default-appearance.ts`）改成调它，`packages/testkit`、`plugins/chat` 的单测 62 个文件 468 条都过                                                                                                                                     |
| `chat-view.test.tsx` 换掉手写版       | `sizeTokensAt`、`applySizeTokens` 删了；「界面字号 10 / 21：放不下时也是先截模型提供方…」改用 `pasteTestAppearance({ uiFontSize })`，提供方最短按段自己算出来的字号乘 4.5em 量，两条都过                                                                                                                                                                                                                                                              |
| 文档                                  | `docs/testing.md`「测试纪律」加一条；`docs/architecture.md` 的 `testkit` 一行写上 `@openatelier/testkit/dom`                                                                                                                                                                                                                                                                                                                                          |
