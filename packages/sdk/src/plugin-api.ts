import type { PluginApiRange, PluginKind } from '@openatelier/protocol';
import type { KeyboardPlatform } from './shortcut.ts';
import type { ReleaseChannel } from './version.ts';

/**
 * 插件接口级别的范围，主机内核、页面内核各一个，都从 2 起（需求 0238）：插件在运行时绑到的所有东西（`sdk`、`ui` 的导出、
 * 共享模块的大版本、内核服务的契约、清单格式里能写的东西）合起来一个整数。插件能不能在这个软件上跑只看它，不看软件版本号。
 * 追加了任何一样就把那一侧的 `level` 加一；删了、改了也加一，并把 `minLevel` 抬到新级别。两次发版之间不管合进几份追加，
 * 那一侧只涨一次（同一个级别还没发出去，后合的看到已经涨过就不再涨）；删了、改了的照样把 `minLevel` 抬到这一级。
 * 页面那一侧 2 → 3：`ui` 加了指针拖动、动效、元素尺寸、贴边弹出物（需求 0263）。minLevel 3：ui 图标改名（换成甲，需求 0272），也覆盖 sdk 删 SHELL_SHORTCUTS（0264）。
 * 第 3 级还没发出去，后合进来的都算在这一级里、不再涨：0281 加了 `ctx.prefs`、清单命令的 `layer` 和 `appMenu`、`overlays` 的「盖着」，
 * 删了页面侧 `storage` 服务的 `tabNotice`（0273 加的）；0287 从颜色清单里删了 `project-tint`、`canvas-edge`（旧外壳的颜色，
 * 主题要给的颜色、插件能 `var(--oa-…)` 用的令牌都少了这两个），ui 的设置零件换了一套（删了 `SettingsTitle`、`SettingsPanel(s)`、
 * `SettingsTable*`、`SettingsFontPicker`，加了 `SettingsSection`、`SettingsDrillRow`、`SegmentedControl`、`NumberStepper`）；
 * 0292 又删了 ui 的 `ChangedDot`、`SettingsList`、`SettingsListItem`（快捷键页换成一层，没人再用），`SettingsSection` 的标题
 * 可以不给，ui 加了 `settingsScrollerOf`（设置一层里真正在滚的框），sdk 加了 `shortcutCapsOf`、`heldModifierCapsOf`（键帽一格
 * 一个键），快捷键清单的 `CatalogedShortcut` 带上 `isCoverable`（查两条键撞不撞）；0271 加了停用原因
 * `PLUGIN_DISABLED_REASONS`、诊断码 `fallback-bundled`、`fallback-none`（换回了软件自带的、没得换），可以不给的颜色令牌
 * `plate-*`（「界面插件」页图标的底板）；0297 给 ui 的 `SettingsDrillRow` 加了可选的行首图标
 * `icon` 和 `rowId`；0299 删了 ui 的 `SettingsNextProvider`、`useIsOpenNext`（设置一次一层以后标不出东西）和入口的
 * `downloadPercentOf`，外壳命令的声明和快捷键清单的 `CatalogedShortcut` 加了 `isCaughtByWindow`（窗口先截下的键，全屏）；
 * 0304 给 ui 的 `SettingsRow` 加了可选的 `isSingleLine`（控件不换到下一行），删了悬停一行出的「{ }」（`configKey` 只剩右键菜单拷贝）和 `SettingsSection` 的 `onResetAll`（没有页再出「全部恢复默认」）。
 */
export const PLUGIN_API_LEVELS = {
  host: { level: 2, minLevel: 2 },
  page: { level: 3, minLevel: 3 },
} as const satisfies Readonly<Record<'host' | 'page', PluginApiRange>>;

/**
 * host 起一个插件的后台部分，连着失败这么多次判起不来：不再自动重起，按插件仓状态机第 6 条处理（试用版换回上一个，别的记成
 * 「有问题，已停用」，设计第 10.6 节），等主人在「界面插件」里重新加载或回到上一个版本。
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

/** 框架按调用方 fiber 识别出的插件身份；服务权限检查共用，插件不能自报。 */
export interface PluginCaller {
  readonly id: string;
  readonly kind: PluginKind;
}

