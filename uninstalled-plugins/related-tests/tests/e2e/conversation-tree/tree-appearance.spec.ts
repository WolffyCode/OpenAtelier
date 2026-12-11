// agent对话树跟着外观走（需求 0126）：浅色主题下树上没有写死的颜色，界面字号最小、最大时树上的字不被切。
// 假 host 摆对话，每个场景用外观探针查这一张树卡
import { DARK_THEME_ID, FONT_SIZE_LIMITS, LIGHT_THEME_ID } from '@openatelier/sdk';
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { clippedTextsOf, expectAppearance, strayColorsOf } from '../appearance/token-probes.ts';
import { WITHOUT_SCROLLING } from '../canvas-shell/workbench-page.ts';
import { writeConfigFile } from '../settings/config-files.ts';
import {
  conversationKeyOf,
  hoursAgo,
  makeFolder,
  projectKeyOf,
  putConversation,
  TreePage,
  type TreeCard,
} from './tree-page.ts';

test.use({ locale: 'zh-CN' });

const MISSING_FOLDER = '/no/such/folder';
const TREE_RECT = { x: 0, y: 0, w: 308, h: 628 };
const SEARCH_TEXT = '对话';
const LIST_SCENE = '列表、选中、悬停';

let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

/** 摆好一个样子后调它：场景名，和只查这张树卡用的选择器。 */
type Inspect = (scene: string, root: string) => Promise<void>;

// 品牌色的 CLI 图标不是令牌色（需求 0134），在 tree-cli-icons.spec.ts 单独查；这里的对话用一个没有图标的提供方
const NO_ICON_PROVIDER = 'test-provider';

/** 摆一棵有各种状态的树：两个项目，在跑、要输入、出错、跑完没看、看过的对话，一个归档了的；置顶一个。 */
async function seedTree(workbench: TreePage, tree: TreeCard) {
  const repo = await workbench.addProject(tree, await makeFolder(fakeHost, 'repo'));
  await workbench.addProject(tree, await makeFolder(fakeHost, 'notes'));
  const put = (fields: Parameters<typeof putConversation>[2]) =>
    putConversation(fakeHost, repo, { provider: NO_ICON_PROVIDER, ...fields });
  const running = await put({ title: '在跑的', status: 'running' });
  const asking = await put({
    title: '要输入的',
    requiresAttention: true,
    attentionReason: 'permission',
  });
  await put({ title: '出错了的对话', requiresAttention: true, attentionReason: 'error' });
  await put({ title: '跑完没看', requiresAttention: true, attentionReason: 'finished' });
  const done = await put({ title: '看过的对话', minutesAgo: 90 });
  await put({ title: '归档了的', archivedAt: hoursAgo(2) });
  await workbench.dispatchTab(tree.tabId, 'setPinned', {
    hostId: fakeHost.hostId,
    agentId: asking.id,
    isPinned: true,
  });
  const keyOf = (agent: { readonly id: string }): string =>
    conversationKeyOf(fakeHost.hostId, agent.id);
  await expect(workbench.row(tree, keyOf(done))).toBeVisible();
  return { repo, running, done, keyOf };
}

/** 一个个摆出树的样子，每摆好一个调一次 `inspect`。 */
async function visitTreeScenes(page: Page, inspect: Inspect): Promise<void> {
  const workbench = new TreePage(page);
  await workbench.open();
  // 字号最大时也要整棵树一屏装下：悬停、查切字都不滚
  const tree = await workbench.openTree(TREE_RECT);
  // 只查树自己画的部分：卡片外框上外壳的标题栏归外壳
  const root = `[data-card-id="${tree.cardId}"] [data-agent-tree]`;
  const inspectTree = (scene: string): Promise<void> => inspect(scene, root);
  await fakeHost.control.setServiceStatus('agents', { available: false, reason: 'starting' });
  try {
    await workbench.connect(fakeHost);
    await expect(tree.card.getByRole('status')).toBeVisible();
    await inspectTree('启动中');
  } finally {
    await fakeHost.control.setServiceStatus('agents', { available: true });
  }
  const { repo, running, done, keyOf } = await seedTree(workbench, tree);
  await workbench.row(tree, keyOf(done)).hover(WITHOUT_SCROLLING);
  await tree.card.getByRole('button', { name: '归档', exact: true }).hover(WITHOUT_SCROLLING);
  await inspectTree(LIST_SCENE);
  await visitTreeModes({ workbench, tree, seeded: { repo, keyOf, running, done } }, inspectTree);
  fakeHost.cut();
  try {
    await expect(tree.card.getByRole('alert')).toBeVisible();
    await inspectTree('连不上');
  } finally {
    fakeHost.restore();
  }
}

