import {
  pluginsContract,
  wireName,
  type PluginKind,
  type RegistryEntry,
} from '@openatelier/protocol';
import { PLUGIN_API_LEVELS, type Context } from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import type { z } from 'zod';
import { createTestHosts, TEST_ENDPOINT, TEST_HOST_ID, type TestHosts } from '../hosts/testing.ts';
import type { HostsService } from '../hosts/hosts-service.ts';
import { PageLoader } from './page-loader.ts';
import { pluginFilesBase, pluginFileUrl } from './plugin-files-base.ts';
import { PluginRoster } from './plugin-roster.ts';

/** 测试里要装的一个插件：id、种类（不写是个人插件）、要等的服务、静态登记的组件、入口。 */
export interface TestPluginSpec {
  readonly id: string;
  readonly kind?: PluginKind;
  readonly inject: readonly string[];
  readonly components?: readonly string[];
  readonly apply: (ctx: Context) => unknown;
}

/** 测试页面的源：测试插件的前端部分按它拼地址。 */
export const TEST_PAGE_ORIGIN = 'http://page.test';

const TEST_VERSION = '0.0.0';
const TEST_GENERATION = 1;
const REGISTRY_TOPIC = wireName(pluginsContract, 'registry');
const REGISTRY_EPOCH = 'boot-1';
const REPORT_METHOD = wireName(pluginsContract, 'reportPageStart');

/** 照这个插件造一条注册表：只有前端部分，登记的组件就是 `components`。 */
export function testRegistryEntryOf(spec: TestPluginSpec): RegistryEntry {
  return {
    id: spec.id,
    version: TEST_VERSION,
    generation: TEST_GENERATION,
    kind: spec.kind ?? 'personal',
    origin: 'local',
    page: {
      parts: ['page'],
      registrations: {
        components: (spec.components ?? []).map((type) => ({ type })),
        cardTypes: [],
        services: [],
        extensionPoints: [],
        extensions: {},
        commands: [],
        themes: [],
      },
      activation: [],
      inject: [...spec.inject],
      imports: {},
    },
  };
}

/** 测试插件的前端部分在测试页面上的地址：跟加载器拼的是同一个。 */
export function testPageFileUrl(entry: RegistryEntry): string {
  const base = pluginFilesBase(TEST_HOST_ID, {
    origin: TEST_PAGE_ORIGIN,
    localHostId: TEST_HOST_ID,
  });
  if (base === undefined) {
    throw new Error('测试 host 就是本机 host，拼得出地址');
  }
  return pluginFileUrl(base, entry, 'page.js');
}

/** 页面报给 host 的一次「起没起好」。 */
export type PageStartReport = z.output<typeof pluginsContract.methods.reportPageStart.input>;

/** 假的本机 host：握手时带一份空的注册表，测试用 {@link TestLocalHost.register}、`unregister` 改它。 */
export interface TestLocalHost {
  readonly hosts: HostsService;
  /** 假 host 那一头：看页面发来的请求、回复。 */
  readonly peer: TestHosts['peer'];
  /** 注册表里加上、换掉这几条（同 id 整条换掉，别的不动）。 */
  readonly register: (entries: readonly RegistryEntry[]) => void;
  /** 注册表里撤掉这几个插件。 */
  readonly unregister: (ids: readonly string[]) => void;
  /** 页面经 `reportPageStart` 报来的结果，按先后。 */
  readonly pageStarts: () => PageStartReport[];
}

/** {@link createTestLocalHost} 的选项。 */
interface TestLocalHostOptions {
  /** 装在哪个根上；不给就建一个新的。 */
  readonly root?: RootContext;
  /** host 是不是安全模式起的，默认不是。 */
  readonly isSafeMode?: boolean;
}

