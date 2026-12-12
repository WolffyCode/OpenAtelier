/**
 * 装和注册都用的核对规则（需求 0252，设计第 2.2、5.5、6.1、6.2 节）：一条往口子里插的条目能不能登记，一个插件的硬依赖方向
 * 对不对。纯函数，两侧共用：注册时每次都核（种类按签名算，换版本、导入以后会变），K9 装的时候整包核。
 */
import type { serviceRequirementSchema } from '@openatelier/protocol';
import {
  isContractVersionEnough,
  PLUGIN_KINDS,
  pluginIdOfService,
  RESERVED_PLUGIN_IDS,
  type ExtensionPointSpec,
  type PluginId,
  type PluginKind,
  type ServiceContractRules,
  type ServiceStatus,
} from '@openatelier/protocol';
import { z } from 'zod';

/** 一个插件在核对里要的样子：是谁、哪一种、要什么。 */
export interface RulePlugin {
  readonly id: PluginId;
  readonly kind: PluginKind;
  readonly requires?:
    | {
        readonly services?:
          Readonly<Record<string, z.input<typeof serviceRequirementSchema>>> | undefined;
        readonly extensionPoints?: Readonly<Record<string, string>> | undefined;
      }
    | undefined;
}

/** 一个口子：说明书（带条目静态字段的 JSON Schema）和开它的插件。 */
export interface RulePoint {
  readonly spec: ExtensionPointSpec & { readonly entry: Readonly<Record<string, unknown>> };
  readonly owner: RulePlugin;
}

/** 这个口子里同一位置（条目 `id`）已经登记着的一条，归谁。 */
export interface RuleOccupant {
  readonly owner: RulePlugin;
}

/**
 * 条目被拒的原因：
 * - `not-required`：贡献方的 `requires.extensionPoints` 没写这个口子
 * - `version-too-low`：口子的版本不够贡献方要的（`wanted`、`provided`）
 * - `not-allowed`：贡献方的种类不在口子的 `allow` 里
 * - `taken`：`declared` 的口子里这一位置被系统、官方插件占着，没写 `takes: <它>`；`never` 的口子里已经有人（`by`）
 * - `bad-takes`：`takes` 写的不是占着这一位置的那个插件（`by` 是真占着的）；装的时候这一位置没人占也拒（没有 `by`）
 * - `bad-entry`：静态字段对不上口子的 `entry`（`message`）
 */
export type EntryRejection =
  | { readonly reason: 'not-required' }
  | { readonly reason: 'version-too-low'; readonly wanted: string; readonly provided: string }
  | { readonly reason: 'not-allowed'; readonly kind: PluginKind }
  | { readonly reason: 'taken'; readonly by: PluginId }
  | { readonly reason: 'bad-takes'; readonly by?: PluginId }
  | { readonly reason: 'bad-entry'; readonly message: string };

/**
 * 核得多严：`register` 注册时，`takes` 写的插件不在、这一位置没人占，当普通条目登记——注册受登记先后、停用影响，被顶替的
 * 插件后登记、被停用时严格判会报出假的拒法（需求 0252）；`install` 装的时候按换上以后的样子核，这种也拒（需求 0254）。
 */
export type RuleStrictness = 'register' | 'install';

/**
 * 两种插件谁排前面：系统 → 官方 → 个人（`PLUGIN_KINDS` 的顺序）。登记表的顺序、一起装时先换系统插件都按它，只此一份。
 */
export function comparePluginKinds(first: PluginKind, second: PluginKind): number {
  return PLUGIN_KINDS.indexOf(first) - PLUGIN_KINDS.indexOf(second);
}

// 「内置的」：系统插件、官方插件占着的位置，别人要占得写明顶替谁（设计第 5.5 节）
const BUILT_IN_KINDS: readonly PluginKind[] = ['system', 'official'];

function entrySchemaOf(point: RulePoint): z.ZodType {
  return z.fromJSONSchema(point.spec.entry);
}

/** `takes` 是条目自己的字段，口子的 `entry` 里没有它：拿掉再按 `entry` 核。 */
function staticFieldsOf(entry: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const { takes: _takes, ...fields } = entry;
  return fields;
}

