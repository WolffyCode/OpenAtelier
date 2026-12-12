// 版本组里的插件换了版本（需求 0269）：不在页里热换；在这个窗口里经设置确认换的整页重载一次，别的窗口只提示
import { UI_STEPS, type RegistryEntry, type UiGroup } from '@openatelier/protocol';
import { expect, test, vi } from 'vitest';
import { createTestHosts, settle, TEST_ENDPOINT } from '../hosts/testing.ts';
import { recordingUiGroup, testRegistryEntryOf } from './testing.ts';
import { GROUP_START_LIMIT_MS, LOCAL_HANDSHAKE_TIMEOUT_MS, UiGroupController } from './ui-group.ts';

const SETTINGS = testRegistryEntryOf({
  id: 'openatelier.settings',
  kind: 'system',
  apply: () => undefined,
});
const OTHER = testRegistryEntryOf({ id: 'alice.board', apply: () => undefined });
const GROUP: UiGroup = {
  groupId: 'group-1',
  plugins: [
    {
      id: SETTINGS.id,
      version: SETTINGS.version,
      generation: SETTINGS.generation,
      role: 'settings',
      step: UI_STEPS.current,
    },
  ],
  requiredRoles: ['settings'],
  reloadsLeft: 2,
};

function nextOf(entry: RegistryEntry): RegistryEntry {
  return { ...entry, generation: entry.generation + 1 };
}

/** 记下定的时：`fire` 让到点的回调跑。 */
function manualDelays() {
  const pending: { readonly delayMs: number; readonly callback: () => void }[] = [];
  return {
    afterDelay: (delayMs: number, callback: () => void) => {
      pending.push({ delayMs, callback });
      return () => undefined;
    },
    fire: (delayMs: number) =>
      pending.filter((each) => each.delayMs === delayMs).forEach(({ callback }) => callback()),
  };
}

/** 版本组连着一台假 host：`isLocal` 是不是标成本机，`hasLocalHost` 入口说有没有本机 host 要连。还没握手，测试自己 accept。 */
function controllerOn(options: {
  readonly isLocal: boolean;
  readonly hasLocalHost: boolean;
  readonly isConfirmedHere?: boolean;
}) {
  const { root, hosts, peer } = createTestHosts({
    endpoint: { ...TEST_ENDPOINT, isLocal: options.isLocal },
  });
  const recorder = recordingUiGroup();
  const delays = manualDelays();
  const controller = new UiGroupController({
    ...recorder.parts,
    hasLocalHost: options.hasLocalHost,
    afterDelay: delays.afterDelay,
    hosts: () => hosts,
    logger: root.logger('plugins'),
    isUiChangeConfirmedHere: () => options.isConfirmedHere === true,
  });
  return { controller, events: recorder.events, peer, delays };
}

async function controllerWith(isConfirmedHere: boolean) {
  const handshaken = controllerOn({ isLocal: true, hasLocalHost: true, isConfirmedHere });
  handshaken.peer.accept({ uiGroup: GROUP });
  await settle();
  handshaken.controller.handleHostChange();
  return handshaken;
}

test('本机 host 还在连（没握手）时各角色都算在起，握手以后按组定：设置有了结果才不算（一审 M1）', async () => {
  const { controller, peer } = controllerOn({ isLocal: true, hasLocalHost: true });
  expect(controller.isStarting('settings')).toBe(true);
  expect(controller.isStarting('canvas')).toBe(true);
  peer.accept({ uiGroup: GROUP });
  await settle();
  expect(controller.isStarting('settings')).toBe(true);
  expect(controller.isStarting('canvas')).toBe(false);
  controller.handleOutcome(SETTINGS, 'started');
  expect(controller.isStarting('settings')).toBe(false);
});

test('入口说有本机 host、还没登记上（Mac 客户端还在拉起）：算在起；入口说没有：不算（一审 M1）', () => {
  expect(
    controllerOn({ isLocal: false, hasLocalHost: true }).controller.isStarting('settings'),
  ).toBe(true);
  expect(
    controllerOn({ isLocal: false, hasLocalHost: false }).controller.isStarting('settings'),
  ).toBe(false);
});

test('连不上：被拒、等握手满了上限都不再算在起，到点时通知（一审 M1）', async () => {
  const rejected = controllerOn({ isLocal: true, hasLocalHost: true });
  rejected.peer.socket().open();
  const host = { protocol: { min: 2, max: 2 }, version: '0.1.0-beta' };
  rejected.peer.socket().push({ t: 'hello.rejected', reason: 'bad-credential', host });
  await settle();
  expect(rejected.controller.isStarting('settings')).toBe(false);

  const overdue = controllerOn({ isLocal: false, hasLocalHost: true });
  const changed = vi.fn<() => void>();
  overdue.controller.subscribe(changed);
  overdue.delays.fire(LOCAL_HANDSHAKE_TIMEOUT_MS - 1);
  expect(overdue.controller.isStarting('settings')).toBe(true);
  overdue.delays.fire(LOCAL_HANDSHAKE_TIMEOUT_MS);
  expect(overdue.controller.isStarting('settings')).toBe(false);
  expect(changed).toHaveBeenCalled();
});

test('组里记的是第 N 代、加载器起的是第 N+1 代：起不来也算有了结果，不一直在起（一审 M1）', async () => {
  const { controller, events } = await controllerWith(false);
  const failed = { code: 'apply-failed', params: {} };
  controller.handleOutcome(nextOf(SETTINGS), { failed, reload: Promise.resolve(false) });
  await settle();
  expect(controller.isStarting('settings')).toBe(false);
  expect(events).toEqual([]);
});

test('握手以后组员到上限还没结果（加载器没起它）：也不再算在起，到点时通知（一审 M1：等待一定有尽头）', async () => {
  const { controller, delays } = await controllerWith(false);
  const changed = vi.fn<() => void>();
  controller.subscribe(changed);
  expect(controller.isStarting('settings')).toBe(true);
  delays.fire(GROUP_START_LIMIT_MS);
  expect(controller.isStarting('settings')).toBe(false);
  expect(changed).toHaveBeenCalled();
});

test('别的窗口换的：照跑旧的，提示有了新版本，不重载', async () => {
  const { controller, events } = await controllerWith(false);
  expect(controller.handleReplaced(SETTINGS, nextOf(SETTINGS))).toBe(true);
  expect(events).toEqual(['notify settings updated']);
});

test('这个窗口里经设置确认换的：说一句、整页重载一次', async () => {
  const { controller, events } = await controllerWith(true);
  expect(controller.handleReplaced(SETTINGS, nextOf(SETTINGS))).toBe(true);
  expect(events).toEqual(['notify settings updating', 'reload']);
});

test('不是版本组里的：回假，照旧在页里热换，什么都不说', async () => {
  const { controller, events } = await controllerWith(true);
  expect(controller.handleReplaced(OTHER, nextOf(OTHER))).toBe(false);
  expect(events).toEqual([]);
});
