import type { PluginKind } from '@openatelier/protocol';
import { describe, expect, test } from 'vitest';
import {
  emptyInstalled,
  INSTALLED_FORMAT,
  nextInstalled,
  readInstalled,
  type InstalledState,
  type StoreEvent,
} from './installed-record.ts';

const SERVICE = 'openatelier.test-echo';
const CARD = 'openatelier.test-echo-card';
const PERSONAL = 'tester.greeter-new';
const AT = '2026-12-10T08:00:00.000Z';
const LATER = '2026-12-10T09:00:00.000Z';

function placed(
  id: string,
  version: string,
  kind: PluginKind = 'official',
): Extract<StoreEvent, { type: 'placed' }> {
  return {
    type: 'placed',
    id,
    version,
    fingerprint: `fp-${version}`,
    kind,
    origin: 'market',
    name: { 'zh-CN': `插件 ${id}`, en: id },
    icon: 'timer',
    confirmedCapabilities: `caps-${version}`,
  };
}

/** 从安装包装的一版（需求 0268）。 */
function seeded(id: string, version: string): Extract<StoreEvent, { type: 'placed' }> {
  return { ...placed(id, version, 'system'), origin: 'bundled' };
}

function failed(id: string, version: string): StoreEvent {
  return { type: 'failed', id, version, problem: { code: 'apply-failed' }, at: LATER };
}

/** 照顺序喂事件，回最后的记录和每一步的副作用。 */
function run(events: readonly StoreEvent[], from: InstalledState = emptyInstalled()) {
  let state = from;
  const effects = [];
  for (const event of events) {
    const next = nextInstalled(state, event);
    state = next.state;
    effects.push(next.effects);
  }
  return { state, effects };
}

