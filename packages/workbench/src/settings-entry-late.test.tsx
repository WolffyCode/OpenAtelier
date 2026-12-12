// 设置入口的提供方晚到（0283 审核 M1）：0269 以后设置是插件，工作台挂上时它可能还没起来。这时工作台照样画出来、不抛，
// 齿轮开安全模式页；提供方来了以后齿轮开设置，读设置开没开的地方跟着变
import '@openatelier/ui/theme.css';
import { startWorkbench, type WorkbenchRuntime } from '@openatelier/client-core';
import { safeModeContract, type PageContract } from '@openatelier/sdk';
import { settingsEntryContract } from '@openatelier/ui';
import { expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderWorkbench } from './testing.tsx';
import { testWorkbenchOptions } from './kernel-page-testing.tsx';

/** 起一个运行时：别的服务照常挂，设置入口先扣下，回「现在挂上」的函数。 */
async function startWithLateSettingsEntry() {
  const runtime = await startWorkbench(testWorkbenchOptions());
  onTestFinished(() => runtime.dispose());
  const { shellServices } = runtime;
  const provide = shellServices.provide.bind(shellServices);
  const held: (() => void)[] = [];
  vi.spyOn(shellServices, 'provide').mockImplementation(
    <Api extends object>(contract: PageContract<Api>, implementation: Api) => {
      if (contract.name !== settingsEntryContract.name) {
        return provide(contract, implementation);
      }
      held.push(() => provide(contract, implementation));
      return () => undefined;
    },
  );
  return { runtime, provideNow: () => held.forEach((provideHeld) => provideHeld()) };
}

test('设置入口晚到：工作台照样画出来、不抛，齿轮开安全模式页；来了以后齿轮开设置、跟着亮（0283 审核 M1）', async () => {
  const { runtime, provideNow } = await startWithLateSettingsEntry();
  await renderWorkbench({ runtime });
  await expect.element(page.getByRole('region', { name: '画布' })).toBeVisible();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect.element(page.getByRole('dialog', { name: '安全模式' })).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.element(page.getByRole('dialog', { name: '安全模式' })).not.toBeInTheDocument();
  provideNow();
  const gear = page.getByRole('button', { name: '设置', exact: true });
  await gear.click();
  await expect.element(page.getByRole('navigation', { name: '设置页签' })).toBeVisible();
  await expect.element(gear).toHaveAttribute('aria-current', 'true');
});

test('设置入口不在：从浮岛的画布列表切画布照常，不先在关设置那一步抛（0283 复审 R1）', async () => {
  const { runtime } = await startWithLateSettingsEntry();
  await renderWorkbench({ runtime });
  await runtime.canvasList.dispatch('createCanvas', { name: '第二张', icon: 'code' });
  const [first] = runtime.canvasList.getState().canvases.map((canvas) => canvas.id);
  await page.getByRole('button', { name: '画布列表' }).click();
  await page
    .getByRole('dialog', { name: '画布列表' })
    .getByRole('button', { name: '画布 1' })
    .click();
  await expect.poll(() => runtime.canvasList.getState().activeCanvasId).toBe(first);
});

test('设置入口不在：点空画布上的「去装插件」经内核的安全模式页服务开安全模式页，不抛（0283 复审）', async () => {
  const { runtime } = await startWithLateSettingsEntry();
  await renderWorkbench({ runtime });
  const open = vi.spyOn(runtime.shellServices.kernelFacade(safeModeContract), 'open');
  await page.getByRole('button', { name: '去装插件' }).click();
  expect(open).toHaveBeenCalledWith('settings-missing');
  await expect.element(page.getByRole('dialog', { name: '安全模式' })).toBeVisible();
});

/** 经内核的门面开安全模式页（像插件那样）；原因写成任意字符串，测服务自己核。 */
function openSafeModeAs(runtime: WorkbenchRuntime, reason: string): void {
  const safeMode = runtime.shellServices.kernelFacade(safeModeContract);
  Reflect.apply(Reflect.get(safeMode, 'open'), safeMode, [reason]);
}

test('安全模式页服务只收「设置入口不在」：别的原因记一条日志、不开；设置入口在线时也不开（0283 复审 N1、N2）', async () => {
  const { runtime, provideNow } = await startWithLateSettingsEntry();
  await renderWorkbench({ runtime });
  const reportError = vi.spyOn(runtime, 'reportError');
  const safeModePage = page.getByRole('dialog', { name: '安全模式' });
  openSafeModeAs(runtime, 'canvas-unavailable');
  openSafeModeAs(runtime, '随便写的');
  expect(reportError).toHaveBeenCalledTimes(2);
  await expect.element(page.getByRole('region', { name: '画布' })).toBeVisible();
  expect(safeModePage.elements()).toEqual([]);
  provideNow();
  openSafeModeAs(runtime, 'settings-missing');
  await expect.element(page.getByRole('region', { name: '画布' })).toBeVisible();
  expect(safeModePage.elements()).toEqual([]);
});
