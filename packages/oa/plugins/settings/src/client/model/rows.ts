import { pluginIcon, points, type Contribution, type PluginRecord, type SettingsGroup } from '@openatelier/contracts-plugin'
import type { Registered, SettingsRow } from '@openatelier/frontend-plugin-kernel'

export const settingsGroups: readonly { id: SettingsGroup; label: string }[] = [
  { id: 'system', label: '系统' }, { id: 'components', label: '组件' }, { id: 'host', label: '主机' },
]

type Page = { record: PluginRecord; contribution: Contribution }

function pagesOf(record: PluginRecord): Page[] {
  return record.manifest.contributes.filter(item => item.point === points.settings).map(contribution => ({ record, contribution }))
}

function row({ record: { kind, manifest }, contribution }: Page): SettingsRow {
  const { glyph, color } = pluginIcon(manifest)
  const { id, label = manifest.name, group = 'components', opensFirstChild = false, pages = [], rows = [] } = contribution
  return { id, owner: manifest.id, label, glyph, ...(kind === 'user' && { color }), group, opensFirstChild, pages, rows }
}

/** By the order the pages ask for, then by the priority of their plugin. Equal pages keep one order across restarts. */
function compare(a: Page, b: Page) {
  const [first, second] = [a.contribution.id, b.contribution.id]
  return (a.contribution.order ?? 0) - (b.contribution.order ?? 0) || b.record.priority - a.record.priority ||
    Number(first > second) - Number(first < second)
}

/**
 * The pages in the order they are listed, group by group.
 * @param absent - Plugins that failed or are on their way. A page keeps its row, because the row is where a failure is
 *   repaired, and the user stays there while the plugin starts again.
 */
export function settingsRows(registered: readonly Registered[], absent: readonly PluginRecord[]): SettingsRow[] {
  const pages: Page[] = registered.map(({ plugin: { record }, contribution }) => ({ record, contribution }))
  pages.push(...absent.flatMap(pagesOf))
  const rows = pages.sort(compare).map(row)
  return settingsGroups.flatMap(({ id }) => rows.filter(({ group }) => group === id))
}
