import type { LocalizedText, PluginApiRange, Risk } from '@openatelier/protocol';
import type { KeyboardPlatform } from './shortcut.ts';
import type { ReleaseChannel } from './version.ts';

/**
 * 插件接口级别（需求 0106）：插件在运行时绑到的所有东西（`sdk`、`ui` 的导出，共享模块的大版本，核心服务的契约，
 * 清单格式里能写的东西）合起来的一个整数。插件能不能在这个软件上跑只看它，不看软件版本号。
 *
 * 什么时候加一：追加了任何一样（新服务或登记位置、新贡献种类、清单的新可选字段、`ctx.app` / `ctx.self` 的新字段）；
 * 删了、改了也加一，并把 {@link PLUGIN_API_MIN_LEVEL} 抬到新级别。
 *
 * 级别定在 1（第一次 beta 0.0.0-beta 时定下）：从此照上面的规矩加一。
 */
export const PLUGIN_API_LEVEL = 1;

/**
 * 插件接口级别的范围，主机内核、客户端内核各一个，都从 2 起（需求 0238）。K3 换上新的装载时删掉上面的
 * {@link PLUGIN_API_LEVEL} 和 {@link PLUGIN_API_MIN_LEVEL}。
 */
export const PLUGIN_API_LEVELS = {
  host: { level: 2, minLevel: 2 },
  page: { level: 2, minLevel: 2 },
} as const satisfies Readonly<Record<'host' | 'page', PluginApiRange>>;

/** 还认的最老一级：插件构建时的级别低于它，用到的接口已经被删改，不装。 */
export const PLUGIN_API_MIN_LEVEL = 1;

/**
 * host 起一个插件的后台半，连着失败这么多次就停下，不再自动重起，等主人「重新加载」或改启用配置（需求 0107）。
 * host 靠它停、「已安装」靠它写「本次运行不再自动重试」，是同一个数。
 */
export const PLUGIN_MAX_FAILURES = 3;

/** 插件的两半各跑在哪：前端半在页面里，后台半在 host 进程里。 */
export type PluginSide = 'client' | 'host';

/** 一个插件能 `inject` 的服务：从第几级接口起有、在哪一半能用、风险多大、给人看的一句话。 */
export interface PluginServiceInfo {
  readonly since: number;
  readonly side: readonly PluginSide[];
  /** 这个服务让插件能做的最危险的事，跟服务方法、模型命令的风险是同一套。 */
  readonly risk: Risk;
  /** 它让插件能做什么，大白话；「已安装」和以后的安装确认页直接用。 */
  readonly title: LocalizedText;
}

const BOTH_SIDES: readonly PluginSide[] = ['client', 'host'];
const CLIENT: readonly PluginSide[] = ['client'];
const HOST: readonly PluginSide[] = ['host'];

/**
 * 插件能 `inject` 的服务，唯一出处。只追加：加一项照 {@link PLUGIN_API_LEVEL} 的规矩定级别，`since` 写加完以后的
 * 级别；不删不改，真要删改照接口级别的规矩走。加载器和合规检查都读它：`inject` 了表外的名字是写错了；表里有、
 * 本机没提供的，插件等着、状态写「等待服务」。可选的服务用 cordis 的可选注入（`{ 名字: { required: false } }`），
 * 插件自己判断有没有。
 */
