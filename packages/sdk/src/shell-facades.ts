// 内核页面侧两个门面的接口（需求 0283）：插件表和市场、外观。模型也要用（设置的模型、以后插件的模型都按不带 DOM 的 core 编），
// 所以接口放 sdk，不放 ui
import {
  shellAppearanceRules,
  shellPluginMarketRules,
  type PluginMarketMethod,
  type PluginMarketView,
  type pluginsContract,
  type RpcInput,
  type RpcOutput,
} from '@openatelier/protocol';
import type { ResolvedAppearance } from './appearance.ts';
import type { ThemeDefinition } from './theme.ts';
import { pageContractOf } from './page-contract.ts';
import type { WithHost } from './hosts.ts';

type Methods = typeof pluginsContract.methods;

/**
 * 内核的插件表和市场 `openatelier.shell/plugin-market`（需求 0283）：跟着本机 host 的插件列表和确认卡，往它发装、更新、退回、
 * 停用这些操作。设置的「界面插件」页和安全模式页都经它，只有一份。
 */
export interface PluginMarketApi {
  /** 此刻的样子；没变时是同一个对象。 */
  view(): PluginMarketView;
  /** 变了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
  /**
   * 调本机 host 上 `openatelier.shell/plugins` 的一个方法；契约写了要亲手点的，不在点击、按键里就不发。
   * @throws {@link RemoteError}：还没连上（`UNAVAILABLE`）；要亲手点却不在点击里（`PERMISSION_DENIED`）；host 回的错误
   */
  call<Name extends PluginMarketMethod>(
    method: Name,
    input: WithHost<RpcInput<Methods[Name]>>,
  ): Promise<RpcOutput<Methods[Name]>>;
}

/** 插件表和市场的契约。 */
export const pluginMarketContract = pageContractOf<PluginMarketApi>(shellPluginMarketRules);

/** 内核的外观 `openatelier.shell/appearance`（需求 0283）：登记着的主题、现在的外观（设置的「外观」页和搜索用）。 */
export interface AppearanceApi {
  /** 登记着的主题，按登记先后。 */
  themes(): readonly ThemeDefinition[];
  /** 现在的外观；没变时是同一个对象。 */
  current(): ResolvedAppearance;
  /** 主题表、外观哪个变了都通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 外观的契约。 */
export const appearanceContract = pageContractOf<AppearanceApi>(shellAppearanceRules);
