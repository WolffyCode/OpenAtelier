import '@openatelier/ui/theme.css';
import { WORKBENCH_STORAGE_VERSION } from '@openatelier/client-core';
import type { AppInstallResult, AppUpdateState } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { InstallRefusal } from '../app-update/app-update-context.ts';
import { createFakeAppUpdate, type FakeAppUpdate } from '../app-update/app-update-testing.ts';
import { renderWorkbench } from '../testing.tsx';

const island = page.getByRole('toolbar', { name: '浮岛' });
const updateButton = island.getByRole('button', { name: '软件更新' });
const panel = page.getByRole('dialog', { name: '软件更新' });
const HIDE_OVERLAYS = '{Meta>}{Backslash}{/Meta}';
const CURRENT = '0.3.0-beta';
const NEXT = '0.3.1-beta';
const PREVIOUS = '0.2.9-beta';
const RELEASE = {
  version: NEXT,
  size: 168_000_000,
  publishedAt: '2026-12-12T08:00:00Z',
  changes: [
    { version: NEXT, title: 'fix: 新的那条', commit: 'aaaaaaaa' },
    { version: CURRENT, title: 'feat: 已经有了', commit: 'bbbbbbbb' },
  ],
  canvasFormat: WORKBENCH_STORAGE_VERSION,
};
const ROLLED_BACK: AppInstallResult = {
  format: 1,
  mode: 'install',
  outcome: 'rolled-back',
  from: CURRENT,
  to: NEXT,
  reason: '0.3.1-beta 没能起来，已回到 0.3.0-beta',
  at: '2026-12-12T08:00:00Z',
};

function stateOf(overrides: Partial<AppUpdateState> = {}): AppUpdateState {
  return { phase: 'idle', current: CURRENT, ...overrides };
}

