/**
 * 生成引擎的 config.json。引擎按严格的 schema 校验它，多一个、少一个字段都拒绝启动，所以引擎配置的结构
 * 只在这里写。每一项为什么这样定，见 plugins/engine/README.md 的「隔离」一节。
 */

import type { EngineProviderOverride } from './custom-providers.ts';

/**
 * 引擎配置里提供方的一项。内置的只开关，不写环境变量（CLI 照常读自己的配置，决定 0003）；自己配的模型提供方
 * 扩展某个 CLI、带环境变量（需求 0066）。键名是引擎定的。
 */
type ProviderSetting =
  { readonly enabled: true } | { readonly enabled: false } | EngineProviderOverride;

/** 写进 config.json 的整份配置。 */
export interface EngineConfigDocument {
  readonly version: 1;
  readonly daemon: {
    readonly listen: string;
    readonly relay: { readonly enabled: false };
    readonly cors: { readonly allowedOrigins: readonly string[] };
    readonly tools: { readonly enabled: false };
    readonly enableTerminalAgentHooks: false;
    readonly auth: { readonly password: string };
  };
  readonly features: { readonly webUi: { readonly enabled: false } };
  readonly pluginsEnabled: false;
  readonly agents: {
    readonly skills: { readonly selection: { readonly mode: 'custom'; readonly skills: [] } };
    readonly providers: Readonly<Record<string, ProviderSetting>>;
  };
}

/** 第一版只接这两家 CLI。 */
export const ENABLED_PROVIDERS: readonly string[] = ['claude', 'codex'];

/**
 * 引擎自带、要关掉的提供方：内置的四家，加上内置插件登记的六家。
 * 出处：引擎源码 packages/server/src/server/persisted-config.ts 的 BUILTIN_PROVIDER_IDS，
 * 和 packages/server/src/server/plugins/builtin/index.ts 列的 *-provider 插件各自的 id。
 */
export const DISABLED_PROVIDERS: readonly string[] = [
  'copilot',
  'opencode',
  'pi',
  'omp',
  'antigravity',
  'fx',
  'goose',
  'hermes',
  'hoplite',
  'muse',
];

/** 生成配置要的：监听地址（socket 路径或 `host:port`）、连接密码的 bcrypt 哈希、自己配的模型提供方。 */
export interface EngineConfigInput {
  readonly listen: string;
  readonly passwordHash: string;
  readonly customProviders?: Readonly<Record<string, EngineProviderOverride>>;
}

function providerSettings(
  custom: Readonly<Record<string, EngineProviderOverride>>,
): Record<string, ProviderSetting> {
  const enabled = ENABLED_PROVIDERS.map((id): [string, ProviderSetting] => [id, { enabled: true }]);
  const disabled = DISABLED_PROVIDERS.map((id): [string, ProviderSetting] => [
    id,
    { enabled: false },
  ]);
  return Object.fromEntries([...enabled, ...disabled, ...Object.entries(custom)]);
}

/** 按隔离要求生成整份配置；密码只放哈希。 */
export function buildEngineConfig(input: EngineConfigInput): EngineConfigDocument {
  return {
    version: 1,
    daemon: {
      listen: input.listen,
      relay: { enabled: false },
      cors: { allowedOrigins: [] },
      tools: { enabled: false },
      enableTerminalAgentHooks: false,
      auth: { password: input.passwordHash },
    },
    features: { webUi: { enabled: false } },
    pluginsEnabled: false,
    agents: {
      skills: { selection: { mode: 'custom', skills: [] } },
      providers: providerSettings(input.customProviders ?? {}),
    },
  };
}
