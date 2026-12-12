import {
  pluginsContract,
  type HostId,
  type RegistryEntry,
  type UiGroup,
  type UiRole,
} from '@openatelier/protocol';
import { createChangeNotifier, type HostConnections } from '@openatelier/sdk';
import type { Logger } from 'cordis';
import { START_TIMEOUT_MS, type PageLoadOutcome } from './page-loader.ts';

/** 版本组里的一个插件。 */
type UiGroupMember = UiGroup['plugins'][number];

/**
 * 要内核告诉用户的一件事（需求 0265、0269）：哪个角色、怎么了。`reloading`：起不来、换回了上一个版本，正在整页重载；`timed-out`：
 * 10 秒没起来，正在整页重载；`missing`：起不来、没有可退的了，这次只缺它；`updated`：换了版本（别的窗口里换的），重新载入界面
 * 以后才用上，带「重新载入界面」；`updating`：在这个窗口里确认换的，正在整页重载。文案由内核按角色写，这里不带插件 id。
 */
export interface UiGroupNotice {
  readonly role: UiRole;
  readonly kind: 'reloading' | 'timed-out' | 'missing' | 'updated' | 'updating';
}

/** 主进程那一侧（Mac 客户端的桥）：等画布的第一帧、收到了。浏览器页面里没有。 */
interface FirstFrameWatcher {
  awaitCanvasFirstFrame(): void;
  reportCanvasFirstFrame(): void;
}

/** {@link UiGroupController} 要的东西。 */
export interface UiGroupControllerParts {
  readonly hosts: () => HostConnections | undefined;
  /** 告诉用户一件事。 */
  readonly notify: (notice: UiGroupNotice) => void;
  /** 整页重载这个窗口（浏览器里是 `location.reload()`）。 */
  readonly reloadPage: () => void;
  /** 画布起不来、也没有可退的了：交给安全模式页（需求 0267）。 */
  readonly onCanvasUnavailable: () => void;
  /** 窗口此刻看不见（`document.hidden`）：这时画不出动画帧，画布起好了就直接报第一帧。 */
  readonly isPageHidden: () => boolean;
  readonly firstFrames: FirstFrameWatcher | undefined;
  readonly logger: Logger;
  /** 这个插件是不是在这个窗口里经设置确认换的（需求 0269，插件市场记的）。 */
  readonly isUiChangeConfirmedHere: (id: RegistryEntry['id']) => boolean;
  /**
   * 这个窗口有本机 host 要连（Mac 客户端的 preload、开发页面给了来源）：有的话，跟它握手之前各角色都算在起。Mac 客户端的 host
   * 等页面起来才拉起，拉起之前 `ctx.hosts` 里还没有它。
   */
  readonly hasLocalHost: boolean;
  readonly afterDelay: (delayMs: number, callback: () => void) => () => void;
}

/**
 * 版本组里各角色此刻还在不在起（需求 0269）：本机 host 还在连（没握手、也没确定连不上）时都算在起；握手以后，组里有担这个角色的
 * 插件、加载器还没给出结果（起好了、起不来、取不到）才算。握手最多等 {@link LOCAL_HANDSHAKE_TIMEOUT_MS}，加载器 10 秒内一定给
 * 结果。担角色的契约（设置入口）没有提供方时，内核据此分「还在起」和「起不来」。
 */
export interface UiRoleStates {
  isStarting(role: UiRole): boolean;
  /** 哪个角色起完了、版本组换了就通知；回取消的函数。 */
  subscribe(listener: () => void): () => void;
}

/** 没有版本组（内核自己的测试、没连 host 时）：哪个角色都不在起。 */
export const NO_UI_ROLES_STARTING: UiRoleStates = {
  isStarting: () => false,
  subscribe: () => () => undefined,
};

// 加载器 10 秒没起来记的码（page-loader.ts 的 start-timeout）
const START_TIMEOUT_CODE = 'start-timeout';
/**
 * 等本机 host 握手最多等多久（需求 0269）：Mac 客户端的 host 在页面起来以后才拉起，机器忙时要十几秒；过了还没握上手就当连不上，
 * 担角色的契约不再算在起。
 */
