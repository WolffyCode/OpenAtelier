import { testConfirmCard, testMarketPlugin, testPluginList } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { confirmedTargetsOf, stepCardOf, stepViewOf, type StepTracking } from './plugin-steps.ts';

const AT = '2026-12-11T08:00:00.000Z';
const OPERATION = 'operation-1';
const PLUGIN = 'tester.plugin';
const MARKET: StepTracking = {
  flow: 'market',
  operationId: OPERATION,
  confirmed: null,
  isCanceled: false,
  retry: { action: 'install', ids: [PLUGIN] },
};

function withOperation(kind: string, progress?: number) {
  return testPluginList({
    plugins: [
      testMarketPlugin({
        operation: { id: OPERATION, kind, ...(progress === undefined ? {} : { progress }) },
      }),
    ],
  });
}

describe('步骤卡走到哪一步（需求 0257）', () => {
  test('市场装：下载（带进度）→ 核对 → 确认（带卡）→ 换上 → 生效', () => {
    expect(
      stepCardOf(MARKET, { list: withOperation('downloading', 0.4), cards: [] }),
    ).toMatchObject({
      steps: ['download', 'verify', 'confirm', 'swap', 'done'],
      phase: { step: 'download', progress: 0.4 },
      currentIndex: 0,
      canCancel: true,
    });
    expect(stepCardOf(MARKET, { list: withOperation('verifying'), cards: [] }).phase.step).toBe(
      'verify',
    );
    const card = testConfirmCard({ operationId: OPERATION });
    const confirming = stepCardOf(MARKET, {
      list: withOperation('awaiting-confirm'),
      cards: [card],
    });
    expect(confirming).toMatchObject({
      phase: { step: 'confirm', card },
      currentIndex: 2,
      canCancel: true,
    });
    const confirmed = { ...MARKET, confirmed: confirmedTargetsOf(card, []) };
    const swapping = stepCardOf(confirmed, { list: withOperation('swapping'), cards: [] });
    expect(swapping).toMatchObject({ phase: { step: 'swap' }, canCancel: false });
    const live = testPluginList({ plugins: [testMarketPlugin({ version: '0.1.0-beta' })] });
    expect(stepCardOf(confirmed, { list: live, cards: [] }).phase.step).toBe('done');
  });

  test('确认了、列表还没换到卡上的版本：还在换上，不算生效', () => {
    const card = testConfirmCard({ operationId: OPERATION });
    const confirmed = { ...MARKET, confirmed: confirmedTargetsOf(card, []) };
    const old = testPluginList({ plugins: [testMarketPlugin({ version: '0.0.1-beta' })] });
    expect(stepCardOf(confirmed, { list: old, cards: [] }).phase.step).toBe('swap');
  });

  test('带这次操作 id 的「没做完」「导入被拒」「没装全」提示：没做成，停在那一步；别的操作的不算', () => {
    const failed = testPluginList({
      notices: [
        { id: 'n1', operationId: 'other', problem: { code: 'operation-failed', at: AT } },
        {
          id: 'n2',
          operationId: OPERATION,
          problem: { code: 'import-rejected', params: { cause: 'impostor' }, at: AT },
        },
      ],
    });
    const importing: StepTracking = { ...MARKET, flow: 'import' };
    expect(stepCardOf(importing, { list: failed, cards: [] })).toMatchObject({
      phase: { step: 'failed', problem: { code: 'import-rejected' } },
      currentIndex: 1,
      canCancel: false,
    });
  });

  test('导入：还没点「导入」是选包；点了还没出卡是核对', () => {
    const picking: StepTracking = {
      flow: 'import',
      operationId: null,
      confirmed: null,
      isCanceled: false,
      retry: null,
    };
    expect(stepCardOf(picking, { list: testPluginList(), cards: [] })).toMatchObject({
      steps: ['pick', 'verify', 'confirm', 'swap', 'done'],
      phase: { step: 'pick' },
      canCancel: false,
    });
    const verifying = { ...picking, operationId: OPERATION };
    expect(stepCardOf(verifying, { list: testPluginList(), cards: [] }).phase.step).toBe('verify');
  });

  test('取消了：写已取消', () => {
    expect(
      stepCardOf({ ...MARKET, isCanceled: true }, { list: testPluginList(), cards: [] }).phase.step,
    ).toBe('canceled');
  });

  test('确认时记下卡上要换的：勾掉的不算，卸载的版本是 null；卸载完不在已安装里了才算生效', () => {
    const [item] = testConfirmCard().items;
    if (item === undefined) {
      throw new Error('测试的确认卡上要有一项');
    }
    const other = {
      ...item,
      reason: 'changedTogether',
      plugin: { ...item.plugin, id: 'tester.other' },
    };
    const card = testConfirmCard({
      operationId: OPERATION,
      items: [{ ...item, change: 'uninstall' }, other],
    });
    const targets = confirmedTargetsOf(card, ['tester.other']);
    expect(targets).toEqual([{ id: PLUGIN, name: item.plugin.name, version: null, isAsked: true }]);
    const uninstall: StepTracking = {
      flow: 'uninstall',
      operationId: OPERATION,
      confirmed: targets,
      isCanceled: false,
      retry: null,
    };
    expect(stepCardOf(uninstall, { list: testPluginList(), cards: [] }).phase.step).toBe('done');
  });

  test('退回、卸载还在准备确认卡（host 在核对）：算在确认那一步，能取消', () => {
    const rollback: StepTracking = { ...MARKET, flow: 'rollback', retry: null };
    expect(stepCardOf(rollback, { list: withOperation('verifying'), cards: [] })).toMatchObject({
      steps: ['confirm', 'swap', 'done'],
      currentIndex: 0,
      canCancel: true,
    });
  });
});

