import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import {
  type AppEntry,
  type AppInstallResult,
  appInstallResultSchema,
  type AppRelease,
  type AppUpdateContext,
  type AppUpdateState,
  type InstallConfirmation,
  RELEASE_REPOSITORY,
  type ReleaseFile,
  type ReleaseIndex,
  RemoteError,
} from '@openatelier/protocol';
import { compareVersions, parseVersion } from '@openatelier/sdk';
import { z } from 'zod';
import type { HostTimers } from '../timers.ts';
import { appRequirementOf, appUpdatePaths, installBlockOf } from './app-update-install.ts';
import { downloadTo, releaseAgentOf, type ReleaseRequest } from './release-http.ts';
import type { ReleaseIndexCheck, ReleaseIndexFeed } from './release-index-feed.ts';
import { unpackAndVerify } from './unpack-package.ts';

/** 装之前再问一次时，拿总清单最多等这么久（设计第 8.2 节）；拿不到按上次核过的装。 */
const CONFIRM_TIMEOUT_MS = 10_000;
/** 磁盘上至少要留下载大小的几倍：zip、解开的新包、挪走的旧包。 */
const FREE_SPACE_FACTOR = 3;
const PLATFORM = `${process.platform}-${process.arch}`;
const STATE_FORMAT = 1;
const JSON_INDENT = 2;
const PROGRESS_STEPS = 100;
/** 下好的包校验不对时删掉重下，最多下这么多次。 */
const DOWNLOAD_ATTEMPTS = 2;
const run = promisify(execFile);
/** 查的路上出了没料到的错（比如磁盘写满、状态文件写不进），给人看的那句话；细节在日志里。 */
const CHECK_ERROR_PROBLEM = '检查时出了错，稍后再试';
const DISK_FULL_PROBLEM = '磁盘空间不够，腾出一些再试';
const NETWORK_PROBLEM = '网络不通，稍后再试';
const UNPACK_PROBLEM = '新版本没能放好，请重试';

/** 主进程经 `host.sock` 调的两样（需求 0225）：装之前再问一次、交上换包结果。 */
export interface AppInstallChecker {
  confirmInstall(version: string): Promise<InstallConfirmation>;
  recordInstallResult(result: AppInstallResult): Promise<void>;
}

/** 不查更新时的原因（开发版、本机打的包、主进程没交上下文）。 */
export interface DisabledAppUpdate {
  readonly disabledReason: string;
}

/** 去哪查、经哪个代理、运行中的应用是谁（Mac 客户端的主进程交给 host 的上下文）。 */
export interface AppUpdateSettings {
  /** `http://host:port`；没有就直连。 */
  readonly proxy: string | undefined;
  readonly context: AppUpdateContext;
}

type EnabledAppUpdate = AppUpdateSettings & { readonly feed: ReleaseIndexFeed };

export interface AppUpdateOptions {
  /** host 数据目录：下载、解包、状态都放在它下面的 `app-updates/`。 */
  readonly home: string;
  readonly appVersion: string;
  readonly timers: HostTimers;
  readonly log: (message: string) => void;
  /** 不查更新时（开发版、本机打的包）给不查的原因。 */
  readonly settings: EnabledAppUpdate | DisabledAppUpdate;
}

const savedStateSchema = z.object({
  format: z.literal(STATE_FORMAT),
  lastCheckedAt: z.string().optional(),
  skipped: z.array(z.string()),
  lastResult: appInstallResultSchema.optional(),
});

type SavedState = z.output<typeof savedStateSchema>;

const EMPTY_SAVED: SavedState = { format: STATE_FORMAT, skipped: [] };

/** 换状态时要留着的字段。 */
type KeptFields = Pick<
  AppUpdateState,
  'lastCheckedAt' | 'withdrawnCurrent' | 'previous' | 'lastResult'
>;

/** 查完一份清单得出的：能装的新版本、撤回了哪些、要带进状态的字段。 */
interface IndexCheck {
  readonly candidate: AppEntry | undefined;
  readonly withdrawals: ReadonlyMap<string, string>;
  readonly kept: KeptFields;
}