export const PLUGIN_SERVICES = {
  components: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '登记组件', en: 'Register components' },
  },
  cardTypes: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '在「新增卡片」里加卡片类型', en: 'Add card types to "New card"' },
  },
  chatRenderers: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: {
      'zh-CN': '决定对话里的条目和输入区控件怎么画',
      en: 'Render conversation items and composer controls',
    },
  },
  settingsTabs: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '加设置页签', en: 'Add settings tabs' },
  },
  settings: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '打开设置页', en: 'Open the settings page' },
  },
  shortcuts: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '登记在画布上哪都能按的快捷键', en: 'Register global shortcuts' },
  },
  overlays: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '弹出盖在整个窗口上的弹层', en: 'Show overlays over the window' },
  },
  filePicker: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: {
      'zh-CN': '请你选文件，或者提供文件选择器',
      en: 'Ask you to pick files, or provide the file picker',
    },
  },
  themes: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '加主题', en: 'Add themes' },
  },
  appearance: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '读现在用的主题、字体和字号', en: 'Read the current theme and fonts' },
  },
  config: {
    since: 1,
    side: BOTH_SIDES,
    risk: 'privileged',
    title: { 'zh-CN': '读设置、改设置', en: 'Read and change settings' },
  },
  hosts: {
    since: 1,
    side: CLIENT,
    risk: 'privileged',
    title: {
      'zh-CN': '连接 host，调它上面的任何服务',
      en: 'Connect to hosts and call any of their services',
    },
  },
  fs: {
    since: 1,
    side: CLIENT,
    risk: 'destructive',
    title: {
      'zh-CN': '读写这台电脑上的文件，改名、移到废纸篓',
      en: 'Read and write files on this computer, rename them, move them to the Trash',
    },
  },
  workspaces: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '列出、打开工作目录', en: 'List and open workspaces' },
  },
  agents: {
    since: 1,
    side: CLIENT,
    risk: 'privileged',
    title: { 'zh-CN': '开对话、给 agent 发消息', en: 'Start conversations and message agents' },
  },
  conversations: {
    since: 1,
    side: CLIENT,
    risk: 'privileged',
    title: { 'zh-CN': '读对话、发消息', en: 'Read conversations and send messages' },
  },
  open: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '在画布上打开别的东西', en: 'Open things on the canvas' },
  },
  app: {
    since: 1,
    side: BOTH_SIDES,
    risk: 'read',
    title: {
      'zh-CN': '读软件的版本和通道；后台半还能拿到私有工作目录和密钥文件的位置',
      en: 'Read the app version and channel; on the host, also where private workspaces and secrets are',
    },
  },
  self: {
    since: 1,
    side: BOTH_SIDES,
    risk: 'read',
    title: { 'zh-CN': '读插件自己的 id 和版本', en: 'Read its own id and version' },
  },
  installedPlugins: {
    since: 1,
    side: CLIENT,
    risk: 'read',
    title: {
      'zh-CN': '看这页上装了哪些插件、各在什么状态',
      en: 'See the plugins on this page and their states',
    },
  },
  remote: {
    since: 1,
    side: HOST,
    risk: 'privileged',
    title: {
      'zh-CN': '在 host 上跑后台代码、提供服务',
      en: 'Run code on the host and provide services',
    },
  },
  clipboard: {
    since: 1,
    side: CLIENT,
    risk: 'safe',
    title: { 'zh-CN': '往剪贴板里写文字', en: 'Write text to the clipboard' },
  },
  state: {
    since: 1,
    side: BOTH_SIDES,
    risk: 'safe',
    title: {
      'zh-CN': '记住自己的东西（只在这台电脑上）',
      en: 'Remember its own data on this computer',
    },
  },
} as const satisfies Readonly<Record<string, PluginServiceInfo>>;

/** 一个能 `inject` 的服务名，见 {@link PLUGIN_SERVICES}。 */
export type PluginServiceName = keyof typeof PLUGIN_SERVICES;

/** 是不是 {@link PLUGIN_SERVICES} 里的服务名。 */
export function isPluginServiceName(name: string): name is PluginServiceName {
  return Object.hasOwn(PLUGIN_SERVICES, name);
}

/**
 * `ctx.app`：软件自己的信息，前端半和后台半都有。由入口在启动时给（版本和通道由构建写进去）；插件不从入口拿选项，
 * 也不读入口留的全局。
 */
export interface AppInfo {
  /** 软件的完整版本号，比如 `0.4.0-beta`；本机构建带 `+<提交号>`。 */
  readonly version: string;
  readonly channel: ReleaseChannel;
  /** 这个软件的插件接口级别，就是 {@link PLUGIN_API_LEVEL}。 */
  readonly api: number;
  /** 这一半跑在的系统按哪种键盘认：页面里是用户这台电脑，host 上是 host 那台。改快捷键改的是这个系统的那张表。 */
  readonly keyboardPlatform: KeyboardPlatform;
  /**
   * 核心约定的两个位置：私有工作目录和密钥文件。只有后台半有：前端半读它会抛错。`secrets` 以后有了 `ctx.secrets`
   * 按废弃流程撤掉。
   */
  readonly paths: { readonly privateWorkspaces: string; readonly secrets: string };
}

