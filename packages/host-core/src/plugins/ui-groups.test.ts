// 界面系统插件的版本组（需求 0265）：按窗口记重载次数、等画布的第一帧；换不换版本交给触发器，这里看换没换成
import { UI_STEPS, type PluginDiagnosticInfo, type UiRole } from '@openatelier/protocol';
import { expect, test } from 'vitest';
import type { PageStartReport } from './activation/host-activator.ts';
import { emptyInstalled, nextInstalled, type InstalledState } from './store/installed-record.ts';
import { UiGroups, uiStepOf, type RolePlugin } from './ui-groups.ts';

const CANVAS = 'openatelier.test-canvas';
const SETTINGS = 'openatelier.test-settings';
const SIDEBAR = 'openatelier.test-sidebar';
const NEWER = '0.3.0-beta';
const NEW = '0.2.0-beta';
const OLD = '0.1.0-beta';
const WINDOW = 'window-1';
const OTHER_WINDOW = 'window-2';
const BROKEN: PluginDiagnosticInfo = { code: 'apply-failed', params: { message: '坏了' } };
const AT = '2026-12-12T08:00:00.000Z';

/** 假的插件服务：起不来时照状态机，有上一个就换上（换一代），没有就不动；记下每次报给触发器的。 */
function fakePlugins(
  plugins: { id: string; role: UiRole; previous?: string }[],
  requiredRoles: readonly UiRole[] = ['canvas', 'sidebar', 'settings'],
) {
  const registered = new Map<string, RolePlugin>();
  const previous = new Map<string, string>();
  for (const plugin of plugins) {
    registered.set(plugin.id, { id: plugin.id, version: NEW, generation: 1, role: plugin.role });
    if (plugin.previous !== undefined) {
      previous.set(plugin.id, plugin.previous);
    }
  }
  const reports: string[] = [];
  let groupCount = 0;
  let loadCount = 0;
  const groups = new UiGroups({
    requiredRoles,
    rolePlugins: () => [...registered.values()],
    stepOf: async (id) =>
      registered.get(id)?.version === NEW ? UI_STEPS.current : UI_STEPS.previous,
    notePageStart: async (report: PageStartReport, shouldProveVersion?: boolean) => {
      const outcome = report.outcome === 'started' ? 'started' : report.outcome.failed.code;
      reports.push(
        `${report.id}@${report.version} ${outcome} proves=${String(shouldProveVersion)}`,
      );
      const current = registered.get(report.id);
      const back = previous.get(report.id);
      if (report.outcome === 'started' || current === undefined || back === undefined) {
        return;
      }
      previous.delete(report.id);
      registered.set(report.id, { ...current, version: back, generation: current.generation + 1 });
    },
    newGroupId: () => {
      groupCount += 1;
      return `group-${groupCount}`;
    },
  });
  /** 这个窗口一次新的加载（整页重载、新开）：每次一个新的 `clientId`。 */
  const load = (windowId: string) => {
    loadCount += 1;
    return groups.groupFor(windowId, `client-${loadCount}`);
  };
  return { groups, registered, reports, load };
}

/** 登记着的这个插件；没有就让这条用例直接挂。 */
function registeredOf(registered: ReadonlyMap<string, RolePlugin>, id: string): RolePlugin {
  const plugin = registered.get(id);
  if (plugin === undefined) {
    throw new Error(`${id} 没登记着`);
  }
  return plugin;
}

function failed(plugin: RolePlugin): PageStartReport {
  return { ...plugin, outcome: { failed: BROKEN } };
}

function started(plugin: RolePlugin): PageStartReport {
  return { ...plugin, outcome: 'started' };
}

test('组里是担角色的插件，带角色、第几步；必需的角色照交来的（种子算的，需求 0279），跟担着的无关；这个窗口还能重载 2 次', async () => {
  const { load } = fakePlugins([
    { id: SETTINGS, role: 'settings' },
    { id: CANVAS, role: 'canvas' },
  ]);
  const group = await load(WINDOW);
  expect(group.plugins).toEqual([
    { id: SETTINGS, version: NEW, generation: 1, role: 'settings', step: 0 },
    { id: CANVAS, version: NEW, generation: 1, role: 'canvas', step: 0 },
  ]);
  expect(group.requiredRoles).toEqual(['canvas', 'sidebar', 'settings']);
  expect(group.reloadsLeft).toBe(2);
});

test('没有插件担角色、也没带种子：组是空的，什么都不算缺', async () => {
  const { load } = fakePlugins([], []);
  const group = await load(WINDOW);
  expect(group.plugins).toEqual([]);
  expect(group.requiredRoles).toEqual([]);
});

