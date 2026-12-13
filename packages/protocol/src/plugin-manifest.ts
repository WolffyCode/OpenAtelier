import { z } from 'zod';
import {
  CONFIRM_RISKS,
  contractVersionSchema,
  isExtensionPointName,
  isServiceName,
  pluginIdOfService,
  RISKS,
  TOPIC_SEQUENCES,
} from './contract.ts';
import { displayTextSchema } from './display-text.ts';
import { isTypeId, pluginIdSchema } from './ids.ts';
import {
  OFFICIAL_PLUGIN_ID_PREFIX,
  pluginKindSchema,
  RESERVED_PLUGIN_IDS,
  uiRoleSchema,
} from './plugin-kinds.ts';
import { appChangeSchema } from './release-index.ts';
import {
  settingsContributionProblems,
  settingsContributionSchema,
  type SettingsContribution,
} from './settings-contribution.ts';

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

/** 源清单里出现就报错的保留字段：以后要用，现在不许写。`x-` 开头的自定义字段放过。 */
export const RESERVED_SOURCE_FIELDS = ['dependencies', 'permissions'] as const;

/** 自定义字段的前缀：源清单里 `x-` 开头的字段谁都不读，也不报。 */
export const CUSTOM_FIELD_PREFIX = 'x-';

// 控制字符：C0、DEL、C1，加上行分隔符、段分隔符；按码点比，不写进正则（lint 不许正则里有控制字符）
const FIRST_PRINTABLE = 0x20;
const DELETE_CHARACTER = 0x7f;
const LAST_C1_CONTROL = 0x9f;
const LINE_SEPARATOR = 0x2028;
const PARAGRAPH_SEPARATOR = 0x2029;

function isControlCode(code: number): boolean {
  const isC0 = code < FIRST_PRINTABLE;
  const isDeleteOrC1 = code >= DELETE_CHARACTER && code <= LAST_C1_CONTROL;
  return isC0 || isDeleteOrC1 || code === LINE_SEPARATOR || code === PARAGRAPH_SEPARATOR;
}

function hasControlCharacter(text: string): boolean {
  // 这些字符都在基本平面里，按 UTF-16 码元比就够
  const codes = Array.from({ length: text.length }, (_, index) => text.charCodeAt(index));
  return codes.some(isControlCode);
}

const PATH_SEPARATOR = '/';

/**
 * 是不是包里合法的文件路径（需求 0238）：相对的 POSIX 路径，每段非空、不是 `.` 或 `..`，不以 `/` 开头，不含 `\\`
 * 和控制字符，是 NFC。这些路径会被核包、加载前核、`/plugins/` 路由拼进本机路径，个人插件的包完全由外面给。
 * 重名另用 {@link firstDuplicatePluginFile} 查。
 */
