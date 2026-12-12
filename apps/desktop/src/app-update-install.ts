import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { confirmAppInstall, holdPlugins, releasePlugins } from '@openatelier/host/launcher';
import {
  appUpdatePaths,
  installBlockOf,
  TRASH_PREFIX,
  verifyAppPackage,
} from '@openatelier/host-core/app-update-install';
import type { InstallConfirmation, PluginHoldAnswer, PreviousRelease } from '@openatelier/protocol';
import { isFullVersion } from '@openatelier/sdk';
import type { InstallGate } from './install-gate.ts';
import { swapScriptIn } from './packaged-layout.ts';

/**
 * 装软件更新、回到上一个版本（需求 0226，设计第 8.1～8.3 节）：主进程先判能不能装、关上插件的操作队列（需求 0258）、
 * 再问一次 host、再核一遍包，都过了给出换包脚本的参数；退出前把脚本拷到包外独立拉起，换包由它做。界面在 0227。
 */

/** 换包脚本等多久：等旧版退出、等 host 放开锁，等新版报告起好。 */
interface RelayTimings {
  readonly exitWaitSeconds: number;
  readonly healthWaitSeconds: number;
}

/** 等旧版退出、等 host 放开锁 60 秒（照 yyvpn，它测过够）；新版 90 秒内要报起好，跟插件的试用期一样。 */
const RELAY_TIMINGS: RelayTimings = { exitWaitSeconds: 60, healthWaitSeconds: 90 };

/** 这一次起换包脚本：等哪个进程退出、等多久。 */
export interface RelayRun {
  readonly oldPid: number;
  readonly timings: RelayTimings;
}
const RANDOM_BYTES = 8;

/** 装、退回都要知道的：这台机器上运行中的这个应用。 */
export interface RunningApp {
  readonly hostHome: string;
  readonly appName: string;
  readonly bundleId: string;
  readonly version: string;
  /** 运行中的应用包，`…/<应用名>.app`：装在哪就换在哪。 */
  readonly appBundle: string;
  /** 运行中应用的 Resources 目录，换包脚本在里面。 */
  readonly resources: string;
  /** 窗口数据目录里的单实例锁，换包脚本据此认「还有别的窗口」。 */
  readonly singletonLock: string;
  readonly updateLog: string;
  /** 测试包里换包脚本直接执行主程序（见 test-hooks.ts）；正式包永远是 false。 */
  readonly isLaunchedDirectly: boolean;
  /**
   * 新包、「上一个」要满足的身份（host-core 的 `appRequirementOf` 拼的那种）。认不出能认新包的身份（没签名的、
   * ad-hoc 签的只认自己这一版）是 undefined：不装。
   */
  readonly requirement: string | undefined;
  readonly log: (message: string) => void;
}

/** 换包脚本的参数，主进程按 appUpdatePaths 算好，脚本自己不拼名字。 */
export interface RelayPlan {
  readonly mode: 'install' | 'swap-back';
  readonly newApp: string;
  readonly from: string;
  readonly to: string;
}

/** 能不能装：装不了给出原因（交给界面），装得了给出换包脚本的参数。 */
export type InstallDecision =
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'ready'; readonly relay: RelayPlan };

function refused(reason: string): InstallDecision {
  return { kind: 'refused', reason };
}

async function confirmationOf(app: RunningApp, version: string): Promise<InstallConfirmation> {
  try {
    return await confirmAppInstall(app.hostHome, version);
  } catch (error) {
    // 撤回本来就是尽力而为：host 不回、断网都按上次核过的装，不能因为这个就装不了
    app.log(`装之前没能再问一次 host：${messageOf(error)}`);
    return { verdict: 'unreachable' };
  }
}

/** 再问一次 host（设计第 8.2 节第 2 步）：撤回了、有更新的给出原因；能装、问不到是 undefined。 */
async function withdrawalRefusal(app: RunningApp, version: string): Promise<string | undefined> {
  const confirmation = await confirmationOf(app, version);
  if (confirmation.verdict === 'withdrawn') {
    return `${version} 已撤回：${confirmation.reason ?? '没写原因'}`;
  }
  if (confirmation.verdict === 'newer') {
    return confirmation.reason ?? `${version} 之后又出了更新的版本`;
  }
  if (confirmation.verdict === 'unreachable') {
    app.log(`拿不到最新的总清单，按上次核过的装 ${version}`);
  }
  return undefined;
}

/** 有插件正在换的时候不装（设计第 10.4 节）。 */
const PLUGINS_SWAPPING = '插件正在更新，稍后再装';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 请 host 关插件队列的结果：关上了、有插件正在换、拿不到回答。 */
type PluginHold = PluginHoldAnswer | 'unanswered';

