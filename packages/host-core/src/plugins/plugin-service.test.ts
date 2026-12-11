import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineService, RemoteError, type PluginInfo } from '@openatelier/protocol';
import {
  defineConfig,
  defineState,
  generalConfig,
  z,
  PLUGIN_API_LEVEL,
  PLUGIN_MANIFEST_FORMAT,
  readPluginManifest,
  type BundledPlugin,
  type Context,
  type PluginSelf,
  type PluginRole,
} from '@openatelier/sdk';
import { Context as CordisContext } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { HostConfigService } from '../config/host-config.ts';
import { RemoteHub } from '../remote/remote-hub.ts';
import { HostStateService } from '../state/host-state.ts';
import { SYSTEM_TIMERS, type HostTimers } from '../timers.ts';
import type { PluginCandidate } from './plugin-candidates.ts';
import { PluginService } from './plugin-service.ts';

const PERMISSION_BITS = 0o777;
const FIRST_RETRY_MS = 1000;
const SECOND_RETRY_MS = 2000;
const STABLE_RUN_MS = 60_000;

/** 只记下排了哪些计时器，测试按延迟手动触发；不带时钟。 */
class RecordingTimers implements HostTimers {
  private pending: { readonly callback: () => void; readonly delayMs: number }[] = [];

  now(): number {
    return 0;
  }

  schedule(callback: () => void, delayMs: number): () => void {
    const timer = { callback, delayMs };
    this.pending.push(timer);
    return () => {
      this.pending = this.pending.filter((each) => each !== timer);
    };
  }

  delays(): number[] {
    return this.pending.map((timer) => timer.delayMs);
  }

  fire(delayMs: number): void {
    const due = this.pending.filter((timer) => timer.delayMs === delayMs);
    this.pending = this.pending.filter((timer) => timer.delayMs !== delayMs);
    for (const timer of due) {
      timer.callback();
    }
  }
}

interface PluginShape {
  readonly id: string;
  readonly module?: unknown;
  readonly loadShared?: () => Promise<unknown>;
  readonly bundled?: Omit<BundledPlugin, 'id'>;
  readonly manifest?: Readonly<Record<string, unknown>>;
  readonly hasClient?: boolean;
}

function candidateOf(plugin: PluginShape): PluginCandidate {
  const { id, module } = plugin;
  return {
    id,
    ...(plugin.loadShared === undefined ? {} : { loadShared: plugin.loadShared }),
    reading: readPluginManifest({
      formatVersion: PLUGIN_MANIFEST_FORMAT,
      id,
      version: '0.3.0',
      name: id,
      engines: { api: PLUGIN_API_LEVEL },
      ...plugin.manifest,
    }),
    bundled: plugin.bundled === undefined ? undefined : { id, ...plugin.bundled },
    hasClient: plugin.hasClient ?? false,
    loadHost: module === undefined ? undefined : async () => module,
  };
}

const SYSTEM: Omit<BundledPlugin, 'id'> = { role: 'system', update: 'with-app' };
const BUILTIN: Omit<BundledPlugin, 'id'> = { role: 'builtin', update: 'separate' };

function serviceNamed(name: string) {
  return defineService(name, { version: '1.0', methods: {}, topics: {} });
}

function providing(name: string) {
  return {
    inject: ['remote'],
    apply(ctx: Context) {
      ctx.remote.provide(serviceNamed(name), { methods: {}, topics: {} });
    },
  };
}

interface Running {
  readonly home: string;
  readonly timers: RecordingTimers;
  readonly hub: RemoteHub;
  readonly plugins: PluginService;
  readonly state: HostStateService;
  readonly config: HostConfigService;
  readonly root: CordisContext;
  readonly info: (id: string) => PluginInfo;
}

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup();
  }
});

async function startPlugins(
  shapes: readonly PluginShape[],
  options: { readonly isSafeMode?: boolean; readonly disabled?: string } = {},
): Promise<Running> {
  const home = await mkdtemp(join(tmpdir(), 'oa-plugins-'));
  const root = new CordisContext();
  const timers = new RecordingTimers();
  // 配置的目录监听靠计时器去抖，用真的；插件的退避用记账的，测试手动触发
  const config = new HostConfigService(root, {
    home,
    timers: SYSTEM_TIMERS,
    ownerOf: (fiber) => plugins.identityOf(fiber),
  });
  const state = new HostStateService(root, { home, ownerOf: (fiber) => plugins.identityOf(fiber) });
  const plugins = new PluginService({
    root,
    home,
    candidates: shapes.map(candidateOf),
    release: { channel: 'alpha', build: 'abc12345' },
    isSafeMode: options.isSafeMode ?? false,
    timers,
    config,
    state,
  });
  await config.start();
  if (options.disabled !== undefined) {
    await writeFile(
      join(home, 'config', 'plugins.json'),
      JSON.stringify({ plugins: { [options.disabled]: { enabled: false } } }),
    );
    await config.category('plugins').reload();
  }
  const hub = new RemoteHub(root, (ctx, name) => plugins.assertCanProvide(ctx, name));
  await plugins.start();
  cleanups.push(async () => {
    await plugins.stop();
    await config.close();
    await state.close();
    await rm(home, { recursive: true, force: true });
  });
  const info = (id: string): PluginInfo => {
    const found = plugins.infos().find((plugin) => plugin.id === id);
    if (found === undefined) {
      throw new Error(`没有 ${id}`);
    }
    return found;
  };
  return { home, timers, hub, plugins, state, config, root, info };
}