/** 树换成别的样子：改名框、选择模式、搜索、已归档视图，顶上的提示，底下的确认条和撤销条。 */
async function visitTreeModes(
  scene: {
    readonly workbench: TreePage;
    readonly tree: TreeCard;
    readonly seeded: Awaited<ReturnType<typeof seedTree>>;
  },
  inspect: (scene: string) => Promise<void>,
): Promise<void> {
  const { workbench, tree, seeded } = scene;
  const { repo, running, done, keyOf } = seeded;
  const doneRef = { hostId: fakeHost.hostId, agentId: done.id };
  await workbench.dispatchTab(tree.tabId, 'startRename', doneRef);
  await inspect('改名框');
  await workbench.dispatchTab(tree.tabId, 'cancelRename', {});
  await workbench.dispatchTab(tree.tabId, 'startSelection', { key: keyOf(done) });
  await inspect('选择模式');
  await workbench.dispatchTab(tree.tabId, 'exitSelection', {});
  await workbench.dispatchTab(tree.tabId, 'openSearch', {});
  await workbench.dispatchTab(tree.tabId, 'setSearchQuery', { query: SEARCH_TEXT });
  await inspect('搜索');
  await workbench.dispatchTab(tree.tabId, 'closeSearch', {});
  await workbench.dispatchTab(tree.tabId, 'openArchived', { scope: projectKeyOf(repo) });
  await inspect('已归档视图');
  await workbench.dispatchTab(tree.tabId, 'closeArchived', {});
  await workbench.dispatchTab(tree.tabId, 'addProject', { path: MISSING_FOLDER });
  await expect(tree.card.getByRole('alert')).toBeVisible();
  await inspect('顶上的提示');
  await workbench.dispatchTab(tree.tabId, 'dismissNotice', {});
  await workbench.dispatchTab(tree.tabId, 'archiveConversation', {
    hostId: fakeHost.hostId,
    agentId: running.id,
  });
  await expect(tree.card.getByRole('alertdialog')).toBeVisible();
  await inspect('停止并归档的确认');
  await workbench.dispatchTab(tree.tabId, 'cancelArchive', {});
  await workbench.dispatchTab(tree.tabId, 'archiveConversation', doneRef);
  await expect(tree.card.getByRole('button', { name: '撤销' })).toBeVisible();
  await inspect('归档后的撤销');
}

test('浅色：agent对话树各个样子的颜色都来自主题令牌，没有写死的（需求 0126）', async ({ page }) => {
  await writeConfigFile(fakeHost, 'appearance', JSON.stringify({ theme: LIGHT_THEME_ID }));
  const findings: string[] = [];
  await visitTreeScenes(page, async (scene, root) => {
    await expectAppearance(page, { scheme: 'light', uiFontSize: FONT_SIZE_LIMITS.ui.fallback });
    findings.push(...(await strayColorsOf(page, root)).map((finding) => `${scene}：${finding}`));
  });
  expect(findings).toEqual([]);
});

/** 这个元素的底色，和提示色令牌 `--oa-info` 算出来的颜色。 */
function backgroundAndInfoOf(element: Locator): Promise<{ background: string; info: string }> {
  return element.evaluate((target) => {
    const probe = document.createElement('div');
    probe.style.backgroundColor = 'var(--oa-info)';
    document.body.append(probe);
    const info = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { background: getComputedStyle(target).backgroundColor, info };
  });
}

