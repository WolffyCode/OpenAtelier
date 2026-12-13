import type { PluginList } from '@openatelier/protocol';

/**
 * 「拷贝诊断信息」拷的（需求 0267、0288）：`context` 放在最前面（安全模式页写为什么在这，「主机 › 概览」不写），后面软件版本、
 * 插件接口级别、总清单什么时候取的、每个装着的插件的版本和状态（不写名字，id 就够认）；没连上本机 host 只写这一句。安全模式页
 * 和「主机 › 概览」共用这一份。
 */
export function diagnosticsOf(
  list: PluginList | undefined,
  context: readonly string[] = [],
): string {
  if (list === undefined) {
    return [...context, 'host: not connected'].join('\n');
  }
  const { app } = list;
  const header = [
    ...context,
    `app: ${app.version}`,
    `plugin-api: host ${JSON.stringify(app.pluginApi.host)}, page ${JSON.stringify(app.pluginApi.page)}`,
    `index: ${list.index.fetchedAt ?? 'never fetched'}`,
  ];
  // 总清单里有、没装的（卸载过的）没有版本，不列
  const rows = list.plugins
    .filter((plugin) => plugin.version !== undefined)
    .map((plugin) => {
      const problem = plugin.problem === undefined ? '' : ` (${plugin.problem.code})`;
      return `${plugin.id} ${plugin.version ?? ''} ${plugin.kind} ${plugin.state}${problem}`;
    });
  return [...header, ...rows].join('\n');
}
