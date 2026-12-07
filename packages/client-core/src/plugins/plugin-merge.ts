import type { PluginDiagnosticInfo, PluginInfo } from '@openatelier/protocol';
import { isPluginState, type InstalledPlugin } from '@openatelier/sdk';

// 本机 host 报这两种，是它决定了这个插件不跑：压过页面这边的一切判断，页面照它停前端半
const HOST_DECIDES: readonly string[] = ['disabled', 'safe-mode'];

// 从好到坏。停着的（`disabled`、`safe-mode`）排在最前：页面自己停着、host 报了别的，就是别的。host 报了本机不认识的
// 状态（更新的 host），排在「等服务」和「不兼容」之间：比没毛病的醒目，但不盖过页面自己明确的失败和不兼容
const UNKNOWN_STATE = 'unknown';
const STATE_SEVERITY = [
  'disabled',
  'safe-mode',
  'running',
  'waiting',
  UNKNOWN_STATE,
  'incompatible',
  'failed',
];

function severityOf(state: string): number {
  return STATE_SEVERITY.indexOf(isPluginState(state) ? state : UNKNOWN_STATE);
}

/** host 报的状态是不是让页面停这个插件的前端半。 */
export function isStoppedByHost(hostState: string): boolean {
  return HOST_DECIDES.includes(hostState);
}

/**
 * 页面和本机 host 都有的插件，合出一个状态给界面（需求 0111）：host 报 `disabled`、`safe-mode` 的以 host 为准；
 * 否则取两边里更差的一个，一样差取页面的。`hostState` 是 `null` 说明 host 没报这个插件。
 */
export function mergedStateOf(clientState: string, hostState: string | null): string {
  if (hostState === null) {
    return clientState;
  }
  if (isStoppedByHost(hostState)) {
    return hostState;
  }
  return severityOf(hostState) > severityOf(clientState) ? hostState : clientState;
}

function diagnosticKey(diagnostic: PluginDiagnosticInfo): string {
  const params = Object.entries(diagnostic.params ?? {}).toSorted(([first], [second]) =>
    first.localeCompare(second),
  );
  return JSON.stringify([diagnostic.code, params]);
}

/**
 * 页面和 host 各读了一遍同一份清单，清单上的毛病（不认识的字段、写错的字段）两边都会记；同一个码加同样的参数
 * 只留一条，先写页面的。
 */
export function mergedDiagnostics(
  clientDiagnostics: readonly PluginDiagnosticInfo[],
  hostDiagnostics: readonly PluginDiagnosticInfo[],
): readonly PluginDiagnosticInfo[] {
  const merged = new Map<string, PluginDiagnosticInfo>();
  for (const diagnostic of [...clientDiagnostics, ...hostDiagnostics]) {
    const key = diagnosticKey(diagnostic);
    if (!merged.has(key)) {
      merged.set(key, diagnostic);
    }
  }
  return [...merged.values()];
}

/** 只有 host 报、页面没有前端半的插件（比如只有后台半的内部引擎）：界面要的东西全取 host 的报告。 */
export function installedPluginOfHost(report: PluginInfo): InstalledPlugin {
  return {
    id: report.id,
    name: report.name,
    version: report.version,
    role: report.role,
    state: report.state,
    clientState: null,
    host: report,
    diagnostics: report.diagnostics,
    declared: { components: report.components },
    registered: {},
    inject: [],
  };
}