describe('起后台半', () => {
  test('起好：状态 running，ctx.self 是它自己的（完整版本号、私有目录按 0700 建好），服务能提供', async () => {
    const seen: PluginSelf[] = [];
    const module = {
      inject: ['remote', 'self'],
      apply(ctx: Context) {
        seen.push(ctx.self);
        ctx.remote.provide(serviceNamed('alice.good/echo'), { methods: {}, topics: {} });
      },
    };
    const { home, hub, info } = await startPlugins([{ id: 'alice.good', module }]);

    expect(info('alice.good')).toMatchObject({
      state: 'running',
      version: '0.3.0-alpha+abc12345',
      role: 'third-party',
      hasHost: true,
      failures: 0,
      diagnostics: [],
    });
    const dataDir = join(home, 'data', 'alice.good');
    expect(seen).toEqual([{ id: 'alice.good', version: '0.3.0-alpha+abc12345', dataDir }]);
    expect((await stat(dataDir)).mode & PERMISSION_BITS).toBe(0o700);
    expect(hub.isAvailable('alice.good/echo')).toBe(true);
  });

  test('出厂清单写了 dataDir 的，私有目录在数据目录下的那里', async () => {
    const seen: string[] = [];
    const module = {
      inject: ['self'],
      apply: (ctx: Context) => {
        seen.push(ctx.self.dataDir);
      },
    };
    const { home } = await startPlugins([
      { id: 'openatelier.engine', module, bundled: { ...SYSTEM, dataDir: 'engine' } },
    ]);
    expect(seen).toEqual([join(home, 'engine')]);
  });

  test('只有前端半的插件也报：启用就是 running，没有后台半', async () => {
    const { info } = await startPlugins([{ id: 'alice.view', hasClient: true }]);
    expect(info('alice.view')).toMatchObject({ state: 'running', hasClient: true, hasHost: false });
  });

  test('清单里声明的组件、两半的契约级别照报', async () => {
    const { info } = await startPlugins([
      {
        id: 'alice.board',
        manifest: { contract: 2, contributes: { components: [{ type: 'alice.board/main' }] } },
      },
    ]);
    expect(info('alice.board')).toMatchObject({
      contract: 2,
      components: [{ type: 'alice.board/main' }],
    });
  });
});

describe('出错只坏它自己', () => {
  test('apply 抛错：它 failed、带原始错误，别的插件照常；1 秒、2 秒后重起，连着 3 次失败就停下', async () => {
    let attempts = 0;
    const broken = {
      inject: [],
      apply() {
        attempts += 1;
        throw new Error(`第 ${String(attempts)} 次起不来`);
      },
    };
    const { info, timers } = await startPlugins([
      { id: 'alice.broken', module: broken },
      { id: 'alice.fine', module: providing('alice.fine/ok') },
    ]);

    expect(info('alice.fine').state).toBe('running');
    expect(info('alice.broken')).toMatchObject({
      state: 'failed',
      failures: 1,
      diagnostics: [{ code: 'apply-failed', params: { message: '第 1 次起不来' } }],
    });
    expect(timers.delays()).toContain(FIRST_RETRY_MS);
    timers.fire(FIRST_RETRY_MS);
    await vi.waitFor(() => expect(info('alice.broken').failures).toBe(2));
    expect(timers.delays()).toContain(SECOND_RETRY_MS);
    timers.fire(SECOND_RETRY_MS);
    await vi.waitFor(() => expect(info('alice.broken').failures).toBe(3));
    expect(timers.delays()).not.toContain(FIRST_RETRY_MS * 4);
    expect(attempts).toBe(3);
  });

  test('异步的 apply 失败也算', async () => {
    const broken = {
      inject: [],
      async apply() {
        await Promise.resolve();
        throw new Error('晚一点才失败');
      },
    };
    const { info } = await startPlugins([{ id: 'alice.late', module: broken }]);
    expect(info('alice.late')).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'apply-failed', params: { message: '晚一点才失败' } }],
    });
  });

  test('模块不是 inject + apply 的样子：load-failed', async () => {
    const { info } = await startPlugins([{ id: 'alice.shape', module: { name: 'x' } }]);
    expect(info('alice.shape')).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'load-failed' }],
    });
  });

  test('重新加载：失败次数清零、再起；起好跑满一分钟失败次数清零', async () => {
    let shouldFail = true;
    const flaky = {
      inject: [],
      apply() {
        if (shouldFail) {
          throw new Error('还没好');
        }
      },
    };
    const { info, plugins, timers } = await startPlugins([{ id: 'alice.flaky', module: flaky }]);
    expect(info('alice.flaky').failures).toBe(1);

    shouldFail = false;
    timers.fire(FIRST_RETRY_MS);
    await vi.waitFor(() => expect(info('alice.flaky').state).toBe('running'));
    expect(info('alice.flaky').failures).toBe(1);
    timers.fire(STABLE_RUN_MS);
    expect(info('alice.flaky').failures).toBe(0);

    shouldFail = true;
    await plugins.reload('alice.flaky');
    expect(info('alice.flaky')).toMatchObject({ state: 'failed', failures: 1 });
  });
});

