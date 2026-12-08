import { expect, type Locator, type Page } from '@playwright/test';
import { WorkbenchPage } from '../canvas-shell/workbench-page.ts';

/** 配置由登记这个组件的第三方插件读写，测试钩子只负责摆卡。 */
export async function openConfigCard(page: Page): Promise<Locator> {
  const workbench = new WorkbenchPage(page);
  await workbench.dispatchCanvas('createCard', {
    tab: { kind: 'content', component: 'alice.test-cards/config', params: {} },
    size: { w: 12, h: 8 },
    viewCol: 0,
  });
  const card = page
    .locator('[data-card-id]')
    .filter({ has: page.getByRole('switch', { name: '配置开关' }) });
  await expect(card).toBeVisible();
  return card;
}
