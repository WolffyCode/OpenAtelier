import { expect, type Locator, type Page } from '@playwright/test';
import { createCard } from '@openatelier/testkit/e2e';

/** 配置由登记这个组件的第三方插件读写，测试钩子只负责摆卡。 */
export async function openConfigCard(page: Page): Promise<Locator> {
  await createCard(
    page,
    { kind: 'content', component: 'alice.config-toggle/config', params: {} },
    { w: 12, h: 8 },
  );
  const card = page
    .locator('[data-card-id]')
    .filter({ has: page.getByRole('switch', { name: '配置开关' }) });
  await expect(card).toBeVisible();
  return card;
}
