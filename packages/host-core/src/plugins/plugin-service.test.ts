// host 的插件服务（需求 0107、0242、0250）：候选是版本目录里的产物，登记不跑代码，系统插件启动就起、别的等 activate；后台部分
// 按 `host.js?gen=<代数>` import，注册表给页面。版本目录里真放 host.js、shared.js，内容转到测试表里登记的实现上（一个文件里
// 写不进闭包）。后台部分自己的失败重起、超时见 loader/host-loader.test.ts，试用、转正、起不来见
// activation/host-activator.test.ts，shared 的登记和诊断见 plugin-shared.test.ts
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  defineService,
  productManifestSchema,
  type PluginKind,
  type PluginPart,
  type ProductManifest,
} from '@openatelier/protocol';
import { testProductManifestOf } from '@openatelier/protocol/testing';
import {
  defineConfig,
  RemoteError,
  z,
  type Context,
  type HostPluginContext,
  type PluginSelf,
  type RegistryEntry,
  type SecretRef,
} from '@openatelier/sdk';
import { Context as CordisContext } from 'cordis';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { hostAppInfoOf } from '../app-info.ts';
import { HostConfigService } from '../config/host-config.ts';
import { RemoteHub } from '../remote/remote-hub.ts';
import { SecretStore } from '../secrets/secret-store.ts';
import { HostStateService } from '../state/host-state.ts';
import { SYSTEM_TIMERS } from '../timers.ts';
import type { LoadProblem, PluginCandidate } from './plugin-candidates.ts';
import { PluginService } from './plugin-service.ts';
import type { RepoBuildFailure, RepoPluginSource } from './repo-candidate.ts';
import { RecordingTimers } from './testing/recording-timers.ts';

const PERMISSION_BITS = 0o777;
const VERSION = '1.2.0-beta';
const TABLE = Symbol.for('openatelier.test.plugin-parts');

// 后台部分拿到的 ctx：第 2 版的成员，加上 cordis 上下文本身（认 fiber、起子 fiber 用）
type HostCtx = HostPluginContext & Omit<Context, keyof HostPluginContext>;

// 子插件的 apply 拿到的是 cordis 的 Context：ctx.services 由插件服务挂在后台部分的作用域上，类型里没有，按值认
function isHostCtx(ctx: Context): ctx is Context & HostCtx {
  return Reflect.get(ctx, 'services') !== undefined;
}

interface HostPart {
  readonly apply: (ctx: HostCtx) => unknown;
}

interface PluginShape {
  readonly id: string;
  readonly kind?: PluginKind;
  readonly generation?: number;
  readonly host?: HostPart;
  /** 产物清单里声明提供的 host 侧服务（版本 1.0，没有方法和话题）。 */
  readonly services?: readonly string[];
  readonly shared?: () => Promise<unknown>;
  readonly hasPage?: boolean;
  /** 开的 host 侧口子（版本 1.0，收多条）。 */
  readonly points?: readonly string[];
  /** 往口子里插的条目：口子名 → 条目 id。 */
  readonly extensions?: Readonly<Record<string, readonly string[]>>;
}

function partsTable(): Map<string, unknown> {
  const existing: unknown = Reflect.get(globalThis, TABLE);
  if (existing instanceof Map) {
    return existing;
  }
  const created = new Map<string, unknown>();
  Reflect.set(globalThis, TABLE, created);
  return created;
}

// 每求值一次 host.js 就数一次：同一个地址 Node 只求值一次，换了代数才再求值
const HOST_SOURCE = (
  key: string,
) => `const part = globalThis[Symbol.for('openatelier.test.plugin-parts')].get(${JSON.stringify(key)});
part.evaluations += 1;
export function apply(ctx) { return part.apply(ctx); }
`;
const SHARED_SOURCE = (
  key: string,
) => `const declared = await globalThis[Symbol.for('openatelier.test.plugin-parts')].get(${JSON.stringify(key)})();
export const config = declared.config;
export const states = declared.states;
`;

