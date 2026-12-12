import { readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isLockOwnerRunning, recordAppInstallResult } from '@openatelier/host/launcher';
import { appUpdatePaths, TRASH_PREFIX } from '@openatelier/host-core/app-update-install';
import {
  APP_INSTALL_RESULT_FORMAT,
  type AppInstallResult,
  appInstallResultSchema,
} from '@openatelier/protocol';

/**
 * 应用启动以后收换包的结果（需求 0226，设计第 8.4 节）：换包脚本写的 `swap-result.json` 交给 host 记下；
 * 这一版正在「试用中」的，起好以后写起好标记，等换包脚本写结果，脚本不在了就自己判。
 * `trial.json` 只有换包脚本和这里碰，host 的检查器不碰。
 */

/** 换包脚本看到起好标记最多 0.2 秒就写结果；等这么久还没有，就留到下次启动再交。 */
const RELAY_RESULT_WAIT_MS = 15_000;
const RELAY_RESULT_POLL_MS = 200;
const RESULT_INDENT = 2;

/** 收结果要知道的：host 数据目录、这一版的完整版本号、日志。 */
export interface OutcomeContext {
  readonly hostHome: string;
  readonly version: string;
  readonly log: (message: string) => void;
}

/** 「试用中」：换包脚本挪包前一刻写的（`apps/desktop/update/swap.sh` 第 4 步）。 */
interface Trial {
  readonly mode: AppInstallResult['mode'];
  readonly version: string;
  readonly previousVersion: string;
  readonly startedAt: string;
  readonly relayPid: number;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && Reflect.get(error, 'code') === 'ENOENT';
}

async function readJson(file: string): Promise<unknown> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    return parsed;
  } catch (error) {
    if (isMissingFile(error)) {
      return undefined;
    }
    // 写坏了的当没有（全局规矩：格式不对当没有）；交给调用方按「认不出」处理
    return null;
  }
}

/** 认出 `trial.json`：字段不全、类型不对都是 undefined。 */
function parseTrial(value: unknown): Trial | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const mode: unknown = Reflect.get(value, 'mode');
  const version: unknown = Reflect.get(value, 'version');
  const previousVersion: unknown = Reflect.get(value, 'previousVersion');
  const startedAt: unknown = Reflect.get(value, 'startedAt');
  const relayPid: unknown = Reflect.get(value, 'relayPid');
  const isMode = mode === 'install' || mode === 'swap-back';
  const isComplete =
    isMode &&
    typeof version === 'string' &&
    typeof previousVersion === 'string' &&
    typeof startedAt === 'string' &&
    typeof relayPid === 'number' &&
    Number.isSafeInteger(relayPid);
  return isComplete ? { mode, version, previousVersion, startedAt, relayPid } : undefined;
}

/** 换包脚本还在不在：进程号活着，而且「试用中」是这次开机以后写的（重启以后进程号可能被别的进程占了）。 */
function isRelayRunning(trial: Trial): boolean {
  return isLockOwnerRunning({ pid: trial.relayPid, startedAt: trial.startedAt });
}

/**
 * 换完包以后不再要的：换包时挪开、还没删完的更旧版本；装新版的，还有这次的下载和解压（装上了用不着，退回了也不再装它）。
 * 回到上一个版本的不动下载：那时候下好的可能是另一个还没装的新版。
 */
async function cleanUpAfterSwap(context: OutcomeContext, result: AppInstallResult): Promise<void> {
  const paths = appUpdatePaths(context.hostHome);
  const trashes = (await readdir(paths.root))
    .filter((entry) => entry.startsWith(TRASH_PREFIX))
    .map((entry) => join(paths.root, entry));
  const downloads = result.mode === 'install' ? [paths.downloads, paths.staging] : [];
  // 这些是应用自己的缓存，不是用户的文件，直接删（设计第 8.3 节「新版起好以后收尾」）
  await Promise.all(
    [...downloads, ...trashes].map((path) => rm(path, { recursive: true, force: true })),
  );
}

/**
 * 有换包结果就交给 host 记下（`recordAppInstallResult`），记下了才删结果文件：没交成留着，下次启动再交。
 * 不是中止的，顺手清掉不再要的（{@link cleanUpAfterSwap}）；中止的留着下好的包，可以再装。
 */
