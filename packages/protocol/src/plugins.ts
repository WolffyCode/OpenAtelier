import { z } from 'zod';
import { defineRpc, defineService, defineTopic, emptySchema } from './contract.ts';
import { displayTextSchema } from './display-text.ts';
import { hostIdSchema, pluginIdSchema, type HostId } from './ids.ts';
import { pluginKindSchema, pluginOriginSchema, uiRoleSchema } from './plugin-kinds.ts';
import { requiredPluginSchema } from './plugin-entry.ts';
import {
  confirmRiskSchema,
  PLUGIN_PARTS,
  registrationsSchema,
  requiresSchema,
} from './plugin-manifest.ts';
import { appChangeSchema, pluginApiRangeSchema } from './release-index.ts';

/*
 * 内核服务 `openatelier.shell/plugins`（需求 0238「设计」第 1 条，0242 落代码）和它用到的线上数据。线上会长的集合（状态、
 * 诊断码、操作、原因、换法）一律收字符串、只追加：客户端碰到不认识的值显示「未知」，不让整帧解析失败；只有插件的种类
 * 固定三种，用枚举。
 */

/**
 * 插件文件的地址前缀（需求 0242，方案第 2.10 节）：前端部分一律从页面的源取 `<源>/plugins/<id>/<版本>/~<代数>/<文件>`。host 的
 * 路由、页面拼地址、三条同源转发（Mac 客户端主进程、Vite 开发服务器、端到端测试）都认这一个。
 */
export const PLUGIN_FILES_PATH = '/plugins/';

/** 地址里代数那一段的记号：`~<代数>`，跟版本号区分开。 */
export const PLUGIN_GENERATION_MARK = '~';