// 跟别处共用一份测试用的产物清单（protocol 的 testProductManifestOf），只换 id、几部分、文件表和版本
// 系统插件的产物清单带 startup（打包时自动带出来的，设计第 4.2 节）
function manifestOf(
  shape: Pick<PluginShape, 'id' | 'kind' | 'services' | 'points' | 'extensions'>,
  parts: readonly PluginPart[],
): ProductManifest {
  const { id, kind = 'personal', services = [], points = [], extensions = {} } = shape;
  const extensionPoints = points.map((name) => ({
    name,
    version: '1.0',
    side: 'host',
    cardinality: 'multiple',
    entry: {},
  }));
  const entries = Object.fromEntries(
    Object.entries(extensions).map(([point, ids]) => [point, ids.map((entry) => ({ id: entry }))]),
  );
  const provided = services.map((name) => ({
    name,
    version: '1.0',
    side: 'host',
    title: name,
    contract: { name, version: '1.0', methods: {}, topics: {} },
  }));
  const base = productManifestSchema.parse(testProductManifestOf());
  return productManifestSchema.parse(
    testProductManifestOf({
      id,
      name: id,
      categories: [],
      pluginApi: {},
      parts: [...parts],
      registrations: {
        ...base.registrations,
        services: provided,
        extensionPoints,
        extensions: entries,
      },
      activation: kind === 'system' ? ['startup'] : [],
      files: Object.fromEntries(parts.map((part) => [`${part}.js`, '0'.repeat(64)])),
      fingerprint: 'test',
      version: VERSION,
    }),
  );
}

async function candidateOf(
  root: string,
  shape: PluginShape,
): Promise<PluginCandidate & { evaluations: () => number }> {
  const directory = join(root, '版本 目录', shape.id, VERSION);
  await mkdir(directory, { recursive: true });
  const parts: PluginPart[] = [];
  const table = partsTable();
  const hostKey = `${directory}/host`;
  const hostPart = { ...shape.host, evaluations: 0 };
  if (shape.host !== undefined) {
    parts.push('host');
    table.set(hostKey, hostPart);
    await writeFile(join(directory, 'host.js'), HOST_SOURCE(hostKey));
  }
  if (shape.shared !== undefined) {
    parts.push('shared');
    table.set(`${directory}/shared`, shape.shared);
    await writeFile(join(directory, 'shared.js'), SHARED_SOURCE(`${directory}/shared`));
  }
  if (shape.hasPage === true) {
    parts.push('page');
  }
  return {
    id: shape.id,
    kind: shape.kind ?? 'personal',
    origin: 'local',
    generation: shape.generation ?? 1,
    directory,
    manifest: manifestOf(shape, parts),
    evaluations: () => hostPart.evaluations,
  };
}

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup();
  }
});

async function startPlugins(
  candidates: readonly PluginCandidate[],
  options: {
    readonly home?: string;
    readonly isSafeMode?: boolean;
    readonly repoPlugins?: Pick<RepoPluginSource, 'watch'>;
    readonly loadProblems?: readonly LoadProblem[];
  } = {},
) {
  const home = options.home ?? (await mkdtemp(join(tmpdir(), 'oa-plugins-')));
  const root = new CordisContext();
  root.provide('app', hostAppInfoOf(VERSION));
  const config = new HostConfigService(root, {
    home,
    timers: SYSTEM_TIMERS,
    ownerOf: (fiber) => plugins.identityOf(fiber),
  });
  const state = new HostStateService(root, { home, ownerOf: (fiber) => plugins.identityOf(fiber) });
  const hub = new RemoteHub();
  const plugins = new PluginService({
    root,
    home,
    candidates,
    loadProblems: options.loadProblems ?? [],
    store: undefined,
    isSafeMode: options.isSafeMode ?? false,
    requiredRoles: [],
    timers: new RecordingTimers(),
    ...(options.repoPlugins === undefined ? {} : { repoPlugins: options.repoPlugins }),
    config,
    state,
    secrets: new SecretStore({ home, logger: root.logger('secrets') }),
    hub,
    hostEpoch: 'epoch-test',
  });
  await config.start();
  await plugins.start();
  cleanups.push(async () => {
    await plugins.stop();
    await config.close();
    await state.close();
  });
  return { home, root, hub, plugins, config };
}

async function scratch(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'oa-plugin-dirs-'));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function service(name: string) {
  return defineService(name, { version: '1.0', methods: {}, topics: {} });
}

// 后台部分提供一个服务，清单里也声明了它
function providing(
  name: string,
  seen?: HostCtx[],
): { readonly host: HostPart; readonly services: readonly string[] } {
  return {
    host: {
      apply(ctx: HostCtx) {
        seen?.push(ctx);
        ctx.services.provide(service(name), { methods: {}, topics: {} });
      },
    },
    services: [name],
  };
}

