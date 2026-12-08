import { expect, test } from '@playwright/test';
import { WorkbenchPage } from './workbench-page.ts';

test.use({ locale: 'zh-CN' });

// 停用、启用插件经本机 host 写配置，端到端在 tests/e2e/settings/plugins-tab.spec.ts（需求 0111）
test.describe('按清单装插件（需求 0106）', () => {
  test('出厂插件按出厂清单装上、角色照清单；测试构建的夹具插件当第三方装，设置夹具一开始停着', async ({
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
      { id: 'alice.test-cards', role: 'third-party', state: 'running' },
      { id: 'alice.test-settings', role: 'third-party', state: 'disabled' },
      { id: 'openatelier.agent-tree', role: 'builtin', state: 'running' },
      { id: 'openatelier.chat', role: 'builtin', state: 'running' },
      { id: 'openatelier.chat-renderers', role: 'builtin', state: 'running' },
      { id: 'openatelier.file-picker', role: 'builtin', state: 'running' },
      { id: 'openatelier.files', role: 'builtin', state: 'running' },
      { id: 'openatelier.settings', role: 'system', state: 'running' },
    ]);
  });
});