for (const [themeId, scheme] of [
  [DARK_THEME_ID, 'dark'],
  [LIGHT_THEME_ID, 'light'],
] as const) {
  test(`${scheme}：跑完没看的小圆点用提示色 info（需求 0126）`, async ({ page }) => {
    await writeConfigFile(fakeHost, 'appearance', JSON.stringify({ theme: themeId }));
    const workbench = new TreePage(page);
    await workbench.open();
    await workbench.connect(fakeHost);
    await expectAppearance(page, { scheme, uiFontSize: FONT_SIZE_LIMITS.ui.fallback });
    const tree = await workbench.openTree();
    const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'unseen'));
    const agent = await putConversation(fakeHost, project, {
      title: '跑完没看',
      requiresAttention: true,
      attentionReason: 'finished',
    });
    const row = workbench.row(tree, conversationKeyOf(fakeHost.hostId, agent.id));
    const dot = row.locator('[role="img"] [data-state="unseen"]');
    await expect(dot).toBeVisible();
    // 圆点的底色有 0.3 秒的过渡，等它到位
    await expect
      .poll(async () => {
        const { background, info } = await backgroundAndInfoOf(dot);
        return background === info;
      })
      .toBe(true);
  });
}

// 收进令牌之前是按界面字号 16 画的：改名框还跟那时一样高；行照 Codex 加高了（需求 0168），16 时行高令牌 30，行 34
const ORIGINAL_UI_FONT_SIZE = 16;
const ORIGINAL_HEIGHTS = { row: 34, renameBox: 20 };

test('界面字号 16：对话行高 34（照 Codex 加高，需求 0168）、改名框高 20 跟收进令牌之前一样（需求 0126）', async ({
  page,
}) => {
  await writeConfigFile(
    fakeHost,
    'appearance',
    JSON.stringify({ theme: DARK_THEME_ID, uiFontSize: ORIGINAL_UI_FONT_SIZE }),
  );
  const workbench = await TreePage.openConnected(page, fakeHost);
  await expectAppearance(page, { scheme: 'dark', uiFontSize: ORIGINAL_UI_FONT_SIZE });
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'heights'));
  const agent = await putConversation(fakeHost, project, { title: '量一量高度' });
  const row = workbench.row(tree, conversationKeyOf(fakeHost.hostId, agent.id));
  await expect(row).toBeVisible();
  expect((await row.boundingBox())?.height).toBe(ORIGINAL_HEIGHTS.row);
  await workbench.dispatchTab(tree.tabId, 'startRename', {
    hostId: fakeHost.hostId,
    agentId: agent.id,
  });
  const renameBox = row.getByRole('textbox');
  await expect(renameBox).toBeFocused();
  expect((await renameBox.boundingBox())?.height).toBe(ORIGINAL_HEIGHTS.renameBox);
});

// 行高按外观的 --oa-row 少 2 像素（界面字号 16 时是效果稿的 28），行尾时间用最小一档字号
// 行比行高令牌高 4（照 Codex，需求 0168）
const ROW_EXTRA_PX = 4;

/** 一行对话的高度、行尾时间的字号，和外观令牌给的值，都是像素。 */
function sizesOf(page: Page, root: string) {
  return page.evaluate((rootSelector) => {
    const tokens = getComputedStyle(document.documentElement);
    const row = document.querySelector(`${rootSelector} [data-kind="conversation"]`);
    // 第一行是置顶的那个，没被悬停，行尾是时间
    const time = row?.querySelector('[data-time]') ?? null;
    return {
      row: row?.getBoundingClientRect().height ?? 0,
      rowToken: Number.parseFloat(tokens.getPropertyValue('--oa-row')),
      time: time === null ? 0 : Number.parseFloat(getComputedStyle(time).fontSize),
      smallestText: Number.parseFloat(tokens.getPropertyValue('--oa-text-xs')),
    };
  }, root);
}

