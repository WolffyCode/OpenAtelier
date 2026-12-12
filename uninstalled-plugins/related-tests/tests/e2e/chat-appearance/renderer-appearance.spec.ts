// 对话内容显示跟着外观走（需求 0139）：浅色主题下 agent对话框里渲染器画的东西没有写死的颜色，界面字号、内容字号
// 一大一小时字不被切。渲染器画的只有真回合才有，所以照对话主链路的搭法：真 host、真引擎、本机的 CLI，模型走脚本化
// 的假接口。每个场景用外观探针查整张 agent对话框
import { FONT_SIZE_LIMITS, LIGHT_THEME_ID, type JsonValue, type ThemeKind } from '@openatelier/sdk';
import {
  approveOnce,
  cardRoot,
  chatDock,
  connectHost,
  openChat,
  startChatBed,
  startConversation,
  stopChatBed,
  typeAndSend,
  WITHOUT_SCROLLING,
  type ChatBed,
} from '@openatelier/testkit/e2e';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { clippedTextsOf, expectAppearance, strayColorsOf } from '../appearance/token-probes.ts';
import { writeConfigFile } from '../settings/config-files.ts';
import {
  FONT_SIZE_EXTREMES,
  visitLiveScenes,
  visitLongScenes,
  type Inspect,
} from './chat-scenes.ts';

// 14×18 的卡整个放进窗口：请求卡、输入框都在屏幕里
test.use({ locale: 'zh-CN', viewport: { width: 1600, height: 1000 } });
// 几条用例共用一套后台：起一次真引擎要十几秒
test.describe.configure({ mode: 'serial' });

// 每条用例走七八个真回合，第一次画 Mermaid 还要加载库，每个样子还要查整张卡：时限放到三倍
test.beforeEach(() => {
  test.slow();
});

let bed: ChatBed;

test.beforeAll(async () => {
  bed = await startChatBed();
});

test.afterAll(async () => {
  await stopChatBed(bed);
});

/** 回复里的各种内容：代码块、能切成图的数字表格、Mermaid、文件和链接小标签、引用。 */
const RICH_REPLY = [
  '## 改动概览',
  '',
  '这次把 `src/chat-opening.ts:12` 拆出来了，见 [文档](https://example.com/docs)：',
  '',
  '```ts',
  'export const opening = 1;',
  '```',
  '',
  '| 版本 | 单测 | 端到端 |',
  '| --- | --- | --- |',
  '| 0.1 | 120 | 30 |',
  '| 0.2 | 180 | 42 |',
  '| 0.3 | 260 | 55 |',
  '',
  '```mermaid',
  'flowchart LR',
  '  A[发出] --> B{要批准?}',
  '  B -->|是| C[等你点]',
  '  note1[注释] -.- C',
  '```',
  '',
  '> 注意：草稿只在内存里。',
].join('\n');
// jest 没过的输出：命令那一行写「36 条过了，1 条没过」，点开有格子和想要、实际
const JEST_OUTPUT = [
  '  ● 加法 › 两个正数',
  '',
  '    Expected: 4',
  '    Received: 5',
  '',
  'Tests:       1 failed, 36 passed, 37 total',
  '',
].join('\n');
// 抛错的脚本：点开是调用栈
const CRASHING_SCRIPT = 'function slide() { throw new TypeError("读不到 animate"); }\nslide();\n';
const QUESTION = {
  question: '滑动要多快？',
  header: '速度',
  options: [
    { label: '0.56 秒 (Recommended)', description: '稳' },
    { label: '0.35 秒', description: '利落' },
  ],
  multiSelect: false,
};
// Mermaid 第一次要加载画图的库，慢；真引擎跑一轮、要批准在机器忙时也要好几秒
const DIAGRAM_WAIT = { timeout: 20_000 };
const TURN_WAIT = { timeout: 30_000 };

let markerCount = 0;

/** 每次用一个新的暗号，同一套后台里前一条用例的脚本不会被这一条接走。 */
function nextMarker(name: string): string {
  markerCount += 1;
  return `MARK_${name}_${String(markerCount)}`;
}

// 一轮说完，回合尾巴上写「工作了…」
const TURN_DONE = /^工作了/u;

/** 让假模型跑一条命令；要批准就批准；等这一轮说完（命令那一行折在工具组里，点开才看得到结果）。 */
async function runCommand(page: Page, card: Locator, command: string): Promise<void> {
  const turns = card.getByText(TURN_DONE);
  const finished = turns.nth(await turns.count());
  const marker = nextMarker('RUN');
  bed.environment.fakeModel.script({ whenUserSays: marker, reply: { kind: 'tool-call', command } });
  await typeAndSend(page, `run ${marker}`);
  await expect(chatDock(page).or(finished)).toBeVisible(TURN_WAIT);
  if (await chatDock(page).isVisible()) {
    await approveOnce(page);
  }
  await expect(finished).toBeVisible(TURN_WAIT);
}

/** 点开所有折着的工具组和每一行命令，露出测试结果、调用栈和输出。 */
async function expandAll(card: Locator): Promise<void> {
  // 时间线已经滚到最下面，上面的几行不在视野里：直接派发点击，不让 Playwright 去滚
  for (const group of await card.getByRole('button', { name: /^跑了 \d+ 条命令/u }).all()) {
    await group.dispatchEvent('click');
  }
  for (const row of await card.getByRole('button', { name: /^跑 /u }).all()) {
    await row.dispatchEvent('click');
  }
}

