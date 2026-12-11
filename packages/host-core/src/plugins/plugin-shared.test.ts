// 插件在 shared.js 里声明的配置分类、状态（需求 0109、0110）：跟着插件起停登记，一样写坏只坏这一样、记诊断，重来只重来失败
// 的那一样。插件服务什么时候起它见 plugin-service.test.ts
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, defineState, generalConfig, z } from '@openatelier/sdk';
import { Context as CordisContext } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { HostConfigService } from '../config/host-config.ts';
import { HostStateService } from '../state/host-state.ts';
import { SYSTEM_TIMERS } from '../timers.ts';
import { PluginShared } from './plugin-shared.ts';

const PLUGIN = 'alice.configured';
const pluginConfig = defineConfig({
  category: PLUGIN,
  scope: 'device',
  version: 1,
  schema: z.object({ isOn: z.boolean().default(false) }),
});
const counterState = defineState({
  name: 'count',
  version: 1,
  schema: z.number().int().default(0),
});
const NOT_FOUND = expect.objectContaining({ code: 'NOT_FOUND' });

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup();
  }
});

async function sharedOf(load: (() => Promise<unknown>) | undefined) {
  const home = await mkdtemp(join(tmpdir(), 'oa-shared-'));
  const root = new CordisContext();
  const config = new HostConfigService(root, {
    home,
    timers: SYSTEM_TIMERS,
    ownerOf: () => undefined,
  });
  const state = new HostStateService(root, { home, ownerOf: () => undefined });
  await config.start();
  const shared = new PluginShared(PLUGIN, { config, state, load });
  cleanups.push(async () => {
    await shared.stop();
    await config.close();
    await state.close();
    await rm(home, { recursive: true, force: true });
  });
  await shared.start();
  return { root, config, state, shared };
}

describe('配置分类', () => {
  test('登记好就能读；停掉撤登记，再起读回', async () => {
    const { root, shared } = await sharedOf(async () => ({ config: pluginConfig }));
    expect(root.config.get(pluginConfig)).toEqual({ isOn: false });
    await root.config.update(pluginConfig, [{ op: 'set', path: ['isOn'], value: true }]);
    await shared.stop();
    expect(() => root.config.get(pluginConfig)).toThrow(NOT_FOUND);
    await shared.start();
    await vi.waitFor(() => expect(root.config.get(pluginConfig)).toEqual({ isOn: true }));
  });

  test.each([
    { config: generalConfig, message: `配置分类 general 不等于插件 id ${PLUGIN}` },
    { config: { ...pluginConfig }, message: '配置声明必须由 defineConfig 创建' },
    {
      config: defineConfig({
        category: 'bob.other',
        scope: 'device',
        version: 1,
        schema: z.object({}),
      }),
      message: `配置分类 bob.other 不等于插件 id ${PLUGIN}`,
    },
  ])('错误声明只记 config 诊断', async ({ config, message }) => {
    const { shared } = await sharedOf(async () => ({ config }));
    expect(shared.isReady()).toBe(true);
    expect(shared.diagnostics()).toEqual([
      { code: 'invalid-manifest', params: { field: 'config', message } },
    ]);
  });

  test('配置声明用了别的导出名：不登记，记 config 诊断写清该叫 config', async () => {
    const { root, shared } = await sharedOf(async () => ({ pluginConfig }));
    expect(shared.diagnostics()).toEqual([
      {
        code: 'invalid-manifest',
        params: { field: 'config', message: '配置声明要用导出名 config，现在叫 pluginConfig' },
      },
    ]);
    expect(() => root.config.get(pluginConfig)).toThrow(NOT_FOUND);
  });
});

describe('状态', () => {
  test.each([
    ['不是数组', { states: { count: counterState } }],
    ['里面混了不是 defineState 造的', { states: [counterState, { ...counterState }] }],
    ['名字重复', { states: [counterState, defineState(counterState)] }],
  ])('states %s：记 invalid-manifest（field: states），整份不登记', async (_why, declared) => {
    const { shared, state } = await sharedOf(async () => declared);
    expect(shared.diagnostics()).toEqual([
      { code: 'invalid-manifest', params: { field: 'states' } },
    ]);
    expect(() => state.entry(PLUGIN, 'count')).toThrow(NOT_FOUND);
  });

  test('没导出 states 就是没有状态：不报，也不登记', async () => {
    const { shared, state } = await sharedOf(async () => ({}));
    expect(shared.diagnostics()).toEqual([]);
    expect(() => state.entry(PLUGIN, 'count')).toThrow(NOT_FOUND);
  });

  test('config 和 states 都写坏：两条诊断都记，按登记的先后排', async () => {
    const { shared } = await sharedOf(async () => ({
      config: { ...pluginConfig },
      states: { count: counterState },
    }));
    expect(shared.diagnostics()).toMatchObject([
      { code: 'invalid-manifest', params: { field: 'config' } },
      { code: 'invalid-manifest', params: { field: 'states' } },
    ]);
  });
});

describe('读不出、重来', () => {
  test('shared.js 本身读不出：记 load-failed；重来再读一次，还读不出就还记着', async () => {
    const load = vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('共享声明读不出');
    });
    const { shared } = await sharedOf(load);
    expect(shared.diagnostics()).toEqual([
      { code: 'load-failed', params: { field: 'shared', message: '共享声明读不出' } },
    ]);
    await shared.retry();
    expect(load).toHaveBeenCalledTimes(2);
    expect(shared.diagnostics()).toMatchObject([{ code: 'load-failed' }]);
  });

  test('重来只重来失败的那一样：config 写坏、states 正常，状态不被撤、不重读', async () => {
    const load = vi.fn<() => Promise<unknown>>(async () => ({
      config: { ...pluginConfig },
      states: [counterState],
    }));
    const { shared, state } = await sharedOf(load);
    const entry = state.entry(PLUGIN, 'count');
    const removed: string[] = [];
    const stopRemoved = state.onRemoved((_pluginId, name) => removed.push(name));
    await shared.retry();
    expect(load).toHaveBeenCalledOnce();
    expect(state.entry(PLUGIN, 'count')).toBe(entry);
    expect(removed).toEqual([]);
    expect(shared.diagnostics()).toMatchObject([
      { code: 'invalid-manifest', params: { field: 'config' } },
    ]);
    stopRemoved();
  });

  test('重来只重来失败的那一样：states 写坏、config 正常，配置分类不被撤', async () => {
    const { shared, root, config } = await sharedOf(async () => ({
      config: pluginConfig,
      states: { count: counterState },
    }));
    await root.config.update(pluginConfig, [{ op: 'set', path: ['isOn'], value: true }]);
    const removed: string[] = [];
    const stopRemoved = config.onRemoved((name) => removed.push(name));
    await shared.retry();
    expect(removed).toEqual([]);
    expect(root.config.get(pluginConfig)).toEqual({ isOn: true });
    stopRemoved();
  });
});