// 取整误差（Chromium 布局按 1/64 像素取值），不算冒出、不算切字
const ROUNDING_PX = 0.5;

/**
 * 冒出所在那一行的按钮：行上的按钮对着它那一行（`data-row-key`），别的对着直接装它的那一条；
 * 上下冒出的加起来超过取整误差才算。返回「按钮名：上下各冒出几像素」。
 */
function overflowingButtonsOf(page: Page, root: string): Promise<string[]> {
  return page.evaluate(
    ([rootSelector, tolerance]) => {
      const buttons = [...document.querySelectorAll<HTMLElement>(`${rootSelector} button`)];
      return buttons.flatMap((button) => {
        const box = button.getBoundingClientRect();
        const holder = button.closest('[data-row-key]') ?? button.parentElement;
        if (box.height === 0 || holder === null) {
          return [];
        }
        const bounds = holder.getBoundingClientRect();
        const above = bounds.top - box.top;
        const below = box.bottom - bounds.bottom;
        const isOverflowing = Math.max(above, 0) + Math.max(below, 0) > tolerance;
        const name = button.getAttribute('aria-label') ?? button.textContent ?? '';
        return isOverflowing ? [`${name}：上 ${above}，下 ${below}`] : [];
      });
    },
    [root, ROUNDING_PX] as const,
  );
}

/**
 * 字被切的输入框（改名框、搜索框）：外观探针只查文字节点，查不到输入框里的字，这里单独量。
 * 字的高按字体的上下沿算（跟文字节点的行框一样），比输入框里放字的高（去掉上下内边距）多出取整误差就算切了。
 */
function clippedInputTextsOf(page: Page, root: string): Promise<string[]> {
  return page.evaluate(
    ([rootSelector, tolerance]) => {
      const context = document.createElement('canvas').getContext('2d');
      if (context === null) {
        throw new Error('量不了字高：没有 2D 画布');
      }
      const inputs = [...document.querySelectorAll<HTMLInputElement>(`${rootSelector} input`)];
      return inputs.flatMap((input) => {
        const style = getComputedStyle(input);
        context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const metrics = context.measureText(input.value === '' ? input.placeholder : input.value);
        const textHeight = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
        const padding =
          Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
        const room = input.clientHeight - padding;
        const name = input.getAttribute('aria-label') ?? '';
        return textHeight - room > tolerance
          ? [`${name}：字高 ${textHeight}，放字的高 ${room}`]
          : [];
      });
    },
    [root, ROUNDING_PX] as const,
  );
}

for (const uiFontSize of [FONT_SIZE_LIMITS.ui.min, FONT_SIZE_LIMITS.ui.max]) {
  test(`界面字号 ${uiFontSize}：agent对话树的行高、小字跟着外观，各个样子里的字都不被切、按钮不冒出行（需求 0126）`, async ({
    page,
  }) => {
    await writeConfigFile(
      fakeHost,
      'appearance',
      JSON.stringify({ theme: LIGHT_THEME_ID, uiFontSize }),
    );
    const findings: string[] = [];
    await visitTreeScenes(page, async (scene, root) => {
      await expectAppearance(page, { scheme: 'light', uiFontSize });
      const clipped = await clippedTextsOf(page, root);
      const clippedInputs = await clippedInputTextsOf(page, root);
      const overflowing = await overflowingButtonsOf(page, root);
      findings.push(
        ...[...clipped, ...clippedInputs, ...overflowing].map((finding) => `${scene}：${finding}`),
      );
      if (scene === LIST_SCENE) {
        const sizes = await sizesOf(page, root);
        expect(sizes.row).toBe(sizes.rowToken + ROW_EXTRA_PX);
        expect(sizes.time).toBe(sizes.smallestText);
      }
    });
    expect(findings).toEqual([]);
  });
}