describe('从版本目录起后台部分（需求 0242）', () => {
  test('起好：ctx.self 是它自己的（产物清单的版本、私有目录按 0700 建好），服务能提供', async () => {
    const seen: PluginSelf[] = [];
    const candidate = await candidateOf(await scratch(), {
      id: 'alice.good',
      host: {
        apply(ctx: HostCtx) {
          seen.push(ctx.self);
          providing('alice.good/echo').host.apply(ctx);
        },
      },
      services: ['alice.good/echo'],
    });
    const { home, hub, plugins } = await startPlugins([candidate]);
    expect(seen).toEqual([]);
    await plugins.activate('alice.good');
    const dataDir = join(home, 'data', 'alice.good');
    expect(seen).toEqual([{ id: 'alice.good', version: VERSION, dataDir }]);
    expect((await stat(dataDir)).mode & PERMISSION_BITS).toBe(0o700);
    expect(hub.isAvailable('alice.good/echo')).toBe(true);
  });

  test('ctx.secrets 按候选的 id 给：存下的引用带自己的 id，别的插件拿去换不回明文（需求 0248）', async () => {
    const directory = await scratch();
    const refs: SecretRef[] = [];
    const refusals: unknown[] = [];
    const keeper = await candidateOf(directory, {
      id: 'alice.keeper',
      host: {
        async apply(ctx: HostCtx) {
          refs.push(await ctx.secrets.put('token', '明文'));
        },
      },
    });
    const thief = await candidateOf(directory, {
      id: 'alice.thief',
      host: {
        async apply(ctx: HostCtx) {
          for (const ref of refs) {
            await ctx.secrets.resolve(ref).catch((error: unknown) => refusals.push(error));
          }
        },
      },
    });
    const { plugins } = await startPlugins([keeper, thief]);
    await plugins.activate('alice.keeper');
    await plugins.activate('alice.thief');
    expect(refs).toEqual(['secret:alice.keeper/token']);
    expect(refusals).toEqual([expect.objectContaining({ code: 'PERMISSION_DENIED' })]);
  });

  test('地址带代数：换一个代数重新求值，同一代不再求值', async () => {
    const directory = await scratch();
    const apply = vi.fn<() => void>();
    const first = await candidateOf(directory, { id: 'alice.gen', host: { apply } });
    for (const candidate of [first, first]) {
      const running = await startPlugins([candidate]);
      await running.plugins.activate('alice.gen');
      await running.plugins.stop();
    }
    expect(first.evaluations()).toBe(1);
    const next = await startPlugins([{ ...first, generation: 2 }]);
    await next.plugins.activate('alice.gen');
    expect(first.evaluations()).toBe(2);
    expect(apply).toHaveBeenCalledTimes(3);
  });
});

describe('按需起（需求 0250）', () => {
  test('启动时只起系统插件的后台部分；别的登记着、代码没跑，activate 才起，同时两次只起一次', async () => {
    const directory = await scratch();
    const systemApply = vi.fn<() => void>();
    const personalApply = vi.fn<() => void>();
    const system = await candidateOf(directory, {
      id: 'openatelier.starts',
      kind: 'system',
      host: { apply: systemApply },
    });
    const personal = await candidateOf(directory, {
      id: 'alice.waits',
      host: { apply: personalApply },
    });
    const { plugins } = await startPlugins([system, personal]);
    expect(systemApply).toHaveBeenCalledOnce();
    expect(personalApply).not.toHaveBeenCalled();
    expect(personal.evaluations()).toBe(0);
    expect(plugins.registry().map(({ id }) => id)).toEqual(['openatelier.starts', 'alice.waits']);
    await Promise.all([plugins.activate('alice.waits'), plugins.activate('alice.waits')]);
    await plugins.activate('alice.waits');
    expect(personalApply).toHaveBeenCalledOnce();
  });

  test('只有前端部分的、没登记的 activate 什么都不做', async () => {
    const candidate = await candidateOf(await scratch(), { id: 'alice.page-only', hasPage: true });
    const { plugins } = await startPlugins([candidate]);
    await expect(plugins.activate('alice.page-only')).resolves.toBeUndefined();
    await expect(plugins.activate('bob.unknown')).resolves.toBeUndefined();
  });

  test('只有前端部分的：页面报这一代起好以前是「已登记」，报了以后在用，通知一次（需求 0298）', async () => {
    const id = 'alice.page-only';
    const candidate = await candidateOf(await scratch(), { id, hasPage: true });
    const { plugins } = await startPlugins([candidate]);
    expect(plugins.activationOf(id)).toBe('registered');
    const changes = vi.fn<() => void>();
    plugins.onActivityChange(changes);
    const generation = plugins.registry().find((entry) => entry.id === id)?.generation ?? 0;
    const report = {
      id,
      version: candidate.manifest.version,
      generation,
      outcome: 'started',
    } as const;
    await plugins.notePageStart(report, undefined);
    await plugins.notePageStart(report, undefined);
    expect(plugins.activationOf(id)).toBe('active');
    expect(changes).toHaveBeenCalledTimes(1);
  });
});

