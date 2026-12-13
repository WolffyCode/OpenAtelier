import { randomUUID } from 'node:crypto';
import {
  PLUGIN_DISABLED_REASONS,
  type DisplayText,
  type PluginDiagnosticInfo,
  type PluginId,
  type PluginNotice,
} from '@openatelier/protocol';
import type { PluginDiagnosticCode } from '@openatelier/sdk';
import { isDamage, type LoadProblem } from '../plugin-candidates.ts';
import type { AppliedSeed } from '../seeds/seed-store.ts';
import type { InstalledPlugin, InstalledState } from '../store/installed-record.ts';
import type { PluginCatalog } from './plugin-catalog.ts';

/**
 * 提示的种类（`problem.code`，界面按它选文案，需求 0254 出入第 1 条）；码和参数写在 sdk 的诊断码表里，这里按名字取。前四种按
 * `installed.json`、总清单和加载前的核对现算，host 重启后照样出；后面几种是这次运行里发生的事，重启就没了。
 */
export const NOTICE_CODES = {
  /** 系统插件更新起不来，自动换回了上一版。 */
  fallback: 'fallback',
  /** 同上，换回的是软件自带的那一版（需求 0271）。 */
  fallbackBundled: 'fallback-bundled',
  /** 同上，没有能换的版本（需求 0271）。 */
  fallbackNone: 'fallback-none',
  /** 自定义插件起不来，自动停用了。 */
  disabledByProblem: 'disabled-by-problem',
  /** 现在用的这一版加载前没核过（文件被改过、签名不对），没加载（需求 0260）。 */
  damaged: 'damaged',
  /** 现在用的这一版撤回了。 */
  withdrawn: 'withdrawn',
  /** 总清单里没有了的系统插件，启动时移除了。 */
  removed: 'removed',
  /** 软件换了以后第一次启动，换上了软件自带的那一版（需求 0268）。 */
  bundledApplied: 'bundled-applied',
  /** 插件仓的记录读不出，启动时从头重来了（需求 0278）。 */
  storeReset: 'store-reset',
  /** 卸载完了。 */
  uninstalled: 'uninstalled',
  /** 一起装时有的装上了、有的没装上。 */
  partialInstall: 'partial-install',
  /** 有文件夹没能移进废纸篓。 */
  pendingTrash: 'pending-trash',
  /** 软件正在更新，插件的换上等它完成。 */
  appUpdating: 'app-updating',
  /** 装、更新、退回、卸载没做完（断网、出错），带原因。 */
  operationFailed: 'operation-failed',
  /** 本地导入的包拆不开、核不过，没出卡（需求 0256 出入第 3 条）：带原因码 `cause` 和原因的参数，不带插件。 */
  importRejected: 'import-rejected',
} as const satisfies Readonly<Record<string, PluginDiagnosticCode>>;

// 换回了哪一份就用哪个码，提示按它分开写（需求 0271：原来一律写「上一个版本」）
const FALLBACK_CODES = {
  previous: NOTICE_CODES.fallback,
  bundled: NOTICE_CODES.fallbackBundled,
  none: NOTICE_CODES.fallbackNone,
} as const satisfies Readonly<
  Record<NonNullable<InstalledPlugin['fallback']>['now'], PluginDiagnosticCode>
>;

function derived(key: string, pluginId: PluginId, problem: PluginNotice['problem']): PluginNotice {
  return { id: `${problem.code}:${pluginId}:${key}`, pluginId, problem };
}

/**
 * 按 `installed.json` 和总清单算的提示：自动换回过、起不来停用了、现在用的撤回了。id 由事情本身定（同一件事 id 不变），关掉的
 * 这次运行里不再出。
 */
export function derivedNoticesOf(
  installed: InstalledState,
  catalog: Pick<PluginCatalog, 'withdrawalOf'>,
): PluginNotice[] {
  return Object.entries(installed.plugins).flatMap(([id, plugin]) => {
    const notices: PluginNotice[] = [];
    if (plugin.fallback !== undefined) {
      const { bad, now, problem } = plugin.fallback;
      notices.push(
        derived(bad, id, {
          code: FALLBACK_CODES[now],
          params: { ...problem.params, bad, version: plugin.current.version, cause: problem.code },
          at: problem.at,
        }),
      );
    }
    if (plugin.disabledReason === PLUGIN_DISABLED_REASONS.problem && plugin.problem !== undefined) {
      const { code, at } = plugin.problem;
      notices.push(
        derived(at, id, {
          code: NOTICE_CODES.disabledByProblem,
          params: { cause: code, version: plugin.current.version },
          at,
        }),
      );
    }
    const withdrawal = catalog.withdrawalOf(id, plugin.current.version);
    if (withdrawal !== undefined) {
      notices.push(
        derived(plugin.current.version, id, {
          code: NOTICE_CODES.withdrawn,
          params: { version: plugin.current.version, reason: withdrawal.reason },
          at: withdrawal.at,
        }),
      );
    }
    return notices;
  });
}