/** 下一个安装包：从哪下、清单里写的大小和 sha256、存到哪、能不能取消。 */
interface PackageDownload {
  readonly url: string;
  readonly file: ReleaseFile;
  readonly zip: string;
  readonly signal: AbortSignal;
}

/**
 * 换包结果里不要了的那一版：装上去起不来、退回了的新版（设计第 8.4 节）；手动回到上一个版本时换下来的那一版（第 8.5 节）。
 * 中止的、装上了的都没有。
 */
function skippedVersionOf(result: AppInstallResult): string | undefined {
  if (result.mode === 'install' && result.outcome === 'rolled-back') {
    return result.to;
  }
  if (result.mode === 'swap-back' && result.outcome === 'installed') {
    return result.from;
  }
  return undefined;
}

/** 下载、解包时抛的错换成给人看的那句话：磁盘写满单独说；解包那一步出的错不是网络的事。细节在日志里。 */
function downloadProblemOf(error: unknown, isUnpacking: boolean): string {
  if (error instanceof Error && Reflect.get(error, 'code') === 'ENOSPC') {
    return DISK_FULL_PROBLEM;
  }
  return isUnpacking ? UNPACK_PROBLEM : NETWORK_PROBLEM;
}

function isComparable(version: string): boolean {
  try {
    parseVersion(version);
    return true;
  } catch {
    // 开发版的号也是合法的；真认不出就当不能比
    return false;
  }
}

