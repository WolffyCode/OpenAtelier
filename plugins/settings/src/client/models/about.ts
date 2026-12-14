import {
  createChangeNotifier,
  defineModel,
  formatLocalizedMessage,
  isStillOffered,
  parseVersion,
  revealCommandOf,
  z,
  type AppUpdateApi,
  type AppUpdateView,
  type CancelSignal,
  type Context,
  type DisplayText,
  type HostsApi,
  type InstallRefusal,
  type PluginApiRange,
  type ReleaseChannel,
  type UpdateTarget,
} from '@openatelier/sdk';
import { messages } from '../messages.ts';
import type { SettingsBadgeSource, SettingsSearchItem } from '../registry/settings-definitions.ts';
import {
  NOTHING_REVEALED,
  REVEAL_ROW_DESCRIPTION,
  revealRow,
  type RevealedRow,
} from './revealed-row.ts';

// 设置的「系统 › 关于」（需求 0288，设置稿第 4.5 节）：软件的版本和软件更新。状态和动作都经内核的软件更新门面
// （`openatelier.shell/client-app-update`），跟浮岛是同一个内核服务；有哪几行、给哪几个按钮照 ui 的 `updateRowsOf`

/** 「重启并安装…」「回到…」往下开的确认那一层。 */
export const ABOUT_CONFIRM_KIND = 'openatelier.settings/about-confirm';

/** 「关于」里能被搜到的行。 */
export const ABOUT_ROWS = {
  version: 'version',
  api: 'api',
  build: 'build',
  license: 'license',
  update: 'update',
} as const;

/** 「关于」里能被搜到的行，点了露出那一行；「构建」只在本机开发构建里有。 */
export function aboutSearchItems(version: string): readonly SettingsSearchItem[] {
  const hasBuild = parseVersion(version).build !== null;
  const items = [
    { title: messages.ref('version'), row: ABOUT_ROWS.version },
    { title: messages.ref('softwareUpdate'), row: ABOUT_ROWS.update },
    { title: messages.ref('pluginApiLevel'), row: ABOUT_ROWS.api },
    ...(hasBuild ? [{ title: messages.ref('build'), row: ABOUT_ROWS.build }] : []),
    { title: messages.ref('license'), row: ABOUT_ROWS.license },
  ];
  return items.map(({ title, row }) => ({ title, path: [], hints: { row } }));
}

/** 点了确认以后：等主进程回话（装得了应用就退出），或者装不了的原因。 */
type InstallProgress =
  | { readonly kind: 'idle' }
  | { readonly kind: 'preparing' }
  // `target` 是装还是退回：「关于」上写「没能重启并安装：…」还是「没能回到上一个版本：…」
  | { readonly kind: 'refused'; readonly target: UpdateTarget['kind']; readonly reason: string };

const IDLE: InstallProgress = { kind: 'idle' };

/**
 * 装、退回走到哪了：「关于」和确认那一层共用一份。放在两层外面：等回话的那几秒里确认那一层可能退回去，「关于」上还要写得出被拒的
 * 原因（设置稿第 4.5 节「主进程拒了就回到『关于』，最上面一行写原因」）。
 */
export interface InstallTracker {
  current(): InstallProgress;
  set(progress: InstallProgress): void;
  subscribe(listener: () => void): () => void;
}

export function createInstallTracker(): InstallTracker {
  const changes = createChangeNotifier();
  let progress: InstallProgress = IDLE;
  return {
    current: () => progress,
    set: (next) => {
      progress = next;
      changes.notify();
    },
    subscribe: (listener) => changes.subscribe(listener),
  };
}

/** 「关于」要的：软件的版本和接口级别（`ctx.app`）、软件更新门面、主机门面（本机 host 还认的最老一级）、装的进度。 */
export interface AboutLinks {
  readonly app: { readonly version: string; readonly api: number };
  readonly appUpdate: AppUpdateApi;
  readonly hosts: HostsApi;
  readonly install: InstallTracker;
}

/** 本机 host 握手报的插件接口级别：主机那一侧的范围，页面这一侧它还认的最老一级。 */
export interface HostApiLevels {
  readonly host: PluginApiRange;
  readonly pageMinLevel: number;
}

