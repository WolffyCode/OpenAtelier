# 0148 对话的端到端帮手放进 testkit

> **状态：** 已完成
> **分支：** `feat/testkit-chat-e2e`

## 背景

agent对话框（需求 0135）和对话内容显示（需求 0139）都要写浅色主题下的端到端。渲染器画的东西只有真回合才有，假 host 摆不出时间线，所以两边都得照 `plugins/chat/e2e/chat-card.spec.ts` 的搭法：真 host、真引擎、本机的 CLI，模型走脚本化的假接口；再在页面上开 agent对话框、打字、批准。

这套帮手现在只写在 `chat-card.spec.ts` 文件开头。另一边照抄，重复代码门禁拦（10 行起算、阈值 0）；从 `plugins/chat` 导入又是插件互相引用。放到 `tests/e2e/` 下也不行：插件自己的端到端（`plugins/<名字>/e2e/`）只能按包名导入，相对路径跨出插件目录会被依赖边界检查拦下，`chat-card.spec.ts` 引用不到，自己那份就删不掉。

## 用户场景

1. 对话内容显示的负责人写端到端：`beforeAll` 里起一套真引擎的测试台，在 Node 这边起一个对话，页面上开一张 agent对话框（也能开 7 列的窄卡），切到浅色查有没有写死的颜色。
2. agent对话框的负责人写同样的端到端，用的是同一份帮手。
3. `chat-card.spec.ts` 用的也是这一份，原来开头那几十行没了，用例本身不变。

## 验收标准

- [x] `@openatelier/testkit/e2e` 导出：
  - 对话测试台 `startChatBed()`、`stopChatBed(bed)`、`ChatBed`（临时环境、host、无头客户端、hostId、事先开好的项目目录），`startConversation(bed, marker, replyText)` 在 Node 这边起一个对话、等它回完，交回这个对话的 `ConversationKey`；
  - 页面上通用的 `connectHost(page, host)`、`createCard(page, tab, size)`（`tab` 是空白页签或内容页签，跟画布命令收的一样）、`cardRoot(cardId)`、`WITHOUT_SCROLLING`；
  - agent对话框上的 `openChat(page, conversation, size?)`、`chatInput`、`focusInput`、`typeAndSend`、`modelSegment`、`chatDock`、`approveOnce`。
- [x] `plugins/chat/e2e/chat-card.spec.ts` 删掉自己的那份，改从 testkit 导入；用例一条不少，断言不变，照样全过。
- [x] `tests/e2e/file-picker/picker-page.ts` 的 `connectHost` 跟 testkit 那份一模一样，删掉，引用它的文件改从 testkit 导入；`picker-ui.spec.ts` 自己那份 `WITHOUT_SCROLLING` 也删掉、改从 testkit 导入；这些用例照样全过。
- [x] testkit 的端到端帮手跟 `tests/e2e/`、插件 `e2e/` 走同样的门禁：类型检查按端到端那一组（有 Node 和 DOM），不许 Playwright 自己滚画布、按坐标操作鼠标要等页面收到；不算单测覆盖率。
- [x] `docs/testing.md`「测试写在哪」写明这类帮手放哪。

## 设计

testkit 不在公开接口的那几个包里，但这是几个插件共用的测试接口，照样写清楚。

### 放哪、分几份

新开子路径 `@openatelier/testkit/e2e`（`packages/testkit/src/e2e/`），跟现有的 `.`（浏览器单测）、`./headless`（无头客户端）、`./node`（起 host 进程、假模型）并列。这一份只给 Playwright 那一侧用。

| 文件           | 放什么                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------- |
| `page.ts`      | 跟哪个插件都无关的：接 host、在画布左上角开一张卡、只选中一张卡的选择器、不许自动滚动的选项 |
| `chat-bed.ts`  | 真引擎的对话测试台和起对话，只在 Node 这边，跟界面无关                                      |
| `chat-page.ts` | agent对话框上的定位和操作                                                                   |

只收两个插件都用的。`chat-card.spec.ts` 自己才用的（标题栏右键菜单、读后台的对话、页面错误日志、开 agent对话树）留在它那里。浅色下整张卡的检查和空对话、活对话、长对话这些场景，是 agent对话框自己的界面知识，不进 testkit，放 `tests/e2e/chat-appearance/`，由 agent对话框的负责人管，对话内容显示在同一目录导入。

### 接口

