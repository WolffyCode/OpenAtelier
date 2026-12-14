// host 这一侧的触发器（需求 0250，设计第 4、10.6 节）：试用、转正、起不来、页面报的结果、正常退出先删 trial。插件服务、
// 装载器换成测试替身，installed.json 用真的状态机记在内存里
import type { PluginDiagnostic } from '@openatelier/sdk';
import { Context as CordisContext } from 'cordis';
import { describe, expect, test, vi } from 'vitest';
import type { LoadOutcome } from '../loader/host-loader.ts';
import type { RuntimeEffect } from '../store/disk-effects.ts';
import {
  emptyInstalled,
  nextInstalled,
  type InstalledState,
  type StoreEffect,
  type StoreEvent,
} from '../store/installed-record.ts';
import type { StoreChange } from '../store/plugin-store.ts';
import { RecordingTimers } from '../testing/recording-timers.ts';
import { HostActivator, type ActivationTarget } from './host-activator.ts';

const TRIAL_MS = 90_000;
const SERVICE = 'openatelier.test-echo';
const CARD = 'openatelier.test-echo-card';
const NAME = { 'zh-CN': '演示', en: 'Demo' };
const BROKEN: PluginDiagnostic = { code: 'apply-failed', params: { message: '坏了' } };

function isRuntimeEffect(effect: StoreEffect): effect is RuntimeEffect {
  return effect.type === 'start' || effect.type === 'stop';
}

// 一个插件放进插件仓（第 1 条），可选再转正
function placed(
  state: InstalledState,
  plugin: {
    readonly id: string;
    readonly version: string;
    readonly kind?: 'system' | 'official';
    readonly isProven?: boolean;
  },
): InstalledState {
  const { id, version } = plugin;
  const kind = plugin.kind ?? 'official';
  let next = nextInstalled(state, {
    type: 'placed',
    id,
    version,
    fingerprint: version,
    kind,
    origin: 'market',
    name: NAME,
    confirmedCapabilities: '',
  }).state;
  if (plugin.isProven === true) {
    next = nextInstalled(next, { type: 'page-started', id, version }).state;
  }
  return next;
}

interface Fixture {
  readonly targets: Map<string, ActivationTarget>;
  readonly startup?: readonly string[];
  /** 担着界面角色的（转正只看页面）。 */
  readonly uiRolePlugins?: readonly string[];
  readonly load?: (id: string) => Promise<LoadOutcome>;
}

function activatorOf(initial: InstalledState, fixture: Fixture) {
  let state = initial;
  const recorded: StoreEvent['type'][] = [];
  const steps: string[] = [];
  const pageStarts: string[] = [];
  const timers = new RecordingTimers();
  const running = new Set<string>();
  const runtime = {
    targetOf: (id: string) => fixture.targets.get(id),
    load: vi.fn<(id: string) => Promise<LoadOutcome>>(async (id) => {
      steps.push(`load ${id}`);
      const outcome = (await fixture.load?.(id)) ?? { kind: 'started' };
      if (outcome.kind === 'started') {
        started(id);
      }
      return outcome;
    }),
    isRunning: (id: string, generation: number) =>
      running.has(id) && fixture.targets.get(id)?.generation === generation,
    switchVersion: vi.fn<(id: string, version: string) => Promise<void>>(async (id, version) => {
      steps.push(`switch ${id} ${version}`);
      const old = fixture.targets.get(id);
      if (old !== undefined) {
        fixture.targets.set(id, { ...old, version, generation: old.generation + 1 });
      }
    }),
    withdraw: vi.fn<(id: string) => Promise<void>>(async (id) => {
      steps.push(`withdraw ${id}`);
      fixture.targets.delete(id);
      running.delete(id);
    }),
  };
  const record = async (events: readonly StoreEvent[]): Promise<StoreChange> => {
    const effects: StoreEffect[] = [];
    for (const event of events) {
      recorded.push(event.type);
      steps.push(`record ${event.type}`);
      const change = nextInstalled(state, event);
      state = change.state;
      effects.push(...change.effects);
    }
    return {
      isRecorded: true,
      state,
      runtimeEffects: effects.filter(isRuntimeEffect),
      pendingTrash: 0,
    };
  };
  // 装载器起好时报 onStarted，插件服务转给 handleStarted；退避重起起好的测试直接调 started
  const started = (id: string): void => {
    running.add(id);
    const generation = fixture.targets.get(id)?.generation;
    if (generation !== undefined) {
      activator.handleStarted(id, generation);
    }
  };
  const activator = new HostActivator({
    runtime,
    idsFor: (condition) => (condition === 'startup' ? (fixture.startup ?? []) : []),
    record,
    timers,
    logger: new CordisContext().logger('plugins'),
    isProvenByPage: (id) => fixture.uiRolePlugins?.includes(id) === true,
    onPageStarted: (id) => pageStarts.push(id),
  });
  return { activator, runtime, timers, recorded, steps, started, pageStarts, state: () => state };
}

