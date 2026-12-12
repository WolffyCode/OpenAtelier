/**
 * 总清单里的插件条目（需求 0241，方案第 2.3 节，设计第 9.1、10.7 节）：index 这一步从包的产物清单生成，不手写。
 * `minApp` 要读全部软件 release 才算得出，由重算总清单那一步另算（`release/plugin-entries.ts`，需求 0249），这里出的是
 * 除它以外的部分。
 */
import {
  ANY_PLATFORM,
  isContractVersionEnough,
  pluginEntrySchema,
  pluginIdOfService,
  RESERVED_PLUGIN_IDS,
  type PluginEntry,
  type ProductManifest,
} from '@openatelier/protocol';
import { z } from '@openatelier/sdk';
import { pluginTagOf } from '../release/release-tags.ts';

/** 去掉 `minApp` 的条目。 */
export type PluginEntryDraft = Omit<PluginEntry, 'minApp'>;

/** 附件的信息：文件名、大小、sha256。 */
export interface AttachmentInfo {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}

type RequiredPlugins = PluginEntry['requires']['plugins'];

/** 推 `requires.plugins` 时，一个提供方要看的：同一通道里给的那一版、它提供什么。 */
export type OfferedPlugin = Pick<PluginEntry, 'version' | 'provides'>;

const channelEntriesSchema = z.record(z.string(), z.unknown());
const indexPluginsSchema = z.object({ plugins: z.record(z.string(), channelEntriesSchema) });

/**
 * 一份总清单里这个通道给的插件，按 id（`plugin:entry` 命令行给的是现成的总清单）。逐条解析，读不懂的只丢这一条。
 * @throws 总清单里没有 plugins 时
 */
export function offeredPluginsOf(index: unknown, channel: string): Map<string, PluginEntry> {
  const plugins = indexPluginsSchema.safeParse(index);
  if (!plugins.success) {
    throw new Error('总清单里没有 plugins');
  }
  const offered = new Map<string, PluginEntry>();
  for (const [id, channels] of Object.entries(plugins.data.plugins)) {
    const parsed = pluginEntrySchema.safeParse(channels[channel]);
    if (parsed.success) {
      offered.set(id, parsed.data);
    }
  }
  return offered;
}

interface Requirement {
  readonly name: string;
  readonly version: string;
  readonly isOptional: boolean;
  /** 名字前面的插件 id。 */
  readonly providerId: string;
  readonly provides: (entry: OfferedPlugin, name: string, version: string) => boolean;
}

function providesService(entry: OfferedPlugin, name: string, version: string): boolean {
  return entry.provides.services.some(
    (service) => service.name === name && isContractVersionEnough(service.version, version),
  );
}

function providesExtensionPoint(entry: OfferedPlugin, name: string, version: string): boolean {
  return entry.provides.extensionPoints.some(
    (point) => point.name === name && isContractVersionEnough(point.version, version),
  );
}

// 要别的插件的服务、口子；`openatelier.shell/…` 是内核，自己的不算
function requirementsOf(manifest: ProductManifest): Requirement[] {
  const services = Object.entries(manifest.requires?.services ?? {}).map(([name, wanted]) => ({
    name,
    version: typeof wanted === 'string' ? wanted : wanted.version,
    isOptional: typeof wanted !== 'string',
    providerId: pluginIdOfService(name) ?? '',
    provides: providesService,
  }));
  // 口子的主人没装，插进去的东西不生效，插件本身照样能用：一律可选
  const extensionPoints = Object.entries(manifest.requires?.extensionPoints ?? {}).map(
    ([name, version]) => ({
      name,
      version,
      isOptional: true,
      providerId: pluginIdOfService(name) ?? '',
      provides: providesExtensionPoint,
    }),
  );
  return [...services, ...extensionPoints].filter(
    (requirement) =>
      !RESERVED_PLUGIN_IDS.includes(requirement.providerId) &&
      requirement.providerId !== manifest.id,
  );
}

// 给的提供方那一版，它提供了要的版本才算；没有是 undefined
function providerOf(
  offered: ReadonlyMap<string, OfferedPlugin>,
  requirement: Requirement,
): OfferedPlugin | undefined {
  const entry = offered.get(requirement.providerId);
  const isProvided =
    entry !== undefined && requirement.provides(entry, requirement.name, requirement.version);
  return isProvided ? entry : undefined;
}

