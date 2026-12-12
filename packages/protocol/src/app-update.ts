import { z } from 'zod';
import { defineRpc, defineService, defineTopic, emptySchema } from './contract.ts';
import { appChangeSchema } from './release-index.ts';

/**
 * 软件更新（需求 0225）：页面经 `openatelier.shell/app-update` 的话题看状态、调检查和下载；主进程和 host 之间另有几样（换包结果、装前再问一次、
 * 启动时交给 host 的上下文），只有主进程能调，走数据目录里的 `host.sock`（开沙箱的页面连不上），见 `@openatelier/host/launcher`。
 */

export const APP_INSTALL_RESULT_FORMAT = 1;

/**
 * 换包的结果：换包脚本每次结束都写进 `app-updates/swap-result.json`，主进程下次启动读到后交给 host 记下（`recordInstallResult`），
 * 状态里的「上次结果」也是它。`install` 是装新版，`swap-back` 是手动回到上一个版本；`aborted` 是什么包都没动就停了。
 */
export const appInstallResultSchema = z
  .object({
    format: z.literal(APP_INSTALL_RESULT_FORMAT),
    mode: z.enum(['install', 'swap-back']),
    outcome: z.enum(['aborted', 'installed', 'rolled-back']),
    /** 换之前在用的完整版本号。 */
    from: z.string(),
    /** 要换上的完整版本号。 */
    to: z.string(),
    /** 中止、退回的原因，给人看的一句话；`aborted`、`rolled-back` 一定有，界面要显示它。 */
    reason: z.string().optional(),
    at: z.string(),
  })
  .refine((result) => result.outcome === 'installed' || result.reason !== undefined, {
    message: '中止、退回的结果要写原因',
    path: ['reason'],
  });

/**
 * 装之前再问一次（`confirmInstall`）的回答：`install` 可以装；`withdrawn` 这一版被撤回了；`newer` 出了更新的一版；
 * `unreachable` 拿不到最新的总清单（断网），按上次核过的装。
 */
export const installConfirmationSchema = z.object({
  verdict: z.enum(['install', 'withdrawn', 'newer', 'unreachable']),
  reason: z.string().optional(),
});

/**
 * 软件换包前关插件队列（`holdPlugins`，需求 0258）的回答：`held` 关上了，之后排到的插件换上等着；`busy` 有插件正在换，
 * 没关，这次不装。
 */
export const pluginHoldReplySchema = z.object({ answer: z.enum(['held', 'busy']) });

/** 「上一个版本」：留在 `app-updates/previous/` 里的那一版，退回前要告诉用户版本和画布格式号。 */
export const previousReleaseSchema = z.object({
  version: z.string(),
  canvasFormat: z.number().int(),
});

/** 换包的结果，见 {@link appInstallResultSchema}。 */
export type AppInstallResult = z.output<typeof appInstallResultSchema>;
/** 装之前再问一次的回答，见 {@link installConfirmationSchema}。 */
export type InstallConfirmation = z.output<typeof installConfirmationSchema>;
/** 关插件队列的回答，见 {@link pluginHoldReplySchema}。 */
export type PluginHoldAnswer = z.output<typeof pluginHoldReplySchema>['answer'];
/** 「上一个版本」，见 {@link previousReleaseSchema}。 */
export type PreviousRelease = z.output<typeof previousReleaseSchema>;

/**
 * 换到画布格式号是 `target` 的那一版，画布布局会不会清空：跟现在这一版的格式号（`current`）不一样就清空，那边按全局规矩
 * 当没有（设计第 9.3 节）。浮岛的确认卡和主进程的「回到上一个版本…」对话框都按它说。
 */
export function willClearCanvas(target: number, current: number): boolean {
  return target !== current;
}

/** 证书的 SHA-1 指纹：40 位十六进制（signing.json 里是大写，codesign 打出来是小写，都认）。 */
const CERTIFICATE_SHA1_PATTERN = /^[0-9a-f]{40}$/i;