function withdrawalsOf(index: ReleaseIndex): ReadonlyMap<string, string> {
  return new Map(index.withdrawn.app.map((entry) => [entry.version, entry.reason]));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 软件更新（需求 0225、0240）：订阅共用总清单，点了才下载，下完核对，状态整份推给页面。照 yyvpn 的
 * 更新服务：定时查只在有新版本时出声，手动查都给答复；下载中不查；已下好以后照常查（下好可能放好几天才装，这期间
 * 被撤回了、或者出了更新的，要知道）。装和退回由主进程做，装前经 `host.sock` 再问一次（{@link confirmInstall}），
 * 换完把结果交回来（{@link recordInstallResult}）。
 */
export class AppUpdateService implements AppInstallChecker {
  readonly #options: AppUpdateOptions;
  readonly #settings: EnabledAppUpdate | undefined;
  readonly #request: ReleaseRequest;
  readonly #listeners = new Set<(state: AppUpdateState) => void>();
  #state: AppUpdateState;
  #entry: AppEntry | undefined;
  #saved: SavedState = EMPTY_SAVED;
  #unsubscribe: (() => void) | undefined;
  #download: AbortController | undefined;
  #isChecking = false;
  #confirmations = 0;

  constructor(options: AppUpdateOptions) {
    this.#options = options;
    this.#settings = 'disabledReason' in options.settings ? undefined : options.settings;
    this.#request = { agent: releaseAgentOf(this.#settings?.proxy) };
    const previous = this.#settings?.context.previous;
    const kept = previous === undefined ? {} : { previous };
    this.#state =
      'disabledReason' in options.settings
        ? {
            phase: 'disabled',
            current: options.appVersion,
            problem: options.settings.disabledReason,
          }
        : { phase: 'idle', current: options.appVersion, ...kept };
  }

  /** 先恢复软件状态，再订共用检查；Feed 的生命周期归 host。 */
  async start(): Promise<void> {
    if (this.#settings === undefined) {
      return;
    }
    this.#saved = await this.#readSaved();
    const { lastCheckedAt, lastResult } = this.#saved;
    this.#update({
      ...this.#state,
      ...(lastCheckedAt === undefined ? {} : { lastCheckedAt }),
      ...(lastResult === undefined ? {} : { lastResult }),
    });
    this.#unsubscribe = this.#settings.feed.subscribe((check) => this.#receiveCheck(check));
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#download?.abort();
  }

  state(): AppUpdateState {
    return this.#state;
  }

  onChange(listener: (state: AppUpdateState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** 查一次。手动查的结果都写进状态；定时查的只在有新版本、或者已下好的那一版不能装了时改状态。 */
  async check(isManual: boolean): Promise<void> {
    const settings = this.#settings;
    const isBusy = this.#isChecking || this.#download !== undefined;
    if (settings === undefined || isBusy) {
      return;
    }
    this.#isChecking = true;
    try {
      if (await this.#prepareCheck(settings, isManual)) {
        await settings.feed.check({ isManual });
      }
    } catch (error) {
      // 查的一路上哪一步抛了错（状态文件写不进、位置读不了……）都在这里接住：定时检查没有人接，抛出去 host 就崩了。
      // 记一条；手动查的转成检查失败（不带版本），定时查的照旧
      this.#options.log(`检查更新出错：${messageOf(error)}`);
      this.#afterFailedCheck(isManual, CHECK_ERROR_PROBLEM, this.#now());
    } finally {
      this.#isChecking = false;
    }
  }

  /**
   * 下载发现的那一版并核对。
   * @throws RemoteError CONFLICT：现在没有可下的版本
   */
  async download(): Promise<void> {
    const settings = this.#settings;
    const entry = this.#entry;
    const canDownload = this.#state.phase === 'available' || this.#state.phase === 'failed';
    if (settings === undefined || entry === undefined || !canDownload) {
      throw new RemoteError({ code: 'CONFLICT', message: '现在没有可下载的新版本' });
    }
    await this.#downloadEntry(settings, entry);
  }

  cancelDownload(): void {
    this.#download?.abort();
  }

  /** @throws RemoteError CONFLICT：没有失败过的版本可重试 */
  async retry(): Promise<void> {
    await this.download();
  }

  /**
   * 跳过一版。正在下载时不让跳：下载还在往 `.part` 里写、进度还在推，这时删掉下载、改状态会乱，先取消再跳过。
   * @throws RemoteError CONFLICT：正在下载
   */
  async skip(version: string): Promise<void> {
    if (this.#state.phase === 'downloading') {
      throw new RemoteError({ code: 'CONFLICT', message: '正在下载，先取消再跳过' });
    }
    this.#saved = { ...this.#saved, skipped: [...new Set([...this.#saved.skipped, version])] };
    await this.#writeSaved();
    if (this.#state.release?.version === version) {
      this.#entry = undefined;
      await this.#clearDownloads();
      this.#update({ phase: 'idle', current: this.#state.current, ...this.#keptFields() });
    }
  }

  /** 关掉一次性的东西：「已经是最新」、没带版本的失败、提示、上次换包的结果。 */
  async dismiss(): Promise<void> {
    const isTransient =
      this.#state.phase === 'upToDate' ||
      (this.#state.phase === 'failed' && this.#state.release === undefined);
    const { notice: _notice, lastResult: _lastResult, ...rest } = this.#state;
    const { lastResult: _savedResult, ...savedRest } = this.#saved;
    this.#saved = savedRest;
    await this.#writeSaved();
    const { lastResult: _keptResult, ...kept } = this.#keptFields();
    this.#update(isTransient ? { phase: 'idle', current: rest.current, ...kept } : rest);
  }

  /**
   * 主进程装之前再问一次（设计第 8.2 节第 2 步）：马上拿一次最新总清单，这一版被撤回了、或者出了更新的就不装，
   * 状态跟着变（删掉下好的、换成新的「有新版本」）。拿不到回 `unreachable`，主进程按上次核过的装。
   */
  async confirmInstall(version: string): Promise<InstallConfirmation> {
    const feed = this.#settings?.feed;
    if (feed === undefined) {
      return { verdict: 'unreachable', reason: '这个版本不查更新' };
    }
    this.#confirmations += 1;
    const latest = await feed.check({ timeoutMs: CONFIRM_TIMEOUT_MS }).finally(() => {
      this.#confirmations -= 1;
    });
    if (!latest.ok) {
      this.#options.log(`装之前再查一次没成，按上次核过的装：${latest.problem}`);
      return { verdict: 'unreachable', reason: latest.problem };
    }
    const withdrawals = withdrawalsOf(latest.index);
    return this.#verdictOf(version, latest.index, withdrawals);
  }

  /**
   * 记下换包结果（主进程启动时读 `swap-result.json` 交来的）：给下次的提示用；不要了的那一版记成跳过，不再提示它
   * （{@link skippedVersionOf}）。中止的不记跳过，下好的包留着可以再装。
   */
  async recordInstallResult(result: AppInstallResult): Promise<void> {
    const skippedVersion = skippedVersionOf(result);
    const skipped =
      skippedVersion === undefined
        ? this.#saved.skipped
        : [...new Set([...this.#saved.skipped, skippedVersion])];
    this.#saved = { ...this.#saved, skipped, lastResult: result };
    await this.#writeSaved();
    this.#update({ ...this.#state, lastResult: result });
  }

  #now(): string {
    return new Date(this.#options.timers.now()).toISOString();
  }

  /** 换状态时要留着的：上次检查时间、正在用的版本被撤回的提示、上一个版本、上次换包的结果。 */
  #keptFields(): KeptFields {
    const { lastCheckedAt, withdrawnCurrent, previous, lastResult } = this.#state;
    return {
      ...(lastCheckedAt === undefined ? {} : { lastCheckedAt }),
      ...(withdrawnCurrent === undefined ? {} : { withdrawnCurrent }),
      ...(previous === undefined ? {} : { previous }),
      ...(lastResult === undefined ? {} : { lastResult }),
    };
  }

  #update(state: AppUpdateState): void {
    this.#state = state;
    for (const listener of this.#listeners) {
      listener(state);
    }
  }

  async #readSaved(): Promise<SavedState> {
    try {
      const parsed = savedStateSchema.safeParse(
        JSON.parse(await readFile(appUpdatePaths(this.#options.home).stateFile, 'utf8')),
      );
      // 格式对不上就当没有（全局规矩：不兼容旧数据）
      return parsed.success ? parsed.data : EMPTY_SAVED;
    } catch {
      // 还没记过、读不了、不是 JSON：当没有
      return EMPTY_SAVED;
    }
  }

  async #writeSaved(): Promise<void> {
    const paths = appUpdatePaths(this.#options.home);
    await mkdir(paths.root, { recursive: true });
    await writeFile(paths.stateFile, `${JSON.stringify(this.#saved, null, JSON_INDENT)}\n`);
  }

  async #prepareCheck(settings: AppUpdateSettings, isManual: boolean): Promise<boolean> {
    const block = await installBlockOf({
      appBundle: settings.context.appBundle,
      appName: settings.context.appName,
      hostHome: this.#options.home,
    });
    if (this.#download !== undefined) {
      return false;
    }
    if (block !== undefined) {
      this.#update({
        phase: 'blocked',
        current: this.#state.current,
        problem: block.message,
        blockedBy: block.kind,
        ...this.#keptFields(),
      });
      return false;
    }
    if (this.#state.phase === 'blocked') {
      // 位置好了（比如拖进了「应用程序」）：先回到 idle，后面别照着「位置不对」的旧状态改，查失败了也不留在那里
      this.#update({ phase: 'idle', current: this.#state.current, ...this.#keptFields() });
    }
    if (isManual && this.#state.phase !== 'ready' && this.#state.phase !== 'checking') {
      this.#update({ ...this.#state, phase: 'checking' });
    }
    return true;
  }

  async #receiveCheck(check: ReleaseIndexCheck): Promise<void> {
    const settings = this.#settings;
    if (settings === undefined || this.#download !== undefined) {
      return;
    }
    // 安装确认查不到时只回 unreachable，不改原来的软件状态；一起点的手动检查仍给答复。
    if (!check.result.ok && this.#confirmations > 0 && !check.isManual) {
      return;
    }
    try {
      if (await this.#prepareCheck(settings, check.isManual)) {
        await this.#applyCheck(check);
      }
    } catch (error) {
      this.#options.log(`检查更新出错：${messageOf(error)}`);
      this.#afterFailedCheck(check.isManual, CHECK_ERROR_PROBLEM, check.checkedAt);
    }
  }

  async #applyCheck({ result, isManual, checkedAt }: ReleaseIndexCheck): Promise<void> {
    this.#saved = { ...this.#saved, lastCheckedAt: checkedAt };
    await this.#writeSaved();
    if (this.#download !== undefined) {
      return;
    }
    if (!result.ok) {
      this.#options.log(`检查更新没成：${result.problem}`);
      this.#afterFailedCheck(isManual, result.problem, checkedAt);
      return;
    }
    await this.#applyIndex(result.index, isManual, checkedAt);
  }

  #afterFailedCheck(isManual: boolean, problem: string, checkedAt: string): void {
    if (this.#download !== undefined) {
      return;
    }
    if (this.#state.phase === 'ready' || !isManual) {
      const phase = this.#state.phase === 'checking' ? 'idle' : this.#state.phase;
      this.#update({ ...this.#state, phase, lastCheckedAt: checkedAt });
      return;
    }
    this.#update({
      phase: 'failed',
      current: this.#state.current,
      // 不加「检查失败：」：界面看不带 release 就知道是检查失败，自己加前缀（appUpdate 话题的约定）
      problem,
      ...this.#keptFields(),
      lastCheckedAt: checkedAt,
    });
  }

  async #verdictOf(
    version: string,
    index: ReleaseIndex,
    withdrawals: ReadonlyMap<string, string>,
  ): Promise<InstallConfirmation> {
    const withdrawnReason = withdrawals.get(version);
    if (withdrawnReason !== undefined) {
      return { verdict: 'withdrawn', reason: withdrawnReason };
    }
    const candidate = await this.#candidateOf(index, withdrawals);
    const isNewerOut = candidate !== undefined && compareVersions(candidate.version, version) > 0;
    return isNewerOut
      ? { verdict: 'newer', reason: `有更新的 ${candidate.version}` }
      : { verdict: 'install' };
  }

  async #applyIndex(index: ReleaseIndex, isManual: boolean, checkedAt: string): Promise<void> {
    const current = this.#state.current;
    const withdrawals = withdrawalsOf(index);
    const withdrawnReason = withdrawals.get(current);
    const { withdrawnCurrent: _old, ...others } = this.#keptFields();
    const kept: KeptFields = {
      ...others,
      lastCheckedAt: checkedAt,
      ...(withdrawnReason === undefined ? {} : { withdrawnCurrent: { reason: withdrawnReason } }),
    };
    const candidate = await this.#candidateOf(index, withdrawals);
    const ready = this.#state.phase === 'ready' ? this.#state.release : undefined;
    // 候选检查要读系统版本；这期间用户可能已经开始下载，不能用迟到的检查结果覆盖下载状态。
    if (this.#download !== undefined) {
      return;
    }
    if (ready !== undefined) {
      await this.#recheckReady(ready, { candidate, withdrawals, kept });
      return;
    }
    if (candidate === undefined) {
      this.#entry = undefined;
      this.#update({ phase: isManual ? 'upToDate' : 'idle', current, ...kept });
      return;
    }
    this.#entry = candidate;
    this.#update({ phase: 'available', current, release: this.#releaseOf(candidate), ...kept });
  }

  /** 已下好的那一版：被撤回了就删掉、提示；出了更新的就删掉旧的、提示新的；都没有就照旧等你装。 */
  async #recheckReady(ready: AppRelease, checked: IndexCheck): Promise<void> {
    const { candidate, withdrawals, kept } = checked;
    const current = this.#state.current;
    const withdrawnReason = withdrawals.get(ready.version);
    if (withdrawnReason !== undefined) {
      this.#entry = undefined;
      await this.#clearDownloads();
      this.#update({
        phase: 'idle',
        current,
        notice: `已下好的 ${ready.version} 被撤回了：${withdrawnReason}`,
        ...kept,
      });
      return;
    }
    const isNewer =
      candidate !== undefined && compareVersions(candidate.version, ready.version) > 0;
    if (isNewer) {
      this.#entry = candidate;
      await this.#clearDownloads();
      this.#update({ phase: 'available', current, release: this.#releaseOf(candidate), ...kept });
      return;
    }
    this.#update({ ...this.#state, ...kept });
  }

  /** 能装的新版本：同通道、比现在的新、没撤回、没跳过、有这个平台的包、系统版本够。 */
  async #candidateOf(
    index: ReleaseIndex,
    withdrawals: ReadonlyMap<string, string>,
  ): Promise<AppEntry | undefined> {
    const current = this.#state.current;
    if (!isComparable(current)) {
      return undefined;
    }
    const { channel } = parseVersion(current);
    const entry = channel === 'alpha' ? null : index.app[channel];
    const isUsable =
      entry !== null &&
      compareVersions(entry.version, current) > 0 &&
      !withdrawals.has(entry.version) &&
      !this.#saved.skipped.includes(entry.version) &&
      entry.files[PLATFORM] !== undefined;
    if (!isUsable || entry === null) {
      return undefined;
    }
    return (await isSystemAtLeast(entry.minimumOS)) ? entry : undefined;
  }

  #releaseOf(entry: AppEntry): AppRelease {
    const current = this.#state.current;
    return {
      version: entry.version,
      size: entry.files[PLATFORM]?.size ?? 0,
      publishedAt: entry.publishedAt,
      changes: entry.changes.filter((change) => isNewerCore(change.version, current)),
      canvasFormat: entry.dataFormats.canvas,
    };
  }

  async #clearDownloads(): Promise<void> {
    // 只留一个下载：更新的版本出来了、或者这一版不要了，旧的直接删（应用自己的缓存，不进废纸篓）
    const { downloads, staging } = appUpdatePaths(this.#options.home);
    await Promise.all([
      rm(downloads, { recursive: true, force: true }),
      rm(staging, { recursive: true, force: true }),
    ]);
  }

  async #downloadEntry(settings: AppUpdateSettings, entry: AppEntry): Promise<void> {
    const file = entry.files[PLATFORM];
    if (file === undefined) {
      return;
    }
    const release = this.#releaseOf(entry);
    const controller = new AbortController();
    this.#download = controller;
    let isUnpacking = false;
    try {
      const { downloads } = appUpdatePaths(this.#options.home);
      await mkdir(downloads, { recursive: true });
      const { bavail, bsize } = await statfs(downloads);
      if (bavail * bsize < file.size * FREE_SPACE_FACTOR) {
        this.#fail(release, DISK_FULL_PROBLEM);
        return;
      }
      this.#update({
        phase: 'downloading',
        current: this.#state.current,
        release,
        progress: { received: 0, total: file.size },
        ...this.#keptFields(),
      });
      const isIntact = await this.#fetchVerified({
        url: `${settings.context.baseUrl}/${RELEASE_REPOSITORY}/releases/download/${entry.tag}/${file.name}`,
        file,
        zip: join(downloads, file.name),
        signal: controller.signal,
      });
      if (!isIntact) {
        this.#fail(release, '安装包下载不完整或已损坏，请重试');
        return;
      }
      isUnpacking = true;
      await this.#unpack(settings, entry, join(downloads, file.name));
    } catch (error) {
      if (controller.signal.aborted) {
        // 用户点了取消：回到「有新版本」，下了一半的留着，下次接着下
        this.#update({
          phase: 'available',
          current: this.#state.current,
          release,
          ...this.#keptFields(),
        });
        return;
      }
      this.#options.log(`下载更新没成：${messageOf(error)}`);
      this.#fail(release, downloadProblemOf(error, isUnpacking));
    } finally {
      this.#download = undefined;
    }
  }

  /** 下到 `.part`，核大小和 sha256；对不上删掉重下，下了 {@link DOWNLOAD_ATTEMPTS} 次还不对就算坏了。 */
  async #fetchVerified(download: PackageDownload): Promise<boolean> {
    const { url, file, zip, signal } = download;
    const part = `${zip}.part`;
    const step = Math.max(1, Math.floor(file.size / PROGRESS_STEPS));
    let reported = 0;
    for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt += 1) {
      await downloadTo({
        url,
        file: part,
        totalBytes: file.size,
        request: { ...this.#request, signal },
        onProgress: (received) => {
          if (received - reported >= step || received === file.size) {
            reported = received;
            this.#update({ ...this.#state, progress: { received, total: file.size } });
          }
        },
      });
      if ((await sha256Of(part)) === file.sha256) {
        await rename(part, zip);
        return true;
      }
      this.#options.log(`下好的 ${file.name} 校验不对（第 ${String(attempt)} 次），删掉重下`);
      await rm(part, { force: true });
    }
    return false;
  }

  /** 解开下好的包、核过，放到 `staging/<版本>/<应用名>.app` 等着装。 */
  async #unpack(settings: AppUpdateSettings, entry: AppEntry, zip: string): Promise<void> {
    const release = this.#releaseOf(entry);
    const { context } = settings;
    const paths = appUpdatePaths(this.#options.home);
    const checked = await unpackAndVerify({
      zip,
      stagingRoot: paths.staging,
      expected: {
        appName: context.appName,
        bundleId: context.bundleId,
        version: entry.version,
        requirement: appRequirementOf(context.bundleId, context.certificateSha1),
      },
    });
    if (!checked.ok) {
      await this.#clearDownloads();
      this.#fail(release, checked.problem);
      return;
    }
    if (checked.isQuarantineRemoved) {
      this.#options.log('新包上带着隔离标记，已经去掉');
    }
    // 主进程装的时候不信页面给的路径，自己去 staging/<版本>/ 找
    const target = paths.stagedAppOf(entry.version, context.appName);
    await rm(dirname(target), { recursive: true, force: true });
    await mkdir(dirname(target), { recursive: true });
    await rename(checked.app, target);
    this.#update({ phase: 'ready', current: this.#state.current, release, ...this.#keptFields() });
  }

  #fail(release: AppRelease, problem: string): void {
    this.#update({
      phase: 'failed',
      current: this.#state.current,
      release,
      problem,
      ...this.#keptFields(),
    });
  }
}