describe('nextInstalled 每条边（需求 0239，设计第 10.6 节）', () => {
  test('第 1 条：第一次装记成已登记、没转正、启用；再更新时原来的挪成上一个；比上一个更旧的删目录', () => {
    const { state, effects } = run([
      placed(CARD, '0.1.0-beta'),
      placed(CARD, '0.2.0-beta'),
      placed(CARD, '0.3.0-beta'),
    ]);
    const card = state.plugins[CARD];
    expect(card?.current).toMatchObject({
      version: '0.3.0-beta',
      isProven: false,
      icon: 'timer',
    });
    expect(card?.current.confirmedCapabilities).toBe('caps-0.3.0-beta');
    expect(card?.previous?.version).toBe('0.2.0-beta');
    expect(card?.isEnabled).toBe(true);
    expect(effects).toEqual([
      [],
      [],
      [{ type: 'delete-version', id: CARD, version: '0.1.0-beta' }],
    ]);
  });

  test('第 1 条：同一个版本再放一次只换记录、上一个不动、不删目录；装回跳过的版本就不再跳过', () => {
    const { state, effects } = run([
      placed(CARD, '0.1.0-beta'),
      placed(CARD, '0.2.0-beta'),
      { type: 'rolled-back', id: CARD },
      placed(CARD, '0.1.0-beta'),
      placed(CARD, '0.2.0-beta'),
    ]);
    const card = state.plugins[CARD];
    expect(card?.current.version).toBe('0.2.0-beta');
    expect(card?.previous?.version).toBe('0.1.0-beta');
    expect(card?.skipped).toBeUndefined();
    expect(effects.flat()).toEqual([]);
  });

  test('第 1 条：本地导入强制覆盖成旧版本（isDowngrade），被换下的记成跳过的版本；换通道没带它就不记', () => {
    const downgraded = run([
      placed(CARD, '0.2.0-beta'),
      { ...placed(CARD, '0.1.0-beta'), isDowngrade: true },
    ]).state.plugins[CARD];
    expect(downgraded?.current.version).toBe('0.1.0-beta');
    expect(downgraded?.previous?.version).toBe('0.2.0-beta');
    expect(downgraded?.skipped).toBe('0.2.0-beta');
    const switched = run([placed(CARD, '0.2.0-beta'), placed(CARD, '0.2.0-alpha')]).state.plugins[
      CARD
    ];
    expect(switched?.current.version).toBe('0.2.0-alpha');
    expect(switched?.skipped).toBeUndefined();
  });

  test('第 1 条：装上卸载过的插件，「卸载过」那一条去掉', () => {
    const { state } = run([
      placed(PERSONAL, '0.1.0-beta', 'personal'),
      { type: 'uninstalled', id: PERSONAL, shouldTrashData: false, at: AT },
      placed(PERSONAL, '0.1.0-beta', 'personal'),
    ]);
    expect(state.uninstalled[PERSONAL]).toBeUndefined();
    expect(state.plugins[PERSONAL]?.current.version).toBe('0.1.0-beta');
  });

  test('第 2、4 条：没转正的这一版先记 trial，满 90 秒转正、删 trial；已转正的不再记 trial', () => {
    const { state } = run([
      placed(SERVICE, '0.1.0-beta', 'system'),
      { type: 'trial-started', id: SERVICE, version: '0.1.0-beta', generation: 3, at: AT },
    ]);
    expect(state.plugins[SERVICE]?.trial).toEqual({
      version: '0.1.0-beta',
      generation: 3,
      since: AT,
    });
    const passed = run(
      [
        { type: 'trial-passed', id: SERVICE, version: '0.1.0-beta' },
        { type: 'trial-started', id: SERVICE, version: '0.1.0-beta', generation: 4, at: LATER },
      ],
      state,
    );
    expect(passed.state.plugins[SERVICE]?.current.isProven).toBe(true);
    expect(passed.state.plugins[SERVICE]?.trial).toBeUndefined();
  });

  test('第 5 条：页面报这一版起好就转正；报的不是现在这一版不管', () => {
    const { state } = run([
      placed(CARD, '0.2.0-beta'),
      { type: 'page-started', id: CARD, version: '0.1.0-beta' },
    ]);
    expect(state.plugins[CARD]?.current.isProven).toBe(false);
    const proven = nextInstalled(state, { type: 'page-started', id: CARD, version: '0.2.0-beta' });
    expect(proven.state.plugins[CARD]?.current.isProven).toBe(true);
  });

  test('第 6 条：系统插件起不来，有上一个就换回、跳过坏版本、删坏版本目录、起换回的那一版', () => {
    const { state, effects } = run([
      placed(SERVICE, '0.1.0-beta', 'system'),
      placed(SERVICE, '0.2.0-beta', 'system'),
      { type: 'trial-started', id: SERVICE, version: '0.2.0-beta', generation: 1, at: AT },
      {
        type: 'failed',
        id: SERVICE,
        version: '0.2.0-beta',
        problem: { code: 'apply-failed' },
        at: LATER,
      },
    ]);
    const service = state.plugins[SERVICE];
    expect(service?.current.version).toBe('0.1.0-beta');
    expect(service?.previous).toBeUndefined();
    expect(service?.trial).toBeUndefined();
    expect(service?.skipped).toBe('0.2.0-beta');
    expect(service?.fallback).toEqual({
      bad: '0.2.0-beta',
      now: 'previous',
      step: 1,
      problem: { code: 'apply-failed', at: LATER },
    });
    expect(effects.at(-1)).toEqual([
      { type: 'delete-version', id: SERVICE, version: '0.2.0-beta' },
      { type: 'start', id: SERVICE, version: '0.1.0-beta' },
    ]);
  });

  test('第 6 条：系统插件没有上一个，记 fallback.now = none，不动版本', () => {
    const { state, effects } = run([
      placed(SERVICE, '0.1.0-beta', 'system'),
      {
        type: 'failed',
        id: SERVICE,
        version: '0.1.0-beta',
        problem: { code: 'load-failed' },
        at: AT,
      },
    ]);
    expect(state.plugins[SERVICE]?.current.version).toBe('0.1.0-beta');
    expect(state.plugins[SERVICE]?.fallback?.now).toBe('none');
    expect(effects.at(-1)).toEqual([]);
  });

  test('加载前核不过（需求 0260）：系统插件有上一个就换回、记 fallback，不记跳过的版本，坏的那份进废纸篓', () => {
    const problem = { code: 'files-tampered', params: { reason: 'file-hash', file: 'host.js' } };
    const { state, effects } = run([
      placed(SERVICE, '0.1.0-beta', 'system'),
      placed(SERVICE, '0.2.0-beta', 'system'),
      { type: 'damaged', id: SERVICE, version: '0.2.0-beta', problem, at: LATER },
    ]);
    const service = state.plugins[SERVICE];
    expect(service?.current.version).toBe('0.1.0-beta');
    expect(service?.previous).toBeUndefined();
    expect(service?.skipped).toBeUndefined();
    expect(service?.fallback).toEqual({
      bad: '0.2.0-beta',
      now: 'previous',
      step: 1,
      problem: { ...problem, at: LATER },
    });
    expect(effects.at(-1)).toEqual([{ type: 'trash-version', id: SERVICE, version: '0.2.0-beta' }]);
  });

  test('加载前核不过（需求 0260）：没有上一个的系统插件、自定义插件、不是现在这一版的，都不改记录（只记在插件服务这次运行的表里）', () => {
    const problem = { code: 'files-tampered' };
    const installed = run([
      placed(SERVICE, '0.1.0-beta', 'system'),
      placed(CARD, '0.1.0-beta'),
      placed(CARD, '0.2.0-beta'),
    ]).state;
    const events: StoreEvent[] = [
      { type: 'damaged', id: SERVICE, version: '0.1.0-beta', problem, at: AT },
      { type: 'damaged', id: CARD, version: '0.2.0-beta', problem, at: AT },
      { type: 'damaged', id: CARD, version: '0.1.0-beta', problem, at: AT },
    ];
    for (const event of events) {
      expect(nextInstalled(installed, event)).toEqual({ state: installed, effects: [] });
    }
  });

  test('第 6 条：自定义插件起不来就停用、记原因，不自动退回；旧版本迟到的「起不来」不管', () => {
    const problem = { code: 'apply-failed', params: { message: '坏了' } };
    const { state, effects } = run([
      placed(CARD, '0.1.0-beta'),
      placed(CARD, '0.2.0-beta'),
      { type: 'failed', id: CARD, version: '0.1.0-beta', problem, at: AT },
      { type: 'failed', id: CARD, version: '0.2.0-beta', problem, at: AT },
    ]);
    const card = state.plugins[CARD];
    expect(card).toMatchObject({
      isEnabled: false,
      disabledReason: 'problem',
      problem: { ...problem, at: AT },
    });
    expect(card?.current.version).toBe('0.2.0-beta');
    expect(card?.previous?.version).toBe('0.1.0-beta');
    expect(effects.slice(2)).toEqual([[], [{ type: 'stop', id: CARD }]]);
  });

  test('第 7 条：正常退出删掉所有 trial；第 8 条：启动时还有 trial 就按崩在试用中处理', () => {
    const tried = run([
      placed(SERVICE, '0.1.0-beta', 'system'),
      placed(SERVICE, '0.2.0-beta', 'system'),
      placed(CARD, '0.1.0-beta'),
      { type: 'trial-started', id: SERVICE, version: '0.2.0-beta', generation: 1, at: AT },
      { type: 'trial-started', id: CARD, version: '0.1.0-beta', generation: 1, at: AT },
    ]);
    const stopped = nextInstalled(tried.state, { type: 'host-stopping' });
    expect(Object.values(stopped.state.plugins).map((plugin) => plugin.trial)).toEqual([
      undefined,
      undefined,
    ]);
    const crashed = nextInstalled(tried.state, { type: 'host-starting', at: LATER });
    expect(crashed.state.plugins[SERVICE]?.current.version).toBe('0.1.0-beta');
    expect(crashed.state.plugins[SERVICE]?.fallback?.problem).toEqual({
      code: 'crashed-during-trial',
      at: LATER,
    });
    expect(crashed.state.plugins[CARD]?.problem).toEqual({
      code: 'crashed-during-trial',
      params: { version: '0.1.0-beta' },
      at: LATER,
    });
    expect(crashed.effects).toEqual([
      { type: 'delete-version', id: SERVICE, version: '0.2.0-beta' },
      { type: 'start', id: SERVICE, version: '0.1.0-beta' },
      { type: 'stop', id: CARD },
    ]);
  });

  test('第 7、8 条：没有 trial 时什么都不改，原样交回', () => {
    const { state } = run([placed(CARD, '0.1.0-beta')]);
    expect(nextInstalled(state, { type: 'host-stopping' }).state).toBe(state);
    expect(nextInstalled(state, { type: 'host-starting', at: AT }).state).toBe(state);
  });

  test('第 9 条：自定义插件停用、启用；系统插件不理', () => {
    const disabled = run([
      placed(CARD, '0.1.0-beta'),
      placed(SERVICE, '0.1.0-beta', 'system'),
      { type: 'disabled', id: CARD },
      { type: 'disabled', id: SERVICE },
    ]);
    expect(disabled.state.plugins[CARD]).toMatchObject({ isEnabled: false, disabledReason: 'you' });
    expect(disabled.state.plugins[SERVICE]?.isEnabled).toBe(true);
    expect(disabled.effects.slice(2)).toEqual([[], []]);
    const enabled = nextInstalled(disabled.state, { type: 'enabled', id: CARD });
    expect(enabled.state.plugins[CARD]?.isEnabled).toBe(true);
    expect(enabled.state.plugins[CARD]?.disabledReason).toBeUndefined();
  });

  test('第 10 条：回到上一个版本两版对调、被换下的记成跳过；没有上一个不理', () => {
    const { state } = run([
      placed(CARD, '0.1.0-beta'),
      placed(CARD, '0.2.0-beta'),
      { type: 'trial-started', id: CARD, version: '0.2.0-beta', generation: 1, at: AT },
      { type: 'rolled-back', id: CARD },
    ]);
    const card = state.plugins[CARD];
    expect(card?.current.version).toBe('0.1.0-beta');
    expect(card?.previous?.version).toBe('0.2.0-beta');
    expect(card?.previous?.confirmedCapabilities).toBe('caps-0.2.0-beta');
    expect(card?.skipped).toBe('0.2.0-beta');
    expect(card?.trial).toBeUndefined();
    const single = run([placed(PERSONAL, '0.1.0-beta', 'personal')]).state;
    expect(nextInstalled(single, { type: 'rolled-back', id: PERSONAL }).state).toBe(single);
  });

  test('第 10 条：起不来自动停用的回到上一个版本就能用；你停的回去照旧停着（需求 0254）', () => {
    const problem = { code: 'apply-failed' };
    const broken = run([
      placed(CARD, '0.1.0-beta'),
      placed(CARD, '0.2.0-beta'),
      { type: 'failed', id: CARD, version: '0.2.0-beta', problem, at: AT },
      { type: 'rolled-back', id: CARD },
    ]).state.plugins[CARD];
    expect(broken).toMatchObject({ isEnabled: true, current: { version: '0.1.0-beta' } });
    expect(broken?.disabledReason).toBeUndefined();
    expect(broken?.problem).toBeUndefined();
    const stopped = run([
      placed(CARD, '0.1.0-beta'),
      placed(CARD, '0.2.0-beta'),
      { type: 'disabled', id: CARD },
      { type: 'rolled-back', id: CARD },
    ]).state.plugins[CARD];
    expect(stopped).toMatchObject({ isEnabled: false, disabledReason: 'you' });
  });

  test('第 11 条：重新加载只对自动停用的那个；你停的不理', () => {
    const problem = { code: 'apply-failed' };
    const broken = run([
      placed(CARD, '0.1.0-beta'),
      { type: 'failed', id: CARD, version: '0.1.0-beta', problem, at: AT },
      { type: 'reloaded', id: CARD },
    ]);
    expect(broken.state.plugins[CARD]).toMatchObject({ isEnabled: true });
    expect(broken.state.plugins[CARD]?.problem).toBeUndefined();
    const stopped = run([placed(CARD, '0.1.0-beta'), { type: 'disabled', id: CARD }]).state;
    expect(nextInstalled(stopped, { type: 'reloaded', id: CARD }).state).toBe(stopped);
  });

  test('第 12 条：移除系统插件：删两个版本目录、数据进废纸篓（停由插件操作编排）；自定义插件不理', () => {
    const { state, effects } = run([
      placed(SERVICE, '0.1.0-beta', 'system'),
      placed(SERVICE, '0.2.0-beta', 'system'),
      placed(CARD, '0.1.0-beta'),
      { type: 'removed', id: SERVICE },
      { type: 'removed', id: CARD },
    ]);
    expect(state.plugins[SERVICE]).toBeUndefined();
    expect(state.plugins[CARD]).toBeDefined();
    expect(effects.slice(3)).toEqual([
      [
        { type: 'delete-version', id: SERVICE, version: '0.2.0-beta' },
        { type: 'delete-version', id: SERVICE, version: '0.1.0-beta' },
        { type: 'trash-data', id: SERVICE },
        { type: 'trash-secrets', id: SERVICE },
      ],
      [],
    ]);
  });

  test('第 13 条：卸载自定义插件：两个版本和密钥进废纸篓，勾了的配置和状态也进（取消、停由插件操作先做）；留「卸载过」', () => {
    const { state, effects } = run([
      placed(CARD, '0.1.0-beta'),
      placed(CARD, '0.2.0-beta'),
      { type: 'uninstalled', id: CARD, shouldTrashData: true, at: AT },
    ]);
    expect(state.plugins[CARD]).toBeUndefined();
    expect(state.uninstalled[CARD]).toEqual({
      kind: 'official',
      name: { 'zh-CN': `插件 ${CARD}`, en: CARD },
      icon: 'timer',
      lastVersion: '0.2.0-beta',
      at: AT,
    });
    expect(effects.at(-1)).toEqual([
      { type: 'trash-version', id: CARD, version: '0.2.0-beta' },
      { type: 'trash-version', id: CARD, version: '0.1.0-beta' },
      { type: 'trash-secrets', id: CARD },
      { type: 'trash-data', id: CARD },
    ]);
  });

  test('第 13 条：系统插件不能卸；不勾就不动配置和状态，密钥照样进废纸篓（需求 0254 出入第 4 条）', () => {
    const { state, effects } = run([
      placed(SERVICE, '0.1.0-beta', 'system'),
      placed(PERSONAL, '0.1.0-beta', 'personal'),
      { type: 'uninstalled', id: SERVICE, shouldTrashData: true, at: AT },
      { type: 'uninstalled', id: PERSONAL, shouldTrashData: false, at: AT },
    ]);
    expect(state.plugins[SERVICE]).toBeDefined();
    expect(effects[2]).toEqual([]);
    expect(effects[3]?.map((effect) => effect.type)).toEqual(['trash-version', 'trash-secrets']);
  });

  test('第 14 条：「不再显示」删掉卸载过的那一条；没有那一条不理', () => {
    const { state } = run([
      placed(PERSONAL, '0.1.0-beta', 'personal'),
      { type: 'uninstalled', id: PERSONAL, shouldTrashData: false, at: AT },
      { type: 'uninstalled-dismissed', id: PERSONAL },
    ]);
    expect(state.uninstalled).toEqual({});
    expect(nextInstalled(state, { type: 'uninstalled-dismissed', id: PERSONAL }).state).toBe(state);
  });

  test('第 4 条只从试用中出发：起不来以后迟到的「满 90 秒」不转正（自定义插件、没有上一个的系统插件）', () => {
    const problem = { code: 'apply-failed' };
    const custom = run([
      placed(CARD, '0.1.0-beta'),
      { type: 'trial-started', id: CARD, version: '0.1.0-beta', generation: 1, at: AT },
      { type: 'failed', id: CARD, version: '0.1.0-beta', problem, at: AT },
    ]).state;
    expect(
      nextInstalled(custom, { type: 'trial-passed', id: CARD, version: '0.1.0-beta' }).state,
    ).toBe(custom);
    const system = run([
      placed(SERVICE, '0.1.0-beta', 'system'),
      { type: 'trial-started', id: SERVICE, version: '0.1.0-beta', generation: 1, at: AT },
      { type: 'failed', id: SERVICE, version: '0.1.0-beta', problem, at: AT },
    ]).state;
    const late = nextInstalled(system, {
      type: 'trial-passed',
      id: SERVICE,
      version: '0.1.0-beta',
    });
    expect(late.state).toBe(system);
    expect(late.state.plugins[SERVICE]?.current.isProven).toBe(false);
  });

  test('第 1 条：「有问题」停用的，装上新版本就解除、删掉问题；你停的不动', () => {
    const problem = { code: 'apply-failed' };
    const broken = run([
      placed(CARD, '0.1.0-beta'),
      { type: 'failed', id: CARD, version: '0.1.0-beta', problem, at: AT },
      placed(CARD, '0.2.0-beta'),
    ]).state;
    expect(broken.plugins[CARD]).toMatchObject({ isEnabled: true });
    expect(broken.plugins[CARD]?.disabledReason).toBeUndefined();
    expect(broken.plugins[CARD]?.problem).toBeUndefined();
    const stopped = run([
      placed(CARD, '0.1.0-beta'),
      { type: 'disabled', id: CARD },
      placed(CARD, '0.2.0-beta'),
    ]).state;
    expect(stopped.plugins[CARD]).toMatchObject({ isEnabled: false, disabledReason: 'you' });
  });

  test('第 1 条：「有问题」停用的，重装同一个版本也解除，重新进试用（文件被改过的修法就是重新装一次）', () => {
    const problem = { code: 'files-tampered', params: { reason: 'file-hash', file: 'page.js' } };
    const { state } = run([
      placed(CARD, '0.1.0-beta'),
      { type: 'page-started', id: CARD, version: '0.1.0-beta' },
      { type: 'failed', id: CARD, version: '0.1.0-beta', problem, at: AT },
      placed(CARD, '0.1.0-beta'),
    ]);
    const card = state.plugins[CARD];
    expect(card).toMatchObject({
      isEnabled: true,
      current: { version: '0.1.0-beta', isProven: false },
    });
    expect(card?.disabledReason).toBeUndefined();
    expect(card?.problem).toBeUndefined();
  });

  test('每次回的副作用是新的数组：调用方改了一次的，不影响下一次', () => {
    const first = nextInstalled(emptyInstalled(), placed(CARD, '0.1.0-beta'));
    first.effects.push({ type: 'stop', id: CARD });
    const second = nextInstalled(emptyInstalled(), placed(PERSONAL, '0.1.0-beta', 'personal'));
    expect(second.effects).toEqual([]);
  });

  test('不认识的插件 id：每种事件都不改、没有副作用，传进来的那份也没被改', () => {
    const { state } = run([placed(CARD, '0.1.0-beta')]);
    const before = structuredClone(state);
    const unknown = 'tester.nobody';
    const events: StoreEvent[] = [
      { type: 'trial-started', id: unknown, version: '0.1.0-beta', generation: 1, at: AT },
      { type: 'trial-passed', id: unknown, version: '0.1.0-beta' },
      { type: 'page-started', id: unknown, version: '0.1.0-beta' },
      {
        type: 'failed',
        id: unknown,
        version: '0.1.0-beta',
        problem: { code: 'load-failed' },
        at: AT,
      },
      {
        type: 'damaged',
        id: unknown,
        version: '0.1.0-beta',
        problem: { code: 'files-tampered' },
        at: AT,
      },
      { type: 'enabled', id: unknown },
      { type: 'disabled', id: unknown },
      { type: 'rolled-back', id: unknown },
      { type: 'reloaded', id: unknown },
      { type: 'removed', id: unknown },
      { type: 'uninstalled', id: unknown, shouldTrashData: true, at: AT },
      { type: 'uninstalled-dismissed', id: unknown },
      { type: 'bundled-seen', id: unknown, bundled: versionOf('0.1.0-beta') },
    ];
    for (const event of events) {
      const next = nextInstalled(state, event);
      expect(next.state).toBe(state);
      expect(next.effects).toEqual([]);
    }
    expect(state).toEqual(before);
  });
});

