import { z } from 'zod';

/**
 * 软件更新里主进程和 host 之间交的东西（需求 0225 定，0226 用）。这两样不经协议的话题和方法：只有主进程能调，
 * 走数据目录里的 `host.sock`（开沙箱的页面连不上），见 `@openatelier/host/launcher`。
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