```ts
// chat-bed.ts
export interface ChatBed {
  readonly environment: IsolatedEnvironment;
  readonly host: HostProcess;
  readonly client: HeadlessClient;
  readonly hostId: HostId;
  readonly workspace: Workspace;
}
export function startChatBed(): Promise<ChatBed>;
export function stopChatBed(bed: ChatBed | undefined): Promise<void>;
export function startConversation(
  bed: ChatBed,
  marker: string,
  replyText: string,
): Promise<ConversationKey>;

// page.ts
export const WITHOUT_SCROLLING: { readonly scroll: 'none' };
export function connectHost(page: Page, host: HostProcess): Promise<string>;
export function createCard(page: Page, tab: NewTab, size: CardSize): Promise<CreatedCard>;
export function cardRoot(cardId: string): string;

// chat-page.ts
export function openChat(
  page: Page,
  conversation: ConversationKey,
  size?: CardSize,
): Promise<CreatedCard>;
export function chatInput(page: Page): Locator;
export function modelSegment(page: Page, name: 'CLI' | '模型提供方' | '模型' | '强度'): Locator;
export function focusInput(page: Page): Promise<void>;
export function typeAndSend(page: Page, text: string, key?: string): Promise<void>;
export function chatDock(page: Page): Locator;
export function approveOnce(page: Page): Promise<void>;
```

- `openChat` 收 `ConversationKey`（哪台 host 上的哪个对话），不收测试台：参数不超过 3 个（门禁），也不绑死测试台，接假 host 的端到端也能用。`startConversation` 交回的就是这个 key，直接传给它。
- `connectHost` 原来在 `tests/e2e/file-picker/picker-page.ts`，`chat-card.spec.ts` 里也有一份几乎一样的。testkit 里再放一份就是重复，所以搬过来、删掉 picker-page 那份，引用它的 11 个文件改一行 import。
- `createCard` 的 `tab` 用 `client-core` 的 `NewTab`（这一份把它从 `client-core` 导出）：跟画布命令 `createCard` 收的是同一个类型，空白页签的卡也能开（agent对话框要先开空白卡、再从宫格加自己）。
- `chat-page.ts` 按中文名字找、认 agent对话框界面上的几处文字和测试标识，文件开头写明：那几处改了，由 agent对话框的负责人同步改这里。
- `WITHOUT_SCROLLING` 原来另有两份：`tests/e2e/file-picker/picker-ui.spec.ts` 那份这一份删掉、改从 testkit 导入；`tests/e2e/canvas-shell/workbench-page.ts` 那份 `tests/e2e/` 下几十个文件从它导入，又有几条线正在改那些目录，先不动，以后统一换过来。

### 配置

- `packages/testkit/package.json`：加 `./e2e` 导出和 `@playwright/test` 依赖。版本跟根目录一样，锁文件只多一条 importers 记录，不装新包。
- 类型检查：`tsconfig.client.json` 排除 `packages/testkit/src/e2e`，`tsconfig.e2e.json` 纳入它（有 Node 和 DOM 的类型）。
- lint：`.oxlintrc.json` 里端到端的两条门禁（`e2e-no-auto-scroll`、`e2e-synced-pointer`）也管它。
- 覆盖率：`vitest.config.ts` 排除它。它只在端到端里跑，跟入口文件一样。

### 考虑过、没选的

- 放 `tests/e2e/` 下的共用文件：插件端到端引用不到，`chat-card.spec.ts` 自己那份删不掉。
- 放 `@openatelier/testkit/node`：`chat-page.ts` 要 Playwright 的 `Page`、`Locator`，放进去会让 host 一侧的类型检查也得认 Playwright；测试台单独放进去又得分两个导入路径。
- 场景函数也收进 testkit：它们是 agent对话框的界面知识，改界面的人得来改公共层。

## 验收记录

| 验收标准                                        | 怎么验的                                                                                                                                                                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| testkit/e2e 导出这些帮手                        | `packages/testkit/src/e2e/index.ts`；`pnpm check:unused`（knip）认得 `./e2e` 导出、没有没人用的导出                                                                                                             |
| chat-card.spec.ts 改用 testkit，用例照过        | 用例改前改后都是 11 条、断言没动（`git diff` 里只有导入、删掉的帮手、`agentId` 换成 `conversation`）；Chromium 端到端 `plugins/chat/e2e` 全过                                                                   |
| picker-page 的 `connectHost` 删掉，引用它的照过 | `pnpm check:duplication` 没有重复；`picker-ui.spec.ts` 改从 testkit 导入 `WITHOUT_SCROLLING`；Chromium 端到端 `tests/e2e/file-picker`、`tests/e2e/file-tree`、`tests/e2e/settings`、`tests/e2e/appearance` 全过 |
| 门禁和覆盖率                                    | `tsconfig.e2e.json` 类型检查通过（`tsconfig.client.json` 不再含它）；`.oxlintrc.json` 端到端两条门禁的 `files` 带上它，lint 通过；`vitest.config.ts` 的覆盖率排除它                                             |
| testing.md 写明放哪                             | `docs/testing.md`「测试写在哪」                                                                                                                                                                                 |

另外：分支上 `pnpm check:quick` 全量通过。