/**
 * 换包前请 host 关上插件的操作队列（需求 0258）。拿不到回答（连不上、超时、旧版 host 没有这条路由）记一条、照装：软件更新是
 * 修好坏掉的 host 的出路，不能被 host 挡住；插件换到一半被停，下次启动由插件仓收拾。
 */
async function holdPluginQueue(app: RunningApp): Promise<PluginHold> {
  try {
    return await holdPlugins(app.hostHome);
  } catch (error) {
    app.log(`换包前没能关上插件队列，照装：${messageOf(error)}`);
    return 'unanswered';
  }
}

/** 决定不换包了：请 host 打开插件的操作队列（需求 0258）。打不开只记一条：关着 2 分钟 host 自己打开。 */
async function releasePluginQueue(app: RunningApp): Promise<void> {
  try {
    await releasePlugins(app.hostHome);
  } catch (error) {
    app.log(`没能打开插件队列，host 过 2 分钟自己打开：${messageOf(error)}`);
  }
}

/**
 * 关上插件队列再接着判（需求 0258）：有插件正在换就不装（回原因）；判下来不装（给出原因、或者抛错）打开队列，要装就一直关着，
 * 应用退出时 host 跟着停。没关上（拿不到回答）的不用打开。`decide` 回不装的原因，能装回 undefined。
 */
export async function decideWithPluginsHeld(
  app: RunningApp,
  decide: () => Promise<string | undefined>,
): Promise<string | undefined> {
  const hold = await holdPluginQueue(app);
  if (hold === 'busy') {
    return PLUGINS_SWAPPING;
  }
  let isInstalling = false;
  try {
    const problem = await decide();
    isInstalling = problem === undefined;
    return problem;
  } finally {
    if (hold === 'held' && !isInstalling) {
      await releasePluginQueue(app);
    }
  }
}

/** 应用放的位置能不能就地换包（设计第 8.1 节），不能给出原因。先看它：位置不对就不用白等 host、白核包。 */
async function locationRefusal(app: RunningApp): Promise<string | undefined> {
  const block = await installBlockOf({
    appBundle: app.appBundle,
    appName: app.appName,
    hostHome: app.hostHome,
  });
  return block?.message;
}

/** 装之前再核一遍包，含按运行中应用的身份核；`version` 是这个包该有的版本。没过给出原因。 */
async function packageRefusal(
  app: RunningApp,
  packagePath: string,
  version: string,
): Promise<string | undefined> {
  if (app.requirement === undefined) {
    return '这个版本没有正式签名，不能自动更新，请去 GitHub 手动下载';
  }
  // 下载目录别人也写得进：核过以后被换掉也要当场发现
  const verification = await verifyAppPackage(packagePath, {
    appName: app.appName,
    bundleId: app.bundleId,
    version,
    requirement: app.requirement,
  });
  return verification.ok ? undefined : verification.problem;
}

/**
 * 装已经下好、核过的这一版（设计第 8.2 节第 1～3 步）。不信页面给的路径：版本号格式对了才按它去 staging 里找。
 * 位置不对、有插件正在换、撤回了、有更新的、包不对都不装，给出原因。
 */
export async function prepareInstall(app: RunningApp, version: string): Promise<InstallDecision> {
  if (!isFullVersion(version)) {
    return refused('要装的版本号不对');
  }
  const stagedApp = appUpdatePaths(app.hostHome).stagedAppOf(version, app.appName);
  if (!existsSync(stagedApp)) {
    return refused(`没有下好的 ${version}`);
  }
  const problem =
    (await locationRefusal(app)) ??
    (await decideWithPluginsHeld(
      app,
      async () =>
        (await withdrawalRefusal(app, version)) ?? (await packageRefusal(app, stagedApp, version)),
    ));
  if (problem !== undefined) {
    return refused(problem);
  }
  return {
    kind: 'ready',
    relay: { mode: 'install', newApp: stagedApp, from: app.version, to: version },
  };
}

/** 回到「上一个版本」（设计第 8.5 节）：位置、插件队列、包都过了才换。没有「上一个」不换。 */
export async function prepareSwapBack(
  app: RunningApp,
  previous: PreviousRelease | undefined,
): Promise<InstallDecision> {
  if (previous === undefined) {
    return refused('没有上一个版本，去 GitHub 上下载旧版本');
  }
  const previousApp = appUpdatePaths(app.hostHome).previousAppOf(previous.version);
  const problem =
    (await locationRefusal(app)) ??
    (await decideWithPluginsHeld(app, () => packageRefusal(app, previousApp, previous.version)));
  if (problem !== undefined) {
    return refused(problem);
  }
  return {
    kind: 'ready',
    relay: { mode: 'swap-back', newApp: previousApp, from: app.version, to: previous.version },
  };
}