describe('共享模块（需求 0237、0242）', () => {
  test('版本目录里的代码 import 共享模块拿到 host 那一份；host 没有的（React）解析失败', async () => {
    const candidate = await candidateOf(await scratch(), { id: 'alice.shared-modules' });
    await mkdir(join(candidate.directory, 'chunks'));
    await writeFile(
      join(candidate.directory, 'chunks', 'part.js'),
      "export * as sdk from '@openatelier/sdk';\nexport { z } from 'zod';\nexport * as cordis from 'cordis';\n",
    );
    await writeFile(
      join(candidate.directory, 'host.js'),
      `export * from './chunks/part.js';\nexport function apply() {}\n`,
    );
    const hostPart = { ...candidate, manifest: manifestOf({ id: candidate.id }, ['host']) };
    await startPlugins([hostPart]);
    const url = pathToFileURL(join(candidate.directory, 'host.js'));
    url.searchParams.set('gen', '1');
    const loaded: { sdk: { RemoteError: unknown }; z: unknown; cordis: { Context: unknown } } =
      await import(url.href);
    expect(loaded.sdk.RemoteError).toBe(RemoteError);
    expect(loaded.z).toBe(z);
    expect(loaded.cordis.Context).toBe(CordisContext);
    await writeFile(join(candidate.directory, 'react.js'), "export * from 'react';\n");
    await expect(import(pathToFileURL(join(candidate.directory, 'react.js')).href)).rejects.toThrow(
      "'react'",
    );
  });
});

describe('注册表', () => {
  test('只有前端部分的也登记；带上代数、种类、来源和页面要的那部分', async () => {
    const candidate = await candidateOf(await scratch(), {
      id: 'alice.page',
      kind: 'official',
      hasPage: true,
    });
    const { plugins } = await startPlugins([candidate]);
    expect(plugins.registry()).toEqual([
      expect.objectContaining({
        id: 'alice.page',
        version: VERSION,
        generation: 1,
        kind: 'official',
        origin: 'local',
        page: expect.objectContaining({ parts: ['page'], imports: {} }),
      }),
    ]);
  });

  test('撤掉（停用、卸载）：停掉服务、注册表推空表、activate 也不起；再换上推一次新表，之后才起得来（需求 0254）', async () => {
    const directory = await scratch();
    const candidate = await candidateOf(directory, {
      id: 'alice.toggle',
      ...providing('alice.toggle/echo'),
    });
    const { plugins, hub } = await startPlugins([candidate]);
    await plugins.activate('alice.toggle');
    expect(hub.isAvailable('alice.toggle/echo')).toBe(true);
    const pushed = vi.fn<(entries: readonly unknown[]) => void>();
    plugins.onRegistryChange(pushed);
    await plugins.remove('alice.toggle');
    expect(pushed).toHaveBeenLastCalledWith([]);
    expect(hub.isAvailable('alice.toggle/echo')).toBe(false);
    await plugins.activate('alice.toggle');
    expect(hub.isAvailable('alice.toggle/echo')).toBe(false);
    await plugins.replace({ ...candidate, generation: 2 });
    expect(pushed).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'alice.toggle', generation: 2 }),
    ]);
    await plugins.activate('alice.toggle');
    expect(hub.isAvailable('alice.toggle/echo')).toBe(true);
  });

  test('安全模式只起系统插件：官方插件、个人插件都不起（需求 0267）', async () => {
    const directory = await scratch();
    const system = await candidateOf(directory, {
      id: 'openatelier.demo-service',
      kind: 'system',
      ...providing('openatelier.demo-service/echo'),
    });
    const official = await candidateOf(directory, {
      id: 'openatelier.demo-official',
      kind: 'official',
      ...providing('openatelier.demo-official/echo'),
    });
    const personal = await candidateOf(directory, {
      id: 'tester.greeter',
      ...providing('tester.greeter/echo'),
    });
    const { plugins, hub } = await startPlugins([system, official, personal], {
      isSafeMode: true,
    });
    expect(plugins.registry().map(({ id }) => id)).toEqual(['openatelier.demo-service']);
    expect(hub.isAvailable('openatelier.demo-service/echo')).toBe(true);
    await plugins.activate('openatelier.demo-official');
    await plugins.activate('tester.greeter');
    expect(hub.isAvailable('openatelier.demo-official/echo')).toBe(false);
    expect(hub.isAvailable('tester.greeter/echo')).toBe(false);
    expect(
      (['system', 'official', 'personal'] as const).map((kind) => plugins.isHeldBySafeMode(kind)),
    ).toEqual([false, true, true]);
  });

  test('/plugins/ 路由只认登记着的这一版这一代', async () => {
    const candidate = await candidateOf(await scratch(), { id: 'alice.page', hasPage: true });
    const { plugins } = await startPlugins([candidate]);
    expect(plugins.registeredFiles('alice.page', VERSION, 1)).toEqual({
      directory: candidate.directory,
      files: new Set(['page.js']),
    });
    expect(plugins.registeredFiles('alice.page', VERSION, 2)).toBeUndefined();
    expect(plugins.registeredFiles('alice.page', '9.9.9', 1)).toBeUndefined();
    expect(plugins.registeredFiles('bob.other', VERSION, 1)).toBeUndefined();
  });
});