/**
 * 主进程拉起 host 时经 `OPENATELIER_UPDATE_CONTEXT`（一行 JSON）交给它的：软件认的那一把清单公钥和那一张证书（构建时从
 * signing.json 抄进 app.json）、运行中的应用是谁、「上一个版本」。没有这个变量（开发版、测试 host）就不查更新。
 */
export const appUpdateContextSchema = z.object({
  /** Ed25519 原始 32 字节的 base64（signing.json 的 `indexPublicKey`）。 */
  indexPublicKey: z.string(),
  /**
   * 签名证书的 SHA-1 指纹（signing.json 的 `certificateSha1`）：新包要满足「包名 + 这张证书」才装。拼不出身份的上下文
   * 整份不认、不查更新，不退化成「不核身份」。
   */
  certificateSha1: z
    .string()
    .regex(CERTIFICATE_SHA1_PATTERN, '证书指纹不是 40 位十六进制，拼不出新包要满足的身份'),
  /**
   * 去哪查：正式包永远是 `https://github.com`（`RELEASE_SITE_URL`）；测试包换成本机的假 GitHub。换地址的测试开关在
   * 主进程里，正式构建时整个裁掉（apps/desktop/src/test-hooks.ts），host 不读任何测试变量。
   */
  baseUrl: z.url({ protocol: /^https?$/ }),
  /** 运行中的 `.app`：核新包的身份、看能不能就地换包。 */
  appBundle: z.string(),
  appName: z.string(),
  bundleId: z.string(),
  previous: previousReleaseSchema.optional(),
});

/** 发现的新版本：确认卡和更新面板要的都在这里。 */
export const appReleaseSchema = z.object({
  version: z.string(),
  /** zip 的字节数。 */
  size: z.number().int().nonnegative(),
  publishedAt: z.string(),
  /** 从你现在用的这版到它之间改到软件的那几次合并，最新的在前。 */
  changes: z.array(appChangeSchema),
  /** 它的画布存储格式号；跟现在的不一样，装上后画布布局会清空。 */
  canvasFormat: z.number().int(),
});

/**
 * 更新走到哪一步（状态照 yyvpn 的更新服务，多一个「不查」和「位置不对」）。没有「安装中」：装在主进程做，host 不知道，
 * 点了「重启并安装」到应用退出之间由页面自己显示。
 */
export const appUpdatePhaseSchema = z.enum([
  /**
   * 不查更新，`problem` 写原因：开发版、本机打的 alpha 包、ad-hoc 签的包（`app.json` 的 `releaseKeys` 是 null）、
   * 主进程交来的上下文不对。
   */
  'disabled',
  'idle',
  'checking',
  'upToDate',
  /** 发现了新版本，`release` 是它。 */
  'available',
  /** 正在下 `release`，`progress` 是进度。 */
  'downloading',
  /** `release` 下好、核过了，等你点「重启并安装」。 */
  'ready',
  /**
   * 失败，`problem` 写原因。**不带 `release` 是检查失败**，不能重试，再查一次就行；**带着 `release` 是下载或核对失败**，
   * 可以 `retry`。
   */
  'failed',
  /** 应用放的位置换不了包，只提示：`blockedBy` 是哪种，`problem` 是给人看的那句话。 */
  'blocked',
]);

/**
 * 换不了包的几种位置（设计第 8.1 节），界面按它给不同的按钮：`translocated` 在系统的临时位置跑（没拖进「应用程序」），
 * 给「在访达里显示」；`notWritable` 所在目录写不进或者挪不动，给 release 页面链接去手动下载；`otherVolume` 装在别的磁盘上，
 * 只提示拖回「应用程序」。
 */
export const appInstallBlockSchema = z.enum(['translocated', 'notWritable', 'otherVolume']);