function requirementRejection(
  point: RulePoint,
  contributor: RulePlugin,
): EntryRejection | undefined {
  const isOwnPoint = point.owner.id === contributor.id;
  if (isOwnPoint) {
    return undefined;
  }
  const wanted = contributor.requires?.extensionPoints?.[point.spec.name];
  if (wanted === undefined) {
    return { reason: 'not-required' };
  }
  if (!isContractVersionEnough(point.spec.version, wanted)) {
    return { reason: 'version-too-low', wanted, provided: point.spec.version };
  }
  return undefined;
}

// 这一位置没人占：只有装的时候才拒写了 takes 的（见 RuleStrictness）
function vacantRejection(takes: unknown, strictness: RuleStrictness): EntryRejection | undefined {
  const isTakingNobody = takes !== undefined && strictness === 'install';
  return isTakingNobody ? { reason: 'bad-takes' } : undefined;
}

function takeoverRejection(
  point: RulePoint,
  takes: unknown,
  occupant: RuleOccupant,
): EntryRejection | undefined {
  const hasTakes = takes !== undefined;
  if (hasTakes && takes !== occupant.owner.id) {
    return { reason: 'bad-takes', by: occupant.owner.id };
  }
  const takeover = point.spec.takeover ?? 'open';
  if (takeover === 'never') {
    return { reason: 'taken', by: occupant.owner.id };
  }
  const isBuiltIn = BUILT_IN_KINDS.includes(occupant.owner.kind);
  if (takeover === 'declared' && isBuiltIn && !hasTakes) {
    return { reason: 'taken', by: occupant.owner.id };
  }
  return undefined;
}

/**
 * 同一位置上别人登记着的几条里，算谁占着这个位置：有系统、官方插件的，是其中生效的那条（排在最后的内置条目：官方插件写了
 * `takes` 顶替了系统插件的，就是官方的那条），`takes` 要写的就是它；没有内置的，是最后登记上的那条。`others` 按登记表的
 * 顺序给（系统 → 官方 → 个人）。个人插件先顶替了内置的那条，别的个人插件照样得写 `takes`，跟登记的先后无关。
 */
export function occupantOf<Occupant extends RuleOccupant>(
  others: readonly Occupant[],
): Occupant | undefined {
  return others.findLast((other) => BUILT_IN_KINDS.includes(other.owner.kind)) ?? others.at(-1);
}

/**
 * 一条往口子里插的条目能不能登记（设计第 6.1 节「壳子核这几件」）：贡献方的清单写了这个口子、要的版本够（自己开的口子不用写）；
 * 种类在口子的 `allow` 里（不写是谁都收）；同一位置已有人占着时照 `takeover`；静态字段对得上口子的 `entry`。
 * `occupant` 是这一位置现在登记着的那一条（不含贡献方自己）；`strictness` 见 {@link RuleStrictness}。能登记回 undefined。
 */
export function checkExtensionEntry(parts: {
  readonly point: RulePoint;
  readonly contributor: RulePlugin;
  readonly entry: Readonly<Record<string, unknown>>;
  readonly occupant: RuleOccupant | undefined;
  readonly strictness: RuleStrictness;
}): EntryRejection | undefined {
  const { point, contributor, entry, occupant, strictness } = parts;
  const notRequired = requirementRejection(point, contributor);
  if (notRequired !== undefined) {
    return notRequired;
  }
  const allow = point.spec.allow;
  if (allow !== undefined && !allow.includes(contributor.kind)) {
    return { reason: 'not-allowed', kind: contributor.kind };
  }
  const taken =
    occupant === undefined
      ? vacantRejection(entry['takes'], strictness)
      : takeoverRejection(point, entry['takes'], occupant);
  if (taken !== undefined) {
    return taken;
  }
  const parsed = entrySchemaOf(point).safeParse(staticFieldsOf(entry));
  if (!parsed.success) {
    return { reason: 'bad-entry', message: z.prettifyError(parsed.error) };
  }
  return undefined;
}

/** 一条往上指的硬依赖：哪个服务，它的提供方是哪一种。 */
export interface DependencyViolation {
  readonly service: string;
  readonly providerKind: PluginKind;
}

function isRequired(requirement: z.input<typeof serviceRequirementSchema>): boolean {
  return typeof requirement === 'string';
}

