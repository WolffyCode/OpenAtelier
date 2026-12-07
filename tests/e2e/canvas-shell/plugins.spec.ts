import { expect, test } from '@playwright/test';
import { DEMO, WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

const DEMO_CARDS = 'alice.demo-cards';

test.describe('按清单装插件（需求 0106）', () => {
  test('出厂插件按出厂清单装上、角色照清单；示例插件当第三方装，示例设置一开始停着', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const plugins = await page.evaluate(() =>
      globalThis.openatelierTest?.plugins
        .list()
        .map(({ id, role, state }) => ({ id, role, state })),
    );
    expect(plugins).toEqual([
      { id: 'alice.demo-backend', role: 'third-party', state: 'running' },
      { id: 'alice.demo-cards', role: 'third-party', state: 'running' },
      { id: 'alice.demo-settings', role: 'third-party', state: 'disabled' },
      { id: 'openatelier.agents', role: 'builtin', state: 'running' },
      { id: 'openatelier.chat-renderers', role: 'builtin', state: 'running' },
      { id: 'openatelier.file-picker', role: 'builtin', state: 'running' },
      { id: 'openatelier.files', role: 'builtin', state: 'running' },
      { id: 'openatelier.settings', role: 'system', state: 'running' },
    ]);
  });

  test('停用示例卡片插件：它的卡写「需要插件「示例卡片」（已停用）」；启用后卡恢复', async ({
    page,
  }) => {
    const workbench = new WorkbenchPage(page);
    await workbench.open();
    const note = await workbench.placeCard(DEMO.note, { col: 0, row: 0, w: 10, h: 8 });
    const card = workbench.card(note.cardId);
    await expect(card.getByRole('textbox', { name: '便签' })).toBeVisible();

    await page.evaluate(
      async (pluginId) => globalThis.openatelierTest?.plugins.setEnabled(pluginId, false),
      DEMO_CARDS,
    );
    await expect(card.getByRole('alert')).toContainText('需要插件「示例卡片」（已停用）');

    await page.evaluate(
      async (pluginId) => globalThis.openatelierTest?.plugins.setEnabled(pluginId, true),
      DEMO_CARDS,
    );
    await expect(card.getByRole('textbox', { name: '便签' })).toBeVisible();
  });
});
