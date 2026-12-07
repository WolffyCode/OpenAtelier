import type { DisplayText, PluginDiagnosticInfo, PluginInfo } from '@openatelier/protocol';
import type { PluginContributions } from './plugin-manifest.ts';

/**
 * 这页上的一个插件：它是谁、现在怎么样、声明了什么、实际登记了什么。页面和本机 host 都有的插件，名字、版本、角色、声明、
 * 登记取页面的（页面真正跑的那份）；只有 host 报的（比如只有后台半的）从 host 的报告里取。后台这一半的事实只在
 * {@link InstalledPlugin.host} 里，不复制一份。
 */
export interface InstalledPlugin {
  readonly id: string;
  /** 清单里的显示名；清单读不出来时是 id。 */
  readonly name: DisplayText;
  /** 完整版本号；清单读不出来时是空串。 */
  readonly version: string;
  /** 页面这份清单声明的两半契约级别；没声明或清单读不出时没有。 */
  readonly contract?: number | undefined;
  /** 清单里的图标名（`@openatelier/ui` 的图标表里的）；页面没有它的清单时没有。 */
  readonly icon?: string | undefined;
  /** 页面清单声明的 `engines.api`：要第几级插件接口；页面没有它的清单时没有。 */
  readonly requiredApi?: number | undefined;
  /** 角色，现在是 `system`、`builtin`、`third-party`（`isPluginRole`）；本机 host 可能报更新的值。 */
  readonly role: string;
  /**
   * 合起来的状态，现在的取值见 `PLUGIN_STATES`（`isPluginState`）：本机 host 报 `disabled`、`safe-mode` 的以 host 为准，
   * 否则取页面和 host 两边里更差的一个（`failed` > `incompatible` > `waiting` > `running`）；host 可能报更新的值。
   */
  readonly state: string;
  /** 页面前端半自己的状态；页面没有它的前端半（比如只有后台半的）时是 `null`。 */
  readonly clientState: string | null;
  /** 本机 host 对它的原样报告；本机 host 没连上、没报插件表、没报这个插件时是 `null`。 */
  readonly host: PluginInfo | null;
  /**
   * 读清单、起插件、核对登记时记下的诊断（页面和 host 两边的合起来），按发生的先后。码是开放的字符串，认不认识
   * 用 `isPluginDiagnosticCode` 判断。
   */
  readonly diagnostics: readonly PluginDiagnosticInfo[];
  /** 清单里声明的贡献（组件的模型类型 id 等）。 */
  readonly declared: PluginContributions;
  /** 实际登记了什么：贡献种类 → 登记的 id，按登记的先后。 */
  readonly registered: Readonly<Record<string, readonly string[]>>;
  /** 它 `inject` 了哪些服务。 */
  readonly inject: readonly string[];
}

/**
 * `ctx.installedPlugins`：这页上的插件和它们的状态（需求 0106），对本机 host 跟着它的插件表走（需求 0111）。由页面的
 * 加载器提供；跟 host 上的 `ctx.plugins`、协议里的 `plugins` 服务是两份契约，所以名字不同。
 */
export interface InstalledPlugins {
  /** 每个插件一项，按插件 id 排；没变时返回同一个数组。 */
  list(): readonly InstalledPlugin[];
  /** 状态、诊断、登记变了，或者本机 host 的插件表变了，就调 `listener`；返回取消订阅的函数。 */
  subscribe(listener: () => void): () => void;
  /**
   * 经本机 host 启用、停用一个插件：host 写 `config/plugins.json` 就返回，起停的结果跟着本机 host 的插件表推回来，页面
   * 的前端半随之起停，这里不改页面的状态。
   * @throws 没有本机 host 时是 `UNAVAILABLE`；host 不在线（`UNAVAILABLE`）、没有这个插件（`NOT_FOUND`）、系统插件不能停用（`CONFLICT`）时，
   * 是 host 回的 `RemoteError`
   */
  setEnabled(pluginId: string, isEnabled: boolean): Promise<void>;
  /**
   * 重新加载一个插件：让 host 重起它的后台半（清零连续失败次数），页面也重起它的前端半。
   * @throws 两边都没有这个插件时；host 回的错同 {@link InstalledPlugins.setEnabled}，停用着的插件回 `CONFLICT`
   */
  reload(pluginId: string): Promise<void>;
}