const hostPart = (version: string, generation = 1): ActivationTarget => ({
  version,
  generation,
  hasHostPart: true,
});

describe('试用和转正', () => {
  test('没转正的后台部分：先记 trial 再 import；撑过 90 秒、这一代还在跑就转正', async () => {
    const targets = new Map([[CARD, hostPart('0.2.0-beta')]]);
    const { activator, steps, timers, state } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.2.0-beta' }),
      { targets },
    );
    await activator.activate(CARD);
    expect(steps).toEqual(['record trial-started', `load ${CARD}`]);
    expect(state().plugins[CARD]?.trial).toMatchObject({ version: '0.2.0-beta', generation: 1 });
    timers.fire(TRIAL_MS);
    await vi.waitFor(() => expect(state().plugins[CARD]?.current.isProven).toBe(true));
    expect(state().plugins[CARD]?.trial).toBeUndefined();
  });

  test('界面系统插件有后台部分：后台起好、满 90 秒也不转正，等页面报起好才转正、试用一起删掉（需求 0265，一审 S8）', async () => {
    const targets = new Map([[CARD, hostPart('0.2.0-beta')]]);
    const { activator, timers, state } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.2.0-beta' }),
      { targets, uiRolePlugins: [CARD] },
    );
    await activator.activate(CARD);
    timers.fire(TRIAL_MS);
    expect(state().plugins[CARD]?.current.isProven).toBe(false);
    await activator.notePageStart(
      { id: CARD, version: '0.2.0-beta', generation: 1, outcome: 'started' },
      true,
    );
    expect(state().plugins[CARD]?.current.isProven).toBe(true);
    expect(state().plugins[CARD]?.trial).toBeUndefined();
  });

  test('这一次没起来、退避重起才起好：从起好那一刻计 90 秒', async () => {
    const targets = new Map([[CARD, hostPart('0.2.0-beta')]]);
    const { activator, timers, state, started } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.2.0-beta' }),
      { targets, load: async () => ({ kind: 'failed', problem: BROKEN }) },
    );
    await activator.activate(CARD);
    expect(timers.delays()).toEqual([]);
    expect(state().plugins[CARD]?.trial).toBeDefined();
    started(CARD);
    timers.fire(TRIAL_MS);
    await vi.waitFor(() => expect(state().plugins[CARD]?.current.isProven).toBe(true));
  });

  test('已转正的不写 trial、不计 90 秒；不在插件仓里的（仓库插件）也一样', async () => {
    const targets = new Map([
      [CARD, hostPart('0.2.0-beta')],
      ['alice.repo', hostPart('0.0.0-repo')],
    ]);
    const { activator, timers, state } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.2.0-beta', isProven: true }),
      { targets },
    );
    await activator.activate(CARD);
    await activator.activate('alice.repo');
    expect(state().plugins[CARD]?.trial).toBeUndefined();
    expect(timers.delays()).toEqual([]);
  });

  test('满 90 秒时这一代已经不在跑：不转正', async () => {
    const targets = new Map([[CARD, hostPart('0.2.0-beta')]]);
    const { activator, timers, state, runtime } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.2.0-beta' }),
      { targets },
    );
    await activator.activate(CARD);
    await runtime.withdraw(CARD);
    timers.fire(TRIAL_MS);
    await Promise.resolve();
    expect(state().plugins[CARD]?.current.isProven).toBe(false);
  });

  test('同时触发两次只起一次；起过的再触发马上回；忘掉以后重新起', async () => {
    const targets = new Map([[CARD, hostPart('0.2.0-beta')]]);
    const { activator, runtime } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.2.0-beta', isProven: true }),
      { targets },
    );
    await Promise.all([activator.activate(CARD), activator.activate(CARD)]);
    await activator.activate(CARD);
    expect(runtime.load).toHaveBeenCalledOnce();
    activator.forget(CARD);
    await activator.activate(CARD);
    expect(runtime.load).toHaveBeenCalledTimes(2);
  });

  test('startup 触发启动就跑的那些', async () => {
    const targets = new Map([
      [SERVICE, hostPart('0.2.0-beta')],
      [CARD, hostPart('0.2.0-beta')],
    ]);
    const { activator, runtime } = activatorOf(emptyInstalled(), { targets, startup: [SERVICE] });
    await activator.triggerStartup();
    expect(runtime.load.mock.calls).toEqual([[SERVICE]]);
  });
});