/** 建一台握过手、注册表是空的假本机 host，连着 `ctx.hosts`（本机那条）。 */
export function createTestLocalHost(options: TestLocalHostOptions = {}): TestLocalHost {
  const { hosts, peer } = createTestHosts({
    endpoint: { ...TEST_ENDPOINT, isLocal: true },
    ...(options.root === undefined ? {} : { root: options.root }),
  });
  peer.accept({
    plugins: [],
    pluginApi: { level: PLUGIN_API_LEVELS.page.level, min: PLUGIN_API_LEVELS.page.minLevel },
    safeMode: options.isSafeMode ?? false,
  });
  peer.open(REGISTRY_TOPIC, { data: [], epoch: REGISTRY_EPOCH, seq: 0 });
  let seq = 0;
  const push = (data: { changed: readonly RegistryEntry[]; removed: readonly string[] }) => {
    peer.event(REGISTRY_TOPIC, { data, epoch: REGISTRY_EPOCH, prevSeq: seq, seq: seq + 1 });
    seq += 1;
  };
  return {
    hosts,
    peer,
    register: (entries) => push({ changed: entries, removed: [] }),
    unregister: (ids) => push({ changed: [], removed: ids }),
    pageStarts: () =>
      peer
        .requests(REPORT_METHOD)
        .map(({ input }) => pluginsContract.methods.reportPageStart.input.parse(input)),
  };
}

/** {@link createTestPageLoader} 要的：装在哪个根上、身份表、连着的假本机 host。 */
interface TestPageLoaderParts {
  readonly root: Context;
  readonly roster: PluginRoster;
  readonly host: TestLocalHost;
}

/**
 * 在 `root` 上起一个页面加载器，连着假本机 host。装一个测试插件就是让假 host 的注册表里多一条、加载器照常按地址 import
 * （测试的 import 查表），跟页面同一条路；回来的函数把它从注册表撤掉、等页面把它的前端部分停完。
 */
export function createTestPageLoader(parts: TestPageLoaderParts) {
  const modules = new Map<string, unknown>();
  const importModule = (url: string): Promise<unknown> =>
    modules.has(url)
      ? Promise.resolve(modules.get(url))
      : Promise.reject(new Error(`测试页面上没有 ${url}`));
  const loader = new PageLoader(parts.root, {
    roster: parts.roster,
    origin: TEST_PAGE_ORIGIN,
    importModule,
  });
  const install = async (spec: TestPluginSpec): Promise<() => Promise<void>> => {
    const entry = testRegistryEntryOf(spec);
    modules.set(testPageFileUrl(entry), { inject: spec.inject, apply: spec.apply });
    parts.host.register([entry]);
    await loader.whenSettled();
    return async () => {
      parts.host.unregister([spec.id]);
      await loader.whenSettled();
    };
  };
  return { loader, install };
}

/** 一个只有身份表和加载器的根上下文，加载器连着一台假本机 host：登记表由调用方建，构造时把 `roster` 交给它们。 */
export function createTestPlugins() {
  const root = new RootContext();
  const roster = new PluginRoster();
  const host = createTestLocalHost({ root });
  return { root, roster, host, ...createTestPageLoader({ root, roster, host }) };
}

/**
 * 不经注册表、直接在 `root` 上起一个测试插件，身份照页面加载器的做法挂在外层 fiber 上；回 `apply` 拿到的上下文。
 * 只看「按插件身份核什么」的测试用（配置、状态的权限），加载器本身由 page-loader.test.ts 管。
 */
export function startTestPlugin(
  root: Context,
  roster: PluginRoster,
  spec: TestPluginSpec,
): Promise<Context> {
  const started = Promise.withResolvers<Context>();
  root.plugin({
    name: spec.id,
    apply(outer: Context) {
      roster.attach(outer.fiber, {
        id: spec.id,
        kind: spec.kind ?? 'personal',
        version: TEST_VERSION,
        components: [...(spec.components ?? [])],
      });
      outer.plugin({
        inject: [...spec.inject],
        apply(ctx: Context) {
          started.resolve(ctx);
          return spec.apply(ctx);
        },
      });
    },
  });
  return started.promise;
}
