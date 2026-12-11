import { existsSync, realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { pluginsContract, PluginPart, RegistryEntry } from '@openatelier/protocol';
import type { z } from 'zod';
import {
  isPluginDisabledIn,
  pluginsConfig,
  type PluginCaller,
  type PluginSelf,
} from '@openatelier/sdk';
import type { Context, Fiber, Logger } from 'cordis';
import type { HostConfigService } from '../config/host-config.ts';
import type { HostStateService } from '../state/host-state.ts';
import type { HostTimers } from '../timers.ts';
import { PluginShared } from './plugin-shared.ts';
import { HostHalf } from './host-half.ts';
import { pointSharedModulesToHost } from './host-shared-modules.ts';
import type { PluginCandidate } from './plugin-candidates.ts';
import type { RepoPluginSource } from './repo-candidate.ts';
import { assertCanProvide } from './service-ownership.ts';

/** 页面经 `reportPageStart` 报来的一次结果。 */
type PageStartReport = z.output<typeof pluginsContract.methods.reportPageStart.input>;

/** 建插件服务要的东西。 */
export interface PluginServiceParts {
  readonly root: Context;
  /** 数据目录：插件的私有目录在它下面。 */
  readonly home: string;
  readonly candidates: readonly PluginCandidate[];
  /** 开发入口交来的仓库插件：重新构建好一代就换上（设计第 12 节）。 */
  readonly repoPlugins?: Pick<RepoPluginSource, 'watch'>;
  /** 安全模式：个人插件一个都不起，配置不动。 */
  readonly isSafeMode: boolean;
  readonly config: HostConfigService;
  /** 插件在 `shared` 里声明的状态登记在这里。 */
  readonly state: HostStateService;
  readonly timers: HostTimers;
}

interface Installed {
  readonly candidate: PluginCandidate;
  /** 版本目录的地址前缀（原样的和真实路径的）：这里面的模块 import 共享模块拿 host 那一份。 */
  readonly moduleRoots: readonly string[];
  readonly shared: PluginShared;
  /** 有后台部分的才有。 */
  readonly half: HostHalf | undefined;
}

const PRIVATE_DIRECTORY_MODE = 0o700;
const DATA_DIRECTORY_NAME = 'data';
const GENERATION_QUERY = 'gen';

// 版本目录不在时（插件仓被人动过）照原样认：import 时它自己就报 load-failed
function realPathOf(directory: string): string {
  return existsSync(directory) ? realpathSync(directory) : directory;
}

function hasPart(candidate: PluginCandidate, part: PluginPart): boolean {
  return candidate.manifest.parts.includes(part);
}

/**
 * 版本目录里一部分代码的模块地址，带代数（设计第 10.5 节）：Node 按地址缓存模块，同一个版本换一个代数就重新求值。
 */
function moduleUrlOf(candidate: PluginCandidate, file: string): string {
  const url = pathToFileURL(join(candidate.directory, file));
  url.searchParams.set(GENERATION_QUERY, String(candidate.generation));
  return url.href;
}

function registryEntryOf({
  id,
  kind,
  origin,
  generation,
  manifest,
}: PluginCandidate): RegistryEntry {
  return {
    id,
    version: manifest.version,
    generation,
    kind,
    origin,
    page: {
      parts: manifest.parts,
      registrations: manifest.registrations,
      activation: manifest.activation,
      ...(manifest.requires === undefined ? {} : { requires: manifest.requires }),
      inject: manifest.inject.page,
      imports: manifest.imports.page,
    },
  };
}

/**
 * host 的插件服务（需求 0107、0242）：按候选逐个起后台部分（版本目录里的 `host.js`，带代数），每个插件一个隔离的上下文
 * （里面是它自己的 `ctx.self`），出错只坏它自己；跟着 `config/plugins.json` 起停；认服务名的归属；给 `welcome` 和
 * `registry` 话题报这台 host 上登记着的插件。按需触发、试用、换版本留给 K5、K9。
 */
export class PluginService {
  private readonly parts: PluginServiceParts;
  private readonly logger: Logger;
  private installed: readonly Installed[];
  private readonly listeners = new Set<(entries: readonly RegistryEntry[]) => void>();
  private reported = '';
  private queue: Promise<void> = Promise.resolve();
  private isStopped = false;
  private stopWatching: (() => void) | undefined;
  private stopWatchingRepo: (() => void) | undefined;
  private readonly stopRefreshing: () => void;
  private readonly stopSharing: () => void;

  constructor(parts: PluginServiceParts) {
    this.parts = parts;
    this.logger = parts.root.logger('plugins');
    this.installed = parts.candidates.map((candidate) => this.install(candidate));
    // 版本目录里的代码（host.js、shared.js 和它们拆出来的块）import 共享模块时拿 host 这一份
    this.stopSharing = pointSharedModulesToHost((url) =>
      this.installed.some(({ moduleRoots }) => moduleRoots.some((root) => url.startsWith(root))),
    );
    // cordis 报后台部分的 fiber 状态变了（要的服务来了、走了，或者重新 apply 抛错），交给它自己重新认
    this.stopRefreshing = parts.root.on('internal/status', (fiber: Fiber) => {
      this.ownerOf(fiber)?.half?.refresh();
    });
  }

  /** 按顺序起要起的后台部分，等它们都有了结果（起好、在等服务、失败）；之后跟着配置起停。单个插件失败不抛。 */
  async start(): Promise<void> {
    this.stopWatching = this.parts.config.watch(pluginsConfig, () => {
      this.reconcile().catch((error: unknown) => this.logger.error('%s', String(error)));
    });
    this.stopWatchingRepo = this.parts.repoPlugins?.watch(
      (candidate) => {
        this.replace(candidate).catch((error: unknown) => this.logger.error('%s', String(error)));
      },
      ({ directory, message }) => {
        this.logger.warn('仓库插件 %s 重新构建失败，接着用上一代：%s', directory, message);
      },
    );
    await this.reconcile();
  }

  /** 不再跟着配置，倒着停掉所有后台部分。 */
  async stop(): Promise<void> {
    this.stopWatching?.();
    this.stopWatchingRepo?.();
    this.isStopped = true;
    await this.enqueue(async () => {
      for (const { half, shared } of this.installed.toReversed()) {
        await half?.stop();
        await shared.stop();
      }
    });
    this.stopSharing();
    this.stopRefreshing();
  }

  /**
   * 同一个插件换上新的一代（开发版的仓库插件重新构建好了）：停掉旧的、照配置起新的，注册表推一次新表，页面按新代数重新取。
   * 没登记过的 id 当新加的。
   */
  async replace(candidate: PluginCandidate): Promise<void> {
    await this.enqueue(async () => {
      const old = this.installed.find((installed) => installed.candidate.id === candidate.id);
      await old?.half?.stop();
      await old?.shared.stop();
      const others = this.installed.filter((installed) => installed !== old);
      this.installed = [...others, this.install(candidate)];
    });
    await this.reconcile();
  }

  /** 注册表：这台 host 上登记着的插件（装着、启用、没被安全模式挡住的），按候选的顺序。 */
  registry(): RegistryEntry[] {
    return this.installed
      .filter(({ candidate }) => this.shouldRun(candidate))
      .map(({ candidate }) => registryEntryOf(candidate));
  }

  /** 注册表变了就调 `listener`（带整份新表）；返回取消的函数。 */
  onRegistryChange(listener: (entries: readonly RegistryEntry[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 登记着的这一版插件的版本目录；不是这一版、这一代（或者没登记）是 undefined。`/plugins/` 路由按它回文件。 */
  registeredFiles(
    id: string,
    version: string,
    generation: number,
  ): { directory: string; files: ReadonlySet<string> } | undefined {
    const found = this.installed.find(({ candidate }) => {
      const isThisVersion =
        candidate.id === id &&
        candidate.manifest.version === version &&
        candidate.generation === generation;
      return isThisVersion && this.shouldRun(candidate);
    });
    if (found === undefined) {
      return undefined;
    }
    const { directory, manifest } = found.candidate;
    return { directory, files: new Set(Object.keys(manifest.files)) };
  }

  /** 页面报来这一代前端部分起没起好：这一版只记日志，试用、转正由 K5 接上。 */
  notePageStart(report: PageStartReport): void {
    const { id, version, generation, outcome } = report;
    if (outcome === 'started') {
      this.logger.debug('插件 %s %s 第 %d 代的前端部分起好了', id, version, generation);
      return;
    }
    this.logger.warn(
      '插件 %s %s 第 %d 代的前端部分起不来：%s',
      id,
      version,
      generation,
      JSON.stringify(outcome.failed),
    );
  }

  /**
   * `ctx.remote.provide` 的归属检查：按调用方的 fiber 往上找它属于哪个插件，见 {@link assertCanProvide}。
   * @throws 服务名不归它时
   */
  assertCanProvide(ctx: Context, serviceName: string): void {
    assertCanProvide(this.ownerOf(ctx.fiber)?.candidate.id, serviceName);
  }

  /** 框架服务识别调用方插件的唯一入口；核心调用返回 undefined，子 fiber 沿用后台部分的归属。 */
  identityOf(fiber: Fiber): PluginCaller | undefined {
    const owner = this.ownerOf(fiber);
    return owner === undefined ? undefined : { id: owner.candidate.id, kind: owner.candidate.kind };
  }

  private install(candidate: PluginCandidate): Installed {
    // Node 按真实路径给出 import 方的地址（比如 macOS 的 /var 其实是 /private/var），两种写法都认
    const moduleRoots = [candidate.directory, realPathOf(candidate.directory)].map(
      (directory) => pathToFileURL(directory + sep).href,
    );
    const shared = new PluginShared(candidate.id, {
      config: this.parts.config,
      state: this.parts.state,
      load: hasPart(candidate, 'shared')
        ? () => import(moduleUrlOf(candidate, 'shared.js'))
        : undefined,
    });
    if (!hasPart(candidate, 'host')) {
      return { candidate, moduleRoots, half: undefined, shared };
    }
    const dataDir = join(this.parts.home, DATA_DIRECTORY_NAME, candidate.id);
    const self: PluginSelf = { id: candidate.id, version: candidate.manifest.version, dataDir };
    const scope = this.parts.root.isolate('self');
    scope.provide('self', self);
    const half = new HostHalf({
      id: candidate.id,
      scope,
      // 私有目录在起后台部分之前建好：插件拿到 ctx.self.dataDir 时它就该在
      load: async () => {
        await mkdir(dataDir, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });
        return import(moduleUrlOf(candidate, 'host.js'));
      },
      timers: this.parts.timers,
      logger: this.logger,
      onChange: () => {
        this.logger.debug('插件 %s 的后台部分：%s', candidate.id, half.snapshot().phase);
      },
    });
    return { candidate, moduleRoots, half, shared };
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

  private isDisabled(candidate: PluginCandidate): boolean {
    return isPluginDisabledIn(this.parts.config.get(pluginsConfig), candidate.id);
  }

  // 系统插件停不了；安全模式只挡个人插件
  private shouldRun(candidate: PluginCandidate): boolean {
    const isHeldBySafeMode = this.parts.isSafeMode && candidate.kind === 'personal';
    const isStoppedByOwner = this.isDisabled(candidate) && candidate.kind !== 'system';
    return !isHeldBySafeMode && !isStoppedByOwner;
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
      for (const { candidate, half, shared } of this.installed) {
        if (this.shouldRun(candidate)) {
          await shared.start();
          // import 期间用户可能停用插件或关闭 host，不能按开始等待时的条件继续启动。
          if (!this.isStopped && this.shouldRun(candidate)) {
            await half?.start();
            continue;
          }
        }
        await half?.stop();
        await shared.stop();
      }
      this.notifyRegistryChange();
    });
  }

  // 只推真变了的：配置改了别的插件、改回原样都不算
  private notifyRegistryChange(): void {
    const entries = this.registry();
    const text = JSON.stringify(entries);
    if (this.reported === text) {
      return;
    }
    this.reported = text;
    for (const listener of this.listeners) {
      listener(entries);
    }
  }
}
