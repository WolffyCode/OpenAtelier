import { z } from 'zod';
import { defineRpc, defineService, defineTopic } from './contract.ts';
import { displayTextSchema } from './display-text.ts';
import { hostIdSchema, pluginIdSchema } from './ids.ts';
import { pluginKindSchema, pluginOriginSchema } from './plugin-kinds.ts';
import { requiredPluginSchema } from './plugin-entry.ts';
import {
  confirmRiskSchema,
  PLUGIN_PARTS,
  registrationsSchema,
  requiresSchema,
} from './plugin-manifest.ts';
import { appChangeSchema, pluginApiRangeSchema } from './release-index.ts';

/**
 * host 报给客户端的插件信息（需求 0107）。这里收的是线上的数据，按「只追加」写：会长的集合（状态、角色、诊断码）
 * 收字符串，客户端碰到不认识的值显示「未知（<值>）」，不让整帧解析失败；每项是普通的对象，不认识的字段丢掉。
 * 本机产出的取值表在 `sdk`（`PLUGIN_STATES`、`PluginRole`、`PLUGIN_DIAGNOSTIC_CODES`）。
 */

/** 给插件记的一条诊断：`code` 是诊断的种类，界面按它选文案、把 `params` 填进去。 */
export const pluginDiagnosticSchema = z.object({
  code: z.string().min(1),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

/** 一条诊断，见 {@link pluginDiagnosticSchema}。 */
export type PluginDiagnosticInfo = z.output<typeof pluginDiagnosticSchema>;

/**
 * 一台 host 上的一个插件：`version` 是完整版本号（清单读不出时是空串）；`role` 现在是 `system`、`builtin`、`third-party`；`state` 说的是
 * host 这边（没有后台半的插件启用着就是 `running`）；`contract` 是两半之间的契约级别，没有自己的契约就不写；
 * `components` 是清单里声明的组件；`failures` 是后台半连着失败了几次。
 */
export const pluginInfoSchema = z.object({
  id: pluginIdSchema,
  name: displayTextSchema,
  version: z.string(),
  role: z.string().min(1),
  state: z.string().min(1),
  contract: z.number().int().positive().optional(),
  hasClient: z.boolean(),
  hasHost: z.boolean(),
  components: z.array(z.object({ type: z.string().min(1) })),
  diagnostics: z.array(pluginDiagnosticSchema),
  failures: z.number().int().nonnegative(),
});

/** 一个插件的信息，见 {@link pluginInfoSchema}。 */
export type PluginInfo = z.output<typeof pluginInfoSchema>;

/** 这台 host 的插件接口级别：现在是第几级，还认的最老一级。 */
export const pluginApiSchema = z.object({
  level: z.number().int().positive(),
  min: z.number().int().positive(),
});

/** 插件接口级别，见 {@link pluginApiSchema}。 */
export type PluginApiLevels = z.output<typeof pluginApiSchema>;

const installedListSchema = z.object({ plugins: z.array(pluginInfoSchema) });

/**
 * `plugins.installed` 的增量：`changed` 里是变了的插件的整条信息，按 `id` 换掉手里的；`removed` 是不在了的插件
 * （卸载做了以后才会有）。
 */
export const pluginChangesSchema = z.object({
  changed: z.array(pluginInfoSchema),
  removed: z.array(pluginIdSchema),
});

/** `plugins.installed` 的一条增量，见 {@link pluginChangesSchema}。 */
export type PluginChanges = z.output<typeof pluginChangesSchema>;

/**
 * host 的插件服务（核心服务，只有 host 自己能提供）。只追加方法和话题，不改已有的入参出参：以后的安装、更新、回滚、
 * 卸载加在这里。
 */
export const pluginsContract = defineService('plugins', {
  version: '1.0',
  methods: {
    setEnabled: defineRpc({
      input: z.object({ id: pluginIdSchema, enabled: z.boolean() }),
      output: z.object({}),
      risk: 'privileged',
      describe:
        '启用或停用一个插件：写进 config/plugins.json 就返回，起停的结果经 installed 话题推。没有这个插件回 NOT_FOUND，系统插件不能停用回 CONFLICT',
    }),
    reload: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: z.object({}),
      risk: 'safe',
      describe:
        '清零失败次数，停掉再起这个插件的后台半；没有后台半的什么都不做。没有这个插件回 NOT_FOUND，停用着的回 CONFLICT',
    }),
  },
  topics: {
    installed: defineTopic({
      args: z.object({}),
      snapshot: installedListSchema,
      event: pluginChangesSchema,
      sequence: 'host',
      describe: '这台 host 上的插件：开场是整份，之后每次变化推变了的那几个',
    }),
  },
});

