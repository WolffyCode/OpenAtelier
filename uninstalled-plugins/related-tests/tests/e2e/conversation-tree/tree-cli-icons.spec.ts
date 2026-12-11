// agent对话树每个对话行首用它的 CLI 自己的图标（需求 0134）：claude、codex 用品牌原色、带读屏名字和悬停提示，别的提供方是通用的机器人；
// 图标固定 14 像素，跟别的行首图标在同一列
import { DARK_THEME_ID, FONT_SIZE_LIMITS, LIGHT_THEME_ID } from '@openatelier/sdk';
import { startFakeAgentsHost, type FakeAgentsHost } from '@openatelier/testkit/node';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectAppearance } from '../appearance/token-probes.ts';
import { writeConfigFile } from '../settings/config-files.ts';
import {
  conversationKeyOf,
  hoursAgo,
  makeFolder,
  putConversation,
  TreePage,
  type TreeCard,
} from './tree-page.ts';

test.use({ locale: 'zh-CN' });

// 品牌色算出来的样子：Claude 橙 #D97757，OpenAI 官方的白版、黑版
const CLAUDE_ORANGE = 'rgb(217, 119, 87)';
const OPENAI_ON_DARK = 'rgb(255, 255, 255)';
const OPENAI_ON_LIGHT = 'rgb(0, 0, 0)';
// 行首图标跟界面字号走（需求 0168）：比界面字号大 1 像素
const ICON_OVER_FONT_PX = 1;
const OTHER_PROVIDER = 'my-relay';

let fakeHost: FakeAgentsHost;

test.beforeAll(async () => {
  fakeHost = await startFakeAgentsHost();
});

test.afterAll(async () => {
  await fakeHost?.stop();
});

/** 摆一个项目，里面用 claude、codex、别的提供方的对话各一个，再归档一个用 codex 的。 */
async function openTreeWithProviders(page: Page) {
  const workbench = await TreePage.openConnected(page, fakeHost);
  const tree = await workbench.openTree();
  const project = await workbench.addProject(tree, await makeFolder(fakeHost, 'providers'));
  const rowOf = async (provider: string, title: string): Promise<Locator> => {
    const agent = await putConversation(fakeHost, project, { provider, title });
    return workbench.row(tree, conversationKeyOf(project.hostId, agent.id));
  };
  const claude = await rowOf('claude', '用 Claude 的');
  const codex = await rowOf('codex', '用 Codex 的');
  const other = await rowOf(OTHER_PROVIDER, '用别的提供方的');
  await putConversation(fakeHost, project, {
    provider: 'codex',
    title: '归档了的 Codex',
    archivedAt: hoursAgo(1),
  });
  await expect(other).toBeVisible();
  return { workbench, tree, claude, codex, other };
}

function fillOf(icon: Locator): Promise<string> {
  return icon.evaluate((element) => getComputedStyle(element).fill);
}

async function expectIconSize(icon: Locator, uiFontSize: number): Promise<void> {
  const box = await icon.boundingBox();
  const size = uiFontSize + ICON_OVER_FONT_PX;
  expect({ width: box?.width, height: box?.height }).toEqual({ width: size, height: size });
}

/** 图标跟着界面字号变大变小，上下都在它那一行里面。 */
async function expectIconInsideRow(icon: Locator, row: Locator, uiFontSize: number): Promise<void> {
  await expectIconSize(icon, uiFontSize);
  const iconBox = await icon.boundingBox();
  const rowBox = await row.boundingBox();
  if (iconBox === null || rowBox === null) {
    throw new Error('图标或那一行没画出来');
  }
  expect(iconBox.y).toBeGreaterThanOrEqual(rowBox.y);
  expect(iconBox.y + iconBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
}

/** 已归档视图里那个用 codex 的对话也是它的图标。 */
async function expectArchivedCodexIcon(workbench: TreePage, tree: TreeCard, fill: string) {
  await workbench.dispatchTab(tree.tabId, 'openArchived', { scope: null });
  const archivedIcon = tree.card.locator('[data-kind="archived"] [data-cli="codex"]');
  await expect(archivedIcon).toBeVisible();
  expect(await fillOf(archivedIcon)).toBe(fill);
}

test('深色：claude 是橙色的星芒，codex 是白版的 OpenAI 标志，别的提供方是机器人；已归档视图里一样（需求 0134）', async ({
  page,
}) => {
  await writeConfigFile(fakeHost, 'appearance', JSON.stringify({ theme: DARK_THEME_ID }));
  const { workbench, tree, claude, codex, other } = await openTreeWithProviders(page);
  await expectAppearance(page, { scheme: 'dark', uiFontSize: FONT_SIZE_LIMITS.ui.fallback });
  // 读屏读得到 CLI 的名字，停上去的提示也写着它
  const claudeIcon = claude.getByRole('img', { name: 'Claude Code' });
  const codexIcon = codex.getByRole('img', { name: 'Codex' });
  await expect(claudeIcon.locator('title')).toHaveText('Claude Code');
  await expect(codexIcon.locator('title')).toHaveText('Codex');
  expect(await fillOf(claudeIcon)).toBe(CLAUDE_ORANGE);
  expect(await fillOf(codexIcon)).toBe(OPENAI_ON_DARK);
  await expectIconSize(claudeIcon, FONT_SIZE_LIMITS.ui.fallback);
  await expectIconSize(codexIcon, FONT_SIZE_LIMITS.ui.fallback);
  await expect(other.locator('[data-cli]')).toHaveCount(0);
  await expect(other.locator('svg').first()).toBeVisible();
  await expectArchivedCodexIcon(workbench, tree, OPENAI_ON_DARK);
});

test('浅色：claude 还是橙色，codex 换成黑版的 OpenAI 标志（需求 0134）', async ({ page }) => {
  await writeConfigFile(fakeHost, 'appearance', JSON.stringify({ theme: LIGHT_THEME_ID }));
  const { workbench, tree, claude, codex } = await openTreeWithProviders(page);
  await expectAppearance(page, { scheme: 'light', uiFontSize: FONT_SIZE_LIMITS.ui.fallback });
  expect(await fillOf(claude.locator('[data-cli="claude"]'))).toBe(CLAUDE_ORANGE);
  expect(await fillOf(codex.locator('[data-cli="codex"]'))).toBe(OPENAI_ON_LIGHT);
  await expectArchivedCodexIcon(workbench, tree, OPENAI_ON_LIGHT);
});

for (const uiFontSize of [FONT_SIZE_LIMITS.ui.min, FONT_SIZE_LIMITS.ui.max]) {
  test(`界面字号 ${uiFontSize}：CLI 图标跟着字号变（字号加 1 像素），在行里面（需求 0134、0168）`, async ({
    page,
  }) => {
    await writeConfigFile(
      fakeHost,
      'appearance',
      JSON.stringify({ theme: DARK_THEME_ID, uiFontSize }),
    );
    const { claude, codex } = await openTreeWithProviders(page);
    await expectAppearance(page, { scheme: 'dark', uiFontSize });
    await expectIconInsideRow(claude.locator('[data-cli="claude"]'), claude, uiFontSize);
    await expectIconInsideRow(codex.locator('[data-cli="codex"]'), codex, uiFontSize);
  });
}