/** `openatelier.shell/app-update` 的 `state` 话题的整份状态。每次变化推一份新的整份。 */
export const appUpdateStateSchema = z.object({
  phase: appUpdatePhaseSchema,
  /** 正在用的完整版本号。 */
  current: z.string(),
  /** 发现的、正在下的、下好的那一版；失败时带着它就能重试。 */
  release: appReleaseSchema.optional(),
  /** 下载进度，字节。 */
  progress: z
    .object({ received: z.number().int().nonnegative(), total: z.number().int().nonnegative() })
    .optional(),
  /**
   * 不查、失败、位置不对的原因，给人看的一句话。不带「检查失败：」「更新失败：」这类前缀：失败时界面按带不带 `release`
   * 自己加（设计第 9.2 节）。
   */
  problem: z.string().optional(),
  /** 位置不对是哪一种，只在 `phase` 是 `blocked` 时有。 */
  blockedBy: appInstallBlockSchema.optional(),
  /** 一次性的提示：比如「已下好的 0.3.1-beta 被撤回了：<原因>」；`dismiss` 以后没有。 */
  notice: z.string().optional(),
  lastCheckedAt: z.string().optional(),
  /** 正在用的这一版被撤回了：原因。 */
  withdrawnCurrent: z.object({ reason: z.string() }).optional(),
  /** 「上一个版本」：没有就不能退回。 */
  previous: previousReleaseSchema.optional(),
  /** 上一次换包的结果，下次启动给提示用；`dismiss` 以后没有。 */
  lastResult: appInstallResultSchema.optional(),
});

/** 主进程交给 host 的上下文，见 {@link appUpdateContextSchema}。 */
export type AppUpdateContext = z.output<typeof appUpdateContextSchema>;
/** `openatelier.shell/app-update` 的 `state` 话题的数据，见 {@link appUpdateStateSchema}。 */
export type AppUpdateState = z.output<typeof appUpdateStateSchema>;
/** 一个可更新的版本，见 {@link appReleaseSchema}。 */
export type AppRelease = z.output<typeof appReleaseSchema>;
/** 换不了包的哪种位置，见 {@link appInstallBlockSchema}。 */
export type AppInstallBlock = z.output<typeof appInstallBlockSchema>;

/**
 * 软件更新（核心服务，只有 host 自己能提供）：查 GitHub 上的总清单、下载、核对。装和退回不在这里，由 Mac 客户端的
 * 主进程做（只有你在窗口里点了才装）。
 */
export const appUpdateContract = defineService('openatelier.shell/app-update', {
  version: '1.0',
  title: { 'zh-CN': '软件更新', en: 'App updates' },
  allow: ['system'],
  methods: {
    check: defineRpc({
      input: z.object({ isManual: z.boolean() }),
      output: emptySchema,
      risk: 'read',
      describe:
        '马上查一次。手动查的结果都写进状态（已经是最新、失败原因）；定时查的只在有新版本时改状态。不查（disabled）、正在查、下载中时什么都不做直接返回；位置不对（blocked）时先再看一次位置，好了就接着查',
    }),
    download: defineRpc({
      input: emptySchema,
      output: emptySchema,
      risk: 'safe',
      // 维护者定的「点了『更新』才下载」：下载是要用户亲手点的那一步（需求 0245）
      requiresGesture: true,
      describe: '下载发现的新版本并核对，进度和结果经 state 话题推。没有可下的版本回 CONFLICT',
    }),
    cancelDownload: defineRpc({
      input: emptySchema,
      output: emptySchema,
      risk: 'safe',
      describe: '停下正在下的，回到「有新版本」；已经下的部分留着，下次接着下',
    }),
    retry: defineRpc({
      input: emptySchema,
      output: emptySchema,
      risk: 'safe',
      describe: '下载或核对失败后重下同一版。没有失败过的版本回 CONFLICT',
    }),
    skip: defineRpc({
      input: z.object({ version: z.string() }),
      output: emptySchema,
      risk: 'safe',
      describe: '跳过这一版：不再提示它，直到有更新的版本。正在下载时回 CONFLICT，先取消再跳过',
    }),
    dismiss: defineRpc({
      input: emptySchema,
      output: emptySchema,
      risk: 'safe',
      describe:
        '「已经是最新」和不带版本的「失败」回到 idle；一次性的提示（notice）和上次换包的结果（lastResult）一并清掉',
    }),
  },
  topics: {
    state: defineTopic({
      args: emptySchema,
      snapshot: appUpdateStateSchema,
      event: appUpdateStateSchema,
      sequence: 'host',
      describe: '软件更新走到哪一步：开场和每次变化都是整份',
    }),
  },
});
