import { isConfigDefinition } from '@openatelier/config';
import type { PluginDiagnostic } from '@openatelier/sdk';
import type { HostConfigService } from '../config/host-config.ts';
import type { PluginCandidate } from './plugin-candidates.ts';

/** 配置登记跟随插件启停，独立于后台半的 fiber、失败计数和诊断。由插件服务串行调用。 */
export class PluginConfig {
  private readonly candidate: PluginCandidate;
  private readonly store: HostConfigService;
  private hasLoaded = false;
  private isLoading = false;
  private unregister: (() => Promise<void>) | undefined;
  private problems: readonly PluginDiagnostic[] = [];

  constructor(candidate: PluginCandidate, store: HostConfigService) {
    this.candidate = candidate;
    this.store = store;
  }

  /** 配置已经有确定结果（包括失败或没有声明），客户端此时才能开始使用。 */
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
      if (typeof shared !== 'object' || shared === null || !Object.hasOwn(shared, 'config')) {
        return;
      }
      const config: unknown = Reflect.get(shared, 'config');
      if (!isConfigDefinition(config)) {
        this.problems = [
          {
            code: 'invalid-manifest',
            params: { field: 'config', message: '配置声明必须由 defineConfig 创建' },
          },
        ];
        return;
      }
      if (config.category !== id) {
        this.problems = [
          {
            code: 'invalid-manifest',
            params: { field: 'config', message: `配置分类 ${config.category} 不等于插件 id ${id}` },
          },
        ];
        return;
      }
      this.unregister = await this.store.register(config);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.problems = [{ code: 'load-failed', params: { field: 'config', message } }];
    } finally {
      this.isLoading = false;
    }
  }

  async stop(): Promise<void> {
    this.hasLoaded = false;
    await this.unregister?.();
    this.unregister = undefined;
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
