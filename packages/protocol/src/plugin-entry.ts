import { z } from 'zod';
import { displayTextSchema } from './display-text.ts';
import { uiRoleSchema } from './plugin-kinds.ts';
import {
  pluginApiUsageSchema,
  pluginCapabilitySchema,
  serviceRequirementSchema,
} from './plugin-manifest.ts';
import { appChangeSchema, releaseFileSchema } from './release-index.ts';

/** 要一个系统插件：最早第几版、是不是可选的（`requires.plugins` 的一项，插件条目和插件列表共用）。 */
export const requiredPluginSchema = z.object({ minVersion: z.string(), optional: z.boolean() });

/** 条目里的一个插件包：附件的名字、字节数、sha256，加上包里产物清单的指纹。 */
export const pluginEntryFileSchema = releaseFileSchema.extend({ fingerprint: z.string() });

/**
 * 总清单里一个插件的一版（需求 0238）。`releaseIndexSchema.plugins` 照旧是未知内容，整份解析时谁都不核插件条目；
 * 插件这边逐条用这个 schema 解析，坏一条（字段不对、`kind` 不认识）只丢这一条，不挡软件更新和别的插件。
 * 单放一个文件：它要用清单和总清单两边的 schema，放进任何一边都会互相引用。
 *
 * 外层形状（流水线 K12、K16 写，K8 读）：`releaseIndex.plugins` 是 `{ [插件 id]: { beta: PluginEntry | null;
 * release: PluginEntry | null } }`，读的一方对每个通道的值逐个 `safeParse`。
 */
export const pluginEntrySchema = z.object({
  version: z.string(),
  commit: z.string(),
  tag: z.string(),
  publishedAt: z.string(),
  /** 按平台分；骨架只有 `any`。 */
  files: z.record(z.string(), pluginEntryFileSchema),
  kind: z.enum(['system', 'official']),
  /** 界面系统插件担的角色（产物清单的 `uiRole`，需求 0279）：安全模式页按它找缺的角色该装哪个；别的插件没有。 */
  role: uiRoleSchema.optional(),
  name: displayTextSchema,
  description: displayTextSchema.optional(),
  icon: z.string().optional(),
  categories: z.array(z.string()),
  pluginApi: pluginApiUsageSchema,
  /** 最低要哪个版本的软件，由流水线按接口级别算。 */
  minApp: z.string(),
  requires: z.object({
    services: z.record(z.string(), serviceRequirementSchema),
    /** 要哪些系统插件、最早第几版；`openatelier.shell/…` 不在里面。 */
    plugins: z.record(z.string(), requiredPluginSchema),
  }),
  provides: z.object({
    services: z.array(z.object({ name: z.string(), version: z.string() })),
    extensionPoints: z.array(
      z.object({ name: z.string(), version: z.string(), side: z.string(), role: z.string() }),
    ),
  }),
  hasNative: z.boolean(),
  hasPage: z.boolean(),
  hasHost: z.boolean(),
  capabilities: z.array(pluginCapabilitySchema),
  interrupts: displayTextSchema.optional(),
  changes: z.array(appChangeSchema),
});

/** 总清单里插件的一版，见 {@link pluginEntrySchema}。 */
export type PluginEntry = z.output<typeof pluginEntrySchema>;

/** 条目里不分平台的那个文件的键：纯 JS 的插件只有它。 */
export const ANY_PLATFORM = 'any';

/** 插件条目里的一个文件，见 {@link pluginEntryFileSchema}。 */
export type PluginEntryFile = z.output<typeof pluginEntryFileSchema>;

/**
 * 这台主机该取条目里的哪个文件（设计第 9.1 节）：先找自己的平台（比如 `darwin-arm64`），没有再找 `any`；都没有回
 * `undefined`。下载和核包都按它挑，只此一份。
 */
export function pluginFileOf(
  entry: Pick<PluginEntry, 'files'>,
  platform: string,
): PluginEntryFile | undefined {
  return entry.files[platform] ?? entry.files[ANY_PLATFORM];
}
