// 界面系统插件的版本组（需求 0265）：按窗口记重载次数、等画布的第一帧；换不换版本交给触发器，这里看换没换成
import { UI_STEPS, type PluginDiagnosticInfo, type UiRole } from '@openatelier/protocol';
import { expect, test } from 'vitest';
import type { PageStartReport } from './activation/host-activator.ts';
import { UiGroups, type RolePlugin } from './ui-groups.ts';

const CANVAS = 'openatelier.test-canvas';
const SETTINGS = 'openatelier.test-settings';
const SIDEBAR = 'openatelier.test-sidebar';
const NEW = '0.2.0-beta';
const OLD = '0.1.0-beta';
const WINDOW = 'window-1';
const OTHER_WINDOW = 'window-2';
const BROKEN: PluginDiagnosticInfo = { code: 'apply-failed', params: { message: '坏了' } };

/** 假的插件服务：起不来时照状态机，有上一个就换上（换一代），没有就不动；记下每次报给触发器的。 */
function fakePlugins(plugins: { id: string; role: UiRole; previous?: string }[]) {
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
  const groups = new UiGroups({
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
  return { groups, registered, reports };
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

test('组里是担角色的插件，带角色、第几步，必需的角色按装着的算，这个窗口还能重载 2 次', async () => {
  const { groups } = fakePlugins([
    { id: SETTINGS, role: 'settings' },
    { id: CANVAS, role: 'canvas' },
  ]);
  const group = await groups.groupFor(WINDOW);
  expect(group.plugins).toEqual([
    { id: SETTINGS, version: NEW, generation: 1, role: 'settings', step: 0 },
    { id: CANVAS, version: NEW, generation: 1, role: 'canvas', step: 0 },
  ]);
  expect(group.requiredRoles).toEqual(['canvas', 'settings']);
  expect(group.reloadsLeft).toBe(2);
});

test('没有插件担角色：组是空的', async () => {
  const { groups } = fakePlugins([]);
  const group = await groups.groupFor(WINDOW);
  expect(group.plugins).toEqual([]);
  expect(group.requiredRoles).toEqual([]);
});

test('画布起不来、换回了上一个：重载，下一次的组里画布是上一个、重载少一次', async () => {
  const { groups, registered } = fakePlugins([{ id: CANVAS, role: 'canvas', previous: OLD }]);
  await groups.groupFor(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, CANVAS)))).toBe(true);
  const next = await groups.groupFor(WINDOW);
  expect(next.plugins).toEqual([
    { id: CANVAS, version: OLD, generation: 2, role: 'canvas', step: 1 },
  ]);
  expect(next.reloadsLeft).toBe(1);
});

test('没有上一个可退：不白重载一次', async () => {
  const { groups, registered } = fakePlugins([{ id: SETTINGS, role: 'settings' }]);
  await groups.groupFor(WINDOW);
  const settings = registeredOf(registered, SETTINGS);
  expect(await groups.noteStart(WINDOW, failed(settings))).toBe(false);
  expect((await groups.groupFor(WINDOW)).reloadsLeft).toBe(2);
});

test('画布、设置先后坏：各退各的，共用重载次数；用完了再坏不重载', async () => {
  const { groups, registered } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
    { id: SETTINGS, role: 'settings', previous: OLD },
  ]);
  await groups.groupFor(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, CANVAS)))).toBe(true);
  await groups.groupFor(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, SETTINGS)))).toBe(true);
  const third = await groups.groupFor(WINDOW);
  expect(third.reloadsLeft).toBe(0);
  expect(third.plugins.map(({ version }) => version)).toEqual([OLD, OLD]);
});

test('重载次数用完：第三个坏的照样换回上一个，但不再重载', async () => {
  const { groups, registered } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
    { id: SETTINGS, role: 'settings', previous: OLD },
    { id: SIDEBAR, role: 'sidebar', previous: OLD },
  ]);
  for (const id of [CANVAS, SETTINGS]) {
    await groups.groupFor(WINDOW);
    expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, id)))).toBe(true);
  }
  await groups.groupFor(WINDOW);
  expect(await groups.noteStart(WINDOW, failed(registeredOf(registered, SIDEBAR)))).toBe(false);
  expect(registered.get(SIDEBAR)?.version).toBe(OLD);
});

