import { WORKBENCH_STORAGE_VERSION } from '@openatelier/client-core';
import { toggleSettingsOrSafeMode } from '@openatelier/sdk';
import '@openatelier/ui/theme.css';
import type { ServiceStatus } from '@openatelier/protocol';
import type { PageFacade, SettingsEntryApi } from '@openatelier/sdk';
import { overlaysContract } from '@openatelier/ui';
import { act } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { createFakeAppUpdate } from '../app-update/app-update-testing.ts';
import { OverlayLayer } from '../overlay/overlay-layer.tsx';
import { renderInWorkbench, renderWorkbench } from '../testing.tsx';
import { safeModeOf } from '../workbench-providers.tsx';
import type { SafeModeActions } from './safe-mode-actions.ts';
import { safeModeServiceOf } from './safe-mode-control.ts';
import { PrimaryButton } from './safe-mode-page.tsx';
import { createSafeModeStore } from './safe-mode-store.ts';

function safeModePage() {
  return page.getByRole('dialog', { name: '安全模式' });
}

/** 安全模式页出来以后它上面的字。 */
async function safeModeText(): Promise<string> {
  await expect.element(safeModePage()).toBeVisible();
  return safeModePage().element().textContent;
}

function canvasLayer(): Element | null | undefined {
  return page.getByRole('region', { name: '画布' }).element().closest('[inert]');
}

const NOTHING = (): (() => void) => () => undefined;

function fakeSettingsEntry(status: ServiceStatus) {
  const entry = {
    isOpen: () => false,
    subscribe: NOTHING,
    toggle: vi.fn<SettingsEntryApi['toggle']>(),
    close: vi.fn<() => void>(),
    badge: () => null,
    subscribeBadge: NOTHING,
    open: () => Promise.resolve(),
    reportAnchor: () => undefined,
    status: () => status,
    onStatus: NOTHING,
  } satisfies PageFacade<SettingsEntryApi>;
  return entry;
}

function testActions(): SafeModeActions & { readonly onEnterCanvas: ReturnType<typeof vi.fn> } {
  return {
    reloadPage: vi.fn<() => void>(),
    copyText: vi.fn<(text: string) => Promise<void>>(() => Promise.resolve()),
    onEnterCanvas: vi.fn<() => void>(),
    desktop: undefined,
  };
}

describe('安全模式页的状态（需求 0267）', () => {
  test('盖满的不被浮着的原因换掉；画布起不来最要紧，谁都换不掉；关上就没了', () => {
    const store = createSafeModeStore();
    store.getState().open('requested');
    expect(store.getState().reason).toBe('requested');
    store.getState().open('safe-start');
    store.getState().open('settings-missing');
    expect(store.getState().reason).toBe('safe-start');
    store.getState().open('canvas-unavailable');
    store.getState().open('safe-start');
    expect(store.getState().reason).toBe('canvas-unavailable');
    store.getState().close();
    expect(store.getState().reason).toBeNull();
  });

  test('缺的系统插件：必需的角色减去担着的；担着角色的插件归界面框架那段', () => {
    const store = createSafeModeStore();
    store.getState().noteLocalHost({
      isSafeMode: false,
      uiGroup: {
        plugins: [{ id: 'openatelier.test-canvas', role: 'canvas' }],
        requiredRoles: ['canvas', 'settings'],
      },
    });
    expect(store.getState().missingRoles).toEqual(['settings']);
    expect([...store.getState().rolePluginIds]).toEqual(['openatelier.test-canvas']);
    store.getState().noteLocalHost({ isSafeMode: false, uiGroup: null });
    expect(store.getState().missingRoles).toEqual([]);
  });

  test('⌘, 和菜单「设置…」：设置入口在就开关设置；没人提供时开安全模式页（撤掉提供方）', async () => {
    const store = createSafeModeStore();
    const online = fakeSettingsEntry({ state: 'online' });
    const serviceFor = (entry: PageFacade<SettingsEntryApi>) =>
      safeModeServiceOf({
        safeMode: store,
        settingsEntry: () => entry,
        reportError: vi.fn<(message: string, error: unknown) => void>(),
      });
    await toggleSettingsOrSafeMode(online, serviceFor(online), { isFromKeyboard: true });
    expect(online.toggle).toHaveBeenCalledWith({ isFromKeyboard: true });
    expect(store.getState().reason).toBeNull();
    const offline = fakeSettingsEntry({ state: 'missing', reason: '没人提供' });
    await toggleSettingsOrSafeMode(offline, serviceFor(offline), { isFromKeyboard: true });
    expect(offline.toggle).not.toHaveBeenCalled();
    expect(store.getState().reason).toBe('settings-missing');
  });
});

