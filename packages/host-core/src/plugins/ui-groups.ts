import {
  UI_RELOADS_PER_LAUNCH,
  UI_ROLES,
  UI_STEPS,
  type PluginDiagnosticInfo,
  type PluginId,
  type UiGroup,
  type UiRole,
} from '@openatelier/protocol';
import type { PageStartReport } from './activation/host-activator.ts';
import type { InstalledPlugin } from './store/installed-record.ts';

/** 现在登记着、担着一个角色的界面系统插件。 */
export interface RolePlugin {
  readonly id: PluginId;
  readonly version: string;
  readonly generation: number;
  readonly role: UiRole;
}

/** 这个插件这次用的是哪一步：现在用的（0）、上一个（1）、自带的（2）。 */
export type UiStep = UiGroup['plugins'][number]['step'];

/**
 * 插件仓里这个插件这次用的是哪一步。自动换回过（`fallback`）以后：
 * - 这一次换成了上一个（`fallback.now` 是 `previous`；起不来、加载前核不过都是）：上一个；
 * - 这一次换成了自带的（`bundled`，需求 0268：没有上一个、或者上一个就是自带的那版）：自带的；
 * - 这一次没得退（`none`）：要看之前退过没有。起不来退过时记了跳过的版本（`skipped`），记着就是还在退到的那一步上：现在用的
 *   是自带的那版就是自带的，不然是上一个；没记就是一直在现在用的那一版上，新版本坏了又没处退，还是现在用的。
 * 装上新的一版时 `fallback` 清掉。
 */
export function uiStepOf(
  plugin: Pick<InstalledPlugin, 'fallback' | 'skipped' | 'current' | 'bundled'> | undefined,
): UiStep {
  const fallback = plugin?.fallback;
  if (plugin === undefined || fallback === undefined) {
    return UI_STEPS.current;
  }
  const hasFallenBack = fallback.now !== 'none' || plugin.skipped !== undefined;
  if (!hasFallenBack) {
    return UI_STEPS.current;
  }
  const isOnBundled = plugin.current.version === plugin.bundled?.version;
  return isOnBundled ? UI_STEPS.bundled : UI_STEPS.previous;
}

/** 一个插件的一代：哪个、哪一版、第几代。 */
type PluginGeneration = Pick<RolePlugin, 'id' | 'version' | 'generation'>;

/** {@link UiGroups} 要插件服务给的。 */
export interface UiGroupParts {
  /** 现在登记着、担角色的插件。 */
  readonly rolePlugins: () => readonly RolePlugin[];
  /** 这个插件这次用的是哪一步。 */
  readonly stepOf: (id: PluginId) => Promise<UiStep>;
  /**
   * 交给触发器记这一代前端部分起没起好：起不来照状态机换下它（系统插件换回上一版、记跳过的版本）。`shouldProveVersion` 是起好了
   * 算不算这一版转正；不给照触发器自己的规矩（只有前端部分的才算）。
   */
  readonly notePageStart: (report: PageStartReport, shouldProveVersion?: boolean) => Promise<void>;
  /** 新的一个组号。 */
  readonly newGroupId: () => string;
}

/** 这个窗口这次发下去的画布走到哪了：在起、起好了（等第一帧）、有了结果（第一帧、起不来、可疑都算）。 */
type CanvasPhase = 'starting' | 'started' | 'settled';

/**
 * 一个窗口这一次启动的账：还能整页重载几次；这次加载的组和要组的那条连接（`clientId` 每次整页重载都换，同一个再来是重连）；
 * 组里的画布走到哪了；这个组批过重载没有。
 */
interface WindowRecord {
  reloadsLeft: number;
  group: UiGroup | undefined;
  clientId: string | undefined;
  canvas: { readonly generation: PluginGeneration; phase: CanvasPhase } | undefined;
  hasGrantedReload: boolean;
}

/** 页面报的一次第一帧：哪个组、哪一代。 */
type FirstFrame = PluginGeneration & { readonly groupId: string };

// 画布那一个画不出第一帧时记进诊断的码
const NO_FIRST_FRAME = 'no-first-frame';

function sameGeneration(first: PluginGeneration, second: PluginGeneration): boolean {
  return (
    first.id === second.id &&
    first.version === second.version &&
    first.generation === second.generation
  );
}

/**
 * 画布报了起好、起不来：记下它走到哪了。已经有结果的（插件在 apply 里就报了第一帧、回执先到）不改回「起好了」，不然下次整页重载
 * 会把它当成没回执（复审 N1）。
 */
function followCanvas(record: WindowRecord, report: PageStartReport): void {
  const { canvas } = record;
  if (canvas === undefined || canvas.phase === 'settled') {
    return;
  }
  canvas.phase = report.outcome === 'started' ? 'started' : 'settled';
}

/**
 * 界面系统插件的版本组（需求 0265）：按窗口记这一次启动还能整页重载几次、发下去的画布报没报第一帧。换下哪一版不在这里算：
 * 起不来交给触发器，跟别的系统插件走同一个状态机（换回上一版、记跳过的版本）；这里只看换没换成、这个窗口还有没有重载次数，
 * 回页面要不要整页重载。代码里只有角色名，哪个插件担哪个角色是清单里写的数据。
 *
 * 只有这个窗口报了画布起好了，才等它的第一帧：远端的 host 收不到页面的起好（页面只跑本机 host 的插件），断线重连也不重新等。
 */
export class UiGroups {
  private readonly parts: UiGroupParts;
  private readonly windows = new Map<string, WindowRecord>();

  constructor(parts: UiGroupParts) {
    this.parts = parts;
  }

