import { z } from 'zod';
import {
  CONFIRM_RISKS,
  contractVersionSchema,
  isExtensionPointName,
  isServiceName,
  RISKS,
  TOPIC_SEQUENCES,
} from './contract.ts';
import { displayTextSchema } from './display-text.ts';
import { isTypeId, pluginIdSchema } from './ids.ts';
import { pluginKindSchema } from './plugin-kinds.ts';
import { appChangeSchema } from './release-index.ts';

/**
 * 插件清单第 2 版（需求 0238）：作者写的源清单 `plugin.json`，和打包时从它算出来、放进插件包的产物清单。两份都是线上数据
 * （装、导入、注册表都读），所以放在协议里；sdk 的读取和打包检查用这里的 schema。第 1 版不认。
 */
export const SOURCE_MANIFEST_FORMAT = 2;

/** 插件市场的分类，只能从这几种里挑（壳子定）。 */
export const MARKET_CATEGORIES = [
  'chat',
  'files',
  'lang',
  'dev',
  'tools',
  'cards',
  'theme',
] as const;

/** 一个市场分类，见 {@link MARKET_CATEGORIES}。 */
export type MarketCategory = (typeof MARKET_CATEGORIES)[number];

/** 一个插件最多挑几个分类。 */
export const MAX_MARKET_CATEGORIES = 2;

/**
 * 保留的插件 id：内核自己的服务、口子写成 `openatelier.shell/<名字>`，源清单的 `id` 不能用它；推 `requires.plugins`、
 * 装的时候查依赖，碰到它一律当内核跳过。
 */
export const RESERVED_PLUGIN_IDS: readonly string[] = ['openatelier.shell'];

/** 源清单里出现就报错的保留字段：以后要用，现在不许写。`x-` 开头的自定义字段放过。 */
export const RESERVED_SOURCE_FIELDS = ['dependencies', 'permissions', 'settingsTabs'] as const;

/** 要一个服务：硬依赖直接写版本（`大.小`），软依赖写 `{ version, optional: true }`。 */
export const serviceRequirementSchema = z.union([
  contractVersionSchema,
  z.object({ version: contractVersionSchema, optional: z.literal(true) }),
]);

/** 要一个服务，见 {@link serviceRequirementSchema}。 */
export type ServiceRequirement = z.output<typeof serviceRequirementSchema>;

/** 确认卡上的一档风险。 */
export const confirmRiskSchema = z.enum(CONFIRM_RISKS);

/** 插件自己后台部分会做的一件事，写给确认卡看：一句话和它的风险（三档）。有后台部分的插件必须写。 */
export const pluginCapabilitySchema = z.object({
  text: displayTextSchema,
  risk: confirmRiskSchema,
});

/** 插件会做的一件事，见 {@link pluginCapabilitySchema}。 */
export type PluginCapability = z.output<typeof pluginCapabilitySchema>;

const serviceNameSchema = z.string().refine(isServiceName, '服务名要写成 <插件 id>/<短名>');
const extensionPointNameSchema = z
  .string()
  .refine(isExtensionPointName, '扩展点名要写成 <插件 id>/<短名>，短名用短横线写法');
const sideSchema = z.enum(['page', 'host']);

/** 扩展点的角色：`contribution` 往里插东西（默认）、`provider` 提供方口子、`hook` 钩子。 */
export const EXTENSION_POINT_ROLES = ['contribution', 'provider', 'hook'] as const;

/**
 * 开一个扩展点的说明书：名字、版本、在哪一侧、收几个、角色、只收谁、有人占着时怎么办、标题、风险。
 * 内核和系统插件开的口子 `allow`、`takeover`、`risk` 必须写（打包检查守着）。
 */
export const extensionPointSpecSchema = z.object({
  name: extensionPointNameSchema,
  version: contractVersionSchema,
  side: sideSchema,
  cardinality: z.enum(['single', 'multiple']),
  role: z.enum(EXTENSION_POINT_ROLES).default('contribution'),
  allow: z.array(pluginKindSchema).optional(),
  takeover: z.enum(['open', 'declared', 'never']).optional(),
  title: displayTextSchema.optional(),
  risk: confirmRiskSchema.optional(),
});