export function isPluginFilePath(path: string): boolean {
  const isPlainText =
    path.length > 0 &&
    path === path.normalize('NFC') &&
    !path.includes('\\') &&
    !hasControlCharacter(path);
  if (!isPlainText) {
    return false;
  }
  return path
    .split(PATH_SEPARATOR)
    .every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/**
 * 一组包里的文件路径里，第一个跟前面重名的（按字典序挑，同一组每次报同一个）；没有重名回 `undefined`。重名按 NFC
 * 加不分大小写比：APFS 默认两样都不分，`Page.js` 和 `page.js` 在盘上是同一个文件。解包（K2）、加载前核（需求 0239）
 * 都用这一份。
 */
export function firstDuplicatePluginFile(paths: readonly string[]): string | undefined {
  const seen = new Set<string>();
  for (const path of paths.toSorted()) {
    const key = path.normalize('NFC').toLowerCase();
    if (seen.has(key)) {
      return path;
    }
    seen.add(key);
  }
  return undefined;
}

/** 包里的一个文件路径，见 {@link isPluginFilePath}。 */
export const pluginFilePathSchema = z
  .string()
  .refine(
    isPluginFilePath,
    '要写成包里的相对路径：不以 / 开头，没有 . 和 .. 段，不含 \\ 和控制字符',
  );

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

/** 命令属于哪一层（需求 0281）：`global` 在哪都能按，`card` 只对当前卡。 */
export const COMMAND_LAYERS = ['global', 'card'] as const;

/** 命令属于哪一层，见 {@link COMMAND_LAYERS}。 */
export type CommandLayer = (typeof COMMAND_LAYERS)[number];

/**
 * Mac 客户端应用菜单里会抢键的几项（需求 0281）：命令标上其中一项，它的键就从应用菜单手里截下来，交给页面。
 * 写明抢的是哪一项，审清单的一眼看得出为什么要截；菜单里再有别的项要让，往这里加。
 */
export const APP_MENU_ITEMS = ['zoomIn', 'zoomOut', 'zoomReset'] as const;

/** 应用菜单里会抢键的一项，见 {@link APP_MENU_ITEMS}。 */
export type AppMenuItem = (typeof APP_MENU_ITEMS)[number];

/** 一条命令：id、标题、默认键；属于哪一层（不写是 `global`），要不要从应用菜单手里截键。 */
export const commandEntrySchema = z.object({
  id: z.string().min(1),
  title: displayTextSchema,
  keys: z.array(z.string()).optional(),
  layer: z.enum(COMMAND_LAYERS).optional(),
  appMenu: z.enum(APP_MENU_ITEMS).optional(),
});

/** 清单里的一条命令，见 {@link commandEntrySchema}。 */
export type CommandEntry = z.infer<typeof commandEntrySchema>;

/** 一套主题：id、名字、令牌文件（包里的路径）。 */
export const themeEntrySchema = z.object({
  id: z.string().min(1),
  title: displayTextSchema,
  tokens: pluginFilePathSchema,
});

/**
 * 往扩展点里插的一条：`id` 之外的静态字段按那个口子的 `entry` 核，这里只管形状；`takes` 是要顶替的内置实现归哪个插件，
 * 在 `declared` 的口子里不写就不许占别人的位置，写了确认卡单列一行高风险。
 */
export const extensionEntrySchema = z.looseObject({
  id: z.string().min(1),
  takes: pluginIdSchema.optional(),
});

/** 要用的服务和要插的口子。 */
export const requiresSchema = z.object({
  services: z.record(serviceNameSchema, serviceRequirementSchema).optional(),
  extensionPoints: z.record(extensionPointNameSchema, contractVersionSchema).optional(),
});

const sourceManifestShape = {
  formatVersion: z.literal(SOURCE_MANIFEST_FORMAT),
  id: pluginIdSchema,
  /** 只有系统插件写 `system`；不写就是自定义插件，官方还是个人按签名算。 */
  kind: z.literal('system').optional(),
  /** 界面系统插件担哪个角色（需求 0265）：只有 `kind: system` 的能写。 */
  uiRole: uiRoleSchema.optional(),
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
      /** 往设置里挂的页、子页、节（需求 0270）：单独一栏，不算往口子里插的条目，设置读它时不叫醒插件。 */
      settingsTabs: z.array(settingsContributionSchema).optional(),
    })
    .optional(),
  /** 作者自己写的触发条件：{@link STARTUP_FINISHED_CONDITION}、`schedule:<秒>`（骨架只认格式）。 */
  activation: z.array(z.string()).optional(),
};

/** 名字是不是在这个插件自己名下：`<自己的 id>/…`。第二版没有顶替，不许声明别人名下的，也不许不带 id 的短名。 */
function isOwnName(pluginId: string, name: string): boolean {
  return pluginIdOfService(name) === pluginId;
}

interface ManifestNames {
  readonly id: string;
  readonly kind?: 'system' | undefined;
  readonly uiRole?: string | undefined;
  readonly services: readonly { readonly name: string; readonly side: 'page' | 'host' }[];
  readonly extensionPoints: readonly { readonly name: string }[];
  readonly components: readonly { readonly type: string }[];
  readonly settingsTabs: readonly SettingsContribution[];
}

/**
 * 页面侧的规矩（需求 0265）：担界面角色、在页面侧提供服务只给系统插件，别的插件写了打包、装的时候就拒，不等到 `provide` 才抛；
 * 同一个服务页面侧和 host 侧不许各有一份，门面不知道该往哪一侧发。
 */
function checkPageSideRules(manifest: ManifestNames, context: z.RefinementCtx): void {
  if (manifest.kind !== 'system') {
    if (manifest.uiRole !== undefined) {
      context.addIssue({ code: 'custom', path: ['uiRole'], message: '只有系统插件能担界面角色' });
    }
    for (const service of manifest.services.filter(({ side }) => side === 'page')) {
      context.addIssue({
        code: 'custom',
        message: `${service.name} 是页面侧的服务：只有系统插件能在页面侧提供服务`,
      });
    }
  }
  const sidesByName = new Map<string, Set<string>>();
  for (const { name, side } of manifest.services) {
    sidesByName.set(name, new Set([...(sidesByName.get(name) ?? []), side]));
  }
  for (const [name, sides] of sidesByName) {
    if (sides.size > 1) {
      context.addIssue({
        code: 'custom',
        message: `${name} 页面侧和 host 侧各声明了一份：不许同名`,
      });
    }
  }
}