test('画布起不来、换回了上一个：重载，下一次的组里画布是上一个、重载少一次', async () => {
  const { groups, registered, load } = fakePlugins([{ id: CANVAS, role: 'canvas', previous: OLD }]);
  await load(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, CANVAS)))).toBe(true);
  const next = await load(WINDOW);
  expect(next.plugins).toEqual([
    { id: CANVAS, version: OLD, generation: 2, role: 'canvas', step: 1 },
  ]);
  expect(next.reloadsLeft).toBe(1);
});

test('没有上一个可退：不白重载一次', async () => {
  const { groups, registered, load } = fakePlugins([{ id: SETTINGS, role: 'settings' }]);
  await load(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, SETTINGS)))).toBe(false);
  expect((await load(WINDOW)).reloadsLeft).toBe(2);
});

test('画布、设置先后两次加载里坏：各退各的，共用重载次数', async () => {
  const { groups, registered, load } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
    { id: SETTINGS, role: 'settings', previous: OLD },
  ]);
  await load(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, CANVAS)))).toBe(true);
  await load(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, SETTINGS)))).toBe(true);
  const third = await load(WINDOW);
  expect(third.reloadsLeft).toBe(0);
  expect(third.plugins.map(({ version }) => version)).toEqual([OLD, OLD]);
});

test('同一次加载里两个一起坏：只重载一次就只扣一次，两份都回要重载（一审 M3）', async () => {
  const { groups, registered, load } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
    { id: SETTINGS, role: 'settings', previous: OLD },
  ]);
  await load(WINDOW);
  const answers = await Promise.all([
    groups.noteStart(WINDOW, failed(registeredOf(registered, CANVAS))),
    groups.noteStart(WINDOW, failed(registeredOf(registered, SETTINGS))),
  ]);
  expect(answers).toEqual([true, true]);
  expect((await load(WINDOW)).reloadsLeft).toBe(1);
});

test('同一次加载里先坏的没得退、后坏的换下了：后坏的那个批重载', async () => {
  const { groups, registered, load } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
    { id: SETTINGS, role: 'settings' },
  ]);
  await load(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, SETTINGS)))).toBe(false);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, CANVAS)))).toBe(true);
});

test('重载次数用完：第三个坏的照样换回上一个，但不再重载', async () => {
  const { groups, registered, load } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
    { id: SETTINGS, role: 'settings', previous: OLD },
    { id: SIDEBAR, role: 'sidebar', previous: OLD },
  ]);
  for (const id of [CANVAS, SETTINGS]) {
    await load(WINDOW);
    expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, id)))).toBe(true);
  }
  await load(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, SIDEBAR)))).toBe(false);
  expect(registered.get(SIDEBAR)?.version).toBe(OLD);
});

test('画布起好了不算转正、等第一帧；设置起好了就转正；不在组里的照触发器自己的规矩', async () => {
  const { groups, registered, reports, load } = fakePlugins([
    { id: CANVAS, role: 'canvas' },
    { id: SETTINGS, role: 'settings' },
  ]);
  const { groupId } = await load(WINDOW);
  const canvas = registeredOf(registered, CANVAS);
  await groups.noteStart(WINDOW, started(canvas));
  await groups.noteStart(WINDOW, started(registeredOf(registered, SETTINGS)));
  await groups.noteStart(undefined, {
    id: 'alice.card',
    version: NEW,
    generation: 1,
    outcome: 'started',
  });
  await groups.noteFirstFrame(WINDOW, { ...canvas, groupId });
  expect(reports).toEqual([
    `${CANVAS}@${NEW} started proves=false`,
    `${SETTINGS}@${NEW} started proves=true`,
    `alice.card@${NEW} started proves=undefined`,
    `${CANVAS}@${NEW} started proves=true`,
  ]);
});

test('浏览器：画布起好了、一直没报第一帧，这个窗口下次加载时按起不来换下它、扣一次重载', async () => {
  const { groups, registered, reports, load } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
  ]);
  await load(WINDOW);
  await groups.noteStart(WINDOW, started(registeredOf(registered, CANVAS)));
  const next = await load(WINDOW);
  expect(reports).toEqual([
    `${CANVAS}@${NEW} started proves=false`,
    `${CANVAS}@${NEW} no-first-frame proves=false`,
  ]);
  expect(next.plugins[0]?.version).toBe(OLD);
  expect(next.reloadsLeft).toBe(1);
});

test('画布还没报起好就重载了（远端 host 收不到页面的起好也是这样）：不判（一审 M2）', async () => {
  const { reports, load } = fakePlugins([{ id: CANVAS, role: 'canvas', previous: OLD }]);
  await load(WINDOW);
  const next = await load(WINDOW);
  expect(reports).toEqual([]);
  expect(next.plugins[0]?.version).toBe(NEW);
  expect(next.reloadsLeft).toBe(2);
});