/** 开发入口交来的仓库插件：测试自己报「重新构建好了一代」「构建失败了」。 */
function repoBuilds() {
  let onBuilt: ((candidate: PluginCandidate) => void) | undefined;
  let onFailed: ((failure: RepoBuildFailure) => void) | undefined;
  let isWatching = false;
  const source: Pick<RepoPluginSource, 'watch'> = {
    watch(built, failed) {
      onBuilt = built;
      onFailed = failed;
      isWatching = true;
      return () => {
        isWatching = false;
      };
    },
  };
  return {
    source,
    built: (candidate: PluginCandidate) => onBuilt?.(candidate),
    failed: (failure: RepoBuildFailure) => onFailed?.(failure),
    isWatching: () => isWatching,
  };
}

describe('仓库插件换代（需求 0242）', () => {
  test('重新构建好：旧的一代停下、新的一代起来，注册表推一次带新代数的表，/plugins/ 只认新代', async () => {
    const directory = await scratch();
    const first = await candidateOf(directory, {
      id: 'alice.repo',
      ...providing('alice.repo/first'),
      hasPage: true,
    });
    const repo = repoBuilds();
    const { plugins, hub } = await startPlugins([first], { repoPlugins: repo.source });
    await plugins.activate('alice.repo');
    expect(hub.isAvailable('alice.repo/first')).toBe(true);
    const pushed = vi.fn<(entries: readonly RegistryEntry[]) => void>();
    plugins.onRegistryChange(pushed);
    const second = await candidateOf(directory, {
      id: 'alice.repo',
      ...providing('alice.repo/second'),
      hasPage: true,
      generation: 2,
    });

    const replaced = new Promise((resolve) => plugins.onRegistryChange(resolve));

    repo.built(second);

    await replaced;
    // 旧的一代触发过，新的一代也触发起来
    await vi.waitFor(() => expect(hub.isAvailable('alice.repo/second')).toBe(true));
    expect(hub.isAvailable('alice.repo/first')).toBe(false);
    expect(pushed).toHaveBeenCalledTimes(1);
    expect(pushed).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'alice.repo', generation: 2 }),
    ]);
    expect(plugins.registeredFiles('alice.repo', VERSION, 2)).toBeDefined();
    expect(plugins.registeredFiles('alice.repo', VERSION, 1)).toBeUndefined();
  });

  test('旧的一代起到一半就换代：门面槽 starting → updating → online，中间不短暂变 offline（0252 复审建议 1）', async () => {
    const directory = await scratch();
    // 起到一半：apply 等着这道闸，换代开始以后才放开，这时旧的一代已经被撤下了
    const gate = Promise.withResolvers<void>();
    const stuck = await candidateOf(directory, {
      id: 'alice.repo',
      host: { apply: () => gate.promise },
      services: ['alice.repo/echo'],
    });
    const repo = repoBuilds();
    const { plugins, hub } = await startPlugins([stuck], { repoPlugins: repo.source });
    const states: string[] = [];
    hub.onChange((name) => {
      const state = hub.statuses()[name]?.state;
      if (name === 'alice.repo/echo' && state !== undefined && state !== states.at(-1)) {
        states.push(state);
      }
    });
    const activating = plugins.activate('alice.repo');
    await vi.waitFor(() => expect(states).toEqual(['starting']));
    const second = await candidateOf(directory, {
      id: 'alice.repo',
      ...providing('alice.repo/echo'),
      generation: 2,
    });

    repo.built(second);
    await vi.waitFor(() => expect(states).toEqual(['starting', 'updating']));
    gate.resolve();

    await vi.waitFor(() => expect(hub.isAvailable('alice.repo/echo')).toBe(true));
    expect(states).toEqual(['starting', 'updating', 'online']);
    await activating;
  });

  test('重新构建失败：接着用上一代，注册表不推；停下以后不再跟着仓库', async () => {
    const first = await candidateOf(await scratch(), {
      id: 'alice.repo',
      ...providing('alice.repo/first'),
      hasPage: true,
    });
    const repo = repoBuilds();
    const { plugins, hub } = await startPlugins([first], { repoPlugins: repo.source });
    await plugins.activate('alice.repo');
    const pushed = vi.fn<(entries: readonly RegistryEntry[]) => void>();
    plugins.onRegistryChange(pushed);

    repo.failed({ directory: '仓库 插件/alice.repo', message: '构建失败' });

    expect(hub.isAvailable('alice.repo/first')).toBe(true);
    expect(plugins.registeredFiles('alice.repo', VERSION, 1)).toBeDefined();
    expect(pushed).not.toHaveBeenCalled();
    await plugins.stop();
    expect(repo.isWatching()).toBe(false);
  });
});