/**
 * 硬依赖只许往下一层（设计第 2.2 节）：自定义插件（官方、个人）→ 系统插件、内核；系统插件 → 内核。同一层、往上的只能写成可选。
 * `kindOfProvider` 按服务名回提供方是哪一种，不知道的（没装）回 undefined、不算违反；内核的服务名不用问。回所有违反的。
 */
export function dependencyViolations(
  plugin: RulePlugin,
  kindOfProvider: (service: string) => PluginKind | undefined,
): DependencyViolation[] {
  const services = plugin.requires?.services ?? {};
  const violations: DependencyViolation[] = [];
  for (const [service, requirement] of Object.entries(services)) {
    const isKernelService = RESERVED_PLUGIN_IDS.includes(pluginIdOfService(service) ?? '');
    if (isKernelService || !isRequired(requirement)) {
      continue;
    }
    const providerKind = kindOfProvider(service);
    if (providerKind === undefined) {
      continue;
    }
    const isDownward = plugin.kind !== 'system' && providerKind === 'system';
    if (!isDownward) {
      violations.push({ service, providerKind });
    }
  }
  return violations;
}

/** 一个服务契约里核调用方要的那部分：服务和方法上的 `allow`，从 protocol 的 `ServiceContractRules` 取。 */
export type AllowRules = Pick<ServiceContractRules, 'allow'> & {
  readonly methods: Readonly<
    Record<string, Pick<ServiceContractRules['methods'][string], 'allow'>>
  >;
};

const MISSING: ServiceStatus = {
  state: 'missing',
  reason: { 'zh-CN': '没有插件提供这个服务', en: 'No plugin provides this service' },
};

function isOwnName(plugin: RulePlugin, name: string): boolean {
  return pluginIdOfService(name) === plugin.id;
}

/** 插件能不能用这个服务（设计第 5.6 节）：写在 `requires.services` 里（硬的、可选的都算），或者是自己名下的。 */
export function isServiceDeclared(plugin: RulePlugin, name: string): boolean {
  return isOwnName(plugin, name) || Object.hasOwn(plugin.requires?.services ?? {}, name);
}

/** 插件能不能读、插这个口子：写在 `requires.extensionPoints` 里，或者是自己开的。 */
export function isExtensionPointDeclared(plugin: RulePlugin, name: string): boolean {
  return isOwnName(plugin, name) || Object.hasOwn(plugin.requires?.extensionPoints ?? {}, name);
}

/** 插件在 `requires.services` 里要这个服务的哪个版本；自己名下的、没写的回 undefined。 */
export function wantedServiceVersion(plugin: RulePlugin, name: string): string | undefined {
  const requirement = plugin.requires?.services?.[name];
  if (requirement === undefined) {
    return undefined;
  }
  return typeof requirement === 'string' ? requirement : requirement.version;
}

/**
 * 这种插件能不能调这个方法、订这个话题（设计第 5.2 节「只给谁用」）：方法看自己的 `allow`、没写看服务的，话题看服务的；
 * 都没写是谁都能用。防的是诚实的插件没声明就用，不是安全边界。
 */
export function isCallerAllowed(
  rules: AllowRules,
  member: { readonly kind: 'method' | 'topic'; readonly name: string },
  callerKind: PluginKind,
): boolean {
  const methodAllow = member.kind === 'method' ? rules.methods[member.name]?.allow : undefined;
  const allow = methodAllow ?? rules.allow;
  return allow === undefined || allow.includes(callerKind);
}

/**
 * 门面上的状态（设计第 5.3 节）：提供方报的状态，加上使用方要的版本。没报（没人提供）是 `missing`；在线但版本不够
 * 是 `incompatible`；别的照报的。
 */
export function facadeStatusOf(
  reported: ServiceStatus | undefined,
  wanted: string | undefined,
): ServiceStatus {
  if (reported === undefined) {
    return MISSING;
  }
  const provided = reported.state === 'online' ? reported.version : undefined;
  const isTooOld =
    wanted !== undefined && provided !== undefined && !isContractVersionEnough(provided, wanted);
  if (isTooOld) {
    return { state: 'incompatible', wanted, provided };
  }
  return reported;
}