test('报过第一帧以后断线重连、再整页重载：不判；重连原样回上次的组（一审 M1）', async () => {
  const { groups, registered, reports, load } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
  ]);
  const first = await groups.groupFor(WINDOW, 'client-a');
  const canvas = registeredOf(registered, CANVAS);
  await groups.noteStart(WINDOW, started(canvas));
  await groups.noteFirstFrame(WINDOW, { ...canvas, groupId: first.groupId });
  expect(await groups.groupFor(WINDOW, 'client-a')).toBe(first);
  const reloaded = await load(WINDOW);
  expect(reports.filter((line) => line.includes('no-first-frame'))).toEqual([]);
  expect(reloaded.plugins[0]?.version).toBe(NEW);
  expect(reloaded.reloadsLeft).toBe(2);
});

test('画布起好了、第一帧之前断线重连：不判，还在等的照旧等，回执照收（一审 M1）', async () => {
  const { groups, registered, reports } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
  ]);
  const first = await groups.groupFor(WINDOW, 'client-a');
  const canvas = registeredOf(registered, CANVAS);
  await groups.noteStart(WINDOW, started(canvas));
  expect(await groups.groupFor(WINDOW, 'client-a')).toBe(first);
  await groups.noteFirstFrame(WINDOW, { ...canvas, groupId: first.groupId });
  expect(reports).toEqual([
    `${CANVAS}@${NEW} started proves=false`,
    `${CANVAS}@${NEW} started proves=true`,
  ]);
});

test('第一帧回执先到、起好了后到：不改回「起好了」，下次整页重载不判（复审 N1）', async () => {
  const { groups, registered, reports, load } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
  ]);
  const { groupId } = await load(WINDOW);
  const canvas = registeredOf(registered, CANVAS);
  await groups.noteFirstFrame(WINDOW, { ...canvas, groupId });
  await groups.noteStart(WINDOW, started(canvas));
  const reloaded = await load(WINDOW);
  expect(reports.filter((line) => line.includes('no-first-frame'))).toEqual([]);
  expect(reloaded.plugins[0]?.version).toBe(NEW);
});

test('迟到的回执：带的是上一次加载的组，不算（一审 S4）', async () => {
  const { groups, registered, reports, load } = fakePlugins([{ id: CANVAS, role: 'canvas' }]);
  const stale = await load(WINDOW);
  await load(WINDOW);
  const canvas = registeredOf(registered, CANVAS);
  await groups.noteStart(WINDOW, started(canvas));
  await groups.noteFirstFrame(WINDOW, { ...canvas, groupId: stale.groupId });
  expect(reports).toEqual([`${CANVAS}@${NEW} started proves=false`]);
});

test('设置先坏、整页重载：画布还没有结果，不背锅', async () => {
  const { groups, registered, reports, load } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
    { id: SETTINGS, role: 'settings', previous: OLD },
  ]);
  await load(WINDOW);
  await groups.noteStart(WINDOW, failed(registeredOf(registered, SETTINGS)));
  await load(WINDOW);
  expect(reports.filter((line) => line.includes('no-first-frame'))).toEqual([]);
});

test('Mac 主进程报画布可疑：换下这个窗口的画布，回要不要重载；已经有结果的不理', async () => {
  const { groups, registered, reports, load } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
  ]);
  expect(await groups.noteSuspect(WINDOW, 'unresponsive')).toBe(false);
  await load(WINDOW);
  expect(await groups.noteSuspect(WINDOW, 'no-first-frame')).toBe(true);
  expect(reports).toEqual([`${CANVAS}@${NEW} no-first-frame proves=false`]);
  expect(registered.get(CANVAS)?.version).toBe(OLD);
  // 换完以后再报一次（主进程的计时晚到）：已经有结果了
  expect(await groups.noteSuspect(WINDOW, 'no-first-frame')).toBe(false);
});

test('多窗口：一个窗口用掉的重载次数不算到别的窗口上', async () => {
  const { groups, registered, load } = fakePlugins([{ id: CANVAS, role: 'canvas', previous: OLD }]);
  await load(WINDOW);
  const other = await load(OTHER_WINDOW);
  const canvas = registeredOf(registered, CANVAS);
  await groups.noteStart(OTHER_WINDOW, started(canvas));
  await groups.noteFirstFrame(OTHER_WINDOW, { ...canvas, groupId: other.groupId });
  await groups.noteStart(WINDOW, failed(canvas));
  expect((await load(WINDOW)).reloadsLeft).toBe(1);
  expect((await load(OTHER_WINDOW)).reloadsLeft).toBe(2);
});