test('画布起好了不算转正、等第一帧；设置起好了就转正；不在组里的照触发器自己的规矩', async () => {
  const { groups, registered, reports } = fakePlugins([
    { id: CANVAS, role: 'canvas' },
    { id: SETTINGS, role: 'settings' },
  ]);
  await groups.groupFor(WINDOW);
  const canvas = registeredOf(registered, CANVAS);
  await groups.noteStart(WINDOW, started(canvas));
  await groups.noteStart(WINDOW, started(registeredOf(registered, SETTINGS)));
  await groups.noteStart(undefined, {
    id: 'alice.card',
    version: NEW,
    generation: 1,
    outcome: 'started',
  });
  await groups.noteFirstFrame(WINDOW, canvas);
  expect(reports).toEqual([
    `${CANVAS}@${NEW} started proves=false`,
    `${SETTINGS}@${NEW} started proves=true`,
    `alice.card@${NEW} started proves=undefined`,
    `${CANVAS}@${NEW} started proves=true`,
  ]);
});

test('浏览器：上次发的画布一直没报第一帧，这个窗口再来要组时按起不来换下它、扣一次重载', async () => {
  const { groups, reports } = fakePlugins([{ id: CANVAS, role: 'canvas', previous: OLD }]);
  await groups.groupFor(WINDOW);
  const next = await groups.groupFor(WINDOW);
  expect(reports).toEqual([`${CANVAS}@${NEW} no-first-frame proves=false`]);
  expect(next.plugins[0]?.version).toBe(OLD);
  expect(next.reloadsLeft).toBe(1);
});

test('报过第一帧、或者是有序的整页重载：再来要组时不算画布起不来', async () => {
  const { groups, registered, reports } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
    { id: SETTINGS, role: 'settings', previous: OLD },
  ]);
  await groups.groupFor(WINDOW);
  await groups.noteFirstFrame(WINDOW, registeredOf(registered, CANVAS));
  await groups.groupFor(WINDOW);
  // 画布还没报第一帧，设置先坏了、整页重载：画布不背锅
  await groups.noteStart(WINDOW, failed(registeredOf(registered, SETTINGS)));
  await groups.groupFor(WINDOW);
  expect(reports.filter((line) => line.includes('no-first-frame'))).toEqual([]);
});

test('Mac 主进程报画布可疑：换下这个窗口在等的画布，回要不要重载；不在等的不理', async () => {
  const { groups, registered, reports } = fakePlugins([
    { id: CANVAS, role: 'canvas', previous: OLD },
  ]);
  expect(await groups.noteSuspect(WINDOW, 'unresponsive')).toBe(false);
  await groups.groupFor(WINDOW);
  expect(await groups.noteSuspect(WINDOW, 'no-first-frame')).toBe(true);
  expect(reports).toEqual([`${CANVAS}@${NEW} no-first-frame proves=false`]);
  expect(registered.get(CANVAS)?.version).toBe(OLD);
  // 换完以后再报一次（主进程的计时晚到）：已经不在等了
  expect(await groups.noteSuspect(WINDOW, 'no-first-frame')).toBe(false);
});

test('多窗口：一个窗口用掉的重载次数不算到别的窗口上', async () => {
  const { groups, registered } = fakePlugins([{ id: CANVAS, role: 'canvas', previous: OLD }]);
  await groups.groupFor(WINDOW);
  await groups.groupFor(OTHER_WINDOW);
  await groups.noteFirstFrame(OTHER_WINDOW, registeredOf(registered, CANVAS));
  await groups.noteStart(WINDOW, failed(registeredOf(registered, CANVAS)));
  expect((await groups.groupFor(WINDOW)).reloadsLeft).toBe(1);
  expect((await groups.groupFor(OTHER_WINDOW)).reloadsLeft).toBe(2);
});