describe('提供服务和调用方身份（需求 0252）', () => {
  test('只能给清单里声明了的服务挂实现；子 fiber 算它的；身份带种类', async () => {
    const seen: HostCtx[] = [];
    const candidate = await candidateOf(await scratch(), {
      id: 'alice.owner',
      kind: 'official',
      host: providing('alice.owner/echo', seen).host,
      services: ['alice.owner/echo', 'alice.owner/child'],
    });
    const { plugins, hub } = await startPlugins([candidate]);
    expect(hub.statuses()['alice.owner/echo']).toMatchObject({ state: 'offline' });
    await plugins.activate('alice.owner');
    const [ctx] = seen;
    if (ctx === undefined) {
      throw new Error('后台部分没起来');
    }
    expect(plugins.identityOf(ctx.fiber)).toEqual({ id: 'alice.owner', kind: 'official' });
    expect(hub.statuses()['alice.owner/echo']).toEqual({ state: 'online', version: '1.0' });
    expect(() =>
      ctx.services.provide(service('alice.owner/undeclared'), { methods: {}, topics: {} }),
    ).toThrow('清单里没有声明提供服务');
    expect(() =>
      ctx.services.provide(service('bob.other/echo'), { methods: {}, topics: {} }),
    ).toThrow('清单里没有声明提供服务');
    await ctx.plugin({
      apply(childCtx: Context) {
        if (!isHostCtx(childCtx)) {
          throw new Error('子 fiber 上没有 ctx.services');
        }
        expect(plugins.identityOf(childCtx.fiber)).toEqual({ id: 'alice.owner', kind: 'official' });
        childCtx.services.provide(service('alice.owner/child'), { methods: {}, topics: {} });
      },
    });
    expect(hub.isAvailable('alice.owner/child')).toBe(true);
  });
});

describe('加载前没核过的（需求 0260）', () => {
  test('启动时交来的照记；撤掉（停用、卸载）就去掉、通知一次；没记过的撤掉不通知', async () => {
    const tampered: LoadProblem = {
      id: 'tester.broken',
      version: '1.0.0-beta',
      problem: { code: 'files-tampered', params: { reason: 'file-hash', file: 'page.js' } },
      at: '2026-12-11T00:00:00.000Z',
    };
    const { plugins } = await startPlugins([], { loadProblems: [tampered] });
    expect(plugins.loadProblems()).toEqual([tampered]);
    let changes = 0;
    plugins.onProblemsChange(() => {
      changes += 1;
    });
    await plugins.remove('tester.other');
    expect(changes).toBe(0);
    await plugins.remove('tester.broken');
    expect(plugins.loadProblems()).toEqual([]);
    expect(changes).toBe(1);
  });
});

