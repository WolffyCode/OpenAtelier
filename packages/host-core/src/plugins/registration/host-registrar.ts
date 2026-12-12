import { isHostCondition, type PluginId } from '@openatelier/protocol';
import type { PluginDiagnostic } from '@openatelier/sdk';
import type { ExtensionRegistry } from '@openatelier/sdk/extension-registry';
import type { Logger } from 'cordis';
import type { HostConfigService } from '../../config/host-config.ts';
import type { HostServices } from '../../services/host-services.ts';
import type { HostStateService } from '../../state/host-state.ts';
import { moduleUrlOf, type PluginCandidate } from '../plugin-candidates.ts';
import { PluginShared } from '../plugin-shared.ts';

/**
 * 登记要的东西：`shared.js` 里声明的配置分类、状态登记到前两个服务；提供的服务建门面槽、口子和条目进 host 侧的登记表
 * （需求 0252）。
 */
interface HostRegistrarParts {
  readonly config: HostConfigService;
  readonly state: HostStateService;
  readonly services: HostServices;
  readonly extensions: ExtensionRegistry;
  readonly logger: Pick<Logger, 'warn'>;
}

interface Registered {
  readonly shared: PluginShared;
  /** 后台部分的触发条件：`startup`、`extension:<口子>`；没有后台部分的是空的。 */
  readonly conditions: readonly string[];
}

// 后台部分认的条件（设计第 4.2 节）：启动、host 侧的口子被查；`component:` 是页面上的
function hostConditionsOf(candidate: PluginCandidate): string[] {
  if (!candidate.manifest.parts.includes('host')) {
    return [];
  }
  return candidate.manifest.activation.filter((condition) => isHostCondition(condition));
}

/**
 * host 这一侧的注册（需求 0250，方案第 1.1 节的 `HostRegistrar`，设计第 3.5 节）：按产物清单登记一个插件，代码不跑——
 * import `shared.js` 登记配置分类和状态（它只有声明，注册时就跑，设计第 3.4 节），记下后台部分的触发条件给触发器查；
 * 给它提供的 host 侧服务建门面槽，口子和条目登记进 host 侧的登记表（需求 0252）。
 */
export class HostRegistrar {
  private readonly parts: HostRegistrarParts;
  private readonly registered = new Map<PluginId, Registered>();

  constructor(parts: HostRegistrarParts) {
    this.parts = parts;
  }

  /** 登记一个插件（同一个 id 先撤掉旧的）；`shared.js` 出错写警告、记在它的诊断里（{@link sharedProblemsOf}），不抛。 */
  async register(candidate: PluginCandidate): Promise<void> {
    await this.unregister(candidate.id, { isSwapping: true });
    const { manifest } = candidate;
    const plugin = {
      id: candidate.id,
      kind: candidate.kind,
      requires: manifest.requires,
      generation: candidate.generation,
    };
    this.parts.services.register(
      plugin,
      manifest.registrations.services
        .filter((service) => service.side === 'host')
        .map((service) => service.contract),
    );
    this.parts.extensions.register({ ...plugin, registrations: manifest.registrations });
    const hasShared = candidate.manifest.parts.includes('shared');
    const shared = new PluginShared(candidate.id, {
      config: this.parts.config,
      state: this.parts.state,
      load: hasShared ? () => import(moduleUrlOf(candidate, 'shared.js')) : undefined,
      logger: this.parts.logger,
    });
    this.registered.set(candidate.id, { shared, conditions: hostConditionsOf(candidate) });
    await shared.start();
  }

  /**
   * 撤掉一个插件的登记；没登记过的不算错。`isSwapping` 是马上换上同一个插件的另一代：门面槽留着（报 `updating`），
   * 使用方的门面不断（设计第 5.3 节）。
   */
  async unregister(id: PluginId, options?: { readonly isSwapping: boolean }): Promise<void> {
    const registered = this.registered.get(id);
    this.registered.delete(id);
    this.parts.extensions.unregister(id);
    if (options?.isSwapping !== true) {
      this.parts.services.unregister(id);
    }
    await registered?.shared.stop();
  }

  /** 这个插件的 `shared.js` 登记不上的；没登记的是空的。 */
  sharedProblemsOf(id: PluginId): readonly PluginDiagnostic[] {
    return this.registered.get(id)?.shared.diagnostics() ?? [];
  }

  /** 后台部分认这个条件的插件。 */
  idsFor(condition: string): PluginId[] {
    return [...this.registered]
      .filter(([, { conditions }]) => conditions.includes(condition))
      .map(([id]) => id);
  }

  /** 倒着撤掉所有登记。 */
  async unregisterAll(): Promise<void> {
    for (const id of [...this.registered.keys()].toReversed()) {
      await this.unregister(id);
    }
  }
}