/*
 * 下面是内核服务 `openatelier.shell/plugins` 的零件（需求 0238）。契约对象本身跟上面的 `pluginsContract` 同名，
 * 由 K9 照 docs/specs/0238 的「设计」一节写进来，同一次改动删掉上面的旧契约和 `PluginInfo` 那一套。
 * 线上会长的集合（状态、操作、原因、换法）一律收字符串，照上面的规矩「只追加」：客户端碰到不认识的值显示「未知」。
 * 只有插件的种类固定三种，用枚举。
 */

/** 页面登记一个插件要的那部分产物清单：有哪几部分、静态登记、页面这一侧的触发条件、要什么、用了哪些壳子服务和共享模块。 */
export const registryPageSchema = z.object({
  parts: z.array(z.enum(PLUGIN_PARTS)),
  registrations: registrationsSchema,
  activation: z.array(z.string()),
  requires: requiresSchema.optional(),
  inject: z.array(z.string()),
  imports: z.record(z.string(), z.array(z.string())),
});

/**
 * 注册表的一条：这台 host 上装着、启用的一个插件。`welcome.plugins` 是开场整份，之后订 `registry` 话题；
 * 页面的 `PluginTable` 只看它，不看市场列表。`generation` 是代数，换一次构建或版本加一。
 */
export const registryEntrySchema = z.object({
  id: pluginIdSchema,
  version: z.string(),
  generation: z.number().int().nonnegative(),
  kind: pluginKindSchema,
  origin: pluginOriginSchema,
  page: registryPageSchema,
});

/** 注册表的一条，见 {@link registryEntrySchema}。 */
export type RegistryEntry = z.output<typeof registryEntrySchema>;

/** `registry` 话题的增量：`changed` 按 `id` 换掉手里的整条，`removed` 是撤掉的。 */
export const registryChangesSchema = z.object({
  changed: z.array(registryEntrySchema),
  removed: z.array(pluginIdSchema),
});

/** 注册表的一条增量，见 {@link registryChangesSchema}。 */
export type RegistryChanges = z.output<typeof registryChangesSchema>;

/** 确认卡、插件列表上的一行能力：一句话、风险（三档），`via` 是从哪个服务来的（「<服务名> <版本>」）。 */
export const capabilityLineSchema = z.object({
  text: displayTextSchema,
  risk: confirmRiskSchema,
  via: z.string().optional(),
});

/** 一行能力，见 {@link capabilityLineSchema}。 */
export type CapabilityLine = z.output<typeof capabilityLineSchema>;

/** 插件出的一次问题：诊断加上发生的时间。插件列表、提示、`installed.json` 都用这一份。 */
export const pluginProblemSchema = pluginDiagnosticSchema.extend({ at: z.string() });

/**
 * 拉总清单的情况：`fetchedAt`、`sequence` 从没拉到过是 null；`error` 是最近一次失败的原因
 * （`network`、`http` 带状态码、`invalid`、`signature`、`stale`）。
 */
export const indexStatusSchema = z.object({
  fetchedAt: z.string().nullable(),
  sequence: z.number().int().nullable(),
  isChecking: z.boolean(),
  error: z.object({ kind: z.string().min(1), status: z.number().int().optional() }).optional(),
});

/** 拉总清单的情况，见 {@link indexStatusSchema}。 */
export type IndexStatus = z.output<typeof indexStatusSchema>;

/**
 * 进行中的一个操作：`kind` 是 `downloading`（带 `progress`，0～1）、`verifying`、`awaiting-confirm`（带 `cardId`）、
 * `queued`、`swapping`、`reloading`。线上按「只追加」收字符串。
 */