/** 「关于」显示什么。 */
interface AboutState {
  readonly version: string;
  readonly channel: ReleaseChannel;
  /** 本机开发构建的提交号；别的构建是 `null`。 */
  readonly build: string | null;
  /** 这个客户端页面这一侧的插件接口级别。 */
  readonly api: number;
  /** 本机 host 握手报的：主机那一侧是第几级、认第几级起，页面这一侧认第几级起（需求 0111、0300）；没连上过是 `null`。 */
  readonly hostApi: HostApiLevels | null;
  readonly license: string;
  readonly update: AppUpdateView;
  /** 这个窗口能不能装（在 Mac 客户端里）。 */
  readonly canInstall: boolean;
  readonly install: InstallProgress;
  /** 最近一次没做成的原因（检查、下载这些 host 回的错）；做成了是 `null`。 */
  readonly failure: string | null;
  readonly revealed: RevealedRow;
}

const LICENSE = 'Apache-2.0';

/** 命令里改状态用的那两样。 */
interface AboutSelf {
  getState(): AboutState;
  setState(next: AboutState): void;
}
const aboutParams = z.object({});
const NO_INPUT = z.object({});
// 风险照设置的规矩：只动怎么看的是 read；发给 host、主进程的（查、下、关掉提示、在访达中显示）是 safe；换掉软件是 privileged
const internalCommand = <Risk extends 'read' | 'safe' | 'privileged'>(
  describe: string,
  risk: Risk,
) => ({ input: NO_INPUT, output: z.void(), describe, visibility: 'internal', risk }) as const;

const ABOUT_COMMANDS = {
  reveal: revealCommandOf(aboutParams, REVEAL_ROW_DESCRIPTION),
  check: internalCommand('马上查一次更新', 'safe'),
  download: internalCommand('下载发现的新版本（要在亲手点的那一下里）', 'safe'),
  cancelDownload: internalCommand('停下正在下的', 'safe'),
  retry: internalCommand('重新下载', 'safe'),
  skip: internalCommand('跳过发现的这一版', 'safe'),
  dismiss: internalCommand('关掉「已经是最新」、失败、一次性提示和上次换包的结果', 'safe'),
  revealApp: internalCommand('在访达里显示运行中的应用', 'safe'),
  openReleases: internalCommand('在浏览器里打开下载页', 'safe'),
  dismissRefusal: internalCommand('关掉装不了的原因', 'read'),
  copyVersion: internalCommand('拷贝版本信息', 'read'),
  confirm: {
    input: z.object({ kind: z.enum(['install', 'swapBack']) }),
    output: z.void(),
    describe: '往下开一层确认：装下好的新版，或者回到上一个版本',
    visibility: 'internal',
    risk: 'read',
  },
} as const;

function errorTextOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 拷的版本信息：版本、通道、构建、插件接口级别。 */
function versionInfoOf(state: AboutState): string {
  const lines = [
    `version: ${state.version}`,
    `channel: ${state.channel}`,
    `build: ${state.build ?? '-'}`,
    `plugin-api: ${String(state.api)}`,
    `plugin-api-host: ${state.hostApi === null ? '-' : String(state.hostApi.host.level)}`,
  ];
  return lines.join('\n');
}

// 本机 host 握手时报的插件接口级别（跟「主机 › 概览」读同一个门面，需求 0299）；没连上过就当没报
function hostApiOf(hosts: HostsApi): HostApiLevels | null {
  const localId = hosts.localId();
  const pluginApi = localId === null ? undefined : hosts.overview(localId)?.pluginApi;
  return pluginApi === undefined
    ? null
    : { host: pluginApi.host, pageMinLevel: pluginApi.page.minLevel };
}

function isSameHostApi(first: HostApiLevels | null, second: HostApiLevels | null): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

// 发给 host、主进程的：没做成把原因写在页上，不往外抛
function send(action: () => Promise<void> | void) {
  return async (_input: unknown, self: AboutSelf): Promise<void> => {
    try {
      await action();
      self.setState({ ...self.getState(), failure: null });
    } catch (error) {
      self.setState({ ...self.getState(), failure: errorTextOf(error) });
    }
  };
}

