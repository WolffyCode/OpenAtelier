import {
  appUpdateContract,
  RemoteError,
  willClearCanvas,
  type AppChange,
  type AppUpdateState,
  type HostId,
} from '@openatelier/protocol';
import {
  APP_UPDATE_NOT_CONNECTED,
  compareVersions,
  type AppUpdateDesktopActions,
  type AppUpdateSignal,
  type AppUpdateView,
  type HostConnections,
  type ServiceProxy,
  type TopicHandle,
  createChangeNotifier,
} from '@openatelier/sdk';
import { WORKBENCH_STORAGE_VERSION } from '../storage/schema.ts';

/**
 * 软件更新在页面这一侧的状态（需求 0227）：跟着本机 host 订阅 `openatelier.shell/app-update` 的 `state` 话题，算浮岛上的「更新」按钮出不出、
 * 小圆点什么颜色，转调检查、下载这几个方法。浮岛只管画，规则都在这里。装、回到上一个版本不经 host，走 Mac 客户端的
 * preload（需求 0226），不在这个服务里。
 */

/** 有了就该让人看一眼的：有新版本、正在下、下好了。 */
const INFO_PHASES: ReadonlySet<AppUpdateState['phase']> = new Set([
  'available',
  'downloading',
  'ready',
]);
/** 出错、位置不对：要让人知道。 */
const WARNING_PHASES: ReadonlySet<AppUpdateState['phase']> = new Set(['failed', 'blocked']);

/**
 * 按钮出不出、小圆点什么颜色（设计第 9.1 节）：出错、位置不对、正在用的版本被撤回、换包没成、一次性提示是警告色；
 * 有新版本、正在下、下好了、刚更新完是主题色；别的不出。不查（`disabled`）时什么都不出。
 */
export function appUpdateSignalOf(state: AppUpdateState | undefined): AppUpdateSignal {
  if (state === undefined || state.phase === 'disabled') {
    return 'none';
  }
  const isUnsuccessfulSwap =
    state.lastResult !== undefined && state.lastResult.outcome !== 'installed';
  const isWarning =
    WARNING_PHASES.has(state.phase) ||
    state.withdrawnCurrent !== undefined ||
    state.notice !== undefined ||
    isUnsuccessfulSwap;
  if (isWarning) {
    return 'warning';
  }
  const isInfo = INFO_PHASES.has(state.phase) || state.lastResult !== undefined;
  return isInfo ? 'info' : 'none';
}

/**
 * 一份状态在页面上的样子（需求 0227、0291）：该不该提醒，和换到发现的那一版、上一个版本画布会不会清空（照这个客户端的画布
 * 格式号算，插件拿不到它）。
 */
export function appUpdateViewOf(state: AppUpdateState): AppUpdateView {
  const { release, previous } = state;
  return {
    state,
    signal: appUpdateSignalOf(state),
    isCanvasClearedByInstall:
      release !== undefined && willClearCanvas(release.canvasFormat, WORKBENCH_STORAGE_VERSION),
    isCanvasClearedBySwapBack:
      previous !== undefined && willClearCanvas(previous.canvasFormat, WORKBENCH_STORAGE_VERSION),
  };
}

/** 新版本的更新内容里，只留「现在用的」之后的那几条（设计第 6.3 节）；版本号认不出的当不在这之后。 */
export function changesSince(current: string, changes: readonly AppChange[]): AppChange[] {
  return changes.filter((change) => {
    try {
      return compareVersions(change.version, current) > 0;
    } catch {
      // 清单里的版本号认不出：不知道它在不在这之后，不列
      return false;
    }
  });
}

/** 软件更新的状态和操作，见文件开头。 */
export class AppUpdateService {
  private readonly hosts: HostConnections;
  private readonly remote: ServiceProxy<typeof appUpdateContract>;
  private readonly changes = createChangeNotifier();
  private readonly stopFollowing: () => void;
  private followedHostId: HostId | null = null;
  private subscription: TopicHandle | undefined;
  private view: AppUpdateView = APP_UPDATE_NOT_CONNECTED;