export const pluginOperationSchema = z.object({
  id: z.string().min(1),
  kind: z.string().min(1),
  progress: z.number().min(0).max(1).optional(),
  cardId: z.string().optional(),
});

/** 总清单里这个通道最新的一版，按这台主机算好了能不能装。 */
export const latestPluginSchema = z.object({
  version: z.string(),
  publishedAt: z.string(),
  size: z.number().int().nonnegative(),
  minApp: z.string(),
  changes: z.array(appChangeSchema),
  capabilities: z.array(capabilityLineSchema),
  isInstallable: z.boolean(),
  /** 装不了的原因（要先更新软件、要先装系统插件……）。 */
  blockedBy: pluginDiagnosticSchema.optional(),
});

/** 总清单里最新的一版，见 {@link latestPluginSchema}。 */
export type LatestPlugin = z.output<typeof latestPluginSchema>;

/**
 * 提供方报的「这台主机有没有这项能力」（设计第 5.3 节）：在 `provide` 时报，之后能改；没有时门面是 `unavailable`，
 * 不算起不来。插件列表里系统插件的这一项由它提供的服务汇总。
 */
export const capabilityReportSchema = z.union([
  z.object({ available: z.literal(true) }),
  z.object({ available: z.literal(false), reason: displayTextSchema }),
]);

/** 能力自检的结果，见 {@link capabilityReportSchema}。 */
export type CapabilityReport = z.output<typeof capabilityReportSchema>;

/** 插件列表里的一个插件（设计第 14.4 节）。装着的、总清单里看得到的、卸载过的都在。 */
export const marketPluginSchema = z.object({
  id: pluginIdSchema,
  name: displayTextSchema,
  description: displayTextSchema.optional(),
  icon: z.string().optional(),
  categories: z.array(z.string()),
  kind: pluginKindSchema,
  author: z.string().optional(),
  homepage: z.string().optional(),
  license: z.string().optional(),
  /** 装着的才有。 */
  origin: pluginOriginSchema.optional(),
  version: z.string().optional(),
  previousVersion: z.string().optional(),
  skippedVersion: z.string().optional(),
  isTrial: z.boolean(),
  /** 安装包里带的版本；空壳版是 null（第三版才接）。 */
  bundledVersion: z.string().nullable(),
  /** 总清单里没有它（个人插件、被撤下的）是 null。 */
  latest: latestPluginSchema.nullable(),
  withdrawn: z.object({ reason: z.string(), at: z.string() }).optional(),
  uninstalled: z.object({ lastVersion: z.string(), at: z.string() }).optional(),
  /** 设计第 14.6 节的状态，线上收字符串。 */
  state: z.string().min(1),
  /** `registered` 已登记还没跑、`starting` 正在启动、`active` 在跑。 */
  activation: z.string().min(1),
  operation: pluginOperationSchema.optional(),
  isEnabled: z.boolean(),
  /** `you` 你停的、`problem` 起不来自动停的。 */
  disabledReason: z.string().min(1).optional(),
  problem: pluginProblemSchema.optional(),
  fallback: z
    .object({
      bad: z.string(),
      /** 现在用的：`previous` 上一个、`bundled` 安装包带的、`none` 没有可换的。 */
      now: z.string().min(1),
      problem: pluginProblemSchema,
    })
    .optional(),
  shadowedBy: z.literal('repo').optional(),
  hasPage: z.boolean(),
  hasHost: z.boolean(),
  hasNative: z.boolean(),
  /** 系统插件启动自检报的这台主机有没有这项能力，由它提供的服务汇总。 */
  capability: capabilityReportSchema.optional(),
  contributes: z.object({
    cardTypes: z.array(z.string()),
    commands: z.number().int().nonnegative(),
    services: z.array(z.string()),
    extensionPoints: z.array(z.string()),
    /** 插进了哪些扩展点，各几条。 */
    extensions: z.record(z.string(), z.number().int().nonnegative()),
  }),
  requires: z.object({
    services: z.record(z.string(), z.object({ version: z.string(), optional: z.boolean() })),
    extensionPoints: z.record(z.string(), z.string()),
    plugins: z.record(z.string(), requiredPluginSchema),
  }),
  capabilities: z.array(capabilityLineSchema),
  changes: z.array(appChangeSchema),
});

