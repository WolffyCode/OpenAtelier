import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { RemoteError, type PluginInfo } from '@openatelier/protocol';
import {
  contributionIdsOf,
  isPluginDisabledIn,
  pluginsConfig,
  type PluginCaller,
  type PluginDiagnostic,
  type PluginSelf,
  type PluginState,
} from '@openatelier/sdk';
import type { Context, Fiber, Logger } from 'cordis';
import type { HostConfigService } from '../config/host-config.ts';
import type { HostStateService } from '../state/host-state.ts';
import type { HostTimers } from '../timers.ts';
import { PluginShared } from './plugin-shared.ts';
import { HostHalf, type HostHalfPhase } from './host-half.ts';
import type { PluginCandidate } from './plugin-candidates.ts';
import { entryOf, type PluginEntry, type ReleaseInfo } from './plugin-entry.ts';
import { assertCanProvide } from './service-ownership.ts';

/** 建插件服务要的东西。 */
export interface PluginServiceParts {
  readonly root: Context;
  /** 数据目录：插件的私有目录在它下面。 */
  readonly home: string;
  readonly candidates: readonly PluginCandidate[];
  readonly release: ReleaseInfo;
  /** 安全模式：第三方插件一个都不起，配置不动。 */
  readonly isSafeMode: boolean;
  readonly config: HostConfigService;
  /** 插件在 `shared/` 里声明的状态登记在这里。 */
  readonly state: HostStateService;
  readonly timers: HostTimers;
}

interface Installed {
  readonly entry: PluginEntry;
  readonly shared: PluginShared;
  /** 有后台半、清单也能装的才有。 */
  readonly half: HostHalf | undefined;
}

const PRIVATE_DIRECTORY_MODE = 0o700;
const DATA_DIRECTORY_NAME = 'data';

// 后台半还在起、还没起（马上要起）都报「在等」：协议里没有「起动中」这一档
const STATE_OF_PHASE: Readonly<Record<HostHalfPhase, PluginState>> = {
  stopped: 'waiting',
  starting: 'waiting',
  running: 'running',
  waiting: 'waiting',
  failed: 'failed',
};

function dataDirOf(home: string, entry: PluginEntry): string {
  const relative =
    entry.candidate.bundled?.dataDir ?? join(DATA_DIRECTORY_NAME, entry.candidate.id);
  return join(home, relative);
}

/**
 * host 的插件服务（需求 0107）：按候选逐个起后台半，每个插件一个隔离的上下文（里面是它自己的 `ctx.self`），出错只坏
 * 它自己；跟着 `config/plugins.json` 起停；认服务名的归属；给 `welcome` 和 `plugins.installed` 报每个插件的状态。
 */
export class PluginService {
  private readonly parts: PluginServiceParts;
  private readonly logger: Logger;
  private readonly installed: readonly Installed[];
  private readonly listeners = new Set<(plugin: PluginInfo) => void>();
  private readonly reported = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();
  private isStopped = false;
  private stopWatching: (() => void) | undefined;

  constructor(parts: PluginServiceParts) {
    this.parts = parts;
    this.logger = parts.root.logger('plugins');
    this.installed = parts.candidates.map((candidate) => this.install(candidate));
    // cordis 报后台半的 fiber 状态变了（要的服务来了、走了，或者重新 apply 抛错），交给它自己重新认
    parts.root.on('internal/status', (fiber: Fiber) => {
      this.ownerOf(fiber)?.half?.refresh();
    });
  }

  /** 按顺序起要起的后台半，等它们都有了结果（起好、在等服务、失败）；之后跟着配置起停。单个插件失败不抛。 */
  async start(): Promise<void> {
    this.stopWatching = this.parts.config.watch(pluginsConfig, () => {
      this.reconcile().catch((error: unknown) => this.logger.error('%s', String(error)));
    });
    await this.reconcile();
  }