  /**
   * 这个窗口这次的版本组。同一条连接身份（`clientId`）又来要组是断线重连：原样回上次的组，不判、不扣。新的一次加载：上次
   * 起好了的画布一直没报第一帧（浏览器里没有主进程替它计时，卡住以后用户自己重载），先按起不来换下它、扣一次重载，再按现在
   * 登记着的发。
   */
  async groupFor(windowId: string, clientId: string): Promise<UiGroup> {
    const record = this.recordOf(windowId);
    if (record.group !== undefined && record.clientId === clientId) {
      return record.group;
    }
    const stuck = record.canvas?.phase === 'started' ? record.canvas.generation : undefined;
    if (stuck !== undefined && this.isRegistered(stuck)) {
      await this.failRegistered(stuck, { code: NO_FIRST_FRAME });
      record.reloadsLeft = Math.max(0, record.reloadsLeft - 1);
    }
    const plugins = await Promise.all(
      this.parts.rolePlugins().map(async (plugin) => ({
        ...plugin,
        step: await this.parts.stepOf(plugin.id),
      })),
    );
    const roles = new Set(plugins.map(({ role }) => role));
    const group: UiGroup = {
      groupId: this.parts.newGroupId(),
      plugins,
      requiredRoles: UI_ROLES.filter((role) => roles.has(role)),
      reloadsLeft: record.reloadsLeft,
    };
    const canvas = plugins.find(({ role }) => role === 'canvas');
    record.group = group;
    record.clientId = clientId;
    record.canvas = canvas === undefined ? undefined : { generation: canvas, phase: 'starting' };
    record.hasGrantedReload = false;
    return group;
  }

  /**
   * 页面报一代前端部分起没起好。版本组里的那几个：画布起好了不算转正（从这时起等它的第一帧），别的起好了就转正；起不来、换下了、
   * 这个窗口还有重载次数，回 `reload: true`。别的插件照旧交给触发器，不重载。
   */
  async noteStart(windowId: string | undefined, report: PageStartReport): Promise<boolean> {
    const record = windowId === undefined ? undefined : this.windows.get(windowId);
    const member = record?.group?.plugins.find((plugin) => sameGeneration(plugin, report));
    if (record === undefined || member === undefined) {
      await this.parts.notePageStart(report);
      return false;
    }
    if (member.role === 'canvas') {
      followCanvas(record, report);
    }
    await this.parts.notePageStart(report, member.role !== 'canvas');
    if (report.outcome === 'started') {
      return false;
    }
    return this.grantReload(record, member);
  }

  /** 页面报画布画出了第一帧：这一代转正，不再等它。不是这个窗口这次的组、这次的画布（迟到的回执）不理。 */
  async noteFirstFrame(windowId: string | undefined, frame: FirstFrame): Promise<void> {
    const record = windowId === undefined ? undefined : this.windows.get(windowId);
    const canvas = record?.canvas;
    const isThisGroup = record?.group?.groupId === frame.groupId;
    if (canvas === undefined || !isThisGroup || !sameGeneration(canvas.generation, frame)) {
      return;
    }
    if (canvas.phase === 'settled') {
      return;
    }
    canvas.phase = 'settled';
    const { id, version, generation } = frame;
    await this.parts.notePageStart({ id, version, generation, outcome: 'started' }, true);
  }

  /**
   * Mac 主进程报这个窗口的画布可疑（窗口看得见时 15 秒没报第一帧、渲染进程没响应）：画布还没有结果的话，按起不来换下它，回要不要
   * 整页重载。已经有结果（报过第一帧、起不来）、这次没有画布的不理。
   */
  async noteSuspect(windowId: string, reason: string): Promise<boolean> {
    const record = this.windows.get(windowId);
    const canvas = record?.canvas;
    if (record === undefined || canvas === undefined || canvas.phase === 'settled') {
      return false;
    }
    canvas.phase = 'settled';
    if (!this.isRegistered(canvas.generation)) {
      return false;
    }
    await this.failRegistered(canvas.generation, { code: reason });
    return this.grantReload(record, canvas.generation);
  }

  private recordOf(windowId: string): WindowRecord {
    const existing = this.windows.get(windowId);
    if (existing !== undefined) {
      return existing;
    }
    const record: WindowRecord = {
      reloadsLeft: UI_RELOADS_PER_LAUNCH,
      group: undefined,
      clientId: undefined,
      canvas: undefined,
      hasGrantedReload: false,
    };
    this.windows.set(windowId, record);
    return record;
  }

  private isRegistered(plugin: PluginGeneration): boolean {
    return this.parts.rolePlugins().some((each) => sameGeneration(each, plugin));
  }

  private failRegistered(plugin: PluginGeneration, failed: PluginDiagnosticInfo): Promise<void> {
    return this.parts.notePageStart({ ...plugin, outcome: { failed } }, false);
  }

  /**
   * 一个起不来以后要不要整页重载。这个组已经批过一次（同一次加载里几个一起坏）：页面本来就要重载，回 `true`、不再扣。没批过：
   * 换下了（登记着的已经不是这一代）、还有次数才批，扣一次；没有上一个可退时重载一次还是它，白重载。
   */
  private grantReload(record: WindowRecord, failed: PluginGeneration): boolean {
    if (record.hasGrantedReload) {
      return true;
    }
    const isReplaced = !this.isRegistered(failed);
    if (!isReplaced || record.reloadsLeft === 0) {
      return false;
    }
    record.reloadsLeft -= 1;
    record.hasGrantedReload = true;
    return true;
  }
}