/** 插件列表里的一个插件，见 {@link marketPluginSchema}。 */
export type MarketPlugin = z.output<typeof marketPluginSchema>;

/** `list` 话题的整份：一台主机的插件列表，只有「界面插件」页签订它。 */
export const pluginListSchema = z.object({
  hostId: hostIdSchema,
  app: z.object({
    version: z.string(),
    pluginApi: z.object({ host: pluginApiRangeSchema, page: pluginApiRangeSchema }),
  }),
  index: indexStatusSchema,
  plugins: z.array(marketPluginSchema),
});

/** 插件列表，见 {@link pluginListSchema}。 */
export type PluginList = z.output<typeof pluginListSchema>;

/** `list` 话题的增量：`changed` 按 `id` 换掉整条，`removed` 是不在列表里了的；`app`、`index` 变了整个给。 */
export const pluginListChangesSchema = z.object({
  app: pluginListSchema.shape.app.optional(),
  index: indexStatusSchema.optional(),
  changed: z.array(marketPluginSchema),
  removed: z.array(pluginIdSchema),
});

/** 插件列表的一条增量，见 {@link pluginListChangesSchema}。 */
export type PluginListChanges = z.output<typeof pluginListChangesSchema>;

/** 确认卡上的一个插件（设计第 14.5 节）。 */
export const confirmCardItemSchema = z.object({
  /** `asked` 你点的、`required` 它要的系统插件、`changedTogether` 一起改过的（默认勾上、可以勾掉）。 */
  reason: z.string().min(1),
  /** `install`、`update`、`import`、`rollback`、`uninstall`。 */
  change: z.string().min(1),
  plugin: z.object({
    id: pluginIdSchema,
    name: displayTextSchema,
    kind: pluginKindSchema,
    version: z.string(),
    parts: z.array(z.enum(PLUGIN_PARTS)),
  }),
  current: z.string().optional(),
  /** 信任说明，页面按它选文案：`page-code`、`host-code`、`not-official`。线上收字符串。 */
  trust: z.array(z.string()),
  capabilities: z.array(capabilityLineSchema.extend({ isNew: z.boolean() })),
  changes: z.array(appChangeSchema),
  resets: z.array(z.object({ what: z.string().min(1), component: z.string().optional() })),
  interrupts: displayTextSchema.optional(),
});

/** 一张确认卡：一次装、更新几个合在一张上。会改东西的只有拿它的 id 调 `confirm`。 */
export const confirmCardSchema = z.object({
  id: z.string().min(1),
  operationId: z.string().min(1),
  items: z.array(confirmCardItemSchema),
  /** 换上以后会用不了的插件。 */
  breaks: z.array(z.object({ id: pluginIdSchema, name: displayTextSchema })),
  /** 装不上的原因，按插件分；有就灰掉确认按钮。 */
  problems: z.array(z.object({ id: pluginIdSchema, problem: pluginDiagnosticSchema })),
  /** 卸载的卡上有「同时把它的设置和数据移到废纸篓」这一勾。 */
  canTrashData: z.boolean(),
});

/** 一张确认卡，见 {@link confirmCardSchema}。 */
export type ConfirmCard = z.output<typeof confirmCardSchema>;

/** `confirmCards` 话题的增量：新出的、变了的卡，和撤掉的卡 id。 */
export const confirmCardChangesSchema = z.object({
  changed: z.array(confirmCardSchema),
  removed: z.array(z.string()),
});

/** 一条插件提示（起不来、自动换回过……），页面显示，你点掉以后 `dismissNotice`。 */
export const pluginNoticeSchema = z.object({
  id: z.string().min(1),
  pluginId: pluginIdSchema,
  problem: pluginProblemSchema,
});

/** 一条插件提示，见 {@link pluginNoticeSchema}。 */
export type PluginNotice = z.output<typeof pluginNoticeSchema>;
