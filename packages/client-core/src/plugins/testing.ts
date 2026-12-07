import type { PluginInfo } from '@openatelier/protocol';
import {
  PLUGIN_API_LEVEL,
  PLUGIN_API_MIN_LEVEL,
  type Context,
  type PluginRole,
} from '@openatelier/sdk';
import { Context as RootContext } from 'cordis';
import { createTestHosts, TEST_ENDPOINT, type TestHosts } from '../hosts/testing.ts';
import type { HostsService } from '../hosts/hosts-service.ts';
import { TEST_APP } from './app-info.ts';
import { InstalledPluginsService, type PluginSource } from './installed-plugins-service.ts';
import { PluginRoster } from './plugin-roster.ts';

/** 测试里要装的一个插件：id、角色（不写是第三方）、要等的服务、清单里声明的组件、入口。 */
export interface TestPluginSpec {
  readonly id: string;
  readonly role?: PluginRole;
  readonly inject: readonly string[];
  readonly components?: readonly string[];
  readonly apply: (ctx: Context) => unknown;
}

/** 照这个插件造一份最小的清单原文：测试里装一个没有 `plugin.json` 的假插件时用。 */
export function testManifestOf(
  id: string,
  components: readonly string[] = [],
): Record<string, unknown> {
  return {
    formatVersion: 1,
    id,
    version: '0.0.0',
    name: id,
    engines: { api: 1 },
    contributes: { components: components.map((type) => ({ type })) },
  };
}

/** 造一份插件来源，交给加载器装。只给 client-core 自己的测试用。 */
export function testSourceOf(spec: TestPluginSpec): PluginSource {
  const module = { inject: spec.inject, apply: spec.apply };
  return {
    id: spec.id,
    role: spec.role ?? 'third-party',
    manifest: testManifestOf(spec.id, spec.components),
    load: () => Promise.resolve(module),
  };
}

/** 假的本机 host：握手时带一份空的插件表，测试用 {@link TestLocalHost.report} 让它报插件的状态（需求 0111）。 */
export interface TestLocalHost {
  readonly hosts: HostsService;
  /** 假 host 那一头：看加载器发来的请求、回复。 */
  readonly peer: TestHosts['peer'];
  /** host 报这几个插件现在的样子（一个插件整条换掉，别的不动）。 */
  readonly report: (plugins: readonly PluginInfo[]) => void;
}

/** {@link createTestLocalHost} 的选项。 */
interface TestLocalHostOptions {
  /** 装在哪个根上；不给就建一个新的。 */
  readonly root?: RootContext;
  /** host 是不是安全模式起的，默认不是。 */
  readonly isSafeMode?: boolean;
}

const PLUGINS_TOPIC = 'plugins.installed';
const PLUGINS_EPOCH = 'boot-1';

/** 建一台握过手、插件表是空的假本机 host，连着 `ctx.hosts`（本机那条）。 */
export function createTestLocalHost(options: TestLocalHostOptions = {}): TestLocalHost {
  const { hosts, peer } = createTestHosts({
    endpoint: { ...TEST_ENDPOINT, isLocal: true },
    ...(options.root === undefined ? {} : { root: options.root }),
  });
  peer.accept({
    plugins: [],
    pluginApi: { level: PLUGIN_API_LEVEL, min: PLUGIN_API_MIN_LEVEL },
    safeMode: options.isSafeMode ?? false,
  });
  peer.open(PLUGINS_TOPIC, { data: { plugins: [] }, epoch: PLUGINS_EPOCH, seq: 0 });
  let seq = 0;
  return {
    hosts,
    peer,
    report: (plugins) => {
      peer.event(PLUGINS_TOPIC, {
        data: { changed: plugins, removed: [] },
        epoch: PLUGINS_EPOCH,
        prevSeq: seq,
        seq: seq + 1,
      });
      seq += 1;
    },
  };
}

/** 本机 host 对一个插件的报告：测试里只关心 id、状态和角色，别的给个说得过去的值。 */
export function testHostReport(
  id: string,
  state: string,
  role: PluginRole = 'third-party',
): PluginInfo {
  return {
    id,
    name: id,
    version: TEST_APP.version,
    role,
    state,
    hasClient: true,
    hasHost: false,
    components: [],
    diagnostics: [],
    failures: 0,
  };
}

/** 一个只有身份表和加载器的根上下文，加载器连着一台假本机 host：登记表由调用方建，构造时把 `roster` 交给它们。 */
export function createTestPlugins() {
  const root = new RootContext();
  const roster = new PluginRoster();
  const host = createTestLocalHost();
  const plugins = new InstalledPluginsService(root, { roster, app: TEST_APP, hosts: host.hosts });
  // 「卸掉」一个插件就是让假 host 报它停用，等页面把它的前端半停完
  const install = async (spec: TestPluginSpec): Promise<() => Promise<void>> => {
    await plugins.install([testSourceOf(spec)]);
    return async () => {
      host.report([testHostReport(spec.id, 'disabled', spec.role)]);
      await plugins.whenReconciled();
    };
  };
  return { root, roster, plugins, host, install };
}
