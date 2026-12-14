import type { PluginList } from '@openatelier/sdk';
import {
  testAvailablePlugin,
  testConfirmCard,
  testLatestPlugin,
  testMarketPlugin,
  testPluginList,
} from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { pluginDetailOf as detailOf, type DetailUninstallState } from './plugin-detail.ts';

const AT = '2026-12-11T08:00:00.000Z';
const INSTALLED_VERSION = '0.1.0-beta';
const LATEST = testLatestPlugin({
  requires: {
    plugins: { 'openatelier.test-echo': { minVersion: '0.2.0-beta', optional: false } },
  },
});
const SERVICE = testMarketPlugin({
  id: 'openatelier.test-echo',
  kind: 'system',
  version: '0.1.0-beta',
  hasHost: true,
  contributes: {
    cardTypes: [],
    commands: 0,
    services: ['openatelier.test-echo/echo'],
    extensionPoints: ['openatelier.test-echo/greeters'],
    extensions: {},
  },
});
// 装着的 0.1.0-beta 自己只要服务；新版 0.2.0-beta 要回声服务 0.2.0-beta（在 latest.requires 里）
const CARD = testMarketPlugin({
  id: 'openatelier.test-echo-card',
  previousVersion: '0.0.9-beta',
  hasUpdate: true,
  latest: LATEST,
  contributes: {
    cardTypes: ['openatelier.test-echo-card/card'],
    commands: 2,
    services: [],
    extensionPoints: [],
    extensions: {},
  },
  requires: {
    services: {
      'openatelier.test-echo/echo': { version: '1.0', optional: false },
      'x.missing/y': { version: '1.0', optional: true },
      'openatelier.shell/config': { version: '1.0', optional: false },
    },
    extensionPoints: {},
    plugins: {},
  },
  capabilities: [
    { text: '低', risk: 'low' },
    { text: '高', risk: 'high' },
    { text: '中', risk: 'mid' },
  ],
});
const GREETER = testMarketPlugin({
  id: 'tester.greeter-new',
  kind: 'personal',
  hasHost: true,
  requires: {
    services: {},
    extensionPoints: { 'openatelier.test-echo/greeters': '1.0' },
    plugins: {},
  },
});
const LIST = testPluginList({ plugins: [SERVICE, CARD, GREETER] });
const CLOSED: DetailUninstallState = {
  isOpen: false,
  shouldTrashData: false,
  operationId: null,
  tracking: null,
};

function pluginDetailOf(list: PluginList, id: string, more: { cards?: never[] } = {}) {
  return detailOf({ list, cards: more.cards ?? [], id, uninstall: CLOSED, isDisableOpen: false });
}

