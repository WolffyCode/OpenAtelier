// 版本组里的插件换了版本（需求 0269）：不在页里热换；在这个窗口里经设置确认换的整页重载一次，别的窗口只提示
import { UI_STEPS, type RegistryEntry, type UiGroup } from '@openatelier/protocol';
import { expect, test } from 'vitest';
import { createTestHosts, settle, TEST_ENDPOINT } from '../hosts/testing.ts';
import { recordingUiGroup, testRegistryEntryOf } from './testing.ts';
import { UiGroupController } from './ui-group.ts';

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

async function controllerWith(isConfirmedHere: boolean) {
  const { root, hosts, peer } = createTestHosts({ endpoint: { ...TEST_ENDPOINT, isLocal: true } });
  peer.accept({ uiGroup: GROUP });
  await settle();
  const recorder = recordingUiGroup();
  const controller = new UiGroupController({
    ...recorder.parts,
    hosts: () => hosts,
    logger: root.logger('plugins'),
    isUiChangeConfirmedHere: () => isConfirmedHere,
  });
  return { controller, events: recorder.events };
}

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