async function deliverSwapResult(context: OutcomeContext): Promise<void> {
  const paths = appUpdatePaths(context.hostHome);
  const raw = await readJson(paths.swapResultFile);
  if (raw === undefined) {
    return;
  }
  const parsed = appInstallResultSchema.safeParse(raw);
  if (!parsed.success) {
    context.log('换包结果认不出，当没有');
    await unlink(paths.swapResultFile);
    return;
  }
  try {
    await recordAppInstallResult(context.hostHome, parsed.data);
  } catch (error) {
    context.log(`换包结果没交给 host，下次启动再交：${describeError(error)}`);
    return;
  }
  await unlink(paths.swapResultFile);
  context.log(`记下了换包结果：${parsed.data.mode} ${parsed.data.outcome}`);
  if (parsed.data.outcome !== 'aborted') {
    await cleanUpAfterSwap(context, parsed.data);
  }
}

/**
 * 这一版是不是在「试用中」：`trial.json` 写的是自己这一版就给出它。写的是别的版本、换包脚本也不在了，是换到一半断掉
 * 留下的（脚本中止和退回时自己会删），删掉；认不出的也删。
 */
async function readOwnTrial(context: OutcomeContext): Promise<Trial | undefined> {
  const paths = appUpdatePaths(context.hostHome);
  const raw = await readJson(paths.trialFile);
  if (raw === undefined) {
    return undefined;
  }
  const trial = parseTrial(raw);
  if (trial?.version === context.version) {
    return trial;
  }
  if (trial !== undefined && isRelayRunning(trial)) {
    return undefined;
  }
  context.log(`删掉换到一半留下的「试用中」：${JSON.stringify(raw)}`);
  await unlink(paths.trialFile);
  return undefined;
}

async function waitForFile(file: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while ((await readJson(file)) === undefined) {
    if (Date.now() > deadline) {
      return false;
    }
    await sleep(RELAY_RESULT_POLL_MS);
  }
  return true;
}

/**
 * 试用中的这一版起好了（内核页面的根提交了、本机 host 起好了）：写起好标记。换包脚本还在就等它写结果；
 * 不在了（换到一半关机、注销）就自己判「装上了」，照脚本的格式写结果。最后把结果交给 host。
 */
async function confirmHealthy(context: OutcomeContext, trial: Trial): Promise<void> {
  const paths = appUpdatePaths(context.hostHome);
  await writeFile(paths.healthyMarkerOf(trial.version), '');
  context.log(`${trial.version} 起好了`);
  if (isRelayRunning(trial)) {
    const hasResult = await waitForFile(paths.swapResultFile, RELAY_RESULT_WAIT_MS);
    if (!hasResult) {
      context.log('换包脚本没写结果，留到下次启动再交');
      return;
    }
  } else {
    context.log('换包脚本已经不在了，自己判：装上了');
    const result: AppInstallResult = {
      format: APP_INSTALL_RESULT_FORMAT,
      mode: trial.mode,
      outcome: 'installed',
      from: trial.previousVersion,
      to: trial.version,
      at: new Date().toISOString(),
    };
    await writeFile(paths.swapResultFile, `${JSON.stringify(result, null, RESULT_INDENT)}\n`);
    await rm(paths.trialFile, { force: true });
    await rm(paths.healthyMarkerOf(trial.version), { force: true });
  }
  await deliverSwapResult(context);
}

/**
 * 这次启动的两件事什么时候成：host 起好了、内核页面的根第一次提交了（需求 0265：后面画的是画布还是安全模式页都算，跟画布分开）。
 */
export interface StartupSignals {
  readonly hostReady: Promise<unknown>;
  readonly pageReady: Promise<void>;
  /** 测试开关（只有测试包里有，见 test-hooks.ts）：这一版不报起好，用来验自动退回。 */
  readonly skipHealthyVersion: string | undefined;
}

/**
 * 应用每次启动收换包结果（设计第 8.4 节）：host 起好以后先交上次的结果；这一版在试用中的，等内核页面的根提交了
 * 再判起好。不用 did-finish-load：页面加载完不等于内核页面画得出来，一启动就报错的版本也会「加载完」。新软件自带的画布坏了
 * 不算：那由界面插件的版本组换回、换完还坏出安全模式页，用户在那里照样能更新、退回软件（需求 0265）。
 */
export async function settleAfterStart(
  context: OutcomeContext,
  signals: StartupSignals,
): Promise<void> {
  await signals.hostReady;
  await deliverSwapResult(context);
  const trial = await readOwnTrial(context);
  if (trial === undefined) {
    return;
  }
  await signals.pageReady;
  if (signals.skipHealthyVersion === trial.version) {
    context.log(`测试开关：${trial.version} 不报起好`);
    return;
  }
  await confirmHealthy(context, trial);
}
