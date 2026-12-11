import { testConfirmCard, testMarketPlugin, testPluginList } from '@openatelier/protocol/testing';
import { describe, expect, test } from 'vitest';
import { confirmedTargetsOf, stepCardOf, type StepTracking } from './plugin-steps.ts';

const AT = '2026-12-11T08:00:00.000Z';
const OPERATION = 'operation-1';
const PLUGIN = 'tester.plugin';
const MARKET: StepTracking = {
  flow: 'market',
  operationId: OPERATION,
  confirmed: null,
  isCanceled: false,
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
    expect(targets).toEqual([{ id: PLUGIN, version: null }]);
    const uninstall: StepTracking = {
      flow: 'uninstall',
      operationId: OPERATION,
      confirmed: targets,
      isCanceled: false,
    };
    expect(stepCardOf(uninstall, { list: testPluginList(), cards: [] }).phase.step).toBe('done');
  });
});