function versionOf(version: string) {
  return {
    version,
    fingerprint: `fp-${version}`,
    isProven: false,
    name: { 'zh-CN': `插件 ${SERVICE}`, en: SERVICE },
    icon: 'timer',
    confirmedCapabilities: `caps-${version}`,
  };
}

describe('自带的那一版（需求 0268）', () => {
  test('从安装包装的记下 bundled；从市场装的不改它；bundled-seen 只记、种子没变不改', () => {
    const { state } = run([seeded(SERVICE, '0.1.0-beta'), placed(SERVICE, '0.2.0-beta', 'system')]);
    expect(state.plugins[SERVICE]?.bundled).toEqual(versionOf('0.1.0-beta'));
    expect(state.plugins[SERVICE]?.origin).toBe('market');
    const seen = nextInstalled(state, {
      type: 'bundled-seen',
      id: SERVICE,
      bundled: versionOf('0.3.0-beta'),
    });
    expect(seen.state.plugins[SERVICE]?.bundled?.version).toBe('0.3.0-beta');
    expect(seen.state.plugins[SERVICE]?.current.version).toBe('0.2.0-beta');
    expect(seen.effects).toEqual([]);
    const again = nextInstalled(seen.state, {
      type: 'bundled-seen',
      id: SERVICE,
      bundled: versionOf('0.3.0-beta'),
    });
    expect(again.state).toBe(seen.state);
  });

  test('bundled-seen 只给系统插件', () => {
    const { state } = run([placed(CARD, '0.1.0-beta')]);
    const next = nextInstalled(state, {
      type: 'bundled-seen',
      id: CARD,
      bundled: versionOf('0.1.0-beta'),
    });
    expect(next.state).toBe(state);
  });

  test('起不来、上一个就是自带的那版：算退到自带的（目录在，不用放），坏的跳过、删掉', () => {
    const { state, effects } = run([
      seeded(SERVICE, '0.1.0-beta'),
      placed(SERVICE, '0.2.0-beta', 'system'),
      failed(SERVICE, '0.2.0-beta'),
    ]);
    const service = state.plugins[SERVICE];
    expect(service?.current.version).toBe('0.1.0-beta');
    expect(service?.previous).toBeUndefined();
    expect(service?.skipped).toBe('0.2.0-beta');
    expect(service?.fallback?.now).toBe('bundled');
    expect(effects.at(-1)).toEqual([
      { type: 'delete-version', id: SERVICE, version: '0.2.0-beta' },
      { type: 'start', id: SERVICE, version: '0.1.0-beta' },
    ]);
  });

  test('起不来、上一个已经没了（软件换过、自带的那版不在插件仓里）：current 换成记下的 bundled，回 place-bundled', () => {
    const { state, effects } = run([
      seeded(SERVICE, '0.1.0-beta'),
      placed(SERVICE, '0.2.0-beta', 'system'),
      placed(SERVICE, '0.3.0-beta', 'system'),
      failed(SERVICE, '0.3.0-beta'),
      failed(SERVICE, '0.2.0-beta'),
    ]);
    const service = state.plugins[SERVICE];
    expect(service?.current).toEqual(versionOf('0.1.0-beta'));
    expect(service?.fallback?.now).toBe('bundled');
    expect(service?.skipped).toBe('0.2.0-beta');
    expect(effects.at(-2)).toEqual([
      { type: 'delete-version', id: SERVICE, version: '0.3.0-beta' },
      { type: 'start', id: SERVICE, version: '0.2.0-beta' },
    ]);
    expect(effects.at(-1)).toEqual([
      { type: 'delete-version', id: SERVICE, version: '0.2.0-beta' },
      { type: 'place-bundled', id: SERVICE, version: '0.1.0-beta' },
      { type: 'start', id: SERVICE, version: '0.1.0-beta' },
    ]);
  });

  test('自带的那版自己也起不来：记 now = none，只缺它', () => {
    const { state, effects } = run([seeded(SERVICE, '0.1.0-beta'), failed(SERVICE, '0.1.0-beta')]);
    expect(state.plugins[SERVICE]?.current.version).toBe('0.1.0-beta');
    expect(state.plugins[SERVICE]?.fallback?.now).toBe('none');
    expect(effects.at(-1)).toEqual([]);
  });

  test('有上一个、又不是自带的那版：照旧先退上一个', () => {
    const { state } = run([
      seeded(SERVICE, '0.1.0-beta'),
      placed(SERVICE, '0.2.0-beta', 'system'),
      placed(SERVICE, '0.3.0-beta', 'system'),
      failed(SERVICE, '0.3.0-beta'),
    ]);
    expect(state.plugins[SERVICE]?.current.version).toBe('0.2.0-beta');
    expect(state.plugins[SERVICE]?.fallback?.now).toBe('previous');
  });

  test('加载前核不过、没有上一个：退到自带的，坏的那份进废纸篓、不记跳过', () => {
    const problem = { code: 'files-tampered' };
    const { state, effects } = run([
      seeded(SERVICE, '0.1.0-beta'),
      placed(SERVICE, '0.2.0-beta', 'system'),
      placed(SERVICE, '0.3.0-beta', 'system'),
      { type: 'damaged', id: SERVICE, version: '0.3.0-beta', problem, at: LATER },
      { type: 'damaged', id: SERVICE, version: '0.2.0-beta', problem, at: LATER },
    ]);
    const service = state.plugins[SERVICE];
    expect(service?.current.version).toBe('0.1.0-beta');
    expect(service?.skipped).toBeUndefined();
    expect(service?.fallback?.now).toBe('bundled');
    expect(effects.at(-1)).toEqual([
      { type: 'trash-version', id: SERVICE, version: '0.2.0-beta' },
      { type: 'place-bundled', id: SERVICE, version: '0.1.0-beta' },
    ]);
  });
});

describe('读 installed.json（需求 0239）', () => {
  test('文件不存在是什么都没装过，读得出', () => {
    expect(readInstalled(undefined)).toEqual({ state: emptyInstalled(), isReadable: true });
  });

  test.each([
    ['不是 JSON', '{"format": 1, "plug'],
    ['格式号不对', JSON.stringify({ format: INSTALLED_FORMAT + 1, plugins: {}, uninstalled: {} })],
    [
      '字段不对',
      JSON.stringify({
        format: INSTALLED_FORMAT,
        plugins: { [CARD]: { kind: 'x' } },
        uninstalled: {},
      }),
    ],
    [
      '插件 id 不合规',
      JSON.stringify({ format: INSTALLED_FORMAT, plugins: { 'Bad Id': {} }, uninstalled: {} }),
    ],
  ])('%s：当成空的，标明读不出', (_what, text) => {
    expect(readInstalled(text)).toEqual({ state: emptyInstalled(), isReadable: false });
  });

  test('写出去再读回来一样', () => {
    const { state } = run([placed(CARD, '0.1.0-beta'), placed(CARD, '0.2.0-beta')]);
    expect(readInstalled(JSON.stringify(state))).toEqual({ state, isReadable: true });
  });
});
