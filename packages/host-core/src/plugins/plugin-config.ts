import { isConfigDefinition } from '@openatelier/config';
import type { PluginDiagnostic } from '@openatelier/sdk';
import type { HostConfigService } from '../config/host-config.ts';
import type { PluginCandidate } from './plugin-candidates.ts';

/** 配置登记跟随插件启停，独立于后台半的 fiber、失败计数和诊断。由插件服务串行调用。 */
export class PluginConfig {
  private readonly candidate: PluginCandidate;
  private readonly store: HostConfigService;
  private hasLoaded = false;
  private unregister: (() => Promise<void>) | undefined;
  private problems: readonly PluginDiagnostic[] = [];

  constructor(candidate: PluginCandidate, store: HostConfigService) {
    this.candidate = candidate;
    this.store = store;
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
    try {
      const shared: unknown = await loadShared();
      if (typeof shared !== 'object' || shared === null || !Object.hasOwn(shared, 'config')) {
        return;
      }
      const config: unknown = Reflect.get(shared, 'config');
      if (!isConfigDefinition(config) || config.category !== id) {
        this.problems = [{ code: 'invalid-manifest', params: { field: 'config' } }];
        return;
      }
      this.unregister = await this.store.register(config);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.problems = [{ code: 'load-failed', params: { field: 'config', message } }];
    }
  }

  async stop(): Promise<void> {
    await this.unregister?.();
    this.unregister = undefined;
    this.hasLoaded = false;
    this.problems = [];
  }

  /** 重新加载失败的配置；已经登记的分类不因后台半重起而撤销。 */
  async retry(): Promise<void> {
    if (this.problems.length === 0) {
      return;
    }
    this.hasLoaded = false;
    this.problems = [];
    await this.start();
  }
}