/** 扩展点的说明书，见 {@link extensionPointSpecSchema}。 */
export type ExtensionPointSpec = z.output<typeof extensionPointSpecSchema>;

/** 提供的一个服务：名字、版本、在哪一侧、给确认卡看的标题。 */
export const providedServiceSchema = z.object({
  name: serviceNameSchema,
  version: contractVersionSchema,
  side: sideSchema,
  title: displayTextSchema,
});

/** 一个组件：模型类型 id 和它接的打开场景。 */
export const componentEntrySchema = z.object({
  type: z.string().refine(isTypeId, '要写成 <插件 id>/<名字>'),
  accepts: z.array(z.string()).optional(),
});

/** 一种卡片：宫格里的一格，字段跟 sdk 的 `CardTypeDefinition` 一样（大小是列 × 行）。 */
export const cardTypeEntrySchema = z.object({
  id: z.string().min(1),
  title: displayTextSchema,
  icon: z.string().min(1),
  color: z.string().min(1),
  defaultSize: z.object({ w: z.number().int().positive(), h: z.number().int().positive() }),
  component: z.string().min(1),
});

/** 一条命令：id、标题、默认键（第三版才用）。 */
export const commandEntrySchema = z.object({
  id: z.string().min(1),
  title: displayTextSchema,
  keys: z.array(z.string()).optional(),
});

/** 一套主题：id、名字、令牌文件（包里的路径）。 */
export const themeEntrySchema = z.object({
  id: z.string().min(1),
  title: displayTextSchema,
  tokens: z.string().min(1),
});

// 往扩展点里插的条目：id 之外的静态字段按那个口子的 entry 核，这里只管形状
const extensionEntrySchema = z.looseObject({ id: z.string().min(1) });

const requiresSchema = z.object({
  services: z.record(serviceNameSchema, serviceRequirementSchema).optional(),
  extensionPoints: z.record(extensionPointNameSchema, contractVersionSchema).optional(),
});

/** 作者写的源清单 `plugin.json`，第 2 版。不认识的字段由读的一方报，`x-` 开头的放过。 */
export const sourceManifestSchema = z.object({
  formatVersion: z.literal(SOURCE_MANIFEST_FORMAT),
  id: pluginIdSchema,
  /** 只有系统插件写 `system`；不写就是自定义插件，官方还是个人按签名算。 */
  kind: z.literal('system').optional(),
  name: displayTextSchema,
  description: displayTextSchema.optional(),
  icon: z.string().optional(),
  categories: z.array(z.enum(MARKET_CATEGORIES)).max(MAX_MARKET_CATEGORIES),
  /** 在哪种客户端上有用；骨架只定字段、照样存着。 */
  clients: z.array(z.literal('canvas')).optional(),
  capabilities: z.array(pluginCapabilitySchema).optional(),
  /** 换版本时会打断什么，确认卡照它写。 */
  interrupts: displayTextSchema.optional(),
  author: z.string().optional(),
  homepage: z.string().optional(),
  license: z.string().optional(),
  requires: requiresSchema.optional(),
  provides: z
    .object({
      services: z.array(providedServiceSchema).optional(),
      extensionPoints: z.array(extensionPointSpecSchema).optional(),
    })
    .optional(),
  contributes: z
    .object({
      components: z.array(componentEntrySchema).optional(),
      cardTypes: z.array(cardTypeEntrySchema).optional(),
      commands: z.array(commandEntrySchema).optional(),
      themes: z.array(themeEntrySchema).optional(),
      extensions: z.record(extensionPointNameSchema, z.array(extensionEntrySchema)).optional(),
    })
    .optional(),
  /** 作者自己写的触发条件：`startupFinished`、`schedule:<秒>`（骨架只认格式）。 */
  activation: z.array(z.string()).optional(),
});