describe('步骤卡要画的（需求 0257，定稿第 4.4.7 节）', () => {
  const empty = { list: testPluginList(), cards: [] };

  test('步骤条：做完的打勾、正在的高亮、没轮到的写数字；换上那一步各流程叫法不同', () => {
    const view = stepViewOf({
      tracking: MARKET,
      market: { list: withOperation('verifying'), cards: [] },
      unchecked: [],
      path: '',
    });
    expect(view.steps.map(({ state }) => state)).toEqual([
      'done',
      'current',
      'todo',
      'todo',
      'todo',
    ]);
    expect(view.steps.map(({ labelKey }) => labelKey)).toEqual([
      'download',
      'verify',
      'confirm',
      'swap',
      'done',
    ]);
    const importing: StepTracking = { ...MARKET, flow: 'import', operationId: null, retry: null };
    expect(
      stepViewOf({ tracking: importing, market: empty, unchecked: [], path: '' }).steps[3]
        ?.labelKey,
    ).toBe('swap-import');
  });

  test('还点不了的主操作灰着写在做什么，不藏；选包时路径空着「导入」灰着；换上中「取消」也灰着', () => {
    expect(
      stepViewOf({
        tracking: MARKET,
        market: { list: withOperation('verifying'), cards: [] },
        unchecked: [],
        path: '',
      }),
    ).toMatchObject({
      primary: { kind: 'busy', labelKey: 'verify', isEnabled: false },
      cancel: { isEnabled: true },
    });
    const picking: StepTracking = { ...MARKET, flow: 'import', operationId: null, retry: null };
    expect(
      stepViewOf({ tracking: picking, market: empty, unchecked: [], path: '  ' }).primary,
    ).toEqual({ kind: 'import', isEnabled: false });
    expect(
      stepViewOf({ tracking: picking, market: empty, unchecked: [], path: '/a.oaplugin' }).primary,
    ).toEqual({ kind: 'import', isEnabled: true });
    const confirmed = { ...MARKET, confirmed: [] };
    expect(
      stepViewOf({
        tracking: confirmed,
        market: { list: withOperation('swapping'), cards: [] },
        unchecked: [],
        path: '',
      }),
    ).toMatchObject({
      primary: { kind: 'busy', labelKey: 'swap', isEnabled: false },
      cancel: { isEnabled: false },
    });
  });

  test('确认那一步：主按钮按卡写、勾掉的不算个数', () => {
    const [item] = testConfirmCard().items;
    if (item === undefined) {
      throw new Error('测试的确认卡上要有一项');
    }
    const other = {
      ...item,
      reason: 'changedTogether',
      change: 'update',
      plugin: { ...item.plugin, id: 'tester.other' },
    };
    const card = testConfirmCard({
      operationId: OPERATION,
      items: [{ ...item, change: 'update' }, other],
    });
    const market = { list: withOperation('awaiting-confirm'), cards: [card] };
    expect(stepViewOf({ tracking: MARKET, market, unchecked: [], path: '' }).primary).toEqual({
      kind: 'confirm',
      label: 'update',
      count: 2,
      isEnabled: true,
    });
    expect(
      stepViewOf({ tracking: MARKET, market, unchecked: ['tester.other'], path: '' }).primary,
    ).toMatchObject({ count: 1 });
  });

  test('生效：只点了一个插件时「看「x」」；没做成：导入「换一个文件…」、装记着发了什么就「重试」；左下写什么都没变', () => {
    const card = testConfirmCard({ operationId: OPERATION });
    const confirmed = { ...MARKET, confirmed: confirmedTargetsOf(card, []) };
    const live = testPluginList({ plugins: [testMarketPlugin({ version: '0.1.0-beta' })] });
    expect(
      stepViewOf({
        tracking: confirmed,
        market: { list: live, cards: [] },
        unchecked: [],
        path: '',
      }),
    ).toMatchObject({
      primary: { kind: 'view-plugin', pluginId: PLUGIN },
      cancel: null,
      isNothingChanged: false,
    });
    const failed = {
      list: testPluginList({
        notices: [
          { id: 'n', operationId: OPERATION, problem: { code: 'operation-failed', at: AT } },
        ],
      }),
      cards: [],
    };
    expect(stepViewOf({ tracking: MARKET, market: failed, unchecked: [], path: '' })).toMatchObject(
      {
        primary: { kind: 'retry' },
        isNothingChanged: true,
      },
    );
    // 没装全：装上了一部分，不写「什么都没变」
    const partial = {
      list: testPluginList({
        notices: [
          {
            id: 'n',
            operationId: OPERATION,
            problem: { code: 'partial-install', params: { installed: 'a', failed: 'b' }, at: AT },
          },
        ],
      }),
      cards: [],
    };
    expect(
      stepViewOf({ tracking: MARKET, market: partial, unchecked: [], path: '' }),
    ).toMatchObject({
      phase: { step: 'failed' },
      isNothingChanged: false,
    });
    const importing: StepTracking = { ...MARKET, flow: 'import', retry: null };
    expect(
      stepViewOf({ tracking: importing, market: failed, unchecked: [], path: '' }).primary,
    ).toEqual({ kind: 'pick-again', isEnabled: true });
    expect(
      stepViewOf({
        tracking: { ...MARKET, isCanceled: true },
        market: empty,
        unchecked: [],
        path: '',
      }),
    ).toMatchObject({
      primary: null,
      cancel: null,
      isNothingChanged: true,
    });
  });
});

describe('装回软件自带的（需求 0271）', () => {
  test('只有「确认 · 换上 · 生效」三步；换上那一步跟退回同一种叫法', () => {
    const tracking: StepTracking = {
      ...MARKET,
      flow: 'restore',
      retry: { action: 'restore-bundled', ids: [PLUGIN] },
    };
    const view = stepViewOf({
      tracking,
      market: { list: testPluginList({ plugins: [] }), cards: [] },
      unchecked: [],
      path: '',
    });
    expect(view.steps.map(({ name, labelKey }) => [name, labelKey])).toEqual([
      ['confirm', 'confirm'],
      ['swap', 'swap-rollback'],
      ['done', 'done'],
    ]);
  });
});