function kindOfFailure(kind: ReplayKind): 'failed' | 'damaged' {
  return kind === 'fail' ? 'failed' : 'damaged';
}

type ReplayKind = 'place' | 'seed' | 'fail' | 'damage';

/**
 * 照真的状态机走一串（加载前核不过是 `damage`）：从市场装上（`place`）、从安装包装上（`seed`，需求 0268）、起不来（`fail`），
 * 回这个画布插件在插件仓里的样子。
 */
function replay(steps: readonly (readonly [ReplayKind, string])[]) {
  let state: InstalledState = emptyInstalled();
  for (const [kind, version] of steps) {
    const isPlacing = kind === 'place' || kind === 'seed';
    const event = isPlacing
      ? {
          type: 'placed' as const,
          id: CANVAS,
          version,
          fingerprint: version,
          kind: 'system' as const,
          origin: kind === 'seed' ? ('bundled' as const) : ('market' as const),
          name: { 'zh-CN': CANVAS, en: CANVAS },
          confirmedCapabilities: 'c',
        }
      : { type: kindOfFailure(kind), id: CANVAS, version, problem: BROKEN, at: AT };
    state = nextInstalled(state, event).state;
  }
  return state.plugins[CANVAS];
}

test('第几步按真的状态机算：退到上一个是 1；上一个再坏、没得退，跑的还是上一个，仍是 1（一审 S7）', () => {
  expect(
    uiStepOf(
      replay([
        ['place', OLD],
        ['place', NEW],
      ]),
    ),
  ).toBe(UI_STEPS.current);
  expect(
    uiStepOf(
      replay([
        ['place', OLD],
        ['place', NEW],
        ['fail', NEW],
      ]),
    ),
  ).toBe(UI_STEPS.previous);
  expect(
    uiStepOf(
      replay([
        ['place', OLD],
        ['place', NEW],
        ['fail', NEW],
        ['fail', OLD],
      ]),
    ),
  ).toBe(UI_STEPS.previous);
  // 加载前核不过（只记 fallback、不记跳过的版本）换成上一个：也是上一个（复审 S7′）
  expect(
    uiStepOf(
      replay([
        ['place', OLD],
        ['place', NEW],
        ['damage', NEW],
      ]),
    ),
  ).toBe(UI_STEPS.previous);
  // 没有上一个：还是现在用的那一版
  expect(
    uiStepOf(
      replay([
        ['place', NEW],
        ['fail', NEW],
      ]),
    ),
  ).toBe(UI_STEPS.current);
  // 退过以后又装上更新的一版：回到现在用的
  expect(
    uiStepOf(
      replay([
        ['place', OLD],
        ['place', NEW],
        ['fail', NEW],
        ['place', NEWER],
      ]),
    ),
  ).toBe(UI_STEPS.current);
});

test('退到自带的是 2（需求 0268）：上一个就是自带的那版、或者上一个没了；自带的再坏、没得退，跑的还是自带的，仍是 2', () => {
  expect(
    uiStepOf(
      replay([
        ['seed', OLD],
        ['place', NEW],
        ['fail', NEW],
      ]),
    ),
  ).toBe(UI_STEPS.bundled);
  expect(
    uiStepOf(
      replay([
        ['seed', OLD],
        ['place', NEW],
        ['place', NEWER],
        ['fail', NEWER],
        ['fail', NEW],
      ]),
    ),
  ).toBe(UI_STEPS.bundled);
  expect(
    uiStepOf(
      replay([
        ['seed', OLD],
        ['place', NEW],
        ['fail', NEW],
        ['fail', OLD],
      ]),
    ),
  ).toBe(UI_STEPS.bundled);
  // 一直用的就是自带的那版、它坏了：还是现在用的
  expect(
    uiStepOf(
      replay([
        ['seed', OLD],
        ['fail', OLD],
      ]),
    ),
  ).toBe(UI_STEPS.current);
});

test('退过一步以后那一版也起不来、没得退：还在退到的那一步，加载前核不过退的也一样（一审 S1，显式记在 fallback 里）', () => {
  // 有种子：NEW 核不过退到自带的 OLD，OLD 再起不来
  expect(
    uiStepOf(
      replay([
        ['seed', OLD],
        ['place', NEW],
        ['damage', NEW],
        ['fail', OLD],
      ]),
    ),
  ).toBe(UI_STEPS.bundled);
  // 没种子：NEW 核不过退到上一个 OLD，OLD 再起不来
  expect(
    uiStepOf(
      replay([
        ['place', OLD],
        ['place', NEW],
        ['damage', NEW],
        ['fail', OLD],
      ]),
    ),
  ).toBe(UI_STEPS.previous);
});