  /** 不再跟着配置，倒着停掉所有后台半。 */
  async stop(): Promise<void> {
    this.stopWatching?.();
    this.isStopped = true;
    await this.enqueue(async () => {
      for (const { half, shared } of this.installed.toReversed()) {
        await half?.stop();
        await shared.stop();
      }
    });
  }

  /** 每个插件现在的信息，按候选的顺序。 */
  infos(): PluginInfo[] {
    return this.installed.map((installed) => this.infoOf(installed));
  }

  /** 某个插件的信息变了就调 `listener`（带它的整条新信息）；返回取消的函数。 */
  onChange(listener: (plugin: PluginInfo) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * 启用或停用：写进配置文件就返回，起停跟着配置走。
   * @throws `RemoteError`：没有这个插件 `NOT_FOUND`；系统插件不能停用 `CONFLICT`；配置写不进去时配置服务的错误
   */
  async setEnabled(id: string, isEnabled: boolean): Promise<void> {
    const { entry } = this.find(id);
    if (entry.role === 'system' && !isEnabled) {
      throw new RemoteError({ code: 'CONFLICT', message: `系统插件 ${id} 不能停用` });
    }
    await this.parts.config.update(pluginsConfig, [
      { op: 'set', path: ['plugins', id, 'enabled'], value: isEnabled },
    ]);
  }

  /**
   * 清零失败次数，停掉再起后台半；没有后台半的什么都不做。
   * @throws `RemoteError`：没有这个插件 `NOT_FOUND`；停用着、安全模式下没起、清单不能装的 `CONFLICT`
   */
  async reload(id: string): Promise<void> {
    const { entry, half, shared } = this.find(id);
    await this.enqueue(async () => {
      this.assertCanReload(entry);
      await shared.retry();
      this.assertCanReload(entry);
      await half?.reload();
      this.notifyChanges();
    });
  }

  /**
   * `ctx.remote.provide` 的归属检查：按调用方的 fiber 往上找它属于哪个插件，见 {@link assertCanProvide}。
   * @throws 服务名不归它时
   */
  assertCanProvide(ctx: Context, serviceName: string): void {
    const owner = this.ownerOf(ctx.fiber);
    assertCanProvide(
      owner === undefined
        ? undefined
        : { id: owner.entry.candidate.id, bundled: owner.entry.candidate.bundled },
      serviceName,
    );
  }

  /** 框架服务识别调用方插件的唯一入口；核心调用返回 undefined，子 fiber 沿用后台半归属。 */
  identityOf(fiber: Fiber): PluginCaller | undefined {
    const owner = this.ownerOf(fiber);
    return owner === undefined
      ? undefined
      : { id: owner.entry.candidate.id, role: owner.entry.role };
  }

  private install(candidate: PluginCandidate): Installed {
    const entry = entryOf(candidate, this.parts.release);
    const shared = new PluginShared(candidate, {
      config: this.parts.config,
      state: this.parts.state,
    });
    if (candidate.loadHost === undefined || entry.blocked !== undefined) {
      return { entry, half: undefined, shared };
    }
    const dataDir = dataDirOf(this.parts.home, entry);
    const self: PluginSelf = { id: candidate.id, version: entry.version, dataDir };
    const scope = this.parts.root.isolate('self');
    scope.provide('self', self);
    const { loadHost } = candidate;
    const half = new HostHalf({
      id: candidate.id,
      scope,
      // 私有目录在起后台半之前建好：插件拿到 ctx.self.dataDir 时它就该在
      load: async () => {
        await mkdir(dataDir, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
        return loadHost();
      },
      timers: this.parts.timers,
      logger: this.logger,
      onChange: () => this.notifyChanges(),
    });
    return { entry, half, shared };
  }

  private find(id: string): Installed {
    const found = this.installed.find(({ entry }) => entry.candidate.id === id);
    if (found === undefined) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `这台 host 上没有插件 ${id}` });
    }
    return found;
  }

  // 插件在 apply 里再起的子 fiber 也算它的：往上找到它的后台半为止，到了根就是核心
  private ownerOf(start: Fiber): Installed | undefined {
    let fiber = start;
    while (fiber.runtime !== null) {
      const current = fiber;
      const owner = this.installed.find(({ half }) => half?.owns(current) === true);
      if (owner !== undefined) {
        return owner;
      }
      fiber = fiber.parent.fiber;
    }
    return undefined;
  }

  private isDisabled(entry: PluginEntry): boolean {
    return isPluginDisabledIn(this.parts.config.get(pluginsConfig), entry.candidate.id);
  }

  private shouldRun(entry: PluginEntry): boolean {
    const isHeldBySafeMode = this.parts.isSafeMode && entry.role === 'third-party';
    const isStoppedByOwner = this.isDisabled(entry) && entry.role !== 'system';
    return entry.blocked === undefined && !isHeldBySafeMode && !isStoppedByOwner;
  }

  private assertCanReload(entry: PluginEntry): void {
    if (this.isStopped || !this.shouldRun(entry)) {
      throw new RemoteError({
        code: 'CONFLICT',
        message: `插件 ${entry.candidate.id} 现在没在用，不能重新加载`,
      });
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.queue.then(task);
    // 每次调用的错误交给自己的调用方，不挡住后续启停。
    this.queue = next.catch(() => undefined);
    return next;
  }

  private reconcile(): Promise<void> {
    return this.enqueue(async () => {
      if (this.isStopped) {
        return;
      }
      for (const { entry, half, shared } of this.installed) {
        if (this.shouldRun(entry)) {
          await shared.start();
          // import 期间用户可能停用插件或关闭 host，不能按开始等待时的条件继续启动。
          if (!this.isStopped && this.shouldRun(entry)) {
            await half?.start();
            continue;
          }
        }
        await half?.stop();
        await shared.stop();
      }
      this.notifyChanges();
    });
  }

  private stateOf({ entry, half, shared }: Installed): PluginState {
    if (entry.blocked !== undefined) {
      return entry.blocked;
    }
    if (this.parts.isSafeMode && entry.role === 'third-party') {
      return 'safe-mode';
    }
    if (!this.shouldRun(entry)) {
      return 'disabled';
    }
    if (!shared.isReady()) {
      return 'waiting';
    }
    return half === undefined ? 'running' : STATE_OF_PHASE[half.snapshot().phase];
  }

  private diagnosticsOf({ entry, half, shared }: Installed): PluginDiagnostic[] {
    const diagnostics = [...entry.diagnostics, ...shared.diagnostics()];
    const isIgnoredStop = entry.role === 'system' && this.isDisabled(entry);
    if (isIgnoredStop) {
      diagnostics.push({ code: 'system-cannot-disable' });
    }
    if (half !== undefined && this.shouldRun(entry)) {
      diagnostics.push(...half.snapshot().diagnostics);
    }
    return diagnostics;
  }

  private infoOf(installed: Installed): PluginInfo {
    const { entry, half } = installed;
    const { candidate, manifest } = entry;
    const components = manifest === undefined ? [] : contributionIdsOf(manifest, 'components');
    return {
      id: candidate.id,
      name: entry.name,
      version: entry.version,
      role: entry.role,
      state: this.stateOf(installed),
      ...(manifest?.contract === undefined ? {} : { contract: manifest.contract }),
      hasClient: candidate.hasClient,
      hasHost: candidate.loadHost !== undefined,
      components: components.map((type) => ({ type })),
      diagnostics: this.diagnosticsOf(installed),
      failures: half?.snapshot().failures ?? 0,
    };
  }

  // 只推真变了的：后台半起、停的中间几步可能不改报出去的样子
  private notifyChanges(): void {
    for (const installed of this.installed) {
      const info = this.infoOf(installed);
      const text = JSON.stringify(info);
      if (this.reported.get(info.id) === text) {
        continue;
      }
      this.reported.set(info.id, text);
      for (const listener of this.listeners) {
        listener(info);
      }
    }
  }
}
