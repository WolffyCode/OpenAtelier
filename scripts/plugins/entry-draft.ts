/**
 * 总清单里的插件条目（需求 0241，方案第 2.3 节，设计第 9.1、10.7 节）：index 这一步从包的产物清单生成，不手写。
 * `minApp` 要读全部软件 release 才算得出，由 index 这一步另算（K16），这里出的是除它以外的部分。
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

/** 去掉 `minApp` 的条目。 */
export type PluginEntryDraft = Omit<PluginEntry, 'minApp'>;

/** 附件的信息：文件名、大小、sha256。 */
export interface AttachmentInfo {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}

type RequiredPlugins = PluginEntry['requires']['plugins'];

const TAG_PREFIX = 'plugin-';
const TAG_VERSION_SEPARATOR = '-v';

/** 插件 release 的 tag：`plugin-<id>-v<完整版本号>`（设计第 9.2 节第 1 条）。 */
export function pluginTagOf(id: string, version: string): string {
  return `${TAG_PREFIX}${id}${TAG_VERSION_SEPARATOR}${version}`;
}

const channelEntriesSchema = z.record(z.string(), z.unknown());
const indexPluginsSchema = z.object({ plugins: z.record(z.string(), channelEntriesSchema) });

/** 总清单里某个插件在这个通道上的条目；没有、或者读不懂（逐条解析，坏一条只丢这一条）回 undefined。 */
function listedEntryOf(index: unknown, id: string, channel: string): PluginEntry | undefined {
  const plugins = indexPluginsSchema.safeParse(index);
  if (!plugins.success) {
    throw new Error('总清单里没有 plugins');
  }
  const parsed = pluginEntrySchema.safeParse(plugins.data.plugins[id]?.[channel]);
  return parsed.success ? parsed.data : undefined;
}

interface Requirement {
  readonly name: string;
  readonly version: string;
  readonly isOptional: boolean;
  readonly provides: (entry: PluginEntry, name: string, version: string) => boolean;
}

function providesService(entry: PluginEntry, name: string, version: string): boolean {
  return entry.provides.services.some(
    (service) => service.name === name && isContractVersionEnough(service.version, version),
  );
}

function providesExtensionPoint(entry: PluginEntry, name: string, version: string): boolean {
  return entry.provides.extensionPoints.some(
    (point) => point.name === name && isContractVersionEnough(point.version, version),
  );
}

function requirementsOf(manifest: ProductManifest): Requirement[] {
  const services = Object.entries(manifest.requires?.services ?? {}).map(([name, wanted]) => ({
    name,
    version: typeof wanted === 'string' ? wanted : wanted.version,
    isOptional: typeof wanted !== 'string',
    provides: providesService,
  }));
  // 口子的主人没装，插进去的东西不生效，插件本身照样能用：一律可选
  const extensionPoints = Object.entries(manifest.requires?.extensionPoints ?? {}).map(
    ([name, version]) => ({ name, version, isOptional: true, provides: providesExtensionPoint }),
  );
  return [...services, ...extensionPoints];
}

// 总清单里提供它的那一版；硬依赖找不到就失败，可选的回 undefined
function providerOf(input: {
  readonly index: unknown;
  readonly channel: string;
  readonly requirement: Requirement;
  readonly providerId: string;
}): PluginEntry | undefined {
  const { requirement, providerId } = input;
  const entry = listedEntryOf(input.index, providerId, input.channel);
  const isProvided =
    entry !== undefined && requirement.provides(entry, requirement.name, requirement.version);
  if (isProvided) {
    return entry;
  }
  if (!requirement.isOptional) {
    throw new Error(
      `要的 ${requirement.name} ${requirement.version}：总清单 ${input.channel} 通道里 ${providerId} 没有提供它`,
    );
  }
  return undefined;
}

/**
 * 推 `requires.plugins`（方案第 2.3 节）：要的服务、口子名字前面就是提供它的插件；`openatelier.shell/…` 是内核，自己的不算。
 * 版本取总清单里提供方当前那一版（更早的 release 只留 10 个、查不全，推出来只会偏新，是保守的一边）。硬依赖的提供方
 * 在总清单里没有、或者那一版不提供要的版本，失败；可选的跳过。同一个提供方，有一条是硬的就是必需。
 * @throws 硬依赖找不到提供方时
 */
export function requiredPluginsOf(input: {
  readonly manifest: ProductManifest;
  readonly index: unknown;
  readonly channel: string;
}): RequiredPlugins {
  const plugins: RequiredPlugins = {};
  for (const requirement of requirementsOf(input.manifest)) {
    const providerId = pluginIdOfService(requirement.name) ?? '';
    const isSkipped = RESERVED_PLUGIN_IDS.includes(providerId) || providerId === input.manifest.id;
    if (isSkipped) {
      continue;
    }
    const provider = providerOf({ ...input, requirement, providerId });
    if (provider === undefined) {
      continue;
    }
    const isOptional = (plugins[providerId]?.optional ?? true) && requirement.isOptional;
    plugins[providerId] = { minVersion: provider.version, optional: isOptional };
  }
  return plugins;
}

/**
 * 从产物清单生成条目（除 `minApp`）：`kind` 写了 `system` 是系统插件，否则是官方插件（总清单里只有我们发的）；纯 JS 的
 * 插件只有一个文件，放在 `any` 下。
 * @throws 硬依赖找不到提供方时
 */
export function pluginEntryDraftOf(input: {
  readonly manifest: ProductManifest;
  readonly attachment: AttachmentInfo;
  readonly publishedAt: string;
  readonly index: unknown;
  readonly channel: string;
}): PluginEntryDraft {
  const { manifest } = input;
  const optionalText = {
    ...(manifest.description === undefined ? {} : { description: manifest.description }),
    ...(manifest.icon === undefined ? {} : { icon: manifest.icon }),
    ...(manifest.interrupts === undefined ? {} : { interrupts: manifest.interrupts }),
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
      plugins: requiredPluginsOf(input),
    },
    provides: {
      services: manifest.registrations.services.map(({ name, version }) => ({ name, version })),
      extensionPoints: manifest.registrations.extensionPoints.map(
        ({ name, version, side, role }) => ({ name, version, side, role }),
      ),
    },
    hasNative: manifest.hasNative,
    hasPage: manifest.parts.includes('page'),
    hasHost: manifest.parts.includes('host'),
    capabilities: manifest.capabilities ?? [],
    changes: manifest.changes,
  };
}