describe('一个插件的详情（需求 0257，设置定稿第 4.4.6 节）', () => {
  test('要求：装着的写它自己要的服务（有没有人提供，内核服务一直有，可选的标出来）；新版本要的系统插件写在「新版本」那一节', () => {
    const detail = pluginDetailOf(LIST, CARD.id);
    expect(detail?.requirements.lines).toEqual([
      {
        kind: 'service',
        name: 'openatelier.test-echo/echo',
        wanted: '1.0',
        isOptional: false,
        isMet: true,
      },
      { kind: 'service', name: 'x.missing/y', wanted: '1.0', isOptional: true, isMet: false },
      {
        kind: 'service',
        name: 'openatelier.shell/config',
        wanted: '1.0',
        isOptional: false,
        isMet: true,
      },
    ]);
    expect(detail?.latest).toMatchObject({
      isNew: true,
      version: '0.2.0-beta',
      requirements: [
        { kind: 'plugin', name: SERVICE.id, wanted: '0.2.0-beta', isOptional: false, isMet: false },
      ],
    });
  });

  test('没装的：要求取总清单那一版，「最新版本」那一节不再重复列', () => {
    const available = testAvailablePlugin({
      latest: LATEST,
      requires: {
        services: {},
        extensionPoints: {},
        plugins: { [SERVICE.id]: { minVersion: '0.1.0-beta', optional: false } },
      },
    });
    const detail = pluginDetailOf(testPluginList({ plugins: [SERVICE, available] }), available.id);
    expect(detail?.requirements.lines).toEqual([
      { kind: 'plugin', name: SERVICE.id, wanted: '0.1.0-beta', isOptional: false, isMet: true },
    ]);
    expect(detail?.latest).toMatchObject({ isNew: false, requirements: [] });
    expect(detail?.versions).toBeNull();
  });

  test('谁在用它：要它提供的服务的、要它开的口子的', () => {
    expect(pluginDetailOf(LIST, SERVICE.id)?.usedBy).toEqual([CARD.name, GREETER.name]);
  });

  test('能力按风险排；信任说明按有哪几部分、是不是官方；加了什么只列有的', () => {
    const detail = pluginDetailOf(LIST, CARD.id);
    expect(detail?.capabilities.map(({ risk }) => risk)).toEqual(['high', 'mid', 'low']);
    expect(detail?.trust).toEqual(['page-code']);
    expect(detail?.contributes).toEqual([
      { kind: 'cards', count: 1 },
      { kind: 'commands', count: 2 },
    ]);
    expect(pluginDetailOf(LIST, GREETER.id)?.trust).toEqual([
      'page-code',
      'host-code',
      'not-official',
    ]);
    expect(pluginDetailOf(LIST, GREETER.id)?.info.isSigned).toBe(false);
  });

  test('头和能点的：系统插件没有开关、只写不能卸载；有上一个能回去；有新版本能更新，连不上时灰着；在做操作时什么都不能点', () => {
    expect(pluginDetailOf(LIST, SERVICE.id)).toMatchObject({
      head: { toggle: null },
      uninstall: { step: 'system' },
    });
    expect(pluginDetailOf(LIST, CARD.id)).toMatchObject({
      head: {
        primary: { kind: 'update', version: '0.2.0-beta', isEnabled: true },
        toggle: { isOn: true },
      },
      versions: { canRollback: true },
      uninstall: { step: 'idle', isPersonal: false, version: '0.1.0-beta' },
      status: { status: null, canReload: true, canOpenLog: true },
    });
    const offline = testPluginList({
      plugins: [CARD],
      index: { fetchedAt: AT, sequence: 1, isChecking: false, error: { kind: 'network' } },
    });
    expect(pluginDetailOf(offline, CARD.id)?.head.primary).toMatchObject({ isEnabled: false });
    const busy = testPluginList({
      plugins: [{ ...CARD, operation: { id: 'op', kind: 'queued' } }],
    });
    expect(pluginDetailOf(busy, CARD.id)).toMatchObject({
      head: { primary: null, toggle: null },
      versions: { canRollback: false },
      status: { canReload: false },
      uninstall: null,
    });
    const available = testPluginList({ plugins: [testAvailablePlugin({ latest: LATEST })] });
    expect(pluginDetailOf(available, 'tester.plugin')).toMatchObject({
      head: { primary: { kind: 'install' }, toggle: null },
      uninstall: null,
    });
  });

  test('文件被改过、总清单里正好是这一版（需求 0260）：头上的主按钮是「重新装 x」，连不上时灰着', () => {
    const damaged = testMarketPlugin({
      ...CARD,
      state: 'damaged',
      hasUpdate: false,
      version: INSTALLED_VERSION,
      latest: testLatestPlugin({ version: INSTALLED_VERSION }),
    });
    const list = testPluginList({ plugins: [damaged] });
    expect(pluginDetailOf(list, CARD.id)?.head.primary).toEqual({
      kind: 'reinstall',
      version: INSTALLED_VERSION,
      isEnabled: true,
    });
  });

  test('这个插件的提示不带「看详情」（已经在详情里了）', () => {
    const notices = [
      {
        id: 'n1',
        pluginId: CARD.id,
        problem: { code: 'disabled-by-problem', params: { cause: 'apply-failed' }, at: AT },
      },
    ];
    const detail = pluginDetailOf(testPluginList({ plugins: [CARD], notices }), CARD.id);
    expect(detail?.notices.map((notice) => notice.actions)).toEqual([
      ['logs', 'reload', 'rollback'],
    ]);
  });

  test('停用前的影响：有卡片种类、或有别的插件用着它才展开；都没有是 null', () => {
    const open = (id: string) =>
      detailOf({ list: LIST, cards: [], id, uninstall: CLOSED, isDisableOpen: true })?.disable;
    expect(open(CARD.id)).toEqual({ hasCards: true, usedBy: [] });
    expect(open(SERVICE.id)).toEqual({ hasCards: false, usedBy: [CARD.name, GREETER.name] });
    expect(open(GREETER.id)).toBeNull();
    expect(pluginDetailOf(LIST, CARD.id)?.disable).toBeNull();
  });

  test('卸载那一块：展开后先在准备，确认卡到了能点「卸载」（列出会用不了的），点了在卸，卸完、没做成写结果', () => {
    const tracking = {
      flow: 'uninstall' as const,
      operationId: 'op-u',
      confirmed: null,
      isCanceled: false,
      retry: null,
    };
    const opened = { ...CLOSED, isOpen: true, operationId: 'op-u', tracking };
    const uninstallOf = (input: {
      list?: PluginList;
      cards?: ReturnType<typeof testConfirmCard>[];
      uninstall?: DetailUninstallState;
    }) =>
      detailOf({
        list: input.list ?? LIST,
        cards: input.cards ?? [],
        id: CARD.id,
        uninstall: input.uninstall ?? opened,
        isDisableOpen: false,
      })?.uninstall;
    expect(uninstallOf({})).toMatchObject({ step: 'preparing', canConfirm: false });
    const card = testConfirmCard({
      operationId: 'op-u',
      breaks: [{ id: GREETER.id, name: GREETER.name }],
    });
    expect(uninstallOf({ cards: [card] })).toMatchObject({
      step: 'ready',
      canConfirm: true,
      breaks: [GREETER.name],
    });
    const target = { id: CARD.id, name: CARD.name, version: null, isAsked: true };
    // 点了确认、列表里它还装着：在卸
    const confirmed = { ...opened, tracking: { ...tracking, confirmed: [target] } };
    expect(uninstallOf({ cards: [card], uninstall: confirmed })).toMatchObject({
      step: 'confirming',
      canConfirm: false,
    });
    const gone = testPluginList({
      plugins: [
        SERVICE,
        testAvailablePlugin({ id: CARD.id, uninstalled: { lastVersion: '0.1.0-beta', at: AT } }),
      ],
    });
    const done = {
      ...opened,
      tracking: {
        ...tracking,
        confirmed: [{ id: CARD.id, name: CARD.name, version: null, isAsked: true }],
      },
    };
    expect(uninstallOf({ list: gone, uninstall: done })).toMatchObject({
      step: 'done',
      version: '0.1.0-beta',
    });
    const failedList = testPluginList({
      plugins: [CARD],
      notices: [
        {
          id: 'n',
          pluginId: CARD.id,
          operationId: 'op-u',
          problem: { code: 'operation-failed', params: {}, at: AT },
        },
      ],
    });
    expect(uninstallOf({ list: failedList, uninstall: done })).toMatchObject({
      step: 'failed',
      problem: { code: 'operation-failed' },
    });
  });

  test('不在列表里了：null', () => {
    expect(pluginDetailOf(LIST, 'tester.gone')).toBeNull();
  });
});

// 一个软件自带 0.1.0-beta 的插件，它的详情里「软件自带」那一行
const bundledOf = (overrides: Parameters<typeof testMarketPlugin>[0]) => {
  const plugin = testMarketPlugin({
    id: 'tester.x',
    bundledVersion: '0.1.0-beta',
    ...overrides,
  });
  return pluginDetailOf(testPluginList({ plugins: [plugin] }), plugin.id)?.bundled;
};

describe('软件自带的那一版（需求 0271）', () => {
  test('在用的不是它：能装回；就是它、文件没坏：不用装回；文件坏了：能装回；在做操作：不能点；软件没带：没有这一行', () => {
    expect(bundledOf({ version: '0.2.0-beta' })).toEqual({
      version: '0.1.0-beta',
      canRestore: true,
    });
    expect(bundledOf({ version: '0.1.0-beta' })?.canRestore).toBe(false);
    expect(bundledOf({ version: '0.1.0-beta', state: 'damaged' })?.canRestore).toBe(true);
    const busy = { id: 'op', kind: 'downloading' } as const;
    expect(bundledOf({ version: '0.2.0-beta', operation: busy })?.canRestore).toBe(false);
    expect(bundledOf({ bundledVersion: null })).toBeNull();
  });
});