/** `ctx.self`：插件自己是谁。由加载器按清单挂到插件的 fiber 上，插件不能自报。 */
export interface PluginSelf {
  readonly id: string;
  /** 这个插件的完整版本号，跟软件一样带通道。 */
  readonly version: string;
  /**
   * host 上这个插件的私有目录（`$OPENATELIER_HOME/data/<插件 id>/`），放大文件和缓存，升级不丢。只有后台半有：
   * 前端半读它会抛错。
   */
  readonly dataDir: string;
}

/**
 * 一个插件现在的状态，只追加：`running` 起好了；`disabled` 主人停用了；`incompatible` 跟这个软件对不上（清单格式、接口
 * 级别），写明要什么；`failed` 清单写错、代码装不上或 `apply` 抛错；`waiting` 要的服务还没有；`safe-mode` 安全模式下
 * 没起的第三方插件。host 和页面用同一套。
 */
export const PLUGIN_STATES = [
  'running',
  'disabled',
  'incompatible',
  'failed',
  'waiting',
  'safe-mode',
] as const;

/** 插件的状态，见 {@link PLUGIN_STATES}。 */
export type PluginState = (typeof PLUGIN_STATES)[number];

// host 让插件的前端半停着的状态：主人停用了，或者安全模式下第三方插件不起
const STOPPED_BY_HOST: readonly string[] = ['disabled', 'safe-mode'];

/**
 * host 报的这个状态是不是它让插件停着：`disabled`、`safe-mode`。页面看到这两种就停插件的前端半，其余状态（`failed`、
 * `waiting`、`incompatible`）后台半的毛病不拖垮前端半；界面也据此认出「前端停着是 host 让的」，不当成两边对不上。
 * 状态是 host 报来的任意字符串，不认识的不算。
 */
export function isStoppedByHost(state: string): boolean {
  return STOPPED_BY_HOST.includes(state);
}

/** 是不是本机认得的插件状态；host 可能报更新的值，界面碰到不认识的显示「未知（<值>）」。 */
export function isPluginState(value: string): value is PluginState {
  return PLUGIN_STATES.some((state) => state === value);
}

/**
 * 插件的角色：出厂清单里写的 `system`（设置分在「系统」，不能停用）、`builtin`（随软件出厂，能停用），
 * 不在出厂清单里的是 `third-party`。是软件认的，插件不能自报。
 */
export const PLUGIN_ROLES = ['system', 'builtin', 'third-party'] as const;

/** 插件的角色，见 {@link PLUGIN_ROLES}。 */
export type PluginRole = (typeof PLUGIN_ROLES)[number];

/** 是不是本机认得的插件角色；host 可能报更新的值，界面碰到不认识的显示「未知（<值>）」。 */
export function isPluginRole(value: string): value is PluginRole {
  return PLUGIN_ROLES.some((role) => role === value);
}

/** 框架按调用方 fiber 识别出的插件身份；服务权限检查共用，插件不能自报。 */
export interface PluginCaller {
  readonly id: string;
  readonly role: PluginRole;
}