/**
 * 加载前没核过、文件坏了的插件各一条（需求 0260）：带版本、原因码和原因的参数。id 由插件和版本定，关掉的这次运行里不再出；
 * 接口级别对不上的不算（那是不兼容，列表里写原因，不出提示）。
 */
export function damagedNoticesOf(loadProblems: readonly LoadProblem[]): PluginNotice[] {
  return loadProblems
    .filter(({ problem }) => isDamage(problem))
    .map(({ id, version, problem, at }) =>
      derived(version, id, {
        code: NOTICE_CODES.damaged,
        params: { ...problem.params, version, cause: problem.code },
        at,
      }),
    );
}

function zhOf(name: DisplayText): string {
  return typeof name === 'string' ? name : name['zh-CN'];
}

/**
 * host 启动整理插件仓时发生、要说一声的事（这次运行里的提示）：插件仓的记录读不出、从头重来了（需求 0278，跟哪个插件都无关，
 * 排最前）；移除了总清单里撤下的系统插件（设计第 10.10 节）；换上了软件自带的那一版（需求 0268）；换回系统插件时
 * 坏的那份没能移进废纸篓、挪进了 `trash-pending/`（需求 0260 一审 S4，跟卸载、同号替换一个口径，下次启动再试）。
 */
export function startupNoticesOf(startup: {
  readonly isStoreReset: boolean;
  readonly removed: readonly { readonly id: PluginId; readonly name: DisplayText }[];
  readonly applied: readonly AppliedSeed[];
  readonly pendingTrash: number;
}): { readonly pluginId?: PluginId; readonly problem: PluginDiagnosticInfo }[] {
  const reset = startup.isStoreReset ? [{ problem: { code: NOTICE_CODES.storeReset } }] : [];
  const removed = startup.removed.map(({ id, name }) => ({
    pluginId: id,
    problem: { code: NOTICE_CODES.removed, params: { name: zhOf(name) } },
  }));
  const applied = startup.applied.map(({ id, name, version, reason }) => ({
    pluginId: id,
    problem: { code: NOTICE_CODES.bundledApplied, params: { name: zhOf(name), version, reason } },
  }));
  const { pendingTrash } = startup;
  const trash =
    pendingTrash > 0
      ? [{ problem: { code: NOTICE_CODES.pendingTrash, params: { count: pendingTrash } } }]
      : [];
  return [...reset, ...removed, ...applied, ...trash];
}

/**
 * 这次运行里的提示：发生的事（卸载完、移除了、没装全……）记在这里，算出来的（{@link derivedNoticesOf}）每次现算；关掉的
 * （`dismissNotice`）这次运行不再出。都只在内存里。
 */
export class PluginNotices {
  private readonly happened = new Map<string, PluginNotice>();
  private readonly dismissed = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  /** 记一件发生了的事；是一次操作的结局的带上 `operationId`（需求 0257）。 */
  add(notice: {
    readonly pluginId?: PluginId;
    readonly operationId?: string;
    readonly problem: PluginDiagnosticInfo;
  }): void {
    const id = randomUUID();
    const at = new Date(this.now()).toISOString();
    const record: PluginNotice = {
      id,
      ...(notice.pluginId === undefined ? {} : { pluginId: notice.pluginId }),
      ...(notice.operationId === undefined ? {} : { operationId: notice.operationId }),
      problem: { ...notice.problem, at },
    };
    this.happened.set(id, record);
    this.notify();
  }

  /** 关掉一条（P11）。不认识的不理。 */
  dismiss(noticeId: string): void {
    this.happened.delete(noticeId);
    if (!this.dismissed.has(noticeId)) {
      this.dismissed.add(noticeId);
      this.notify();
    }
  }

  /** 现在要显示的：算出来的加上发生的，去掉关掉的。 */
  current(derivedNotices: readonly PluginNotice[]): PluginNotice[] {
    return [...derivedNotices, ...this.happened.values()].filter(
      ({ id }) => !this.dismissed.has(id),
    );
  }

  /** 加了、关了就调；回取消的函数。 */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
