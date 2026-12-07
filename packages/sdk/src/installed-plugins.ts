import type { DisplayText } from '@openatelier/protocol';
import type { PluginDiagnostic, PluginRole, PluginState } from './plugin-api.ts';
import type { PluginContributions } from './plugin-manifest.ts';

/** 这页上的一个插件：它是谁、现在怎么样、声明了什么、实际登记了什么。 */
export interface InstalledPlugin {
  readonly id: string;
  /** 清单里的显示名；清单读不出来时是 id。 */
  readonly name: DisplayText;
  /** 完整版本号；清单读不出来时是空串。 */
  readonly version: string;
  /** 页面这份清单声明的两半契约级别；没声明或清单读不出时没有。 */
  readonly contract?: number | undefined;
  readonly role: PluginRole;
  readonly state: PluginState;
  /** 读清单、起插件、核对登记时记下的诊断，按发生的先后。 */
  readonly diagnostics: readonly PluginDiagnostic[];
  /** 清单里声明的贡献（组件的模型类型 id 等）。 */
  readonly declared: PluginContributions;
  /** 实际登记了什么：贡献种类 → 登记的 id，按登记的先后。 */
  readonly registered: Readonly<Record<string, readonly string[]>>;
  /** 它 `inject` 了哪些服务。 */
  readonly inject: readonly string[];
}

/**
 * `ctx.installedPlugins`：这页上的插件和它们的状态（需求 0106）。由页面的加载器提供；跟 host 上的 `ctx.plugins`、
 * 协议里的 `plugins` 服务是两份契约，所以名字不同。
 */
export interface InstalledPlugins {
  /** 每个插件一项，按插件 id 排；没变时返回同一个数组。 */
  list(): readonly InstalledPlugin[];
  /** 状态、诊断、登记变了就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
}
