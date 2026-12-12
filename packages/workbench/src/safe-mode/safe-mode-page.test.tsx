import '@openatelier/ui/theme.css';
import type { ServiceStatus } from '@openatelier/protocol';
import type { PageFacade } from '@openatelier/sdk';
import type { SettingsEntryApi } from '@openatelier/ui';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderWorkbench } from '../testing.tsx';
import { safeModeOf } from '../workbench-providers.tsx';
import type { SafeModeActions } from './safe-mode-actions.ts';
import { toggleSettingsOrSafeMode } from './safe-mode-control.ts';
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
    openPlugins: () => Promise.resolve(),
    openPluginDetail: () => Promise.resolve(),
    installPlugin: () => Promise.resolve(),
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

  test('⌘, 和菜单「设置…」：设置入口在就开关设置；没人提供时开安全模式页（撤掉提供方）', () => {
    const store = createSafeModeStore();
    const online = fakeSettingsEntry({ state: 'online' });
    toggleSettingsOrSafeMode(online, store);
    expect(online.toggle).toHaveBeenCalledWith({ isFromKeyboard: true });
    expect(store.getState().reason).toBeNull();
    const offline = fakeSettingsEntry({ state: 'missing', reason: '没人提供' });
    toggleSettingsOrSafeMode(offline, store);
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
    await userEvent.keyboard('{Escape}');
    await expect.element(safeModePage()).not.toBeInTheDocument();
    expect(canvasLayer()).toBeNull();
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
    control.noteSafeModeHost(true);
    control.open('safe-start');
    expect(await safeModeText()).toContain('以安全模式启动：这次只起了系统插件');
    await userEvent.keyboard('{Escape}');
    await expect.element(safeModePage()).toBeVisible();
    await expect.element(page.getByRole('button', { name: '先回画布' })).not.toBeInTheDocument();
    await page.getByRole('button', { name: '正常重新启动' }).click();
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