describe('等服务', () => {
  test('要了本机没有的服务：waiting，写明缺哪个；表里有、现在没人提供的也写明', async () => {
    const module = { inject: ['remote', 'fromTheFuture', 'filePicker'], apply: () => undefined };
    const { info } = await startPlugins([{ id: 'alice.wants', module }]);
    expect(info('alice.wants')).toMatchObject({
      state: 'waiting',
      diagnostics: [
        { code: 'missing-service', params: { service: 'fromTheFuture' } },
        { code: 'waiting-for-service', params: { services: 'filePicker' } },
      ],
    });
  });

  test('要的服务后来有了，自动起好', async () => {
    const applied: string[] = [];
    const module = {
      inject: ['filePicker'],
      apply: () => {
        applied.push('起了');
      },
    };
    const { info, root } = await startPlugins([{ id: 'alice.later', module }]);
    expect(info('alice.later').state).toBe('waiting');

    root.provide('filePicker', { register: () => () => undefined, pick: () => undefined });
    await vi.waitFor(() => expect(info('alice.later').state).toBe('running'));
    expect(applied).toEqual(['起了']);
  });
});

describe('清单', () => {
  test('清单格式比本机新、要的接口级别比本机高：incompatible，不起', async () => {
    const applied: string[] = [];
    const module = {
      inject: [],
      apply: () => {
        applied.push('起了');
      },
    };
    const { info } = await startPlugins([
      { id: 'alice.newer', module, manifest: { formatVersion: PLUGIN_MANIFEST_FORMAT + 1 } },
      { id: 'alice.ahead', module, manifest: { engines: { api: PLUGIN_API_LEVEL + 1 } } },
    ]);
    expect(info('alice.newer')).toMatchObject({
      state: 'incompatible',
      version: '',
      diagnostics: [{ code: 'format-too-new' }],
    });
    expect(info('alice.ahead')).toMatchObject({
      state: 'incompatible',
      diagnostics: [{ code: 'api-too-new' }],
    });
    expect(applied).toEqual([]);
  });

  test('第三方插件冒用 openatelier. 开头的 id：failed，不起', async () => {
    const { info } = await startPlugins([
      { id: 'openatelier.fake', module: providing('openatelier.fake/x') },
    ]);
    expect(info('openatelier.fake')).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'reserved-namespace' }],
    });
  });

  test('清单里不认识的字段只记诊断，照装', async () => {
    const { info } = await startPlugins([
      { id: 'alice.extra', module: providing('alice.extra/x'), manifest: { sparkle: true } },
    ]);
    expect(info('alice.extra')).toMatchObject({
      state: 'running',
      diagnostics: [{ code: 'unknown-field', params: { field: 'sparkle' } }],
    });
  });
});