  constructor(hosts: HostConnections) {
    this.hosts = hosts;
    this.remote = hosts.proxy(appUpdateContract);
    this.stopFollowing = hosts.subscribe(() => this.followLocalHost());
    this.followLocalHost();
  }

  /** 此刻的样子；没变时是同一个对象。 */
  current(): AppUpdateView {
    return this.view;
  }

  /** 变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener);
  }

  /** 查一次。`isManual` 是你点的：结果都写进状态（定时查的只在有新版本时改）。 */
  async check(isManual: boolean): Promise<void> {
    await this.remote.call('check', { hostId: this.localHostId(), isManual });
  }

  async download(): Promise<void> {
    await this.remote.call('download', { hostId: this.localHostId() });
  }

  async cancelDownload(): Promise<void> {
    await this.remote.call('cancelDownload', { hostId: this.localHostId() });
  }

  async retry(): Promise<void> {
    await this.remote.call('retry', { hostId: this.localHostId() });
  }

  /** 跳过这一版：以后不再提示它，直到有更新的。 */
  async skip(version: string): Promise<void> {
    await this.remote.call('skip', { hostId: this.localHostId(), version });
  }

  /** 关掉「已经是最新」、不带版本的失败、一次性提示和上次换包的结果。 */
  async dismiss(): Promise<void> {
    await this.remote.call('dismiss', { hostId: this.localHostId() });
  }

  /** 撤掉订阅，不再跟着本机 host。 */
  close(): void {
    this.stopFollowing();
    this.subscription?.close();
    this.subscription = undefined;
  }

  /** 跟着的本机 host。@throws `UNAVAILABLE`：还没连上 */
  private localHostId(): HostId {
    if (this.followedHostId === null) {
      throw new RemoteError({ code: 'UNAVAILABLE', message: '还没连上本机的后台，查不了更新' });
    }
    return this.followedHostId;
  }

  private followLocalHost(): void {
    const hostId = this.hosts.local()?.hostId ?? null;
    if (hostId === this.followedHostId) {
      return;
    }
    this.followedHostId = hostId;
    this.subscription?.close();
    this.subscription = undefined;
    this.replace(undefined);
    if (hostId === null) {
      return;
    }
    const handle = this.remote.watch(
      'state',
      { hostId },
      {
        onOpening: ({ data }) => this.replace(data),
        onEvent: (state) => this.replace(state),
        onClosed: () => {
          handle.close();
          if (this.subscription === handle) {
            this.subscription = undefined;
          }
        },
      },
    );
    this.subscription = handle;
  }

  private replace(state: AppUpdateState | undefined): void {
    if (state === this.view.state) {
      return;
    }
    this.view = state === undefined ? APP_UPDATE_NOT_CONNECTED : appUpdateViewOf(state);
    this.changes.notify();
  }
}

/** 内核要的那几样：此刻的状态、变了通知，和检查、下载这几个方法。 */
export type AppUpdateCalls = Pick<
  AppUpdateService,
  'current' | 'subscribe' | 'check' | 'download' | 'cancelDownload' | 'retry' | 'skip' | 'dismiss'
>;

/**
 * 页面入口交给工作台运行时的软件更新入口（需求 0227、0291）：状态和检查、下载走 {@link AppUpdateService}；装、退回、在访达里显示、
 * 打开下载页只有 Mac 客户端主进程做得了，应用菜单的「检查更新…」也从那里来，都经 preload 交进来（浏览器页面里没有）。内核的
 * 浮岛和页面侧门面 `openatelier.shell/client-app-update` 读的都是运行时里这一份。
 */
export interface AppUpdateEntry {
  readonly service: AppUpdateCalls;
  /** 浏览器页面里没有。 */
  readonly actions: AppUpdateDesktopActions | undefined;
  /** 应用菜单要打开更新面板时调 `listener`；返回取消的函数。浏览器页面里没有。 */
  readonly onOpenRequest: ((listener: () => void) => () => void) | undefined;
}