export const LOCAL_HANDSHAKE_TIMEOUT_MS = 30_000;
// 握手以后到加载器开始起组员之间：拿注册表、探一下取不取得到
const BEFORE_START_MARGIN_MS = 10_000;
/**
 * 握手以后组员最多等多久有结果（需求 0269，一审 M1）：加载器 10 秒内一定给结果，再留出开始起之前的工夫。过了还没结果（比如加载器
 * 根本没起它）也当有了结果，担角色的契约不再一直「在起」，等它的齿轮、⌘, 按那时的状态走。
 */
export const GROUP_START_LIMIT_MS = START_TIMEOUT_MS + BEFORE_START_MARGIN_MS;
const REJECTED = 'rejected';

function memberKeyOf({ id, version, generation }: UiGroupMember | RegistryEntry): string {
  return `${id}@${version}~${String(generation)}`;
}

function isSameGeneration(member: UiGroupMember, entry: RegistryEntry): boolean {
  return (
    member.id === entry.id &&
    member.version === entry.version &&
    member.generation === entry.generation
  );
}

/**
 * 页面这一侧的界面系统插件版本组（需求 0265）：本机 host 在 `welcome.uiGroup` 里发这个窗口这次用哪几个插件、各担什么角色。
 * 加载器起完一个，这里按角色定下一步：起不来、host 说换下了，提示一声、整页重载；host 说不用重载（没有可退的、重载用完了），
 * 画布交给安全模式页，别的这次只缺它。画布还要报第一帧：只认组里担画布的那一代报的第一次。代码里只有角色名。
 */
export class UiGroupController implements UiRoleStates {
  private readonly parts: UiGroupControllerParts;
  private readonly reportedFirstFrames = new Set<string>();
  // 加载器给过结果的组员，按插件 id 记：起好了、起不来、取不到都算有了结果；作废的不算，后来的那一次还会给。不按代数认：组里记的
  // 是第 N 代、加载器起的是第 N+1 代时也算有了结果，不然这个角色一直「在起」（0269 一审 M1）
  private readonly settledPlugins = new Set<RegistryEntry['id']>();
  private readonly roleChanges = createChangeNotifier();
  private isWatchingCanvas = false;
  private isHandshakeOverdue = false;
  private limitedGroupId: UiGroup['groupId'] | undefined;

  constructor(parts: UiGroupControllerParts) {
    this.parts = parts;
    parts.afterDelay(LOCAL_HANDSHAKE_TIMEOUT_MS, () => {
      this.isHandshakeOverdue = true;
      this.roleChanges.notify();
    });
  }

  isStarting(role: UiRole): boolean {
    const group = this.group();
    if (group === undefined) {
      return this.isAwaitingHandshake();
    }
    const member = group.plugins.find((each) => each.role === role);
    return member !== undefined && !this.settledPlugins.has(member.id);
  }

  // 本机 host 还在连：还没握过手，也还没确定连不上（被拒、等过了上限）。登记以前（Mac 客户端还在拉起 host）看入口说有没有它
  private isAwaitingHandshake(): boolean {
    if (this.isHandshakeOverdue) {
      return false;
    }
    const local = this.parts.hosts()?.local();
    if (local === undefined) {
      return this.parts.hasLocalHost;
    }
    const hasHandshaken = local.hostId !== null;
    return !hasHandshaken && local.state !== REJECTED;
  }

  subscribe(listener: () => void): () => void {
    return this.roleChanges.subscribe(listener);
  }

  /** 本机 host 的版本组变了（握手了）：组里有画布、还没让主进程等，就让它开始等第一帧。 */
  handleHostChange(): void {
    this.limitGroupStart();
    this.roleChanges.notify();
    const canvas = this.group()?.plugins.find(({ role }) => role === 'canvas');
    if (canvas === undefined || this.isWatchingCanvas) {
      return;
    }
    this.isWatchingCanvas = true;
    this.parts.firstFrames?.awaitCanvasFirstFrame();
  }