/** 系统组总览页「关于」那一行写的：有要装的新版本写哪一版，别的要提醒的写「要看一眼」。 */
function summaryOf(view: AppUpdateView): DisplayText {
  const version = view.state?.release?.version;
  if (view.signal !== 'info' || version === undefined) {
    return messages.ref('aboutNeedsLook');
  }
  return formatLocalizedMessage(messages.ref('aboutNewVersion'), { version });
}

/** 左栏「关于」后面的点（需求 0288）：软件更新该提醒时，颜色照门面的 signal（蓝、黄），总览页那一行跟着写一句；不提醒时没有。 */
export function aboutBadgeSourceOf(
  appUpdate: Pick<AppUpdateApi, 'view' | 'subscribe'>,
): SettingsBadgeSource {
  return {
    get: () => {
      const view = appUpdate.view();
      if (view.signal === 'none') {
        return null;
      }
      return { kind: 'dot', tone: view.signal, summary: summaryOf(view) };
    },
    subscribe: (listener) => appUpdate.subscribe(listener),
  };
}

/** 「关于」的命令：发给软件更新门面的几样、拷贝版本信息、往下开确认那一层。 */
function aboutCommandsOf(ctx: Context, links: AboutLinks, state: AboutState) {
  const { appUpdate, install } = links;
  const skipRelease = async (): Promise<void> => {
    const version = appUpdate.view().state?.release?.version;
    if (version !== undefined) {
      await appUpdate.skip(version);
    }
  };
  const copyVersion = async (): Promise<void> => {
    const clipboard = ctx.get('clipboard');
    if (clipboard !== undefined) {
      await clipboard.writeText(versionInfoOf(state));
    }
  };
  return {
    reveal: ({ hints }: { readonly hints?: unknown }, self: AboutSelf) => {
      self.setState({ ...self.getState(), revealed: revealRow(self.getState().revealed, hints) });
    },
    check: send(() => appUpdate.check(true)),
    // 点下去直接调门面，中间不等别的：门面只认 1 秒内亲手点的（0291 一审 R2）
    download: send(() => appUpdate.download()),
    cancelDownload: send(() => appUpdate.cancelDownload()),
    retry: send(() => appUpdate.retry()),
    skip: send(skipRelease),
    dismiss: send(() => appUpdate.dismiss()),
    revealApp: send(() => appUpdate.revealApp()),
    openReleases: send(() => appUpdate.openReleasesPage()),
    dismissRefusal: () => install.set(IDLE),
    copyVersion: send(copyVersion),
    confirm: async ({ kind }: { readonly kind: UpdateTarget['kind'] }) => {
      const update = appUpdate.view().state;
      const offered = kind === 'install' ? update?.release : update?.previous;
      if (offered !== undefined) {
        await ctx.open.request({
          kind: ABOUT_CONFIRM_KIND,
          target: { kind, version: offered.version },
        });
      }
    },
  };
}

/** 「关于」的模型。 */
export function createAboutModel(links: AboutLinks) {
  const { app, appUpdate, hosts, install } = links;
  return defineModel({
    type: 'openatelier.settings/about',
    params: aboutParams,
    commands: ABOUT_COMMANDS,
    create(ctx: Context, _params: Record<string, never>) {
      const { channel, build } = parseVersion(app.version);
      const state: AboutState = {
        version: app.version,
        channel,
        build,
        api: app.api,
        hostApi: hostApiOf(hosts),
        license: LICENSE,
        update: appUpdate.view(),
        canInstall: appUpdate.canInstall(),
        install: install.current(),
        failure: null,
        revealed: NOTHING_REVEALED,
      };
      return {
        state,
        commands: aboutCommandsOf(ctx, links, state),
        start: (self) => {
          const update = (): void =>
            self.setState({
              ...self.getState(),
              update: appUpdate.view(),
              install: install.current(),
            });
          self.signal.onCancel(appUpdate.subscribe(update));
          self.signal.onCancel(install.subscribe(update));
          // host 每有一点变化都会通知：接口级别没变就不重设，免得卡白白重画
          const updateHostApi = (): void => {
            const hostApi = hostApiOf(hosts);
            if (!isSameHostApi(hostApi, self.getState().hostApi)) {
              self.setState({ ...self.getState(), hostApi });
            }
          };
          self.signal.onCancel(hosts.subscribe(updateHostApi));
        },
      };
    },
  });
}

