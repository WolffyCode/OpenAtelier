// 安全模式页「装上缺的系统插件」（需求 0279）：本机 host 换成假的插件管理，核点了装哪几个、确认卡怎么写、没拿到总清单写什么
import '@openatelier/ui/theme.css';
import type { PluginMarketService } from '@openatelier/client-core';
import {
  pluginsContract,
  wireName,
  type ConfirmCard,
  type PluginList,
} from '@openatelier/protocol';
import {
  testAvailablePlugin,
  testConfirmCard,
  testLatestPlugin,
  testMarketPlugin,
  testPluginList,
} from '@openatelier/protocol/testing';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { connectedPluginMarket } from '../settings/system-tabs/models/testing.ts';
import { renderInWorkbench } from '../testing.tsx';
import type { SafeModeMarket } from './safe-mode-market.ts';
import { SafeModePlugins } from './safe-mode-plugins.tsx';
import { createSafeModeStore, SafeModeStoreContext } from './safe-mode-store.ts';

const INSTALL_METHOD = wireName(pluginsContract, 'install');
const SIDEBAR = testAvailablePlugin({
  id: 'openatelier.sidebar',
  name: { 'zh-CN': '侧边栏', en: 'Sidebar' },
  kind: 'system',
  role: 'sidebar',
  latest: testLatestPlugin({ version: '0.2.0-beta' }),
});
const OPERATION = 'operation-1';
// 默认那张卡的那一项就是 install：换成侧边栏这一版
const INSTALL_CARD = testConfirmCard({
  operationId: OPERATION,
  items: testConfirmCard().items.map((item) => ({
    ...item,
    plugin: {
      id: SIDEBAR.id,
      name: SIDEBAR.name,
      kind: 'system',
      version: '0.2.0-beta',
      parts: ['page'],
    },
  })),
});

/** 本机 host 的版本组要侧边栏、没人担：缺侧边栏。 */
function missingSidebar() {
  const store = createSafeModeStore();
  store.getState().noteLocalHost({
    isSafeMode: true,
    uiGroup: { plugins: [], requiredRoles: ['sidebar'] },
  });
  return store;
}

// 安全模式页拿的是本机 host 的插件管理：这里直接把真的插件管理（接假的本机 host）接成它
function safeModeMarketOf(market: PluginMarketService): SafeModeMarket {
  const view = market.current();
  return {
    view,
    call: async (method, inputFor) =>
      view.hostId === null ? undefined : market.call(method, inputFor(view.hostId)),
  };
}

async function renderPlugins(list: PluginList, cards: readonly ConfirmCard[] = []) {
  const connected = await connectedPluginMarket(list, cards);
  await vi.waitFor(() => expect(connected.market.current().list).toBeDefined());
  const rendered = await renderInWorkbench(
    <SafeModeStoreContext value={missingSidebar()}>
      <SafeModePlugins
        market={safeModeMarketOf(connected.market)}
        changedIds={new Set()}
        onChanged={() => undefined}
      />
    </SafeModeStoreContext>,
  );
  onTestFinished(() => rendered.unmount());
  return connected;
}

describe('安全模式页：装上缺的系统插件（需求 0279）', () => {
  test('总清单里有担这个角色的系统插件：出「装上缺的系统插件（1 个）」，点了经 host 装它，确认卡写「装上」', async () => {
    const { peer } = await renderPlugins(testPluginList({ plugins: [SIDEBAR] }), [INSTALL_CARD]);
    await expect.element(page.getByText('缺 1 个系统插件')).toBeVisible();
    await expect.element(page.getByText('装上「侧边栏」0.2.0-beta')).not.toBeInTheDocument();
    await page.getByRole('button', { name: '装上缺的系统插件（1 个）' }).click();
    await vi.waitFor(() => expect(peer.requests(INSTALL_METHOD)).toHaveLength(1));
    expect(peer.reply(INSTALL_METHOD, { output: { operationId: OPERATION } }).input).toEqual({
      ids: [SIDEBAR.id],
    });
    await expect.element(page.getByText('装上「侧边栏」0.2.0-beta')).toBeVisible();
  });

  test('防连点：点下去等回答时按钮灰掉；要装的插件已经有操作在跑（等确认）时也灰着（审核后半第 2 条）', async () => {
    const { peer } = await renderPlugins(testPluginList({ plugins: [SIDEBAR] }));
    const button = page.getByRole('button', { name: '装上缺的系统插件（1 个）' });
    await button.click();
    await expect.element(button).toBeDisabled();
    await vi.waitFor(() => expect(peer.requests(INSTALL_METHOD)).toHaveLength(1));
    peer.reply(INSTALL_METHOD, { output: { operationId: OPERATION } });
    await expect.element(button).toBeEnabled();
  });

  test('担这个角色的插件已经有操作在跑：按钮灰着，不再发第二次', async () => {
    const waiting = { ...SIDEBAR, operation: { id: OPERATION, kind: 'awaiting-confirm' } };
    await renderPlugins(testPluginList({ plugins: [waiting] }));
    await expect
      .element(page.getByRole('button', { name: '装上缺的系统插件（1 个）' }))
      .toBeDisabled();
  });

  test('担这个角色的插件装着、没起来：写「装着但没起来，见下面的插件表」，不出「装上」（审核后半第 1 条）', async () => {
    const down = testMarketPlugin({
      id: SIDEBAR.id,
      name: SIDEBAR.name,
      kind: 'system',
      role: 'sidebar',
      state: 'damaged',
    });
    await renderPlugins(testPluginList({ plugins: [down] }));
    await expect.element(page.getByText('装着但没起来，见下面的插件表：侧边栏')).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: /装上缺的系统插件/u }))
      .not.toBeInTheDocument();
  });

  test('还没拿到过插件清单：不出「装上」，写连上网才能装', async () => {
    await renderPlugins(
      testPluginList({
        index: { fetchedAt: null, sequence: null, isChecking: false },
        plugins: [SIDEBAR],
      }),
    );
    await expect.element(page.getByText('还没拿到插件清单，连上网才能装')).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: /装上缺的系统插件/u }))
      .not.toBeInTheDocument();
  });

  test('插件清单里没有担这个角色的：写清单里没有哪个角色，不出「装上」', async () => {
    await renderPlugins(testPluginList());
    await expect.element(page.getByText('插件清单里没有：侧边栏')).toBeVisible();
    await expect
      .element(page.getByRole('button', { name: /装上缺的系统插件/u }))
      .not.toBeInTheDocument();
  });
});