/** 开发版（没打包）不装更新。 */
export const DEV_BUILD_REFUSAL = '开发版不装更新';

/** 判完以后：不装给出原因（交给界面），要装给出换包脚本在哪个应用上、怎么换。 */
export type InstallStart =
  | { readonly kind: 'refused'; readonly reason: string }
  | { readonly kind: 'ready'; readonly app: RunningApp; readonly relay: RelayPlan };

/**
 * 判这次装不装（「重启并安装」「回到上一个版本」两条路共用，需求 0226、0258）：同一时间只判一次，闸门在任何 await 之前占上；
 * 判下来要装、但应用这时已经开始退出（⌘Q），这次不装，关上的插件队列打开——「不装」以实际结果为准，只要最后没换包就打开。
 * 不管装不装，判完都放开闸门（要装的已经 commit，放开不动它）。
 */
export async function decideInstall(input: {
  readonly gate: InstallGate;
  /** 运行中的这个应用；没打包的开发版是 undefined。 */
  readonly runningApp: () => Promise<RunningApp | undefined>;
  readonly decide: (running: RunningApp) => Promise<InstallDecision>;
}): Promise<InstallStart> {
  const { gate } = input;
  const busy = gate.claim();
  if (busy !== undefined) {
    return { kind: 'refused', reason: busy };
  }
  try {
    const running = await input.runningApp();
    if (running === undefined) {
      return { kind: 'refused', reason: DEV_BUILD_REFUSAL };
    }
    const decision = await input.decide(running);
    if (decision.kind === 'refused') {
      running.log(`不装：${decision.reason}`);
      return decision;
    }
    if (!gate.commit()) {
      await releasePluginQueue(running);
      return { kind: 'refused', reason: '应用正在退出，这次不装' };
    }
    return { kind: 'ready', app: running, relay: decision.relay };
  } finally {
    gate.release();
  }
}

/** 换包脚本的命令行参数（`apps/desktop/update/swap.sh` 认的那一套）。脚本的测试拿更短的时限调它。 */
export function relayArguments(app: RunningApp, relay: RelayPlan, run: RelayRun): string[] {
  const paths = appUpdatePaths(app.hostHome);
  const options: Record<string, string> = {
    mode: relay.mode,
    'old-pid': String(run.oldPid),
    'current-app': app.appBundle,
    'new-app': relay.newApp,
    'previous-app': paths.previousAppOf(relay.from),
    'previous-dir': paths.previous,
    'trash-dir': join(paths.root, `${TRASH_PREFIX}${randomBytes(RANDOM_BYTES).toString('hex')}`),
    'from-version': relay.from,
    'to-version': relay.to,
    'trial-file': paths.trialFile,
    'result-file': paths.swapResultFile,
    'healthy-marker': paths.healthyMarkerOf(relay.to),
    'host-lock': join(app.hostHome, 'host.lock'),
    'singleton-lock': app.singletonLock,
    'executable-name': app.appName,
    launch: app.isLaunchedDirectly ? 'direct' : 'open',
    'log-file': app.updateLog,
    'exit-wait-seconds': String(run.timings.exitWaitSeconds),
    'health-wait-seconds': String(run.timings.healthWaitSeconds),
  };
  return Object.entries(options).flatMap(([name, value]) => [`--${name}`, value]);
}

/**
 * 把换包脚本从应用包里拷到系统临时目录（文件名带随机串，换包时应用包本身要被挪走），用 /bin/sh 独立拉起：
 * 不接输入输出、自成一组，应用退出后它接着跑，跑完删掉自己。调完就该退出应用（设计第 8.2 节第 5、6 步）。
 */
export async function launchRelay(app: RunningApp, relay: RelayPlan): Promise<void> {
  const script = join(tmpdir(), `openatelier-swap-${randomBytes(RANDOM_BYTES).toString('hex')}.sh`);
  await copyFile(swapScriptIn(app.resources), script);
  app.log(`起换包脚本：${relay.mode} ${relay.from} → ${relay.to}`);
  const relayArgs = relayArguments(app, relay, { oldPid: process.pid, timings: RELAY_TIMINGS });
  const relayProcess = spawn('/bin/sh', [script, ...relayArgs], {
    detached: true,
    stdio: 'ignore',
  });
  // 起不来（几乎不会）：记一条；应用照常退出，包没动过，下次打开还是旧版
  relayProcess.on('error', (error) => app.log(`换包脚本没起来：${error.message}`));
  relayProcess.unref();
}
