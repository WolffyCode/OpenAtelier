import { isConfigDefinition } from '@openatelier/config';
import { isStatesDeclaration, type PluginDiagnostic } from '@openatelier/sdk';
import type { HostConfigService } from '../config/host-config.ts';
import { messageOf } from '../remote/errors.ts';
import type { HostStateService } from '../state/host-state.ts';
import type { PluginCandidate } from './plugin-candidates.ts';

/** 登记插件声明的两个服务：配置分类归配置服务，状态归状态服务。 */
export interface PluginSharedStores {
  readonly config: HostConfigService;
  readonly state: HostStateService;
}

type SharedField = 'config' | 'states';

function exportOf(shared: unknown, field: SharedField): unknown {
  const hasExport = typeof shared === 'object' && shared !== null && Object.hasOwn(shared, field);
  return hasExport ? Reflect.get(shared, field) : undefined;
}

/**
 * 插件在 `shared/` 里导出的声明——配置分类 `config`、状态 `states`——跟着插件启停登记，独立于后台半的 fiber、
 * 失败计数和诊断（需求 0109、0110）。`shared` 只读一次；两样各管各的：一样写坏了只坏这一样，插件照装。
 * 由插件服务串行调用。
 */
export class PluginShared {
  private readonly candidate: PluginCandidate;
  private readonly stores: PluginSharedStores;
  private hasLoaded = false;
  private isLoading = false;
  private unregister: (() => Promise<void>)[] = [];
  private problems: readonly PluginDiagnostic[] = [];

  constructor(candidate: PluginCandidate, stores: PluginSharedStores) {
    this.candidate = candidate;
    this.stores = stores;
  }

  /** 声明已经有了确定结果（包括失败或者没声明）：客户端这时才能开始用。 */
  isReady(): boolean {
    return this.hasLoaded && !this.isLoading;
  }

  diagnostics(): readonly PluginDiagnostic[] {
    return this.problems;
  }

  async start(): Promise<void> {
    if (this.hasLoaded) {
      return;
    }
    this.hasLoaded = true;
    const { loadShared, id } = this.candidate;
    if (loadShared === undefined) {
      return;
    }
    this.isLoading = true;
    try {
      const shared: unknown = await loadShared();
      const config = await this.registerConfig(id, shared);
      const states = await this.registerStates(id, shared);
      this.problems = [...config, ...states];
    } catch (error) {
      this.problems = [
        { code: 'load-failed', params: { field: 'config', message: messageOf(error) } },
      ];
    } finally {
      this.isLoading = false;
    }
  }

  async stop(): Promise<void> {
    // 先记下「没加载」：撤到一半的时候又该跑了，下一次 start 会重新读 shared
    this.hasLoaded = false;
    this.problems = [];
    const undo = this.unregister.toReversed();
    this.unregister = [];
    for (const dispose of undo) {
      await dispose();
    }
  }

  /**
   * 重新加载登记失败了的声明：先撤掉登记好了的，再从头来一遍。没有失败过的什么都不做——后台半重起不撤登记。
   */
  async retry(): Promise<void> {
    if (this.problems.length === 0) {
      return;
    }
    await this.stop();
    await this.start();
  }

  private async registerConfig(id: string, shared: unknown): Promise<readonly PluginDiagnostic[]> {
    const config = exportOf(shared, 'config');
    if (config === undefined) {
      return [];
    }
    if (!isConfigDefinition(config)) {
      return [
        {
          code: 'invalid-manifest',
          params: { field: 'config', message: '配置声明必须由 defineConfig 创建' },
        },
      ];
    }
    if (config.category !== id) {
      return [
        {
          code: 'invalid-manifest',
          params: { field: 'config', message: `配置分类 ${config.category} 不等于插件 id ${id}` },
        },
      ];
    }
    return this.registered('config', () => this.stores.config.register(config));
  }

  // 没导出 states 就是没有状态，不报；导出的不是 defineState 给的声明、名字重复，整份不登记
  private async registerStates(id: string, shared: unknown): Promise<readonly PluginDiagnostic[]> {
    const states = exportOf(shared, 'states');
    if (states === undefined) {
      return [];
    }
    if (!isStatesDeclaration(states)) {
      return [{ code: 'invalid-manifest', params: { field: 'states' } }];
    }
    return this.registered('states', () => this.stores.state.register(id, states));
  }

  // 登记不了只记诊断：这一份不登记，插件照装
  private async registered(
    field: SharedField,
    register: () => Promise<() => Promise<void>>,
  ): Promise<readonly PluginDiagnostic[]> {
    try {
      this.unregister.push(await register());
      return [];
    } catch (error) {
      return [{ code: 'load-failed', params: { field, message: messageOf(error) } }];
    }
  }
}
