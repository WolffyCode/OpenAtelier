// 测试钩子里的文件选择器（需求 0106）：文件选择器在待改造名单里（需求 0242），这两条跟着它冻结，改造它时一起改回来
import * as filePicker from '@openatelier/plugin-file-picker';
import filePickerManifest from '@openatelier/plugin-file-picker/plugin.json' with { type: 'json' };
import type { PickOptions } from '@openatelier/sdk';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fixturePluginOf, HOME, HOST_ID, setUpTestHook } from './test-hook-testing.ts';

afterEach(() => {
  globalThis.openatelierTest = undefined;
});

const setUp = () => setUpTestHook([fixturePluginOf(filePickerManifest, filePicker, 'system')]);

describe('测试钩子：文件选择器', () => {
  test('filePicker.pick 起选择器；overlays.current 读它的状态，dispatch 调它的命令，确认时拿到路径', async () => {
    const { hook } = await setUp();
    const options: PickOptions = {
      hostId: HOST_ID,
      mode: 'directory',
      title: '添加项目',
      confirmLabel: '添加',
    };
    const pending = hook.filePicker.pick(options);
    await vi.waitFor(() =>
      expect(hook.overlays.current()).toMatchObject({
        id: 'openatelier.file-picker/picker',
        state: { listing: { path: HOME, status: 'complete' } },
      }),
    );
    await hook.overlays.dispatch('enter', { path: `${HOME}/Developer/liwa` });
    await vi.waitFor(() =>
      expect(hook.overlays.current()?.state).toMatchObject({ listing: { status: 'complete' } }),
    );
    await hook.overlays.dispatch('confirm', {});
    await expect(pending).resolves.toEqual({ hostId: HOST_ID, paths: [`${HOME}/Developer/liwa`] });
    expect(hook.overlays.current()).toBeUndefined();
  });

  test('取消时拿到 null；没有开着的弹层时 current 是 undefined，dispatch 报错', async () => {
    const { hook } = await setUp();
    expect(hook.overlays.current()).toBeUndefined();
    await expect(hook.overlays.dispatch('cancel', {})).rejects.toThrow('没有开着的弹层');
    const options: PickOptions = {
      hostId: HOST_ID,
      mode: 'file',
      title: '选文件',
      confirmLabel: '选',
    };
    const pending = hook.filePicker.pick(options);
    await vi.waitFor(() => expect(hook.overlays.current()).toBeDefined());
    await hook.overlays.dispatch('cancel', {});
    await expect(pending).resolves.toBeNull();
  });
});