/** 这个 CSS 变量此刻算出来的颜色（rgb 写法），跟 getComputedStyle 读到的背景色比。 */
function colorOf(variable: string): string {
  const probe = document.createElement('span');
  probe.style.background = `var(${variable})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
}

function hintDotIn(element: Element): HTMLElement | null {
  return element.querySelector<HTMLElement>('[data-update-signal]');
}

function actionIn(name: string): HTMLButtonElement {
  const button = panel.element().querySelector<HTMLButtonElement>(`[data-update-action="${name}"]`);
  if (button === null) {
    throw new Error(`更新面板里没有 ${name} 按钮`);
  }
  return button;
}

async function renderWithUpdate(
  state: AppUpdateState,
  options: { readonly hasActions?: boolean } = {},
): Promise<
  FakeAppUpdate & { readonly runtime: Awaited<ReturnType<typeof renderWorkbench>>['runtime'] }
> {
  const fake = createFakeAppUpdate(options);
  fake.show(state);
  const { runtime } = await renderWorkbench({ appUpdate: fake.entry });
  return { ...fake, runtime };
}

async function openPanel(): Promise<void> {
  await updateButton.click();
  await expect.element(panel).toBeVisible();
}

describe('浮岛上的更新按钮（需求 0227，设计第 9.1 节）', () => {
  test('没交入口时没有更新按钮', async () => {
    await renderWorkbench();
    await expect.element(island).toBeVisible();
    expect(updateButton.query()).toBeNull();
  });

  test('平时不出现；有了新版本出现在当前画布那一段和齿轮之间，带主题色小圆点', async () => {
    const fake = await renderWithUpdate(stateOf());
    await expect.element(island).toBeVisible();
    expect(updateButton.query()).toBeNull();
    fake.show(stateOf({ phase: 'available', release: RELEASE }));
    await expect.element(updateButton).toBeVisible();
    const button = updateButton.element();
    expect(button.nextElementSibling?.getAttribute('aria-label')).toBe('设置');
    expect(button.previousElementSibling?.querySelector('[data-update-signal]')).toBeNull();
    const dot = hintDotIn(button);
    expect(dot?.dataset.updateSignal).toBe('info');
    expect(dot === null ? null : getComputedStyle(dot).backgroundColor).toBe(colorOf('--oa-info'));
  });

  test('出错、位置不对、换包没成：警告色小圆点', async () => {
    const fake = await renderWithUpdate(stateOf({ phase: 'failed', problem: '网络不通' }));
    await expect.element(updateButton).toBeVisible();
    const warning = colorOf('--oa-warning');
    await expect
      .poll(
        () => getComputedStyle(hintDotIn(updateButton.element()) ?? document.body).backgroundColor,
      )
      .toBe(warning);
    fake.show(stateOf({ lastResult: ROLLED_BACK }));
    await expect
      .poll(() => hintDotIn(updateButton.element())?.dataset.updateSignal)
      .toBe('warning');
  });

  test('不查更新（开发版）时什么都不出', async () => {
    await renderWithUpdate(stateOf({ phase: 'disabled', problem: '开发版不检查更新' }));
    await expect.element(island).toBeVisible();
    expect(updateButton.query()).toBeNull();
  });

  test('⌘\\ 收成圆点时圆点右上角也带小圆点；没有要看的就不带', async () => {
    const fake = await renderWithUpdate(stateOf({ phase: 'ready', release: RELEASE }));
    await expect.element(updateButton).toBeVisible();
    await userEvent.keyboard(HIDE_OVERLAYS);
    const collapsedDot = document.querySelector<HTMLElement>('[data-island-dot]');
    expect(collapsedDot === null ? null : hintDotIn(collapsedDot)?.dataset.updateSignal).toBe(
      'info',
    );
    fake.show(stateOf());
    await expect.poll(() => (collapsedDot === null ? null : hintDotIn(collapsedDot))).toBeNull();
  });

  test('开着设置时浮岛上没有更新按钮，关掉回来', async () => {
    const { runtime } = await renderWithUpdate(stateOf({ phase: 'available', release: RELEASE }));
    await expect.element(updateButton).toBeVisible();
    runtime.settings.toggle();
    await expect.element(island.getByRole('button', { name: '回到「画布 1」' })).toBeVisible();
    await expect.poll(() => updateButton.query()).toBeNull();
    runtime.settings.toggle();
    await expect.element(updateButton).toBeVisible();
  });
});

describe('更新面板（设计第 9.2 节）', () => {
  test('点按钮开关面板；第一行当前版本和「检查更新」，点了手动查一次', async () => {
    const fake = await renderWithUpdate(stateOf({ phase: 'available', release: RELEASE }));
    await openPanel();
    await expect.element(panel.getByText(`当前版本 ${CURRENT}`)).toBeVisible();
    await expect.element(panel.getByText('还没检查过')).toBeVisible();
    actionIn('check').click();
    expect(fake.service.check).toHaveBeenCalledWith(true);
    await updateButton.click();
    await expect.poll(() => panel.query()).toBeNull();
  });

  test('有新版本：版本号和大小、更新、跳过；更新内容只列现在用的之后的', async () => {
    const fake = await renderWithUpdate(stateOf({ phase: 'available', release: RELEASE }));
    await openPanel();
    await expect.element(panel.getByText(`发现新版本 ${NEXT}（168 MB）`)).toBeVisible();
    await panel.getByRole('button', { name: '更新内容' }).click();
    await expect.element(panel.getByText('fix: 新的那条')).toBeVisible();
    expect(panel.getByText('feat: 已经有了').query()).toBeNull();
    actionIn('download').click();
    expect(fake.service.download).toHaveBeenCalledOnce();
    actionIn('skip').click();
    expect(fake.service.skip).toHaveBeenCalledWith(NEXT);
  });

  test('正在下：百分比和进度条、取消；「检查更新」点不了', async () => {
    const fake = await renderWithUpdate(
      stateOf({ phase: 'downloading', release: RELEASE, progress: { received: 42, total: 100 } }),
    );
    await openPanel();
    await expect.element(panel.getByText('正在下载更新 · 42%')).toBeVisible();
    await expect.element(panel.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42');
    expect(actionIn('check').disabled).toBe(true);
    actionIn('cancel').click();
    expect(fake.service.cancelDownload).toHaveBeenCalledOnce();
  });

  test('失败带版本能重试，不带版本只能关掉', async () => {
    const fake = await renderWithUpdate(
      stateOf({ phase: 'failed', release: RELEASE, problem: '核对没过' }),
    );
    await openPanel();
    await expect.element(panel.getByText('更新失败：核对没过')).toBeVisible();
    actionIn('retry').click();
    expect(fake.service.retry).toHaveBeenCalledOnce();
    fake.show(stateOf({ phase: 'failed', problem: '网络不通' }));
    await expect.element(panel.getByText('检查失败：网络不通')).toBeVisible();
    actionIn('dismiss').click();
    expect(fake.service.dismiss).toHaveBeenCalledOnce();
  });

  test('位置不对：按是哪一种给按钮；在别的磁盘上只提示', async () => {
    const fake = await renderWithUpdate(
      stateOf({ phase: 'blocked', blockedBy: 'translocated', problem: '先拖进「应用程序」' }),
    );
    await openPanel();
    await expect.element(panel.getByText('先拖进「应用程序」')).toBeVisible();
    actionIn('reveal').click();
    expect(fake.actions.revealApp).toHaveBeenCalledOnce();
    fake.show(stateOf({ phase: 'blocked', blockedBy: 'notWritable', problem: '写不进去' }));
    await expect.element(panel.getByText('写不进去')).toBeVisible();
    // 「去 GitHub 下载」这一行和最后一行都有：点位置不对这一行的
    const blockedRow = panel.element().querySelector('[data-update-row="blocked"]');
    blockedRow?.querySelector<HTMLButtonElement>('[data-update-action="releases"]')?.click();
    expect(fake.actions.openReleasesPage).toHaveBeenCalledOnce();
    fake.show(stateOf({ phase: 'blocked', blockedBy: 'otherVolume', problem: '在别的磁盘上' }));
    await expect.element(panel.getByText('在别的磁盘上')).toBeVisible();
    const otherVolumeRow = panel.element().querySelector('[data-update-row="blocked"]');
    expect(otherVolumeRow?.querySelector('button')).toBeNull();
  });

  test('换包没成：照原话显示，关掉调 dismiss；正在用的版本被撤回另起一行', async () => {
    const fake = await renderWithUpdate(
      stateOf({ lastResult: ROLLED_BACK, withdrawnCurrent: { reason: '会清空画布' } }),
    );
    await openPanel();
    await expect.element(panel.getByText(ROLLED_BACK.reason ?? '')).toBeVisible();
    await expect.element(panel.getByText('这个版本已撤回：会清空画布')).toBeVisible();
    actionIn('dismiss').click();
    expect(fake.service.dismiss).toHaveBeenCalledOnce();
  });

  test('没有上一个版本：指去 GitHub；Esc 收起', async () => {
    const fake = await renderWithUpdate(stateOf({ phase: 'available', release: RELEASE }));
    await openPanel();
    await expect
      .element(panel.getByText('没有留着上一个版本，旧版本可以去 GitHub 下载'))
      .toBeVisible();
    actionIn('releases').click();
    expect(fake.actions.openReleasesPage).toHaveBeenCalledOnce();
    await userEvent.keyboard('{Escape}');
    await expect.poll(() => panel.query()).toBeNull();
  });
});

describe('确认卡（设计第 9.3 节）', () => {
  test('重启并安装：会重启、对话打断、起不来自动回去；确认后等主进程，装不了照原话显示', async () => {
    const fake = await renderWithUpdate(stateOf({ phase: 'ready', release: RELEASE }));
    const pending = Promise.withResolvers<InstallRefusal | undefined>();
    fake.actions.install.mockReturnValue(pending.promise);
    await openPanel();
    actionIn('install').click();
    await expect.element(panel.getByText(`重启并安装到 ${NEXT}？`)).toBeVisible();
    await expect.element(panel.getByText(`新版要是起不来，会自动回到 ${CURRENT}`)).toBeVisible();
    expect(panel.getByText('画布布局会清空（这一版的画布格式变了）').query()).toBeNull();
    actionIn('confirm').click();
    await expect.element(panel.getByText('正在准备安装…')).toBeVisible();
    expect(fake.actions.install).toHaveBeenCalledWith(NEXT);
    expect(actionIn('confirm').disabled).toBe(true);
    pending.resolve({ reason: '还有一次安装没结束' });
    await expect.element(panel.getByText('还有一次安装没结束')).toBeVisible();
    expect(actionIn('confirm').disabled).toBe(false);
  });

  test('新版画布格式不一样：写明画布会清空、退回以后也是空的', async () => {
    const release = { ...RELEASE, canvasFormat: WORKBENCH_STORAGE_VERSION + 1 };
    await renderWithUpdate(stateOf({ phase: 'ready', release }));
    await openPanel();
    actionIn('install').click();
    await expect.element(panel.getByText('画布布局会清空（这一版的画布格式变了）')).toBeVisible();
    await expect.element(panel.getByText('（画布格式变了，退回以后画布也是空的）')).toBeVisible();
  });

  test('回到上一个版本：没有「起不来自动回去」那句；确认调 swapBack', async () => {
    // 刚更新完才有按钮（主题色）：上一个版本是换包时留下的
    const installed: AppInstallResult = {
      format: 1,
      mode: 'install',
      outcome: 'installed',
      from: PREVIOUS,
      to: CURRENT,
      at: '2026-12-12T08:00:00Z',
    };
    const fake = await renderWithUpdate(
      stateOf({
        lastResult: installed,
        previous: { version: PREVIOUS, canvasFormat: WORKBENCH_STORAGE_VERSION },
      }),
    );
    await openPanel();
    await expect.element(panel.getByText(`回到上一个版本 ${PREVIOUS}`)).toBeVisible();
    actionIn('goBack').click();
    await expect.element(panel.getByText(`回到 ${PREVIOUS}？`)).toBeVisible();
    expect(panel.getByText(/会自动回到/).query()).toBeNull();
    actionIn('confirm').click();
    await expect.poll(() => fake.actions.swapBack.mock.calls.length).toBe(1);
  });

  test('浏览器页面里没有主进程：确认后说只能在 Mac 客户端里装', async () => {
    await renderWithUpdate(stateOf({ phase: 'ready', release: RELEASE }), { hasActions: false });
    await openPanel();
    actionIn('install').click();
    await expect.element(panel.getByText(`重启并安装到 ${NEXT}？`)).toBeVisible();
    actionIn('confirm').click();
    await expect.element(panel.getByText('只能在 Mac 客户端里装')).toBeVisible();
  });
});

describe('应用菜单的「检查更新…」（设计第 9.6 节）', () => {
  test('收着、开着设置时：关掉设置、展开浮岛、弹出更新面板，手动查一次', async () => {
    const fake = await renderWithUpdate(stateOf({ phase: 'upToDate' }));
    await userEvent.keyboard(HIDE_OVERLAYS);
    fake.runtime.settings.toggle();
    await expect.element(page.getByRole('region', { name: '设置' })).toBeVisible();
    fake.requestOpen();
    await expect.element(panel).toBeVisible();
    expect(fake.runtime.settings.getState().isOpen).toBe(false);
    await expect.element(updateButton).toBeVisible();
    expect(fake.service.check).toHaveBeenCalledWith(true);
    // 等浮岛停稳才弹：面板贴着浮岛，不在缩着的半路上量
    const islandBox = island.element().getBoundingClientRect();
    const panelBox = panel.element().getBoundingClientRect();
    expect(panelBox.bottom).toBeLessThanOrEqual(islandBox.top);
  });

  test('还没连上本机后台：从菜单打开面板，写还没连上', async () => {
    const fake = createFakeAppUpdate();
    await renderWorkbench({ appUpdate: fake.entry });
    fake.requestOpen();
    await expect.element(panel.getByText('还没连上本机后台，查不了更新')).toBeVisible();
  });

  test('不查更新时也能从菜单打开面板看原因', async () => {
    const fake = await renderWithUpdate(
      stateOf({ phase: 'disabled', problem: '开发版不检查更新' }),
    );
    fake.requestOpen();
    await expect.element(panel.getByText('不检查更新：开发版不检查更新')).toBeVisible();
    await expect.element(updateButton).toBeVisible();
  });
});