describe('起不来（第 6 条）', () => {
  test('系统插件：换回上一版、记跳过的版本，换回的那一版马上再起', async () => {
    let state = placed(emptyInstalled(), {
      id: SERVICE,
      version: '0.2.0-beta',
      kind: 'system',
      isProven: true,
    });
    state = placed(state, { id: SERVICE, version: '0.2.2-beta', kind: 'system' });
    const targets = new Map([[SERVICE, hostPart('0.2.2-beta')]]);
    const {
      activator,
      steps,
      state: now,
    } = activatorOf(state, {
      targets,
      startup: [SERVICE],
    });
    await activator.activate(SERVICE);
    await activator.handleFailure(SERVICE, BROKEN);
    expect(steps).toEqual([
      'record trial-started',
      `load ${SERVICE}`,
      'record failed',
      `switch ${SERVICE} 0.2.0-beta`,
      // 上一版转正过，状态机不再记 trial
      'record trial-started',
      `load ${SERVICE}`,
    ]);
    expect(now().plugins[SERVICE]?.trial).toBeUndefined();
    expect(now().plugins[SERVICE]).toMatchObject({
      current: { version: '0.2.0-beta' },
      skipped: '0.2.2-beta',
      fallback: { bad: '0.2.2-beta', now: 'previous' },
    });
  });

  test('官方插件：停用、撤掉，不自动退回', async () => {
    const targets = new Map([[CARD, hostPart('0.2.0-beta')]]);
    const { activator, runtime, state } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.2.0-beta' }),
      { targets },
    );
    await activator.activate(CARD);
    await activator.handleFailure(CARD, BROKEN);
    expect(runtime.withdraw).toHaveBeenCalledWith(CARD);
    expect(state().plugins[CARD]).toMatchObject({
      isEnabled: false,
      disabledReason: 'problem',
      current: { version: '0.2.0-beta' },
    });
    expect(activator.isActivated(CARD)).toBe(false);
  });
});