// 挂到设置的哪几页开放，归设置、在它注册时核；清单这一层先把第三方挂到别人名下、进系统组这类早报出来（需求 0270）
function isOpenPageCheckedBySettings(): boolean {
  return true;
}

/**
 * 源清单、产物清单共用的规矩（需求 0238）：id 不是保留的；`kind: system` 的 id 以我们的前缀开头；提供的服务、开的口子、
 * 组件都在自己名下；保留字段没写（loose 对象留着原始的键，才看得到）。
 */
function checkManifestRules(
  manifest: ManifestNames & Readonly<Record<string, unknown>>,
  context: z.RefinementCtx,
): void {
  const { id } = manifest;
  if (RESERVED_PLUGIN_IDS.includes(id)) {
    context.addIssue({ code: 'custom', path: ['id'], message: `${id} 是保留的插件 id` });
  }
  if (manifest.kind === 'system' && !id.startsWith(OFFICIAL_PLUGIN_ID_PREFIX)) {
    context.addIssue({
      code: 'custom',
      path: ['kind'],
      message: `系统插件的 id 要以 ${OFFICIAL_PLUGIN_ID_PREFIX} 开头`,
    });
  }
  checkPageSideRules(manifest, context);
  for (const problem of settingsContributionProblems(
    manifest,
    manifest.settingsTabs,
    isOpenPageCheckedBySettings,
  )) {
    context.addIssue({
      code: 'custom',
      path: ['contributes', 'settingsTabs'],
      message: problem.message,
    });
  }
  const ownedNames = [
    ...manifest.services.map((service) => service.name),
    ...manifest.extensionPoints.map((point) => point.name),
    ...manifest.components.map((component) => component.type),
  ];
  for (const name of ownedNames.filter((each) => !isOwnName(id, each))) {
    context.addIssue({
      code: 'custom',
      message: `${name} 不在 ${id} 名下：只能提供、声明自己名下的`,
    });
  }
  for (const field of RESERVED_SOURCE_FIELDS.filter((each) => Object.hasOwn(manifest, each))) {
    context.addIssue({ code: 'custom', path: [field], message: `${field} 是保留字段，现在不许写` });
  }
}

/**
 * 清单里不认识的字段（不在 schema 里、也不是 `x-` 开头）。打包检查按它报错，装、导入的一方不管（运行时宽）；
 * 两边用这同一个判断。
 */
export function unknownManifestFields(
  manifest: Readonly<Record<string, unknown>>,
  schema: z.ZodObject,
): string[] {
  return Object.keys(manifest).filter(
    (key) => !Object.hasOwn(schema.shape, key) && !key.startsWith(CUSTOM_FIELD_PREFIX),
  );
}

/** 作者写的源清单 `plugin.json`，第 2 版。不认识的字段原样留着，由 {@link unknownManifestFields} 判。 */
export const sourceManifestSchema = z
  .looseObject(sourceManifestShape)
  .superRefine((manifest, context) => {
    checkManifestRules(
      {
        ...manifest,
        services: manifest.provides?.services ?? [],
        extensionPoints: manifest.provides?.extensionPoints ?? [],
        components: manifest.contributes?.components ?? [],
        settingsTabs: manifest.contributes?.settingsTabs ?? [],
      },
      context,
    );
  });

/**
 * 给编辑器补全、提示用的 JSON Schema（仓库里的 `packages/sdk/plugin.schema.json` 就是它，`pnpm write:plugin-schema` 写）：
 * 按打包时的严格写法，顶层不认识的字段算错、`x-` 开头的放过。
 */
export function sourceManifestJsonSchema(): Record<string, unknown> {
  return {
    ...z.toJSONSchema(sourceManifestSchema, { io: 'input' }),
    additionalProperties: false,
    patternProperties: { [`^${CUSTOM_FIELD_PREFIX}`]: {} },
  };
}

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

/** 前端部分在包里的文件（需求 0242、0269）：`page`（入口）、`style`（有 CSS 时打出来的样式，页面在 import 入口之前载入）。 */
export const PLUGIN_PAGE_FILES = { page: 'page.js', style: 'page.css' } as const;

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
  settingsTabs: z.array(settingsContributionSchema),
});

/** 静态登记，见 {@link registrationsSchema}。 */
export type Registrations = z.output<typeof registrationsSchema>;

