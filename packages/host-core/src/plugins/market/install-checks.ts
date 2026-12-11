import {
  isContractVersionEnough,
  KERNEL_CONTRACTS,
  PLUGIN_KINDS,
  pluginIdOfService,
  RESERVED_PLUGIN_IDS,
  type PluginDiagnosticInfo,
  type PluginId,
  type PluginKind,
  type ProductManifest,
  type ServiceRequirement,
} from '@openatelier/protocol';
import {
  checkExtensionEntry,
  dependencyViolations,
  occupantOf,
  type AllowRules,
  type RulePlugin,
  type RulePoint,
} from '@openatelier/sdk';

/** 换上以后一台主机上的一个插件：核依赖、口子要的那部分都从它的产物清单来。 */
export interface WorldPlugin extends RulePlugin {
  readonly manifest: ProductManifest;
}

/** 一个插件装不上的一条原因（确认卡的 `problems`）。 */
export interface InstallProblem {
  readonly id: PluginId;
  readonly problem: PluginDiagnosticInfo;
}

interface Provider {
  readonly version: string;
  /** 内核的服务没有种类。 */
  readonly kind: PluginKind | undefined;
  readonly rules: AllowRules;
}

/** 按种类排（系统 → 官方 → 个人，就是 `PLUGIN_KINDS` 的顺序）：注册表的顺序、一起装时先换系统插件都按它。 */
export function sortedByKind<Item extends { readonly kind: PluginKind }>(
  items: readonly Item[],
): Item[] {
  return items.toSorted(
    (first, second) => PLUGIN_KINDS.indexOf(first.kind) - PLUGIN_KINDS.indexOf(second.kind),
  );
}

/** 产物清单加上按签名算出的种类，拼成核对用的样子。 */
export function worldPluginOf(manifest: ProductManifest, kind: PluginKind): WorldPlugin {
  return { id: manifest.id, kind, requires: manifest.requires, manifest };
}

function isKernelName(name: string): boolean {
  return RESERVED_PLUGIN_IDS.includes(pluginIdOfService(name) ?? '');
}

function isOwnName(plugin: RulePlugin, name: string): boolean {
  return pluginIdOfService(name) === plugin.id;
}

function providerOf(world: readonly WorldPlugin[], service: string): Provider | undefined {
  const kernel = KERNEL_CONTRACTS.get(service);
  if (kernel !== undefined) {
    return { version: kernel.version, kind: undefined, rules: kernel };
  }
  for (const plugin of world) {
    const found = plugin.manifest.registrations.services.find(({ name }) => name === service);
    if (found !== undefined) {
      return { version: found.version, kind: plugin.kind, rules: found.contract };
    }
  }
  return undefined;
}

function pointOf(world: readonly WorldPlugin[], name: string): RulePoint | undefined {
  for (const plugin of world) {
    const spec = plugin.manifest.registrations.extensionPoints.find(
      (candidate) => candidate.name === name,
    );
    if (spec !== undefined) {
      return { spec, owner: plugin };
    }
  }
  return undefined;
}

// 一个服务要求过不过：硬依赖的要有人提供、版本够；有人提供的（硬的、可选的）要肯给这种插件用。装的时候只核服务级的
// `allow`，方法级的每次调用时由门面核（需求 0252）：装的时候不知道它会调哪些方法
function serviceProblem(
  plugin: WorldPlugin,
  world: readonly WorldPlugin[],
  [service, requirement]: readonly [string, ServiceRequirement],
): PluginDiagnosticInfo | undefined {
  const isOptional = typeof requirement !== 'string';
  const wanted = isOptional ? requirement.version : requirement;
  const provider = providerOf(world, service);
  if (provider === undefined) {
    return isOptional ? undefined : { code: 'service-missing', params: { service, wanted } };
  }
  const allow = provider.rules.allow;
  if (allow !== undefined && !allow.includes(plugin.kind)) {
    return { code: 'service-not-allowed', params: { service, kind: plugin.kind } };
  }
  if (!isOptional && !isContractVersionEnough(provider.version, wanted)) {
    return { code: 'service-too-old', params: { service, wanted, provided: provider.version } };
  }
  return undefined;
}