/** 推 `requires.plugins` 的两个入参：产物清单，同一通道里给的各插件。 */
interface RequirementInput {
  readonly manifest: ProductManifest;
  /** 按 id：重算总清单时是这一次算出来的，命令行是现成总清单里的（{@link offeredPluginsOf}）。 */
  readonly offered: ReadonlyMap<string, OfferedPlugin>;
}

/**
 * 硬依赖里同一通道没人提供的，每条一句话；都有提供方是空的。命令行遇到就失败，重算总清单遇到就这次不放这个插件。
 */
export function unmetRequirementsOf(input: RequirementInput): string[] {
  return requirementsOf(input.manifest)
    .filter((requirement) => !requirement.isOptional)
    .filter((requirement) => providerOf(input.offered, requirement) === undefined)
    .map(
      (requirement) =>
        `要的 ${requirement.name} ${requirement.version}：同一通道里 ${requirement.providerId} 没有提供它`,
    );
}

/**
 * 推 `requires.plugins`（方案第 2.3 节）：要的服务、口子名字前面就是提供它的插件。版本取同一通道里提供方给的那一版
 * （更早的 release 只留 10 个、查不全，推出来只会偏新，是保守的一边）。硬依赖的提供方没给、或者那一版不提供要的版本，
 * 失败；可选的跳过。同一个提供方，有一条是硬的就是必需。
 * @throws 硬依赖找不到提供方时
 */
export function requiredPluginsOf(input: RequirementInput): RequiredPlugins {
  const unmet = unmetRequirementsOf(input);
  if (unmet.length > 0) {
    throw new Error(unmet.join('\n'));
  }
  const plugins: RequiredPlugins = {};
  for (const requirement of requirementsOf(input.manifest)) {
    const provider = providerOf(input.offered, requirement);
    if (provider === undefined) {
      continue;
    }
    const { providerId } = requirement;
    const isOptional = (plugins[providerId]?.optional ?? true) && requirement.isOptional;
    plugins[providerId] = { minVersion: provider.version, optional: isOptional };
  }
  return plugins;
}

/** 这个插件提供什么：服务和口子，只取名字、版本（口子再带哪一半、什么角色）。 */
export function providesOf(manifest: ProductManifest): PluginEntry['provides'] {
  return {
    services: manifest.registrations.services.map(({ name, version }) => ({ name, version })),
    extensionPoints: manifest.registrations.extensionPoints.map(
      ({ name, version, side, role }) => ({ name, version, side, role }),
    ),
  };
}

/**
 * 从产物清单生成条目（除 `minApp`）：`kind` 写了 `system` 是系统插件，否则是官方插件（总清单里只有我们发的）；界面系统插件带上
 * 它担的角色 `role`；纯 JS 的插件只有一个文件，放在 `any` 下。
 * @throws 硬依赖找不到提供方时
 */
export function pluginEntryDraftOf(input: {
  readonly manifest: ProductManifest;
  readonly attachment: AttachmentInfo;
  readonly publishedAt: string;
  readonly offered: ReadonlyMap<string, OfferedPlugin>;
}): PluginEntryDraft {
  const { manifest } = input;
  const optionalText = {
    ...(manifest.description === undefined ? {} : { description: manifest.description }),
    ...(manifest.icon === undefined ? {} : { icon: manifest.icon }),
    ...(manifest.interrupts === undefined ? {} : { interrupts: manifest.interrupts }),
    // 只有系统插件担角色（需求 0279）：清单的规矩已经这样核，这里再挡一层，总清单里的角色不靠别处保证（一审 S1）
    ...(manifest.kind === 'system' && manifest.uiRole !== undefined
      ? { role: manifest.uiRole }
      : {}),
  };
  return {
    version: manifest.version,
    commit: manifest.build.commit,
    tag: pluginTagOf(manifest.id, manifest.version),
    publishedAt: input.publishedAt,
    files: { [ANY_PLATFORM]: { ...input.attachment, fingerprint: manifest.fingerprint } },
    kind: manifest.kind === 'system' ? 'system' : 'official',
    name: manifest.name,
    ...optionalText,
    categories: [...manifest.categories],
    pluginApi: manifest.pluginApi,
    requires: {
      services: manifest.requires?.services ?? {},
      plugins: requiredPluginsOf({ manifest, offered: input.offered }),
    },
    provides: providesOf(manifest),
    hasNative: manifest.hasNative,
    hasPage: manifest.parts.includes('page'),
    hasHost: manifest.parts.includes('host'),
    capabilities: manifest.capabilities ?? [],
    changes: manifest.changes,
  };
}