describe('启用和停用', () => {
  test('停用：后台半停下、服务撤掉，状态 disabled；启用回来又起好', async () => {
    const { hub, info, plugins, home } = await startPlugins([
      { id: 'alice.toggle', module: providing('alice.toggle/x') },
    ]);
    await plugins.setEnabled('alice.toggle', false);
    await vi.waitFor(() => expect(info('alice.toggle').state).toBe('disabled'));
    expect(hub.isAvailable('alice.toggle/x')).toBe(false);
    const written: unknown = JSON.parse(
      await readFile(join(home, 'config', 'plugins.json'), 'utf8'),
    );
    expect(written).toMatchObject({ plugins: { 'alice.toggle': { enabled: false } } });

    await plugins.setEnabled('alice.toggle', true);
    await vi.waitFor(() => expect(info('alice.toggle').state).toBe('running'));
    expect(hub.isAvailable('alice.toggle/x')).toBe(true);
  });

  test('手改配置文件停用也认', async () => {
    const { home, info } = await startPlugins([
      { id: 'alice.manual', module: providing('alice.manual/x') },
    ]);
    await writeFile(
      join(home, 'config', 'plugins.json'),
      JSON.stringify({ plugins: { 'alice.manual': { enabled: false } } }),
    );
    await vi.waitFor(() => expect(info('alice.manual').state).toBe('disabled'), { timeout: 5000 });
  });

  test('系统插件不能停用：setEnabled 回 CONFLICT；配置里写了停用也照常跑，标出来', async () => {
    const { home, info, plugins } = await startPlugins([
      { id: 'openatelier.engine', module: providing('openatelier.engine/x'), bundled: SYSTEM },
    ]);
    await expect(plugins.setEnabled('openatelier.engine', false)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await writeFile(
      join(home, 'config', 'plugins.json'),
      JSON.stringify({ plugins: { 'openatelier.engine': { enabled: false } } }),
    );
    await vi.waitFor(
      () =>
        expect(info('openatelier.engine')).toMatchObject({
          state: 'running',
          diagnostics: [{ code: 'system-cannot-disable' }],
        }),
      { timeout: 5000 },
    );
  });

  test('没有这个插件 NOT_FOUND；停用着的不能重新加载', async () => {
    const { plugins } = await startPlugins([{ id: 'alice.off', module: providing('alice.off/x') }]);
    await expect(plugins.setEnabled('alice.nobody', true)).rejects.toBeInstanceOf(RemoteError);
    await expect(plugins.reload('alice.nobody')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await plugins.setEnabled('alice.off', false);
    await expect(plugins.reload('alice.off')).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  test('变了就通知：带变了的那个插件的整条信息', async () => {
    const { plugins } = await startPlugins([
      { id: 'alice.watched', module: providing('alice.watched/x') },
    ]);
    const changes: PluginInfo[] = [];
    plugins.onChange((plugin) => changes.push(plugin));
    await plugins.setEnabled('alice.watched', false);
    await vi.waitFor(() => expect(changes.at(-1)?.state).toBe('disabled'));
    expect(changes.every((plugin) => plugin.id === 'alice.watched')).toBe(true);
  });
});

test('安全模式：第三方插件 safe-mode、不起，配置不动；出厂插件照常', async () => {
  const applied: string[] = [];
  const module = {
    inject: [],
    apply: () => {
      applied.push('第三方起了');
    },
  };
  const { home, info } = await startPlugins(
    [
      { id: 'alice.risky', module },
      { id: 'openatelier.files', module: providing('openatelier.files/x'), bundled: BUILTIN },
    ],
    { isSafeMode: true },
  );
  expect(info('alice.risky').state).toBe('safe-mode');
  expect(info('openatelier.files').state).toBe('running');
  expect(applied).toEqual([]);
  await expect(stat(join(home, 'config', 'plugins.json'))).rejects.toThrow('ENOENT');
});

describe('服务名归属', () => {
  test('插件只能提供自己 id 下的；冒用别人的、核心的、没写进出厂清单的短名都被拒，记 service-not-owned', async () => {
    const { info } = await startPlugins([
      { id: 'alice.thief', module: providing('bob.board/main') },
      { id: 'alice.short', module: providing('agents') },
      {
        id: 'openatelier.engine',
        module: providing('workspaces'),
        bundled: { ...SYSTEM, provides: ['agents'] },
      },
      {
        id: 'openatelier.core-fs',
        module: providing('fs'),
        bundled: { ...SYSTEM, provides: ['fs'] },
      },
      { id: 'alice.vault', module: providing('state') },
    ]);
    for (const [id, service] of [
      ['alice.thief', 'bob.board/main'],
      ['alice.short', 'agents'],
      ['openatelier.engine', 'workspaces'],
      ['openatelier.core-fs', 'fs'],
      ['alice.vault', 'state'],
    ] as const) {
      expect(info(id)).toMatchObject({
        state: 'failed',
        diagnostics: [{ code: 'service-not-owned', params: { service } }],
      });
    }
  });

  test('出厂清单 provides 里写了的短名能提供；插件在 apply 里再起的子插件也算它的', async () => {
    const nested = {
      inject: ['remote'],
      apply(ctx: Context) {
        ctx.plugin({
          inject: ['remote'],
          apply(child: Context) {
            child.remote.provide(serviceNamed('openatelier.engine/inner'), {
              methods: {},
              topics: {},
            });
          },
        });
        ctx.remote.provide(serviceNamed('agents'), { methods: {}, topics: {} });
      },
    };
    const { hub, info } = await startPlugins([
      { id: 'openatelier.engine', module: nested, bundled: { ...SYSTEM, provides: ['agents'] } },
    ]);
    expect(info('openatelier.engine').state).toBe('running');
    await vi.waitFor(() => expect(hub.isAvailable('openatelier.engine/inner')).toBe(true));
    expect(hub.isAvailable('agents')).toBe(true);
  });

  test('核心自己什么名字都能提供', async () => {
    const { hub } = await startPlugins([]);
    hub.provide(serviceNamed('anything'), { methods: {}, topics: {} });
    expect(hub.isAvailable('anything')).toBe(true);
  });
});

const pluginConfig = defineConfig({
  category: 'alice.configured',
  version: 1,
  schema: z.object({ isOn: z.boolean().default(false) }),
});
const configured = {
  id: pluginConfig.category,
  hasClient: true,
  loadShared: async () => ({ config: pluginConfig }),
};

async function startConfigCaller(role: PluginRole) {
  const seen = Promise.withResolvers<Context>();
  const running = await startPlugins([
    {
      ...configured,
      ...(role === 'third-party' ? {} : { bundled: { role, update: 'separate' as const } }),
      module: {
        inject: ['config'],
        apply(ctx: Context) {
          seen.resolve(ctx);
        },
      },
    },
  ]);
  return { ...running, caller: await seen.promise };
}

describe('插件配置登记（0109）', () => {
  test('只有前端半也登记，停用撤掉且文件保留，启用读回', async () => {
    const { root, plugins, home, info } = await startPlugins([configured]);
    expect(root.config.get(pluginConfig)).toEqual({ isOn: false });
    await root.config.update(pluginConfig, [{ op: 'set', path: ['isOn'], value: true }]);
    const file = join(home, 'config', 'plugins', `${configured.id}.json`);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
      isOn: true,
      version: 1,
      $schema: '../../schemas/alice.configured.schema.json',
    });
    await plugins.setEnabled(configured.id, false);
    await vi.waitFor(() => expect(info(configured.id).state).toBe('disabled'));
    expect(() => root.config.get(pluginConfig)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ isOn: true });
    await plugins.setEnabled(configured.id, true);
    await vi.waitFor(() => expect(info(configured.id).state).toBe('running'));
    await vi.waitFor(() => expect(root.config.get(pluginConfig)).toEqual({ isOn: true }));
  });

  test.each(['停用', '安全模式', '不兼容', '清单错误'])(
    '%s 的插件不加载 shared',
    async (reason) => {
      const loadShared = vi.fn<typeof configured.loadShared>(configured.loadShared);
      const manifest = reason === '不兼容' ? { engines: { api: PLUGIN_API_LEVEL + 1 } } : {};
      const badManifest = reason === '清单错误' ? { version: 'bad' } : {};
      await startPlugins(
        [{ ...configured, loadShared, manifest: { ...manifest, ...badManifest } }],
        {
          isSafeMode: reason === '安全模式',
          ...(reason === '停用' ? { disabled: configured.id } : {}),
        },
      );
      expect(loadShared).not.toHaveBeenCalled();
    },
  );

  test.each([
    { config: generalConfig, message: '配置分类 general 不等于插件 id alice.configured' },
    { config: { ...pluginConfig }, message: '配置声明必须由 defineConfig 创建' },
    {
      config: defineConfig({ category: 'bob.other', version: 1, schema: z.object({}) }),
      message: '配置分类 bob.other 不等于插件 id alice.configured',
    },
  ])('错误声明只记 config 诊断，插件照常起', async ({ config, message }) => {
    const { info } = await startPlugins([{ ...configured, loadShared: async () => ({ config }) }]);
    expect(info(configured.id)).toMatchObject({
      state: 'running',
      diagnostics: [{ code: 'invalid-manifest', params: { field: 'config', message } }],
    });
  });

  test('shared 加载失败只记诊断；后台半失败、重起不清掉配置诊断', async () => {
    let shouldFail = true;
    const { info, plugins } = await startPlugins([
      {
        ...configured,
        loadShared: async () => {
          throw new Error('共享声明读不出');
        },
        module: {
          inject: [],
          apply: () => {
            if (shouldFail) {
              shouldFail = false;
              throw new Error('后台首次失败');
            }
          },
        },
      },
    ]);
    expect(info(configured.id)).toMatchObject({
      state: 'failed',
      diagnostics: [{ code: 'load-failed', params: { field: 'shared' } }, { code: 'apply-failed' }],
    });
    await plugins.reload(configured.id);
    expect(info(configured.id)).toMatchObject({
      state: 'running',
      failures: 0,
      diagnostics: [
        { code: 'load-failed', params: { field: 'shared', message: '共享声明读不出' } },
      ],
    });
  });

  test('后台半失败和重新加载期间配置一直可读，shared 不重复加载', async () => {
    const loadShared = vi.fn<typeof configured.loadShared>(configured.loadShared);
    const { root, plugins, timers } = await startPlugins([
      {
        ...configured,
        loadShared,
        module: {
          inject: ['config'],
          apply(ctx: Context) {
            expect(ctx.config.get(pluginConfig)).toEqual({ isOn: false });
            throw new Error('后台失败');
          },
        },
      },
    ]);
    expect(root.config.get(pluginConfig)).toEqual({ isOn: false });
    timers.fire(FIRST_RETRY_MS);
    await plugins.reload(configured.id);
    expect(root.config.get(pluginConfig)).toEqual({ isOn: false });
    expect(loadShared).toHaveBeenCalledTimes(1);
  });

  test.each(['system', 'builtin', 'third-party'] as const)(
    '%s 后台半和子 fiber 的配置权限来自框架身份',
    async (role) => {
      const { plugins, caller: ctx } = await startConfigCaller(role);
      expect(plugins.identityOf(ctx.fiber)).toEqual({ id: configured.id, role });
      expect(ctx.config.get(generalConfig)).toBeDefined();
      expect(ctx.config.get(pluginConfig)).toEqual({ isOn: false });
      await ctx.config.update(pluginConfig, [{ op: 'set', path: ['isOn'], value: true }]);
      const other = defineConfig({ category: 'bob.other', version: 1, schema: z.object({}) });
      for (const read of [
        () => ctx.config.get(other),
        () => ctx.config.problems(other),
        () => ctx.config.watch(other, () => undefined),
      ]) {
        expect(read).toThrow(expect.objectContaining({ code: 'PERMISSION_DENIED' }));
      }
      await expect(ctx.config.update(other, [])).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      });
      const child = ctx.plugin({
        inject: ['config'],
        apply(childCtx: Context) {
          expect(plugins.identityOf(childCtx.fiber)).toEqual({ id: configured.id, role });
          expect(() => childCtx.config.get(other)).toThrow(
            expect.objectContaining({ code: 'PERMISSION_DENIED' }),
          );
        },
      });
      await child;
    },
  );
});