/**
 * 一条变更（`changes[].version` 是完整版本号，比如 `0.3.1-beta`）的三段号比正在用的新：更新面板只列「你现在用的」到
 * 「要装的」之间那几条。只比三段号，同一次合并在各通道上是同一个三段号；认不出的号宁可多列。
 */
function isNewerCore(version: string, current: string): boolean {
  if (!isComparable(current) || !isComparable(version)) {
    return true;
  }
  const change = parseVersion(version);
  const running = parseVersion(current);
  const difference = [
    change.major - running.major,
    change.minor - running.minor,
    change.patch - running.patch,
  ].find((part) => part !== 0);
  return difference !== undefined && difference > 0;
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) {
    // 没给编码的读流一块块都是 Buffer
    if (Buffer.isBuffer(chunk)) {
      hash.update(chunk);
    }
  }
  return hash.digest('hex');
}

/** 这台 Mac 的系统版本够不够（`sw_vers` 读出来按数字比）。读不出就当够：装上起不来也会自动退回。 */
async function isSystemAtLeast(minimum: string): Promise<boolean> {
  try {
    const { stdout } = await run('sw_vers', ['-productVersion']);
    const system = stdout.trim().split('.').map(Number);
    const required = minimum.split('.').map(Number);
    const difference = required
      .map((part, index) => (system[index] ?? 0) - part)
      .find((value) => value !== 0);
    return difference === undefined || difference > 0;
  } catch {
    // 不是 macOS 或者读不出：不挡
    return true;
  }
}