  // 来了新的版本组：给它的组员定上限，到点还没结果的也算有了结果
  private limitGroupStart(): void {
    const group = this.group();
    if (group === undefined || group.groupId === this.limitedGroupId) {
      return;
    }
    this.limitedGroupId = group.groupId;
    this.parts.afterDelay(GROUP_START_LIMIT_MS, () => {
      group.plugins.forEach(({ id }) => this.settledPlugins.add(id));
      this.roleChanges.notify();
    });
  }

  /** 加载器起完一个插件：不是组里的不管；组里记的不是这一代的，只记有了结果，起不来以后怎么办不在这里定。 */
  handleOutcome(entry: RegistryEntry, outcome: PageLoadOutcome): void {
    const isGroupPlugin = this.group()?.plugins.some(({ id }) => id === entry.id) === true;
    if (!isGroupPlugin || outcome === 'superseded') {
      return;
    }
    this.settledPlugins.add(entry.id);
    this.roleChanges.notify();
    const member = this.memberOf(entry);
    if (member === undefined) {
      return;
    }
    if (outcome === 'started') {
      if (member.role === 'canvas' && this.parts.isPageHidden()) {
        this.reportFirstFrame(entry);
      }
      return;
    }
    if (outcome === 'unreachable') {
      return;
    }
    outcome.reload
      .then((shouldReload) => this.afterFailure(member, outcome.failed.code, shouldReload))
      .catch((error: unknown) => this.parts.logger.error('界面插件起不来以后没处理好', error));
  }

  // host 回了要不要重载：重载就提示一声、整页重载；不重载时画布交给安全模式页，别的这次只缺它
  private afterFailure(member: UiGroupMember, code: string, shouldReload: boolean): void {
    if (shouldReload) {
      const isTimeout = code === START_TIMEOUT_CODE;
      this.parts.notify({ role: member.role, kind: isTimeout ? 'timed-out' : 'reloading' });
      this.parts.reloadPage();
      return;
    }
    if (member.role === 'canvas') {
      this.parts.onCanvasUnavailable();
      return;
    }
    this.parts.notify({ role: member.role, kind: 'missing' });
  }

  /**
   * 注册表里一个起过的插件换了版本或代数（需求 0269）：是这个窗口版本组里的，就不在页里热换，回真。在这个窗口里经设置确认换的，
   * 说一句、整页重载一次；别的窗口换的只提示，带「重新载入界面」，不打断这个窗口。不是组里的回假，照旧热换。
   */
  handleReplaced(running: RegistryEntry, next: RegistryEntry): boolean {
    const member = this.memberOf(running);
    if (member === undefined) {
      return false;
    }
    if (this.parts.isUiChangeConfirmedHere(next.id)) {
      this.parts.notify({ role: member.role, kind: 'updating' });
      this.parts.reloadPage();
      return true;
    }
    this.parts.notify({ role: member.role, kind: 'updated' });
    return true;
  }

  /** 插件经 `ctx.layers.reportFirstFrame()` 报第一帧：只认组里担画布的这一代、只报一次。 */
  reportFirstFrame(entry: RegistryEntry): void {
    const group = this.group();
    const member = this.memberOf(entry);
    const key = memberKeyOf(entry);
    const hostId = this.localHostId();
    const isCanvas = member?.role === 'canvas';
    if (group === undefined || !isCanvas || hostId === null || this.reportedFirstFrames.has(key)) {
      return;
    }
    this.reportedFirstFrames.add(key);
    this.parts.firstFrames?.reportCanvasFirstFrame();
    const { id, version, generation } = entry;
    this.parts
      .hosts()
      ?.proxy(pluginsContract)
      .call('reportFirstFrame', { hostId, groupId: group.groupId, id, version, generation })
      .catch((error: unknown) => this.parts.logger.warn(`画布 ${id} 的第一帧没报给 host`, error));
  }

  private group(): UiGroup | undefined {
    return this.parts.hosts()?.local()?.uiGroup ?? undefined;
  }

  private localHostId(): HostId | null {
    return this.parts.hosts()?.local()?.hostId ?? null;
  }

  private memberOf(entry: RegistryEntry): UiGroupMember | undefined {
    return this.group()?.plugins.find((member) => isSameGeneration(member, entry));
  }
}