describe('开发版里被仓库插件顶替的（需求 0260）', () => {
  test('换上插件仓里那一版（装、更新、启用……）：跑的照旧是仓库里那份，不碰插件仓、不记没核过', async () => {
    const directory = await scratch();
    const repoCandidate = {
      ...(await candidateOf(directory, { id: 'alice.repo', hasPage: true })),
      origin: 'repo' as const,
    };
    const { plugins } = await startPlugins([repoCandidate]);
    expect(plugins.isShadowedByRepo('alice.repo')).toBe(true);
    const registryBefore = plugins.registry();
    // 插件服务这里没有插件仓：真去读就会抛
    await expect(
      plugins.useStoreVersion('alice.repo', {
        kind: 'personal',
        origin: 'market',
        version: VERSION,
      }),
    ).resolves.toEqual({ ok: true });
    expect(plugins.registry()).toEqual(registryBefore);
    expect(plugins.loadProblems()).toEqual([]);
    expect(plugins.isShadowedByRepo('tester.other')).toBe(false);
  });
});

describe('shared.js', () => {
  const pluginConfig = defineConfig({
    category: 'alice.configured',
    scope: 'device',
    version: 1,
    schema: z.object({ isOn: z.boolean().default(false) }),
  });

  test('起插件时登记配置分类；停用撤掉', async () => {
    const candidate = await candidateOf(await scratch(), {
      id: 'alice.configured',
      shared: async () => ({ config: pluginConfig }),
    });
    const { root, plugins } = await startPlugins([candidate]);
    expect(root.config.get(pluginConfig)).toEqual({ isOn: false });
    await plugins.remove('alice.configured');
    expect(() => root.config.get(pluginConfig)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
  });

  test('shared.js 读不出：插件照登记，运行中的问题写 load-failed 带时刻、通知一次；撤掉就没了（需求 0262）', async () => {
    const candidate = await candidateOf(await scratch(), {
      id: 'alice.broken-shared',
      shared: async () => {
        throw new Error('共享声明读不出');
      },
    });
    const { plugins } = await startPlugins([candidate]);
    expect(plugins.registry().map(({ id }) => id)).toContain('alice.broken-shared');
    expect(plugins.runningProblemOf('alice.broken-shared')).toEqual({
      code: 'load-failed',
      params: { field: 'shared', message: '共享声明读不出' },
      at: expect.any(String),
    });
    let changes = 0;
    plugins.onProblemsChange(() => {
      changes += 1;
    });
    await plugins.remove('alice.broken-shared');
    expect(plugins.runningProblemOf('alice.broken-shared')).toBeUndefined();
    expect(changes).toBe(1);
  });

  test('安全模式挡着的个人插件不读 shared.js', async () => {
    const shared = vi.fn<() => Promise<unknown>>(async () => ({}));
    const candidate = await candidateOf(await scratch(), { id: 'alice.skipped', shared });
    await startPlugins([candidate], { isSafeMode: true });
    expect(shared).not.toHaveBeenCalled();
  });
});

describe('往口子里插的条目运行时被拒（需求 0262，设计第 6.1 节）', () => {
  test('没在 requires 里写口子就插：运行中的问题写 extension-rejected（口子、条目、原因）；口子撤了，拒的也没了', async () => {
    const root = await scratch();
    const owner = await candidateOf(root, {
      id: 'alice.points',
      points: ['alice.points/greeters'],
    });
    const greeter = await candidateOf(root, {
      id: 'bob.greeter',
      extensions: { 'alice.points/greeters': ['hello'] },
    });
    const { plugins } = await startPlugins([owner, greeter]);
    expect(plugins.runningProblemOf('bob.greeter')).toEqual({
      code: 'extension-rejected',
      params: { point: 'alice.points/greeters', entry: 'hello', reason: 'not-required' },
      at: expect.any(String),
    });
    expect(plugins.runningProblemOf('alice.points')).toBeUndefined();
    await plugins.remove('alice.points');
    expect(plugins.runningProblemOf('bob.greeter')).toBeUndefined();
  });
});