/**
 * 诊断的种类，只追加；协议里收的是开放字符串，页面按码选文案、把 `params` 填进去，不认识的码原样显示。
 * 清单的：
 * - `unknown-field`：本机不认识的字段，跳过了（`field`）
 * - `unknown-contribution-kind`：本机不认识的贡献种类，跳过了（`kind`）
 * - `undeclarable-contribution-kind`：这一类由运行时记下，不在源清单里写，跳过了（`kind`）
 * - `contribution-above-api`：用了第 `since` 级才有的贡献种类，`engines.api` 却没提上去（`kind`、`since`）
 * - `unknown-value`：开放集合里本机不认识的值，跳过了（`field`、`value`）
 * - `invalid-manifest`：清单写错了：读不出、用了保留字段、认识的字段或贡献项不合 schema（`field`、`message`）
 * - `format-too-new`：清单格式比软件新，要更新软件（`format`、`supported`）
 * - `format-too-old`：清单格式太老、本机没有转换（`format`）
 * 兼容和身份：
 * - `api-too-new`：要的插件接口级别比本机高，要更新软件（`required`、`available`）
 * - `api-too-old`：构建时的插件接口级别低于本机还认的最老一级，要更新插件（`built`、`minimum`）
 * - `reserved-namespace`：不在出厂清单里，却用了 `openatelier.` 开头的 id（`id`）
 * 起的时候：
 * - `load-failed`：代码 import 失败、模块形状不对（`message`）
 * - `apply-failed`：`apply` 抛错（`message`）
 * - `missing-service`：`inject` 了本机没有的服务，可能要更新软件（`service`）
 * - `waiting-for-service`：要的服务本机有、现在没人提供（`services`，逗号分开）
 * - `service-not-owned`：后台半提供了不归它的服务名（`service`）
 * - `system-cannot-disable`：`system` 角色的插件写了停用，不生效
 * 登记的：
 * - `undeclared-component`：登记了清单里没声明的组件，被拒了（`type`）
 * - `declared-not-registered`：清单里声明了、起好后没登记的组件（`type`）
 * 插件仓的（需求 0239）：
 * - `crashed-during-trial`：上次 host 崩在这一版试用中（`version`）
 * - `files-tampered`：版本目录里的文件被改过、少了、多了、是符号链接、路径不合规或重名，不加载（`reason`：`file-hash`、
 *   `missing-file`、`extra-file`、`symlink`、`bad-path`、`duplicate`、`bad-manifest`、`missing-directory`、`not-this-plugin`；有关的文件在 `file`）
 * - `bad-signature`：`plugin.sig` 不是签名文件的格式，或者核不过，不加载
 * 装和导入时核包的（需求 0241）：
 * - `bad-package`：包坏了，不装（`reason`：拆包时的 `bad-zip`、`bad-path`、`symlink`、`special-file`、`duplicate`、
 *   `too-large`、`too-many-files`，核文件时的 `file-hash`、`missing-file`、`extra-file`、`bad-manifest`……；有关的条目在 `file`）
 * - `package-mismatch`：包跟总清单的条目对不上（`field`：`file`、`sha256`、`id`、`version`、`fingerprint`、`kind`）
 * - `impostor`：id 以 `openatelier.` 开头，却没有我们的签名（冒用官方 id）
 * - `system-not-trusted`：写了 `kind: system`，可我们的签名、总清单里是系统插件这两条不全（本地导入的系统插件也是它）
 * 检索的（需求 0244，装不了的原因；接口级别不够照旧用 `api-too-new`、`api-too-old`）：
 * - `app-too-old`：这一版要更新的软件，要先把软件更新到 `minApp` 以上（`minApp`）
 * - `no-package-for-platform`：这一版没有给这台机器的包（`platform`）
 * - `missing-system-plugin`：要的系统插件本机没装够版本，总清单里也没有够版本的（`id`、`minVersion`）
 */
export const PLUGIN_DIAGNOSTIC_CODES = [
  'unknown-field',
  'unknown-contribution-kind',
  'undeclarable-contribution-kind',
  'contribution-above-api',
  'unknown-value',
  'invalid-manifest',
  'format-too-new',
  'format-too-old',
  'api-too-new',
  'api-too-old',
  'reserved-namespace',
  'load-failed',
  'apply-failed',
  'missing-service',
  'waiting-for-service',
  'service-not-owned',
  'system-cannot-disable',
  'undeclared-component',
  'declared-not-registered',
  'crashed-during-trial',
  'files-tampered',
  'bad-signature',
  'bad-package',
  'package-mismatch',
  'impostor',
  'system-not-trusted',
  'app-too-old',
  'no-package-for-platform',
  'missing-system-plugin',
] as const;

/** 诊断的种类，见 {@link PLUGIN_DIAGNOSTIC_CODES}。 */
export type PluginDiagnosticCode = (typeof PLUGIN_DIAGNOSTIC_CODES)[number];

/** 是不是本机认得的诊断码；host 可能报更新的码，界面碰到不认识的原样显示。 */
export function isPluginDiagnosticCode(value: string): value is PluginDiagnosticCode {
  return PLUGIN_DIAGNOSTIC_CODES.some((code) => code === value);
}

/** 给插件记的一条诊断：「已安装」详情里列出来。 */
export interface PluginDiagnostic {
  readonly code: PluginDiagnosticCode;
  readonly params?: Readonly<Record<string, string | number>>;
}