// 要插的口子要有人开、版本够；内核的口子内核一直在，不用核
function pointProblem(
  world: readonly WorldPlugin[],
  [name, wanted]: readonly [string, string],
): PluginDiagnosticInfo | undefined {
  if (isKernelName(name)) {
    return undefined;
  }
  const point = pointOf(world, name);
  if (point === undefined) {
    return { code: 'extension-point-missing', params: { point: name, wanted } };
  }
  if (!isContractVersionEnough(point.spec.version, wanted)) {
    return {
      code: 'extension-point-too-old',
      params: { point: name, wanted, provided: point.spec.version },
    };
  }
  return undefined;
}

/**
 * 一个插件要的东西在换上以后的样子里够不够：服务（有人提供、肯给它用、版本够）、要插的口子（有人开、版本够）。自己名下的
 * 不算。装、更新时核这一批，退回、卸载时据此算会用不了的（`breaks`）。
 */
export function requirementProblems(
  plugin: WorldPlugin,
  world: readonly WorldPlugin[],
): PluginDiagnosticInfo[] {
  const services = Object.entries(plugin.requires?.services ?? {})
    .filter(([service]) => !isOwnName(plugin, service))
    .map((requirement) => serviceProblem(plugin, world, requirement));
  const points = Object.entries(plugin.requires?.extensionPoints ?? {})
    .filter(([name]) => !isOwnName(plugin, name))
    .map((requirement) => pointProblem(world, requirement));
  return [...services, ...points].filter((problem) => problem !== undefined);
}

// 同一位置上别的插件插的条目，按注册表的顺序
function othersAt(
  world: readonly WorldPlugin[],
  contributor: WorldPlugin,
  position: { readonly point: string; readonly entry: string },
): { readonly owner: WorldPlugin }[] {
  const others = world.filter(({ id, manifest }) => {
    const entries = manifest.registrations.extensions[position.point] ?? [];
    return id !== contributor.id && entries.some(({ id: entry }) => entry === position.entry);
  });
  return sortedByKind(others).map((owner) => ({ owner }));
}

// 往口子里插的每一条按 plugin-rules 严格核（出入第 5 条）；口子的提供方不在的核不了，要不要它由 requires 那一项管
function entryProblems(plugin: WorldPlugin, world: readonly WorldPlugin[]): PluginDiagnosticInfo[] {
  const problems: PluginDiagnosticInfo[] = [];
  for (const [pointName, entries] of Object.entries(plugin.manifest.registrations.extensions)) {
    const point = pointOf(world, pointName);
    if (point === undefined) {
      continue;
    }
    for (const entry of entries) {
      const occupant = occupantOf(othersAt(world, plugin, { point: pointName, entry: entry.id }));
      const rejection = checkExtensionEntry({
        point,
        contributor: plugin,
        entry,
        occupant,
        strictness: 'install',
      });
      if (rejection !== undefined) {
        const params = { point: pointName, entry: entry.id, ...rejection };
        problems.push({ code: 'extension-rejected', params });
      }
    }
  }
  return problems;
}

function dependencyProblems(
  plugin: WorldPlugin,
  world: readonly WorldPlugin[],
): PluginDiagnosticInfo[] {
  return dependencyViolations(plugin, (service) => providerOf(world, service)?.kind).map(
    ({ service, providerKind }) => ({
      code: 'dependency-upward',
      params: { service, providerKind },
    }),
  );
}

/**
 * 装、更新、退回时整包核这一批（需求 0254 A7，设计第 10.4 节第 ⑤ 关）：按换上以后的样子（`world` 里已经换成这一批的新版本），
 * 核每个插件往口子里插的条目（严格）、硬依赖的方向、要的服务和口子。有一条不过整个插件装不上（注册阶段只是那一条不登记）。
 */
export function installProblems(
  batch: readonly PluginId[],
  world: readonly WorldPlugin[],
): InstallProblem[] {
  return world
    .filter(({ id }) => batch.includes(id))
    .flatMap((plugin) =>
      [
        ...entryProblems(plugin, world),
        ...dependencyProblems(plugin, world),
        ...requirementProblems(plugin, world),
      ].map((problem) => ({ id: plugin.id, problem })),
    );
}

/**
 * 换上以后会用不了的插件（确认卡的 `breaks`）：不在这一批里、要的服务或口子在换上以后的样子里不够了。退回、卸载、更新提供方时用。
 */
export function brokenPlugins(
  batch: readonly PluginId[],
  world: readonly WorldPlugin[],
): WorldPlugin[] {
  return world.filter(
    (plugin) => !batch.includes(plugin.id) && requirementProblems(plugin, world).length > 0,
  );
}