describe('安全模式页（需求 0267）', () => {
  test('用户自己要：浮在压暗的画布上，画布整块 inert；写为什么在这和那句说明；Esc、「先回画布」关上', async () => {
    const { runtime } = await renderWorkbench({ safeMode: testActions() });
    safeModeOf(runtime).open('requested');
    await expect.element(safeModePage()).toBeVisible();
    expect(await safeModeText()).toContain('插件恢复');
    expect(await safeModeText()).toContain('这一页是内核画的，不靠任何插件');
    expect(await safeModeText()).toContain('还没连上本机的后台');
    expect(canvasLayer()).not.toBeNull();
    const overlays = runtime.shellServices.kernelFacade(overlaysContract);
    expect(overlays.isCanvasCovered()).toBe(true);
    // 开着时 ⌘, 不在它下面开出设置（一审 S6）
    await userEvent.keyboard('{Meta>},{/Meta}');
    await expect.element(page.getByRole('region', { name: '设置' })).not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await expect.element(safeModePage()).not.toBeInTheDocument();
    expect(canvasLayer()).toBeNull();
    expect(overlays.isCanvasCovered()).toBe(false);
    safeModeOf(runtime).open('requested');
    await page.getByRole('button', { name: '先回画布' }).click();
    await expect.element(safeModePage()).not.toBeInTheDocument();
  });

  test('以安全模式启动：盖满整个窗口，Esc 不关、没有「先回画布」；「进画布」记一笔再关；本机 host 是安全模式时写「正常重新启动」', async () => {
    const actions = testActions();
    const restart = vi.fn<(isSafeMode: boolean) => void>();
    const { runtime } = await renderWorkbench({
      safeMode: { ...actions, desktop: { restart, openLogFolder: vi.fn<() => void>() } },
    });
    const control = safeModeOf(runtime);
    control.noteLocalHost({ isSafeMode: true, uiGroup: null });
    control.open('safe-start');
    expect(await safeModeText()).toContain('以安全模式启动：这次只起了系统插件');
    await userEvent.keyboard('{Escape}');
    await expect.element(safeModePage()).toBeVisible();
    await expect.element(page.getByRole('button', { name: '先回画布' })).not.toBeInTheDocument();
    await page.getByRole('button', { name: '正常重新启动' }).click();
    // 先确认一次，说正在跑的对话会停（一审 S2）
    const confirm = page.getByRole('alertdialog', { name: '正常重新启动？' });
    await expect.element(confirm).toBeVisible();
    expect(confirm.element().textContent).toContain('正在跑的对话会被打断');
    expect(restart).not.toHaveBeenCalled();
    await confirm.getByRole('button', { name: '重新启动' }).click();
    expect(restart).toHaveBeenCalledWith(false);
    await page.getByRole('button', { name: '进画布' }).click();
    expect(actions.onEnterCanvas).toHaveBeenCalledOnce();
    await expect.element(safeModePage()).not.toBeInTheDocument();
  });

  test('浏览器页面里没有主进程：不画重新启动、打开日志文件夹；拷贝诊断信息照样能用', async () => {
    const actions = testActions();
    const { runtime } = await renderWorkbench({ safeMode: actions });
    safeModeOf(runtime).open('canvas-unavailable');
    expect(await safeModeText()).toContain('「画布」插件起不来');
    await expect
      .element(page.getByRole('button', { name: '以安全模式重新启动' }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole('button', { name: '打开日志文件夹' }))
      .not.toBeInTheDocument();
    await page.getByRole('button', { name: '拷贝诊断信息' }).click();
    expect(actions.copyText).toHaveBeenCalledWith(
      'safe-mode: canvas-unavailable\nhost: not connected',
    );
    await page.getByRole('button', { name: '重新载入界面' }).click();
    expect(actions.reloadPage).toHaveBeenCalledOnce();
  });
});

const SAFE_START = 'safe-start';
const REQUESTED = 'requested';

describe('安全模式页的主按钮（需求 0267 一审 S4）', () => {
  test('以安全模式启动、改过插件：Mac 客户端里是「正常重新启动（n 处改动）」，确认后按普通模式重开；浏览器页面里是重新载入界面', async () => {
    const restart = vi.fn<(isSafeMode: boolean) => void>();
    const actions = { ...testActions(), desktop: { restart, openLogFolder: vi.fn<() => void>() } };
    await renderInWorkbench(
      <>
        <PrimaryButton
          reason={SAFE_START}
          changedCount={2}
          actions={actions}
          onClose={vi.fn<() => void>()}
        />
        <OverlayLayer />
      </>,
    );
    await page.getByRole('button', { name: '正常重新启动（2 处改动）' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: '重新启动' }).click();
    expect(restart).toHaveBeenCalledWith(false);
  });

  test('从普通运行里进来的，改过插件是「重新载入界面（n 处改动）」', async () => {
    const actions = testActions();
    await renderInWorkbench(
      <PrimaryButton
        reason={REQUESTED}
        changedCount={1}
        actions={actions}
        onClose={vi.fn<() => void>()}
      />,
    );
    await page.getByRole('button', { name: '重新载入界面（1 处改动）' }).click();
    expect(actions.reloadPage).toHaveBeenCalledOnce();
  });
});

describe('安全模式页的软件一节（需求 0288）', () => {
  test('确认框里「画布会不会清空」读门面算好的：装的读装那一个、退回读退回那一个，不混（0288 一审 S4）', async () => {
    const fake = createFakeAppUpdate();
    const { runtime } = await renderWorkbench({ safeMode: testActions(), appUpdate: fake.entry });
    act(() => {
      fake.show({
        phase: 'ready',
        current: '1.2.0-release',
        release: {
          version: '1.2.1-release',
          size: 1,
          publishedAt: '2026-12-12T08:00:00Z',
          changes: [],
          canvasFormat: WORKBENCH_STORAGE_VERSION + 1,
        },
        previous: { version: '1.1.0-release', canvasFormat: WORKBENCH_STORAGE_VERSION },
      });
    });
    safeModeOf(runtime).open('canvas-unavailable');
    await expect.element(safeModePage()).toBeVisible();
    const cleared = '画布布局会清空（这一版的画布格式变了）';

    await page.getByRole('button', { name: '重启并安装', exact: true }).click();
    const install = page.getByRole('alertdialog', { name: '重启并安装到 1.2.1-release？' });
    await expect.element(install.getByText(cleared)).toBeVisible();
    await userEvent.click(install.getByRole('button', { name: '取消' }));

    await page.getByRole('button', { name: '回到上一个版本 1.1.0-release' }).click();
    const swapBack = page.getByRole('alertdialog', { name: '回到 1.1.0-release？' });
    await expect.element(swapBack).toBeVisible();
    expect(swapBack.getByText(cleared).elements()).toHaveLength(0);
  });
});
