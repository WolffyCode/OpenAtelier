import { formatLocalizedMessage } from '@openatelier/sdk';
import { messages } from '../messages.ts';
import type { SettingsBadge } from '../registry/settings-definitions.ts';

/**
 * 左栏一页后面「改过设置」的蓝点（需求 0300，设置稿第 3.2 节）：改过 `count` 处就有，组的总览页那一行写改过几处；一处没改过没有。
 * `unit` 是这一页按什么数：「通用」数项，「快捷键」数条。
 */
export function changedBadgeOf(
  count: number,
  unit: 'changedItems' | 'changedShortcuts',
): SettingsBadge | null {
  if (count === 0) {
    return null;
  }
  return {
    kind: 'dot',
    tone: 'info',
    summary: formatLocalizedMessage(messages.ref(unit), { count: String(count) }),
  };
}
