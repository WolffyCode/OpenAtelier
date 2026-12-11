import type { PluginApiRange, PluginKind } from '@openatelier/protocol';
import type { KeyboardPlatform } from './shortcut.ts';
import type { ReleaseChannel } from './version.ts';

/**
 * 插件接口级别的范围，主机内核、页面内核各一个，都从 2 起（需求 0238）：插件在运行时绑到的所有东西（`sdk`、`ui` 的导出、
 * 共享模块的大版本、内核服务的契约、清单格式里能写的东西）合起来一个整数。插件能不能在这个软件上跑只看它，不看软件版本号。
 * 追加了任何一样就把那一侧的 `level` 加一；删了、改了也加一，并把 `minLevel` 抬到新级别。
 */
export const PLUGIN_API_LEVELS = {
  host: { level: 2, minLevel: 2 },
  page: { level: 2, minLevel: 2 },
} as const satisfies Readonly<Record<'host' | 'page', PluginApiRange>>;

/**
 * host 起一个插件的后台半，连着失败这么多次就停下，不再自动重起，等主人「重新加载」或改启用配置（需求 0107）。
 * host 靠它停、「已安装」靠它写「本次运行不再自动重试」，是同一个数。
 */
export const PLUGIN_MAX_FAILURES = 3;

/**
 * `ctx.app`：软件自己的信息，两侧都有（需求 0238「设计」第 5 条，0250 落）。由入口在启动时给（版本和通道由构建写进去）；
 * 插件不从入口拿选项，也不读入口留的全局。
 */
export interface AppInfo {
  /** 软件的完整版本号，比如 `0.4.0-beta`；本机构建带 `+<提交号>`。 */
  readonly version: string;
  readonly channel: ReleaseChannel;
  /** 这一侧内核公布的插件接口级别范围：{@link PLUGIN_API_LEVELS} 里这一侧的那一项。 */
  readonly pluginApi: PluginApiRange;
  /** 这一侧跑在的系统按哪种键盘认：页面里是用户这台电脑，host 上是 host 那台。改快捷键改的是这个系统的那张表。 */
  readonly keyboardPlatform: KeyboardPlatform;
}

/** 后台部分的 `ctx.paths`：核心约定的位置。前端部分没有。 */
export interface HostPaths {
  /** 不带目录新建的对话放在它下面，一个对话一个子目录。 */
  readonly privateWorkspaces: string;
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

/** 框架按调用方 fiber 识别出的插件身份；服务权限检查共用，插件不能自报。 */
export interface PluginCaller {
  readonly id: string;
  readonly kind: PluginKind;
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
 * 触发的（需求 0250）：
 * - `start-timeout`：触发以后没在时限里起好（`seconds`）：前端部分 import 加 `apply` 10 秒，后台部分 30 秒
 * 服务中介和扩展点的（需求 0252）：
 * - `undeclared-service`：`provide` 了清单里没声明的服务、或契约版本跟清单写的不一样（`service`）
 * - `extension-rejected`：往口子里插的一条没登记上（`point`、`entry`、`reason`，按原因另有 `by`、`kind`、`wanted`、
 *   `provided`、`message`）；运行时交了清单里没静态声明的条目时 `reason` 是 `undeclared`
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
  'start-timeout',
  'undeclared-service',
  'extension-rejected',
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