/** 触发条件（设计第 4.2 节）的写法只在这里：host 起来、页面起来（系统插件）。 */
export const STARTUP_CONDITION = 'startup';
/** 作者写的触发条件：软件起好以后。骨架只认格式、不触发它；确认卡照它写「软件一开就在后台跑」（需求 0254）。 */
export const STARTUP_FINISHED_CONDITION = 'startupFinished';
/** 作者写的触发条件 `schedule:<秒>`：每隔这么久跑一次。骨架只认格式、不触发它；确认卡照它写（需求 0254）。 */
export const SCHEDULE_CONDITION_PREFIX = 'schedule:';
const COMPONENT_CONDITION_PREFIX = 'component:';
const EXTENSION_CONDITION_PREFIX = 'extension:';
// 内核开的口子：被查的时候不用叫醒谁（内核自己一直在）
const KERNEL_NAME_PREFIX = 'openatelier.shell/';

/** 这个组件的页签要画了。 */
export function componentCondition(componentId: string): string {
  return `${COMPONENT_CONDITION_PREFIX}${componentId}`;
}

/** 有人查这个口子里的条目。 */
export function extensionCondition(point: string): string {
  return `${EXTENSION_CONDITION_PREFIX}${point}`;
}

/** 后台部分认的条件：host 起来、host 侧的口子被查。 */
export function isHostCondition(condition: string): boolean {
  return condition === STARTUP_CONDITION || condition.startsWith(EXTENSION_CONDITION_PREFIX);
}

/** 前端部分认的条件：页面起来（系统插件，需求 0265）、组件的页签要画了、页面侧的口子被查。 */
export function isPageCondition(condition: string): boolean {
  return (
    condition === STARTUP_CONDITION ||
    condition.startsWith(COMPONENT_CONDITION_PREFIX) ||
    condition.startsWith(EXTENSION_CONDITION_PREFIX)
  );
}

/**
 * 触发条件（设计第 4.2 节，作者一般不用写）：系统插件 `startup`，组件 `component:<id>`，插进别的插件口子的 `extension:<口子>`，
 * 加上作者写的。打包写进产物清单、测试构建拼夹具的注册表都用它，只此一份。
 */
export function activationOf(
  manifest: {
    readonly kind?: string | undefined;
    readonly activation?: readonly string[] | undefined;
  },
  registrations: Pick<Registrations, 'components' | 'extensions'>,
): string[] {
  const conditions = [
    ...(manifest.kind === 'system' ? [STARTUP_CONDITION] : []),
    ...registrations.components.map((component) => componentCondition(component.type)),
    ...Object.keys(registrations.extensions)
      .filter((point) => !point.startsWith(KERNEL_NAME_PREFIX))
      .map((point) => extensionCondition(point)),
    ...(manifest.activation ?? []),
  ];
  return [...new Set(conditions)];
}

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

/** 两侧各用了第几级插件接口；没有那一侧就不写。 */
export const pluginApiUsageSchema = z.object({
  host: z.number().int().optional(),
  page: z.number().int().optional(),
});

/** 产物清单：插件包里的 `plugin.json`，打包命令从源清单和构建结果算出来，装、导入、注册都读它。 */
export const productManifestSchema = z
  .looseObject({
    ...sourceManifestShape,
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
    /** 带不带原生模块。 */
    hasNative: z.boolean(),
    platform: z.string().optional(),
    /** 存储格式的版本：换版本时比一比，对不上就回到默认（不做兼容）。 */
    formats: z.object({
      config: z.number().int().optional(),
      state: z.number().int().optional(),
      content: z.record(z.string(), z.number().int()).optional(),
    }),
    /** 包里每个文件（不含 plugin.json、plugin.sig）的 sha256。 */
    files: z.record(pluginFilePathSchema, sha256Schema),
    fingerprint: z.string().min(1),
    version: z.string().min(1),
    build: z.object({ commit: z.string(), committedAt: z.string() }),
    changes: z.array(appChangeSchema),
  })
  .superRefine((manifest, context) => {
    checkManifestRules(
      {
        ...manifest,
        // 源清单那几样也还在产物清单里，个人插件的包不经我们的打包命令，可能跟 registrations 对不上，一起查
        services: [...manifest.registrations.services, ...(manifest.provides?.services ?? [])],
        extensionPoints: [
          ...manifest.registrations.extensionPoints,
          ...(manifest.provides?.extensionPoints ?? []),
        ],
        components: [
          ...manifest.registrations.components,
          ...(manifest.contributes?.components ?? []),
        ],
        settingsTabs: manifest.registrations.settingsTabs,
      },
      context,
    );
  });

/** 产物清单，见 {@link productManifestSchema}。 */
export type ProductManifest = z.output<typeof productManifestSchema>;
