// 原在 apps/web/src/test-hook.test.ts「夹具开关只有保存配置的命令需要 privileged」里设置夹具的那一半（需求 0252 A13）：
// 设置夹具 test-settings 随插件登记设置页签的端到端一起卸载，这一半跟着挪来，卡片夹具那一半留在原处。不维护、不参与检查
import * as settingsFixture from '@openatelier/plugin-test-settings';
import settingsFixtureManifest from '@openatelier/plugin-test-settings/plugin.json' with { type: 'json' };
import { expect, test } from 'vitest';
import { fixturePluginOf, setUpTestHook } from './test-hook-testing.ts';

test('设置夹具里不保存配置的命令不需要 privileged', async () => {
  const { runtime } = await setUpTestHook([
    fixturePluginOf(settingsFixtureManifest, settingsFixture),
  ]);
  for (const name of ['left', 'top', 'fragile']) {
    expect(runtime.components.get(`alice.test-settings/${name}`)?.model.commands['set']?.risk).toBe(
      'safe',
    );
  }
});