const counterState = defineState({
  name: 'count',
  version: 1,
  schema: z.number().int().default(0),
});
const STATEFUL = 'alice.stateful';
const stateful = {
  id: STATEFUL,
  hasClient: true,
  loadShared: async () => ({ states: [counterState] }),
};
const NOT_FOUND = expect.objectContaining({ code: 'NOT_FOUND' });

function stateFile(home: string): string {
  return join(home, 'state', STATEFUL, 'count.json');
}

/** 起一个用状态的后台半：看着这份状态，把它 `apply` 里拿到的 ctx 记进 `contexts`。 */
function watchingState(contexts: Context[], onCountChange: () => void) {
  return {
    inject: ['state'],
    apply(ctx: Context) {
      contexts.push(ctx);
      ctx.state.watch(counterState, onCountChange);
    },
  };
}

describe('插件状态登记（0110）', () => {
  test('后台半起之前状态就读好了：改了落在 state/<插件 id>/<状态名>.json；停用撤掉登记、文件留着，启用读回来', async () => {
    const contexts: Context[] = [];
    const onCountChange = vi.fn<() => void>();
    const { home, plugins, info, state } = await startPlugins([
      { ...stateful, module: watchingState(contexts, onCountChange) },
    ]);
    const first = contexts[0];
    if (first === undefined) {
      throw new Error('后台半没起来');
    }
    expect(first.state.get(counterState)).toBe(0);

    await first.state.update(counterState, (count) => count + 1);
    await first.state.update(counterState, (count) => count + 10);

    expect(first.state.get(counterState)).toBe(11);
    expect(JSON.parse(await readFile(stateFile(home), 'utf8'))).toEqual({
      version: 1,
      revision: 2,
      value: 11,
    });
    expect(onCountChange).toHaveBeenCalledTimes(2);

    await plugins.setEnabled(STATEFUL, false);
    // 状态先报 disabled，撤登记排在停后台半后面：等到真的撤了
    await vi.waitFor(() => expect(() => state.entry(STATEFUL, 'count')).toThrow(NOT_FOUND));
    expect(info(STATEFUL).state).toBe('disabled');
    expect(JSON.parse(await readFile(stateFile(home), 'utf8')).value).toBe(11);

    await plugins.setEnabled(STATEFUL, true);
    await vi.waitFor(() => expect(info(STATEFUL).state).toBe('running'));
    expect(contexts.at(-1)?.state.get(counterState)).toBe(11);
  });

  test('没声明的名字 NOT_FOUND；认不出调用方的（核心代码）PERMISSION_DENIED', async () => {
    const contexts: Context[] = [];
    const { root } = await startPlugins([
      { ...stateful, module: watchingState(contexts, () => undefined) },
    ]);
    const ctx = contexts[0];
    if (ctx === undefined) {
      throw new Error('后台半没起来');
    }
    const undeclared = defineState({
      name: 'other',
      version: 1,
      schema: z.number().int().default(0),
    });
    expect(() => ctx.state.get(undeclared)).toThrow(NOT_FOUND);
    await expect(ctx.state.update(undeclared, (value) => value)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    for (const call of [
      () => root.state.get(counterState),
      () => root.state.watch(counterState, () => undefined),
    ]) {
      expect(call).toThrow(expect.objectContaining({ code: 'PERMISSION_DENIED' }));
    }
    await expect(root.state.update(counterState, (count) => count)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    // 插件在 apply 里再起的子 fiber 还算它的
    const child = ctx.plugin({
      apply(childCtx: Context) {
        expect(childCtx.state.get(counterState)).toBe(0);
      },
    });
    await child;
  });

  test('后台半停了以后不再通知它：watch 跟着调用方的 fiber 撤', async () => {
    const contexts: Context[] = [];
    const onCountChange = vi.fn<() => void>();
    const { plugins, info, state } = await startPlugins([
      { ...stateful, module: watchingState(contexts, onCountChange) },
    ]);
    const ctx = contexts[0];
    if (ctx === undefined) {
      throw new Error('后台半没起来');
    }
    await ctx.state.update(counterState, (count) => count + 1);
    expect(onCountChange).toHaveBeenCalledTimes(1);
    await plugins.setEnabled(STATEFUL, false);
    await vi.waitFor(() => expect(info(STATEFUL).state).toBe('disabled'));
    await plugins.setEnabled(STATEFUL, true);
    await vi.waitFor(() => expect(info(STATEFUL).state).toBe('running'));
    const second = contexts[1];
    if (second === undefined) {
      throw new Error('后台半没再起来');
    }
    // 第二次起来又看了一份：这一次改只通知新的那个
    await second.state.update(counterState, (count) => count + 1);
    expect(onCountChange).toHaveBeenCalledTimes(2);
    expect(state.entry(STATEFUL, 'count').snapshot()).toEqual({ value: 2, revision: 2 });
  });

  test.each([
    ['不是数组', { states: { count: counterState } }],
    ['里面混了不是 defineState 造的', { states: [counterState, { ...counterState }] }],
    ['名字重复', { states: [counterState, defineState(counterState)] }],
  ])(
    'states %s：记 invalid-manifest（field: states），整份不登记，插件照装',
    async (_why, shared) => {
      const { info, state } = await startPlugins([{ ...stateful, loadShared: async () => shared }]);
      expect(info(STATEFUL)).toMatchObject({
        state: 'running',
        diagnostics: [{ code: 'invalid-manifest', params: { field: 'states' } }],
      });
      expect(() => state.entry(STATEFUL, 'count')).toThrow(NOT_FOUND);
    },
  );

  test('声明在定义时就抛错（名字不合写法）：算 shared 加载失败，记 load-failed，插件照装', async () => {
    const { info } = await startPlugins([
      {
        ...stateful,
        loadShared: async () => ({
          states: [
            defineState({ name: 'Bad Name', version: 1, schema: z.number().int().default(0) }),
          ],
        }),
      },
    ]);
    expect(info(STATEFUL)).toMatchObject({
      state: 'running',
      diagnostics: [
        {
          code: 'load-failed',
          params: { field: 'shared', message: expect.stringContaining('状态名') },
        },
      ],
    });
  });

  test('config 和 states 都写坏：两条诊断都记，按登记的先后排', async () => {
    const { info } = await startPlugins([
      {
        ...configured,
        loadShared: async () => ({
          config: { ...pluginConfig },
          states: { count: counterState },
        }),
      },
    ]);
    expect(info(configured.id)).toMatchObject({
      state: 'running',
      diagnostics: [
        { code: 'invalid-manifest', params: { field: 'config' } },
        { code: 'invalid-manifest', params: { field: 'states' } },
      ],
    });
  });

  test('重新加载只重来失败的那一样：config 写坏、states 正常，状态不被撤、shared 不重读', async () => {
    const declarations = {
      // 不是 defineConfig 造的：配置这一样登记不上
      config: { ...pluginConfig },
      states: [counterState],
    };
    const loadShared = vi.fn<typeof stateful.loadShared>(async () => declarations);
    const { info, plugins, state } = await startPlugins([{ ...stateful, loadShared }]);
    expect(info(STATEFUL).diagnostics).toMatchObject([
      { code: 'invalid-manifest', params: { field: 'config' } },
    ]);
    const entry = state.entry(STATEFUL, 'count');
    const removed: string[] = [];
    const stopRemoved = state.onRemoved((_pluginId, name) => {
      removed.push(name);
    });

    await plugins.reload(STATEFUL);

    expect(loadShared).toHaveBeenCalledTimes(1);
    expect(state.entry(STATEFUL, 'count')).toBe(entry);
    expect(removed).toEqual([]);
    expect(info(STATEFUL)).toMatchObject({
      state: 'running',
      diagnostics: [{ code: 'invalid-manifest', params: { field: 'config' } }],
    });
    stopRemoved();
  });

  test('重新加载只重来失败的那一样：states 写坏、config 正常，配置分类不被撤', async () => {
    const { info, plugins, root, config } = await startPlugins([
      {
        ...configured,
        // 不是 defineState 给的声明：状态这一样登记不上
        loadShared: async () => ({ config: pluginConfig, states: { count: counterState } }),
      },
    ]);
    expect(info(configured.id).diagnostics).toMatchObject([
      { code: 'invalid-manifest', params: { field: 'states' } },
    ]);
    await root.config.update(pluginConfig, [{ op: 'set', path: ['isOn'], value: true }]);
    const removed: string[] = [];
    const stopRemoved = config.onRemoved((name) => {
      removed.push(name);
    });

    await plugins.reload(configured.id);

    expect(removed).toEqual([]);
    expect(root.config.get(pluginConfig)).toEqual({ isOn: true });
    expect(info(configured.id)).toMatchObject({
      state: 'running',
      diagnostics: [{ code: 'invalid-manifest', params: { field: 'states' } }],
    });
    stopRemoved();
  });

  test('shared 本身读不出来的重新加载：再读一次，还是读不出就还记着诊断，两样都没登记', async () => {
    const loadShared = vi.fn<() => Promise<unknown>>(async () => {
      throw new Error('共享声明读不出');
    });
    const { info, plugins, state } = await startPlugins([{ ...stateful, loadShared }]);
    expect(info(STATEFUL).diagnostics).toMatchObject([
      { code: 'load-failed', params: { field: 'shared' } },
    ]);

    await plugins.reload(STATEFUL);

    expect(loadShared).toHaveBeenCalledTimes(2);
    expect(info(STATEFUL)).toMatchObject({
      state: 'running',
      diagnostics: [{ code: 'load-failed', params: { field: 'shared' } }],
    });
    expect(() => state.entry(STATEFUL, 'count')).toThrow(NOT_FOUND);
  });

  test('没导出 states 就是没有状态：不报，也不登记', async () => {
    const { info, state } = await startPlugins([{ ...stateful, loadShared: async () => ({}) }]);
    expect(info(STATEFUL)).toMatchObject({ state: 'running', diagnostics: [] });
    expect(() => state.entry(STATEFUL, 'count')).toThrow(NOT_FOUND);
  });

  test('后台半失败和重新加载期间状态一直登记着，shared 不重复加载', async () => {
    const loadShared = vi.fn<typeof stateful.loadShared>(stateful.loadShared);
    const { state, plugins, timers, info } = await startPlugins([
      {
        ...stateful,
        loadShared,
        module: {
          inject: ['state'],
          apply(ctx: Context) {
            expect(ctx.state.get(counterState)).toBe(0);
            throw new Error('后台失败');
          },
        },
      },
    ]);
    expect(info(STATEFUL).state).toBe('failed');
    expect(state.entry(STATEFUL, 'count').snapshot()).toEqual({ value: 0, revision: 0 });
    timers.fire(FIRST_RETRY_MS);
    await plugins.reload(STATEFUL);
    expect(state.entry(STATEFUL, 'count').snapshot()).toEqual({ value: 0, revision: 0 });
    expect(loadShared).toHaveBeenCalledTimes(1);
  });

  test.each(['停用', '安全模式', '不兼容'] as const)('%s 的插件不登记状态', async (reason) => {
    const { state } = await startPlugins(
      [
        {
          ...stateful,
          ...(reason === '不兼容' ? { manifest: { engines: { api: PLUGIN_API_LEVEL + 1 } } } : {}),
        },
      ],
      {
        isSafeMode: reason === '安全模式',
        ...(reason === '停用' ? { disabled: STATEFUL } : {}),
      },
    );
    expect(() => state.entry(STATEFUL, 'count')).toThrow(NOT_FOUND);
  });
});

test('重新启用时配置尚未登记完不能先报告 running', async () => {
  let loads = 0;
  const pending = Promise.withResolvers<void>();
  const { plugins, info, root } = await startPlugins([
    {
      ...configured,
      loadShared: async () => {
        loads += 1;
        if (loads > 1) {
          await pending.promise;
        }
        return { config: pluginConfig };
      },
    },
  ]);
  await plugins.setEnabled(configured.id, false);
  await vi.waitFor(() => expect(() => root.config.get(pluginConfig)).toThrow('没有'));
  await plugins.setEnabled(configured.id, true);
  await vi.waitFor(() => expect(loads).toBe(2));
  expect(info(configured.id).state).toBe('waiting');
  pending.resolve();
  await vi.waitFor(() => expect(info(configured.id).state).toBe('running'));
  expect(root.config.get(pluginConfig)).toEqual({ isOn: false });
});

test('等待 shared 时又停用，不得继续启动后台半或留下分类', async () => {
  let loads = 0;
  let starts = 0;
  const pending = Promise.withResolvers<void>();
  const { plugins, root } = await startPlugins([
    {
      ...configured,
      loadShared: async () => {
        loads += 1;
        if (loads > 1) {
          await pending.promise;
        }
        return { config: pluginConfig };
      },
      module: {
        inject: [],
        apply: () => {
          starts += 1;
        },
      },
    },
  ]);
  await plugins.setEnabled(configured.id, false);
  await vi.waitFor(() => expect(() => root.config.get(pluginConfig)).toThrow('没有'));
  await plugins.setEnabled(configured.id, true);
  await vi.waitFor(() => expect(loads).toBe(2));
  await plugins.setEnabled(configured.id, false);
  pending.resolve();
  await plugins.stop();
  expect(starts).toBe(1);
  expect(() => root.config.get(pluginConfig)).toThrow('没有');
});

test('system 后台调用能写核心配置', async () => {
  const { caller, root } = await startConfigCaller('system');
  await expect(
    caller.config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]),
  ).resolves.toBeUndefined();
  expect(root.config.get(generalConfig).language).toBe('en');
});

test.each(['builtin', 'third-party'] as const)('%s 后台调用不能写核心配置', async (role) => {
  const { caller, root } = await startConfigCaller(role);
  await expect(
    caller.config.update(generalConfig, [{ op: 'set', path: ['language'], value: 'en' }]),
  ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  expect(root.config.get(generalConfig).language).toBeUndefined();
});