/**
 * 诊断的种类（协议 2 发布以后只追加）；协议里收的是开放字符串，页面按码选文案、把 `params` 填进去，不认识的码原样显示。
 * 清单的：
 * - `invalid-manifest`：清单写错了：读不出、用了保留字段、认识的字段或贡献项不合 schema（`field`、`message`）
 * 兼容和身份：
 * - `api-too-new`：要的插件接口级别比本机高，要更新软件（`required`、`available`）
 * - `api-too-old`：构建时的插件接口级别低于本机还认的最老一级，要更新插件（`built`、`minimum`）
 * 起的时候：
 * - `load-failed`：代码 import 失败、模块形状不对（`message`）
 * - `apply-failed`：`apply` 抛错（`message`）
 * 登记的：
 * - `undeclared-component`：登记了清单里没声明的组件，被拒了（`type`）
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
 * - `no-package-for-platform`：这一版没有给这台机器的包（`platform`）；本地导入的包是给别的平台打的，另带 `built`（需求 0256）
 * - `missing-system-plugin`：要的系统插件本机没装够版本，总清单里也没有够版本的（`id`、`minVersion`）
 * 装、更新、退回时整包核的（需求 0254，确认卡的 `problems`）：
 * - `service-missing`：硬依赖的服务装好以后没人提供（`service`、`wanted`）
 * - `service-not-allowed`：服务的提供方不给这种插件用（`service`、`kind`）
 * - `service-too-old`：提供的服务版本不够（`service`、`wanted`、`provided`）
 * - `extension-point-missing`：要插的口子没人开（`point`、`wanted`）
 * - `extension-point-too-old`：要插的口子版本不够（`point`、`wanted`、`provided`）
 * - `dependency-upward`：硬依赖往上指，用了比自己高一层的插件的服务（`service`、`providerKind`）
 * - `version-conflict`：插件仓里已经有同一个版本号、内容不一样的（`version`）
 * 本地导入的（需求 0256）：
 * - `already-installed`：要导入的包跟现在用的版本号、内容都一样，没什么可导入的
 * 插件提示的（需求 0254、0256，跟着插件列表推，`problem.code`；host-core 的 `NOTICE_CODES` 按名字取它们）：
 * - `fallback`：系统插件现在用的这一版起不来、或加载前核出文件被改过，自动换回了上一版（`bad`、`version` 换回的那一版、`cause`）
 * - `fallback-bundled`：同上，换回的是软件自带的那一版（需求 0271；`bad`、`version`、`cause`）
 * - `fallback-none`：同上，没有能换的版本，这个插件这次缺着（需求 0271；`bad`、`cause`）
 * - `damaged`：现在用的这一版加载前没核过（文件被改过、签名不对），没加载（需求 0260；`version`、`cause` 是没核过的原因码，
 *   另带那个原因的参数）
 * - `disabled-by-problem`：自定义插件起不来，自动停用了（`cause`、`version`）
 * - `withdrawn`：现在用的这一版撤回了（`version`、`reason`）
 * - `removed`：总清单里没有了的系统插件，启动时移除了（`name`）
 * - `bundled-applied`：软件换了以后第一次启动，换上了软件自带的那一版（需求 0268；`name`、`version`，`reason` 是 `newer`
 *   自带的更新、`incompatible` 原来用的跟这个软件不兼容了）
 * - `store-reset`：插件仓的记录读不出，启动时从头重来了：之前装的插件进了废纸篓，系统插件换成了软件自带的那份（需求 0278）
 * - `uninstalled`：卸载完了（`kind`、`version`）
 * - `partial-install`：一起装时有的装上了、有的没装上（`installed`、`failed`、`cause`）
 * - `pending-trash`：有文件夹没能移进废纸篓（`count`）
 * - `app-updating`：软件正在更新，插件的换上等它完成
 * - `operation-failed`：装、更新、导入、退回、卸载没做完（`cause`）
 * - `import-rejected`：本地导入的包拆不开、核不过，没出卡（`cause` 是原因码，另带那个原因的参数）
 * 触发的（需求 0250）：
 * - `start-timeout`：触发以后没在时限里起好（`seconds`）：前端部分 import 加 `apply` 10 秒，后台部分 30 秒
 * 服务中介和扩展点的（需求 0252）：
 * - `undeclared-service`：`provide` 了清单里没声明的服务、或契约版本跟清单写的不一样（`service`）
 * - `extension-rejected`：往口子里插的一条没登记上（`point`、`entry`、`reason`，按原因另有 `by`、`kind`、`wanted`、
 *   `provided`、`message`）；运行时交了清单里没静态声明的条目时 `reason` 是 `undeclared`
 */
export const PLUGIN_DIAGNOSTIC_CODES = [
  'invalid-manifest',
  'api-too-new',
  'api-too-old',
  'load-failed',
  'apply-failed',
  'undeclared-component',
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
  'service-missing',
  'service-not-allowed',
  'service-too-old',
  'extension-point-missing',
  'extension-point-too-old',
  'dependency-upward',
  'version-conflict',
  'already-installed',
  'fallback',
  'fallback-bundled',
  'fallback-none',
  'disabled-by-problem',
  'damaged',
  'withdrawn',
  'removed',
  'bundled-applied',
  'store-reset',
  'uninstalled',
  'partial-install',
  'pending-trash',
  'app-updating',
  'operation-failed',
  'import-rejected',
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
