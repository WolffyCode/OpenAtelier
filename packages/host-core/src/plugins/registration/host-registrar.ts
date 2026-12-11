import type { PluginId } from '@openatelier/protocol';
import type { HostConfigService } from '../../config/host-config.ts';
import type { HostStateService } from '../../state/host-state.ts';
import { moduleUrlOf, type PluginCandidate } from '../plugin-candidates.ts';
import { PluginShared } from '../plugin-shared.ts';

/** 登记要的东西：`shared.js` 里声明的配置分类、状态登记到这两个服务。 */
export interface HostRegistrarParts {
  readonly config: HostConfigService;
  readonly state: HostStateService;
}

interface Registered {
  readonly shared: PluginShared;
  /** 后台部分的触发条件：`startup`、`extension:<口子>`；没有后台部分的是空的。 */
  readonly conditions: readonly string[];
}

const STARTUP = 'startup';
const EXTENSION_PREFIX = 'extension:';

// 后台部分认的条件（设计第 4.2 节）：启动、host 侧的口子被查；`component:` 是页面上的
function hostConditionsOf(candidate: PluginCandidate): string[] {
  if (!candidate.manifest.parts.includes('host')) {
    return [];
  }
  return candidate.manifest.activation.filter(
    (condition) => condition === STARTUP || condition.startsWith(EXTENSION_PREFIX),
  );
}

/**
 * host 这一侧的注册（需求 0250，方案第 1.1 节的 `HostRegistrar`，设计第 3.5 节）：按产物清单登记一个插件，代码不跑——
 * import `shared.js` 登记配置分类和状态（它只有声明，注册时就跑，设计第 3.4 节），记下后台部分的触发条件给触发器查。
 * 服务门面、口子、条目由 K6 加在这里。
 */
export class HostRegistrar {
  private readonly parts: HostRegistrarParts;
  private readonly registered = new Map<PluginId, Registered>();

  constructor(parts: HostRegistrarParts) {
    this.parts = parts;
  }

  /** 登记一个插件（同一个 id 先撤掉旧的）；`shared.js` 出错只记在它的诊断里，不抛。 */
  async register(candidate: PluginCandidate): Promise<void> {
    await this.unregister(candidate.id);
    const hasShared = candidate.manifest.parts.includes('shared');
    const shared = new PluginShared(candidate.id, {
      config: this.parts.config,
      state: this.parts.state,
      load: hasShared ? () => import(moduleUrlOf(candidate, 'shared.js')) : undefined,
    });
    this.registered.set(candidate.id, { shared, conditions: hostConditionsOf(candidate) });
    await shared.start();
  }

  /** 撤掉一个插件的登记；没登记过的不算错。 */
  async unregister(id: PluginId): Promise<void> {
    const registered = this.registered.get(id);
    this.registered.delete(id);
    await registered?.shared.stop();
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