/** 让假模型要跑一条要批准的命令，等请求卡出来。 */
async function requestCommand(page: Page, command: string): Promise<void> {
  const marker = nextMarker('ECHO');
  bed.environment.fakeModel.script({ whenUserSays: marker, reply: { kind: 'tool-call', command } });
  await typeAndSend(page, `run ${marker}`);
  await expect(chatDock(page)).toBeVisible(TURN_WAIT);
}

/** 让假模型要一次工具（写文件、提问），等请求卡出来。 */
async function requestTool(
  page: Page,
  name: string,
  input: Readonly<Record<string, JsonValue>>,
): Promise<void> {
  const marker = nextMarker('ASK');
  bed.environment.fakeModel.script({
    whenUserSays: marker,
    reply: { kind: 'tool-use', name, input },
  });
  await typeAndSend(page, `ask ${marker}`);
  await expect(chatDock(page)).toBeVisible(TURN_WAIT);
}

/** 一个个摆出渲染器画的样子，每摆好一个调一次 `inspect`。页面要先接上 host（{@link applyAppearance}）。 */
async function visitRendererScenes(page: Page, inspect: Inspect): Promise<void> {
  const project = bed.environment.projectDirectory;
  await writeFile(join(project, 'jest.txt'), JEST_OUTPUT);
  await writeFile(join(project, 'crash.js'), CRASHING_SCRIPT);
  const conversation = await startConversation(bed, nextMarker('RICH'), RICH_REPLY);
  const { cardId } = await openChat(page, conversation);
  const root = cardRoot(cardId);
  const card = page.locator(root);
  await expect(card.getByRole('img', { name: '流程图' })).toBeVisible(DIAGRAM_WAIT);
  await inspect('富文本回复', root);
  // 表格可能在时间线视野外面：直接派发点击，不让 Playwright 去滚
  await card.getByRole('button', { name: '折线' }).dispatchEvent('click');
  await inspect('表格切成折线', root);
  await card.getByRole('button', { name: '柱状' }).dispatchEvent('click');
  await inspect('表格切成柱状', root);
  await runCommand(page, card, `cat ${join(project, 'jest.txt')}; exit 1`);
  await runCommand(page, card, `node ${join(project, 'crash.js')}`);
  await expandAll(card);
  await expect(card.getByText('36 条过了，1 条没过', { exact: true })).toBeVisible();
  await expect(card.getByText('TypeError', { exact: true })).toBeVisible();
  await inspect('展开的命令：测试结果、调用栈、输出', root);
  await requestCommand(page, `echo card >> ${join(project, 'shot.txt')}`);
  await inspect('要运行命令', root);
  await approveOnce(page);
  await requestTool(page, 'AskUserQuestion', { questions: [QUESTION] });
  await chatDock(page)
    .getByRole('button', { name: /0\.56 秒/u })
    .click(WITHOUT_SCROLLING);
  await inspect('提问卡', root);
}

/** 写好外观配置，等页面贴上。 */
async function applyAppearance(
  page: Page,
  appearance: {
    readonly theme?: string;
    readonly uiFontSize: number;
    readonly contentFontSize: number;
  },
  scheme: ThemeKind,
): Promise<void> {
  await writeConfigFile(bed.host, 'appearance', JSON.stringify(appearance));
  await connectHost(page, bed.host);
  await expectAppearance(page, { scheme, uiFontSize: appearance.uiFontSize });
}

/** 浅色下摆一遍 `visit` 的样子，每个样子查整张 agent对话框还有没有写死的颜色。 */
async function lightStrayColors(
  page: Page,
  visit: (inspect: Inspect) => Promise<void>,
): Promise<string[]> {
  const { fallback: uiFontSize } = FONT_SIZE_LIMITS.ui;
  const { fallback: contentFontSize } = FONT_SIZE_LIMITS.content;
  await applyAppearance(page, { theme: LIGHT_THEME_ID, uiFontSize, contentFontSize }, 'light');
  const findings: string[] = [];
  await visit(async (scene, root) => {
    findings.push(...(await strayColorsOf(page, root)).map((finding) => `${scene}：${finding}`));
  });
  return findings;
}

test('浅色：渲染器画的回复、图、命令、请求卡的颜色都来自主题令牌，没有写死的（需求 0139）', async ({
  page,
}) => {
  expect(await lightStrayColors(page, (inspect) => visitRendererScenes(page, inspect))).toEqual([]);
});

// agent对话框的活对话、长对话里也有渲染器画的消息、回复和请求卡：两边都换成令牌以后整张卡一起查。
// 场景是 agent对话框的，一个样子一条用例：它们各开一张卡，同一页上开两张输入框就分不清了
test('浅色：活对话整张 agent对话框没有写死的颜色（需求 0139）', async ({ page }) => {
  expect(await lightStrayColors(page, (inspect) => visitLiveScenes(page, bed, inspect))).toEqual(
    [],
  );
});

test('浅色：长对话整张 agent对话框没有写死的颜色（需求 0139）', async ({ page }) => {
  expect(await lightStrayColors(page, (inspect) => visitLongScenes(page, bed, inspect))).toEqual(
    [],
  );
});

// 按钮、工具那一行跟界面字号，正文跟内容字号：两头错开时最容易切字
for (const sizes of FONT_SIZE_EXTREMES) {
  test(`界面字号 ${String(sizes.uiFontSize)}、内容字号 ${String(sizes.contentFontSize)}：渲染器画的字不被切（需求 0139）`, async ({
    page,
  }) => {
    await applyAppearance(page, sizes, 'dark');
    const findings: string[] = [];
    await visitRendererScenes(page, async (scene, root) => {
      findings.push(...(await clippedTextsOf(page, root)).map((finding) => `${scene}：${finding}`));
    });
    expect(findings).toEqual([]);
  });
}