/** 源清单，见 {@link sourceManifestSchema}。 */
export type SourceManifest = z.output<typeof sourceManifestSchema>;

/** 服务的契约描述：打包时从 `defineService` 的对象读出来，门面和确认卡在不跑提供方代码时就靠它。 */
export const serviceContractDescriptionSchema = z.object({
  name: serviceNameSchema,
  version: contractVersionSchema,
  allow: z.array(pluginKindSchema).optional(),
  methods: z.record(
    z.string(),
    z.object({
      risk: z.enum(RISKS),
      allow: z.array(pluginKindSchema).optional(),
      requiresGesture: z.literal(true).optional(),
    }),
  ),
  topics: z.record(z.string(), z.object({ sequence: z.enum(TOPIC_SEQUENCES) })),
});

/** 服务的契约描述，见 {@link serviceContractDescriptionSchema}。 */
export type ServiceContractDescription = z.output<typeof serviceContractDescriptionSchema>;

/** 插件包里有哪几部分。 */
export const PLUGIN_PARTS = ['page', 'style', 'host', 'shared'] as const;

/** 插件包的一部分，见 {@link PLUGIN_PARTS}。 */
export type PluginPart = (typeof PLUGIN_PARTS)[number];

/** 打包时在 Node 里把插件跑一遍记下的静态登记，加上源清单里直接写的，合在一起。 */
export const registrationsSchema = z.object({
  components: z.array(componentEntrySchema),
  cardTypes: z.array(cardTypeEntrySchema),
  services: z.array(providedServiceSchema.extend({ contract: serviceContractDescriptionSchema })),
  /** `entry` 是条目静态字段的 JSON Schema，打包时从契约读出来。 */
  extensionPoints: z.array(
    extensionPointSpecSchema.extend({ entry: z.record(z.string(), z.unknown()) }),
  ),
  extensions: z.record(extensionPointNameSchema, z.array(extensionEntrySchema)),
  commands: z.array(commandEntrySchema),
  themes: z.array(themeEntrySchema),
});

/** 静态登记，见 {@link registrationsSchema}。 */
export type Registrations = z.output<typeof registrationsSchema>;

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

/** 两侧各用了第几级插件接口；没有那一侧就不写。 */
export const pluginApiUsageSchema = z.object({
  host: z.number().int().optional(),
  page: z.number().int().optional(),
});

/** 产物清单：插件包里的 `plugin.json`，打包命令从源清单和构建结果算出来，装、导入、注册都读它。 */
export const productManifestSchema = sourceManifestSchema.extend({
  pluginApi: pluginApiUsageSchema,
  parts: z.array(z.enum(PLUGIN_PARTS)),
  registrations: registrationsSchema,
  /** 自动带出的触发条件加上作者写的。 */
  activation: z.array(z.string()),
  /** 两侧用了哪些壳子服务。 */
  inject: z.object({ page: z.array(z.string()), host: z.array(z.string()) }),
  /** 两侧 import 了哪些共享模块的哪些名字。 */
  imports: z.object({
    page: z.record(z.string(), z.array(z.string())),
    host: z.record(z.string(), z.array(z.string())),
  }),
  native: z.boolean(),
  platform: z.string().optional(),
  /** 存储格式的版本：换版本时比一比，对不上就回到默认（不做兼容）。 */
  formats: z.object({
    config: z.number().int().optional(),
    state: z.number().int().optional(),
    content: z.record(z.string(), z.number().int()).optional(),
  }),
  /** 包里每个文件（不含 plugin.json、plugin.sig）的 sha256。 */
  files: z.record(z.string(), sha256Schema),
  fingerprint: z.string().min(1),
  version: z.string().min(1),
  build: z.object({ commit: z.string(), committedAt: z.string() }),
  changes: z.array(appChangeSchema),
});

/** 产物清单，见 {@link productManifestSchema}。 */
export type ProductManifest = z.output<typeof productManifestSchema>;