describe('页面报的结果', () => {
  const pageOnly: ActivationTarget = { version: '0.1.0-beta', generation: 3, hasHostPart: false };

  test('只有前端部分、没转正：页面报起好就转正（第 5 条）；不是这一代的报告不理', async () => {
    const targets = new Map([[CARD, pageOnly]]);
    const { activator, state } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.1.0-beta' }),
      {
        targets,
      },
    );
    await activator.notePageStart({
      id: CARD,
      version: '0.1.0-beta',
      generation: 2,
      outcome: 'started',
    });
    expect(state().plugins[CARD]?.current.isProven).toBe(false);
    await activator.notePageStart({
      id: CARD,
      version: '0.1.0-beta',
      generation: 3,
      outcome: 'started',
    });
    expect(state().plugins[CARD]?.current.isProven).toBe(true);
  });

  test('有后台部分的：页面报起好不转正（等后台的 90 秒）', async () => {
    const targets = new Map([[CARD, { ...pageOnly, hasHostPart: true }]]);
    const { activator, state } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.1.0-beta' }),
      {
        targets,
      },
    );
    await activator.notePageStart({
      id: CARD,
      version: '0.1.0-beta',
      generation: 3,
      outcome: 'started',
    });
    expect(state().plugins[CARD]?.current.isProven).toBe(false);
  });

  test('页面报起好：记成前端起好过、通知一次（需求 0298）；再报不再通知；不是这一代的不算；忘掉以后要重新报', async () => {
    const targets = new Map([[CARD, pageOnly]]);
    const { activator, pageStarts } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.1.0-beta', isProven: true }),
      { targets },
    );
    const report = { id: CARD, version: '0.1.0-beta', outcome: 'started' } as const;
    await activator.notePageStart({ ...report, generation: 2 });
    expect(activator.isPageStarted(CARD)).toBe(false);
    await activator.notePageStart({ ...report, generation: 3 });
    await activator.notePageStart({ ...report, generation: 3 });
    expect(activator.isPageStarted(CARD)).toBe(true);
    expect(pageStarts).toEqual([CARD]);
    // 前端起好过不算后台触发过：换代时不因为它去起后台部分
    expect(activator.isActivated(CARD)).toBe(false);
    activator.forget(CARD);
    expect(activator.isPageStarted(CARD)).toBe(false);
  });

  test('页面报起不来：不算起好过（需求 0298）', async () => {
    const targets = new Map([[CARD, pageOnly]]);
    const { activator, pageStarts } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.1.0-beta' }),
      { targets },
    );
    await activator.notePageStart({
      id: CARD,
      version: '0.1.0-beta',
      generation: 3,
      outcome: { failed: BROKEN },
    });
    expect(activator.isPageStarted(CARD)).toBe(false);
    expect(pageStarts).toEqual([]);
  });

  test('页面报起不来：照第 6 条停用', async () => {
    const targets = new Map([[CARD, pageOnly]]);
    const { activator, runtime, state } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.1.0-beta' }),
      { targets },
    );
    await activator.notePageStart({
      id: CARD,
      version: '0.1.0-beta',
      generation: 3,
      outcome: { failed: BROKEN },
    });
    expect(state().plugins[CARD]).toMatchObject({ isEnabled: false, disabledReason: 'problem' });
    expect(runtime.withdraw).toHaveBeenCalledWith(CARD);
  });
});

describe('正常退出（第 7 条）', () => {
  test('先删掉所有 trial 写好，不再转正', async () => {
    const targets = new Map([[CARD, hostPart('0.2.0-beta')]]);
    const { activator, timers, state, recorded } = activatorOf(
      placed(emptyInstalled(), { id: CARD, version: '0.2.0-beta' }),
      { targets },
    );
    await activator.activate(CARD);
    expect(state().plugins[CARD]?.trial).toBeDefined();
    await activator.prepareToStop();
    expect(state().plugins[CARD]?.trial).toBeUndefined();
    expect(timers.delays()).toEqual([]);
    expect(recorded.at(-1)).toBe('host-stopping');
  });

  test('插件仓读不出（没有 record）：照样起、照样停', async () => {
    const targets = new Map([[CARD, hostPart('0.2.0-beta')]]);
    const runtime = {
      targetOf: (id: string) => targets.get(id),
      load: vi.fn<() => Promise<LoadOutcome>>(async () => ({ kind: 'started' })),
      isRunning: () => true,
      switchVersion: vi.fn<() => Promise<void>>(),
      withdraw: vi.fn<() => Promise<void>>(),
    };
    const activator = new HostActivator({
      runtime,
      idsFor: () => [],
      record: undefined,
      timers: new RecordingTimers(),
      logger: new CordisContext().logger('plugins'),
      isProvenByPage: () => false,
      onPageStarted: () => undefined,
    });
    await activator.activate(CARD);
    await activator.prepareToStop();
    expect(runtime.load).toHaveBeenCalledOnce();
  });
});
