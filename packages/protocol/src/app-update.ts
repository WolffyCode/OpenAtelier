import { z } from 'zod';
import { defineRpc, defineService, defineTopic } from './contract.ts';
import { appChangeSchema } from './release-index.ts';

/**
 * 软件更新（需求 0225）：页面经 `appUpdate` 话题看状态、调检查和下载；主进程和 host 之间另有几样（换包结果、装前再问一次、
 * 启动时交给 host 的上下文），只有主进程能调，走数据目录里的 `host.sock`（开沙箱的页面连不上），见 `@openatelier/host/launcher`。
 */

export const APP_INSTALL_RESULT_FORMAT = 1;

/**
 * 换包的结果：换包脚本每次结束都写进 `app-updates/swap-result.json`，主进程下次启动读到后交给 host 记下（`recordInstallResult`），
 * 状态里的「上次结果」也是它。`install` 是装新版，`swap-back` 是手动回到上一个版本；`aborted` 是什么包都没动就停了。
 */
export const appInstallResultSchema = z.object({
  format: z.literal(APP_INSTALL_RESULT_FORMAT),
  mode: z.enum(['install', 'swap-back']),
  outcome: z.enum(['aborted', 'installed', 'rolled-back']),
  /** 换之前在用的完整版本号。 */
  from: z.string(),
  /** 要换上的完整版本号。 */
  to: z.string(),
  /** 中止、退回的原因，给人看的一句话。 */
  reason: z.string().optional(),
  at: z.string(),
});

/**
 * 装之前再问一次（`confirmInstall`）的回答：`install` 可以装；`withdrawn` 这一版被撤回了；`newer` 出了更新的一版；
 * `unreachable` 拿不到最新的总清单（断网），按上次核过的装。
 */
export const installConfirmationSchema = z.object({
  verdict: z.enum(['install', 'withdrawn', 'newer', 'unreachable']),
  reason: z.string().optional(),
});

/** 「上一个版本」：留在 `app-updates/previous/` 里的那一版，退回前要告诉用户版本和画布格式号。 */
export const previousReleaseSchema = z.object({
  version: z.string(),
  canvasFormat: z.number().int(),
});

/** 换包的结果，见 {@link appInstallResultSchema}。 */
export type AppInstallResult = z.output<typeof appInstallResultSchema>;
/** 装之前再问一次的回答，见 {@link installConfirmationSchema}。 */
export type InstallConfirmation = z.output<typeof installConfirmationSchema>;
/** 「上一个版本」，见 {@link previousReleaseSchema}。 */
export type PreviousRelease = z.output<typeof previousReleaseSchema>;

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
  /** 测试包才认测试用的更新地址。 */
  hasTestHooks: z.boolean(),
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

/** 更新走到哪一步（状态照 yyvpn 的更新服务，多一个「不查」和「位置不对」）。 */
export const appUpdatePhaseSchema = z.enum([
  /** 不查更新：开发版、本机打的 alpha 包。 */
  'disabled',
  'idle',
  'checking',
  'upToDate',
  'available',
  'downloading',
  'ready',
  'failed',
  /** 应用放的位置换不了包（临时位置、目录写不进、跨卷），只提示。 */
  'blocked',
]);

/** `appUpdate.state` 的整份状态。每次变化推一份新的整份。 */
export const appUpdateStateSchema = z.object({
  phase: appUpdatePhaseSchema,
  /** 正在用的完整版本号。 */
  current: z.string(),
  /** 发现的、正在下的、下好的那一版；失败时带着它就能重试。 */
  release: appReleaseSchema.optional(),
  /** 下载进度，字节。 */
  progress: z.object({ received: z.number(), total: z.number() }).optional(),
  /** 不查、失败、位置不对的原因，给人看的一句话。 */
  problem: z.string().optional(),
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
/** `appUpdate.state` 的数据，见 {@link appUpdateStateSchema}。 */
export type AppUpdateState = z.output<typeof appUpdateStateSchema>;
/** 一个可更新的版本，见 {@link appReleaseSchema}。 */
export type AppRelease = z.output<typeof appReleaseSchema>;

const EMPTY = z.object({});

/**
 * 软件更新（核心服务，只有 host 自己能提供）：查 GitHub 上的总清单、下载、核对。装和退回不在这里，由 Mac 客户端的
 * 主进程做（只有你在窗口里点了才装）。
 */
export const appUpdateContract = defineService('appUpdate', {
  methods: {
    check: defineRpc({
      input: z.object({ isManual: z.boolean() }),
      output: EMPTY,
      risk: 'read',
      describe:
        '马上查一次。手动查的结果都写进状态（已经是最新、失败原因）；定时查的只在有新版本时改状态。下载中不查',
    }),
    download: defineRpc({
      input: EMPTY,
      output: EMPTY,
      risk: 'safe',
      describe: '下载发现的新版本并核对，进度和结果经 state 话题推。没有可下的版本回 CONFLICT',
    }),
    cancelDownload: defineRpc({
      input: EMPTY,
      output: EMPTY,
      risk: 'safe',
      describe: '停下正在下的，回到「有新版本」；已经下的部分留着，下次接着下',
    }),
    retry: defineRpc({
      input: EMPTY,
      output: EMPTY,
      risk: 'safe',
      describe: '下载或核对失败后重下同一版。没有失败过的版本回 CONFLICT',
    }),
    skip: defineRpc({
      input: z.object({ version: z.string() }),
      output: EMPTY,
      risk: 'safe',
      describe: '跳过这一版：不再提示它，直到有更新的版本',
    }),
    dismiss: defineRpc({
      input: EMPTY,
      output: EMPTY,
      risk: 'safe',
      describe: '关掉「已经是最新」「失败」、一次性的提示和上次换包的结果',
    }),
  },
  topics: {
    state: defineTopic({
      args: EMPTY,
      snapshot: appUpdateStateSchema,
      event: appUpdateStateSchema,
      sequence: 'host',
      describe: '软件更新走到哪一步：开场和每次变化都是整份',
    }),
  },
});
