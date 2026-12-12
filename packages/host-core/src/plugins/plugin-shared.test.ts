// 插件在 shared.js 里声明的配置分类、状态（需求 0109、0110）：跟着插件起停登记，一样写坏只坏这一样、记诊断、写一条警告
// （需求 0262）。插件服务什么时候起它、诊断怎么进插件列表见 plugin-service.test.ts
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
  const warnings: string[] = [];
  const logger = {
    warn: (format: unknown, ...params: unknown[]) => {
      warnings.push([format, ...params].map(String).join(' '));
    },
  };
  const shared = new PluginShared(PLUGIN, { config, state, load, logger });
  cleanups.push(async () => {
    await shared.stop();
    await config.close();
    await state.close();
    await rm(home, { recursive: true, force: true });
  });
  await shared.start();
  return { root, config, state, shared, warnings };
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

describe('读不出', () => {
  test('shared.js 本身读不出：记 load-failed，写一条带插件 id 和原因的警告', async () => {
    const { shared, warnings } = await sharedOf(async () => {
      throw new Error('共享声明读不出');
    });
    expect(shared.diagnostics()).toEqual([
      { code: 'load-failed', params: { field: 'shared', message: '共享声明读不出' } },
    ]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(PLUGIN);
    expect(warnings[0]).toContain('共享声明读不出');
  });

  test('一样声明写坏：那一样各写一条警告；都好的不写', async () => {
    const broken = await sharedOf(async () => ({
      config: { ...pluginConfig },
      states: { count: counterState },
    }));
    expect(broken.warnings).toHaveLength(2);
    expect(broken.warnings.join('\n')).toContain('"field":"config"');
    const fine = await sharedOf(async () => ({ config: pluginConfig }));
    expect(fine.warnings).toEqual([]);
  });
});