/** 给插件记的一条诊断：`code` 是诊断的种类，界面按它选文案、把 `params` 填进去。 */
export const pluginDiagnosticSchema = z.object({
  code: z.string().min(1),
  params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

/** 一条诊断，见 {@link pluginDiagnosticSchema}。 */
export type PluginDiagnosticInfo = z.output<typeof pluginDiagnosticSchema>;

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

/** 一次启动里一个窗口最多整页重载几次（需求 0265）：一个插件只有「现在用的 → 上一个 → 自带的」两步可退。 */
export const UI_RELOADS_PER_LAUNCH = 2;

/** 界面系统插件这次用的是哪一步（需求 0265）：现在用的、上一个、自带的。 */
export const UI_STEPS = { current: 0, previous: 1, bundled: 2 } as const;

/** 哪一步，见 {@link UI_STEPS}：版本组下发它，插件仓的自动换回记录也记它（需求 0268）。 */
export const uiStepSchema = z.union([
  z.literal(UI_STEPS.current),
  z.literal(UI_STEPS.previous),
  z.literal(UI_STEPS.bundled),
]);

/** 哪一步，见 {@link uiStepSchema}。 */
export type UiStep = z.output<typeof uiStepSchema>;

/**
 * 界面系统插件的版本组（需求 0265）：`welcome.uiGroup`，host 按窗口发。`step` 见 {@link UI_STEPS}；`reloadsLeft` 是这个窗口这一次启动还能整页重载几次。
 */
export const uiGroupSchema = z.object({
  groupId: z.string().min(1),
  plugins: z.array(
    z.object({
      id: pluginIdSchema,
      version: z.string(),
      generation: z.number().int().nonnegative(),
      role: uiRoleSchema,
      step: uiStepSchema,
    }),
  ),
  requiredRoles: z.array(uiRoleSchema),
  reloadsLeft: z.number().int().nonnegative(),
});

/** 界面系统插件的版本组，见 {@link uiGroupSchema}。 */
export type UiGroup = z.output<typeof uiGroupSchema>;

/**
 * Mac 主进程经 `host.sock` 报一个窗口的画布可疑（需求 0265）：窗口看得见时 15 秒没收到第一帧（`no-first-frame`）、渲染进程
 * 没响应（`unresponsive`）。host 回要不要整页重载这个窗口。
 */
export const uiSuspectRequestSchema = z.object({
  windowId: z.string().min(1),
  reason: z.enum(['no-first-frame', 'unresponsive']),
});

/** 报画布可疑，见 {@link uiSuspectRequestSchema}。 */
export type UiSuspectRequest = z.output<typeof uiSuspectRequestSchema>;

/** 报画布可疑的回答：要不要整页重载这个窗口。 */
export const uiSuspectReplySchema = z.object({ reload: z.boolean() });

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

/** 进行中的一个操作，见 {@link pluginOperationSchema}。 */
export type PluginOperation = z.output<typeof pluginOperationSchema>;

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
  /** 这一版要哪些系统插件、最早第几版（总清单条目里流水线推的），详情「新版本」那一节写它。 */
  requires: z.object({ plugins: z.record(z.string(), requiredPluginSchema) }),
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

/**
 * 插件列表里一个插件的状态（设计第 14.6 节）：`running` 在跑或已登记等触发（看 `activation`）、`updating` 正在换版本、
 * `disabled` 停用着（看 `disabledReason`）、`incompatible` 跟软件或它要的系统插件对不上、`waiting` 要的服务没人提供、
 * `damaged` 文件被改过没加载、`shadowed` 被仓库里同 id 的那份顶替（只在开发版里）、`safe-mode` 以安全模式启动、这次没起（只起
 * 系统插件，需求 0267）。线上按「只追加」收字符串。
 */
export const PLUGIN_LIST_STATES = [
  'running',
  'updating',
  'disabled',
  'incompatible',
  'waiting',
  'damaged',
  'shadowed',
  'safe-mode',
] as const;

/** 插件列表里一个插件的状态，见 {@link PLUGIN_LIST_STATES}。 */
export type PluginListState = (typeof PLUGIN_LIST_STATES)[number];

/** 后台部分跑没跑：`registered` 已登记还没跑、`starting` 正在启动、`active` 在跑。 */
export const PLUGIN_ACTIVATIONS = ['registered', 'starting', 'active'] as const;

/** 后台部分跑没跑，见 {@link PLUGIN_ACTIVATIONS}。 */
export type PluginActivation = (typeof PLUGIN_ACTIVATIONS)[number];

/**
 * 一条插件提示（自动换回过、起不来停用了、已撤回、卸载完……，`problem.code` 说是哪种），页面显示，你点掉以后 `dismissNotice`。
 * 跟某一个插件无关的（软件正在更新、有文件夹没进废纸篓）没有 `pluginId`。
 */
export const pluginNoticeSchema = z.object({
  id: z.string().min(1),
  pluginId: pluginIdSchema.optional(),
  /** 由一次操作生出来的（没做完、导入被拒、没装全、卸载完）带上那次操作的 id，页签的步骤卡按它认结果（需求 0257）。 */
  operationId: z.string().min(1).optional(),
  problem: pluginProblemSchema,
});

/** 一条插件提示，见 {@link pluginNoticeSchema}。 */
export type PluginNotice = z.output<typeof pluginNoticeSchema>;

/** 插件列表里的一个插件（设计第 14.4 节）。装着的、总清单里看得到的、卸载过的都在。 */
export const marketPluginSchema = z.object({
  id: pluginIdSchema,
  name: displayTextSchema,
  description: displayTextSchema.optional(),
  icon: z.string().optional(),
  categories: z.array(z.string()),
  kind: pluginKindSchema,
  /** 界面系统插件担的角色（需求 0279）：装着的取它自己的产物清单，没装的取总清单条目。 */
  role: uiRoleSchema.optional(),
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
  /** 总清单里有比现在用的新、又不是跳过的那一版（需求 0257：host 算好，页面不再照着算）；没装的是 false。 */
  hasUpdate: z.boolean(),
  withdrawn: z.object({ reason: z.string(), at: z.string() }).optional(),
  uninstalled: z.object({ lastVersion: z.string(), at: z.string() }).optional(),
  /** 见 {@link PLUGIN_LIST_STATES}，线上收字符串。 */
  state: z.string().min(1),
  /** 见 {@link PLUGIN_ACTIVATIONS}，线上收字符串。 */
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
  /**
   * 在用的这一版要什么：装着的取它自己的产物清单（服务、口子；系统插件的最低版本只有总清单条目里推过，装着的这一版不带），
   * 没装的取总清单那一版。新版本要什么在 `latest.requires`。
   */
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
  /** 现在要显示的提示（需求 0254 出入第 1 条：跟着列表推，只有「界面插件」页签订）。 */
  notices: z.array(pluginNoticeSchema),
});

/** 插件列表，见 {@link pluginListSchema}。 */
export type PluginList = z.output<typeof pluginListSchema>;

/** `list` 话题的增量：`changed` 按 `id` 换掉整条，`removed` 是不在列表里了的；`app`、`index`、`notices` 变了整个给。 */
export const pluginListChangesSchema = z.object({
  app: pluginListSchema.shape.app.optional(),
  index: indexStatusSchema.optional(),
  notices: z.array(pluginNoticeSchema).optional(),
  changed: z.array(marketPluginSchema),
  removed: z.array(pluginIdSchema),
});

/** 插件列表的一条增量，见 {@link pluginListChangesSchema}。 */
export type PluginListChanges = z.output<typeof pluginListChangesSchema>;

/**
 * 本地导入的包跟这台主机上已有的比出来的结果（业务机制第五稿第 5.2 节，需求 0256）：新装、升级、版本过低（要强制覆盖）、
 * 已经装了、就是上一个、换通道、同号不同内容。页面按它选确认卡上的话和按钮。
 */
export const IMPORT_COMPARISONS = [
  'new',
  'upgrade',
  'downgrade',
  'installed',
  'previous',
  'channel',
  'replace',
] as const;

/** 本地导入的比较结果，见 {@link IMPORT_COMPARISONS}。 */
export type ImportComparison = (typeof IMPORT_COMPARISONS)[number];

/** 确认卡上的一个插件（设计第 14.5 节）。 */
export const confirmCardItemSchema = z.object({
  /** `asked` 你点的、`required` 它要的系统插件、`changedTogether` 一起改过的（默认勾上、可以勾掉）。 */
  reason: z.string().min(1),
  /**
   * `install`、`update`、`reinstall`（现在这一版文件坏了，重新装一次，需求 0260）、`import`、`rollback`、`uninstall`、
   * `restore-bundled`（装回软件自带的那一版，需求 0268）。
   */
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
  /** 本地导入的项才有：跟已有的比出来的结果（见 {@link IMPORT_COMPARISONS}，线上收字符串）、导入的是哪个包。 */
  imported: z.object({ comparison: z.string().min(1), path: z.string().min(1) }).optional(),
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

/** 日志里的一行：时间、级别（`error`、`warn`、`info`、`debug`……，线上收字符串）、内容。 */
export const pluginLogLineSchema = z.object({
  at: z.string(),
  level: z.string().min(1),
  text: z.string(),
});

/** 日志里的一行，见 {@link pluginLogLineSchema}。 */
export type PluginLogLine = z.output<typeof pluginLogLineSchema>;

/**
 * `readLog` 回的（需求 0257）：host 日志里提到这个插件的行，旧的在前；`isTruncated` 是前面还有没读的（只读日志末尾一段、
 * 只回最后几百行）。
 */
export const pluginLogSchema = z.object({
  lines: z.array(pluginLogLineSchema),
  isTruncated: z.boolean(),
});

/** `readLog` 回的，见 {@link pluginLogSchema}。 */
export type PluginLog = z.output<typeof pluginLogSchema>;

const operationOutput = z.object({ operationId: z.string() });
const gesture = { requiresGesture: true } as const;

/**
 * 内核服务 `openatelier.shell/plugins`（设计第 14 节，方案第 2.7 节）：给设置（系统插件）和页面内核用。装、更新、导入、
 * 退回、卸载马上回 `operationId`，进度经 `list`、校验完的确认卡经 `confirmCards` 推；会改东西的只有 `confirm`、
 * `setEnabled`、`reload`。`allow: []` 的两个方法只有页面内核自己调。
 */
export const pluginsContract = defineService('openatelier.shell/plugins', {
  version: '1.0',
  title: { 'zh-CN': '插件管理', en: 'Plugin management' },
  allow: ['system'],
  methods: {
    check: defineRpc({
      input: emptySchema,
      output: emptySchema,
      risk: 'read',
      describe: '马上拉一次总清单，看有没有能装、能更新的插件；结果经 list 话题推',
    }),
    install: defineRpc({
      input: z.object({ ids: z.array(pluginIdSchema) }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe: '从总清单装这几个插件：马上回 operationId，下载、校验完出确认卡，确认了才装',
    }),
    update: defineRpc({
      input: z.object({ ids: z.array(pluginIdSchema) }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe: '把这几个插件更新到总清单里的最新版：马上回 operationId，校验完出确认卡',
    }),
    reinstall: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe:
        '现在用的这一版文件被改过、没加载的插件，从总清单重新装同一版：马上回 operationId，校验完出确认卡，确认了才换掉坏的那份',
    }),
    importLocal: defineRpc({
      input: z.object({ source: z.object({ kind: z.literal('path'), path: z.string() }) }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe: '从这台主机上的一个插件包导入：马上回 operationId，校验完出确认卡',
    }),
    rollback: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe: '回到这个插件的上一个版本：马上回 operationId，出确认卡',
    }),
    restoreBundled: defineRpc({
      input: z.object({ ids: z.array(pluginIdSchema).min(1) }),
      output: operationOutput,
      risk: 'privileged',
      ...gesture,
      describe:
        '装回软件自带的那一版（需求 0268）：从安装包带的插件包拆出来、核过，马上回 operationId，出确认卡，确认了才换上；不下载',
    }),
    uninstall: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: operationOutput,
      risk: 'destructive',
      ...gesture,
      describe: '卸载这个插件：马上回 operationId，出确认卡，卡上可以勾「设置和数据也移到废纸篓」',
    }),
    confirm: defineRpc({
      input: z.object({
        cardId: z.string(),
        unchecked: z.array(pluginIdSchema),
        shouldTrashData: z.boolean().optional(),
      }),
      output: emptySchema,
      risk: 'privileged',
      ...gesture,
      describe: '确认一张确认卡：去掉勾的插件不做；装、更新、导入、退回、卸载只在这里真的改东西',
    }),
    cancel: defineRpc({
      input: z.object({ operationId: z.string() }),
      output: emptySchema,
      risk: 'safe',
      describe: '取消一次还没确认的操作（下载中、等确认、排队的）',
    }),
    setEnabled: defineRpc({
      input: z.object({ id: pluginIdSchema, enabled: z.boolean() }),
      output: emptySchema,
      risk: 'privileged',
      ...gesture,
      describe: '启用或停用一个插件；系统插件不能停用',
    }),
    reload: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: emptySchema,
      risk: 'safe',
      ...gesture,
      describe: '换一个代数重新起这个插件',
    }),
    dismissUninstalled: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: emptySchema,
      risk: 'safe',
      describe: '市场里「以前装过」的这一个不再显示',
    }),
    readLog: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: pluginLogSchema,
      risk: 'read',
      describe: '这台主机的日志里提到这个插件的最近几行（最多 500 行），只回挑出来的行',
    }),
    dismissNotice: defineRpc({
      input: z.object({ noticeId: z.string() }),
      output: emptySchema,
      risk: 'safe',
      describe: '关掉一条插件提示',
    }),
    activate: defineRpc({
      input: z.object({ id: pluginIdSchema }),
      output: emptySchema,
      risk: 'safe',
      allow: [],
      describe: '前端部分带起这个插件的后台部分（只给页面内核）',
    }),
    reportPageStart: defineRpc({
      input: z.object({
        id: pluginIdSchema,
        version: z.string(),
        generation: z.number().int(),
        outcome: z.union([z.literal('started'), z.object({ failed: pluginDiagnosticSchema })]),
      }),
      /** 起不来的是这个窗口版本组里的一个、host 换下了它、这个窗口还有重载次数，`reload` 才是 true（需求 0265）。 */
      output: z.object({ reload: z.boolean() }),
      risk: 'safe',
      allow: [],
      describe:
        '页面报这一代前端部分起好了，或者起不来（import 求值、apply 抛错、超时）及原因；回要不要整页重载（只给页面内核）',
    }),
    reportFirstFrame: defineRpc({
      input: z.object({
        groupId: z.string().min(1),
        id: pluginIdSchema,
        version: z.string(),
        generation: z.number().int(),
      }),
      output: emptySchema,
      risk: 'safe',
      allow: [],
      describe: '页面报这个窗口里担画布的界面系统插件画出了第一帧（需求 0265，只给页面内核）',
    }),
  },
  topics: {
    registry: defineTopic({
      args: emptySchema,
      snapshot: z.array(registryEntrySchema),
      event: registryChangesSchema,
      sequence: 'host',
      describe:
        '这台 host 上登记着的插件：开场是整份（跟 welcome.plugins 一样），之后推变了的和撤掉的',
    }),
    list: defineTopic({
      args: emptySchema,
      snapshot: pluginListSchema,
      event: pluginListChangesSchema,
      sequence: 'host',
      describe: '「界面插件」页签的市场数据：装着的、总清单里能看到的、下载进度、确认卡 id',
    }),
    confirmCards: defineTopic({
      args: emptySchema,
      snapshot: z.array(confirmCardSchema),
      event: confirmCardChangesSchema,
      sequence: 'host',
      describe: '等你确认的确认卡：开场是整份，之后推变了的和撤掉的',
    }),
  },
});

/**
 * `openatelier.shell/plugins` 的方法里，页面上「界面插件」页和安全模式页用的（不含只给页面内核的 `activate`、`reportPageStart`）。
 * 页面侧的插件市场门面（`openatelier.shell/plugin-market`，需求 0283）按它转发。
 */
export type PluginMarketMethod = Exclude<
  keyof typeof pluginsContract.methods,
  'activate' | 'reportPageStart'
>;

/**
 * 页面这一侧看到的本机 host 的插件市场：`hostId` 是跟着的那台（还没连上是 null），`list` 是插件列表（还没收到开场是
 * undefined），`cards` 是等确认的确认卡。
 */
export interface PluginMarketView {
  readonly hostId: HostId | null;
  readonly list: PluginList | undefined;
  readonly cards: readonly ConfirmCard[];
}

/** 还没连上本机 host 时的插件市场：没有列表、没有确认卡。 */
export const PLUGIN_MARKET_NOT_CONNECTED: PluginMarketView = {
  hostId: null,
  list: undefined,
  cards: [],
};
