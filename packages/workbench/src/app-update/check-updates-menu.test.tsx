import '@openatelier/ui/theme.css';
import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { provideTestSettings, renderWorkbench } from '../testing.tsx';
import { createFakeAppUpdate } from './app-update-testing.ts';

// 应用菜单的「检查更新…」由内核接（需求 0288）：0275 删了浮岛的更新按钮以后菜单也不能没人接

test('菜单点了：设置开到「系统 › 关于」，手动查一次', async () => {
  const fake = createFakeAppUpdate();
  const { runtime } = await renderWorkbench({ appUpdate: fake.entry });
  const settings = provideTestSettings(runtime);

  fake.requestOpen();

  await expect.poll(() => settings.requests).toEqual([{ to: 'about' }]);
  expect(fake.service.check).toHaveBeenCalledWith(true);
});

test('设置入口不在（没人担设置）：开安全模式页（那里有软件那一节），照样查一次', async () => {
  const fake = createFakeAppUpdate();
  await renderWorkbench({ appUpdate: fake.entry });

  fake.requestOpen();

  await expect.element(page.getByRole('dialog', { name: '安全模式' })).toBeVisible();
  expect(fake.service.check).toHaveBeenCalledWith(true);
});