const confirmParams = z.object({ kind: z.enum(['install', 'swapBack']), version: z.string() });

/** 确认那一层显示什么。 */
interface ConfirmState {
  readonly target: UpdateTarget;
  readonly current: string;
  readonly isCanvasCleared: boolean;
  readonly install: InstallProgress;
}

/** 确认那一层要的：软件更新门面、装的进度、回上一层（设置自己的，不经契约）。 */
export interface AboutConfirmLinks {
  readonly appUpdate: AppUpdateApi;
  readonly install: InstallTracker;
  readonly back: () => void;
}

const CONFIRM_COMMANDS = {
  reveal: revealCommandOf(confirmParams, '打开到确认那一层时调：没有要亮的行，什么都不做'),
  go: internalCommand('确认：重启并安装，或者回到这一版（要在亲手点的那一下里）', 'privileged'),
  cancel: internalCommand('不装了，回到「关于」', 'read'),
} as const;

function confirmStateOf(
  target: UpdateTarget,
  view: AppUpdateView,
  install: InstallProgress,
): ConfirmState {
  const isInstall = target.kind === 'install';
  return {
    target,
    current: view.state?.current ?? '',
    isCanvasCleared: isInstall ? view.isCanvasClearedByInstall : view.isCanvasClearedBySwapBack,
    install,
  };
}

/**
 * 「重启并安装…」「回到…」往下开的那一层（设置稿第 4.5 节）：照 `confirmationLines` 写几句，底部「取消」「重启并安装」贴底。
 * 点了写「正在准备安装…」；主进程拒了回到「关于」，最上面写原因；那一版不再可装（撤回了、上一个版本没了）就自己退回「关于」。
 */
export function createAboutConfirmModel(links: AboutConfirmLinks) {
  const { appUpdate, install, back } = links;
  // 被拒的原因记在两层共用的进度里，「关于」最上面写它。等回话的那几秒里你可能换了页：这一层已经撤了（模型被取消）就不退，
  // 不然退掉的是你此刻那一页的最上一层（0288 一审 M1）
  const report = (
    target: UpdateTarget,
    refusal: InstallRefusal | undefined,
    signal: CancelSignal,
  ): void => {
    if (refusal === undefined) {
      return;
    }
    install.set({ kind: 'refused', target: target.kind, reason: refusal.reason });
    if (!signal.isCancelled) {
      back();
    }
  };
  return defineModel({
    type: ABOUT_CONFIRM_KIND,
    params: confirmParams,
    commands: CONFIRM_COMMANDS,
    identity: (state: ConfirmState) => ({ kind: state.target.kind, version: state.target.version }),
    create(_ctx: Context, target: z.output<typeof confirmParams>) {
      return {
        state: confirmStateOf(target, appUpdate.view(), install.current()),
        commands: {
          reveal: () => undefined,
          // 点下去直接调门面：门面只认 1 秒内亲手点的（0291 一审 R2）
          go: async (_input, { signal }) => {
            install.set({ kind: 'preparing' });
            try {
              const swap =
                target.kind === 'install'
                  ? appUpdate.install(target.version)
                  : appUpdate.swapBack();
              report(target, await swap, signal);
            } catch (error) {
              report(target, { reason: errorTextOf(error) }, signal);
            }
          },
          cancel: () => back(),
        },
        start: (self) => {
          const update = (): void => {
            const view = appUpdate.view();
            if (view.state === undefined || !isStillOffered(target, view.state)) {
              back();
              return;
            }
            self.setState(confirmStateOf(target, view, install.current()));
          };
          self.signal.onCancel(appUpdate.subscribe(update));
          self.signal.onCancel(install.subscribe(update));
        },
      };
    },
  });
}
