import { pluginIcon, points } from '@openatelier/contracts-plugin'
import type { PluginHost } from '@openatelier/frontend-plugin-kernel'
import type { TabRecord } from '@openatelier/frontend-canvas'
import type { Key, Shortcuts } from '@openatelier/frontend-ui-base'
import type { Action, SearchGroup } from './search.ts'

/** Extension bindings must use a primary modifier. Browser shortcuts and composition keep their normal priority. */
export function parseShortcut(value: string): Key | undefined {
  const parts = value.split('+')
  const code = parts.pop()
  if (!code || !/^(Key[A-Z]|Digit\d|Arrow(Left|Right|Down|Up)|Enter|Minus|Equal|BracketLeft|BracketRight)$/u.test(code)) return
  if (!parts.includes('Primary') || parts.length < 2 || new Set(parts).size !== parts.length ||
      !parts.every(token => ['Primary', 'Alt', 'Shift'].includes(token))) return
  return { code, alt: parts.includes('Alt'), shift: parts.includes('Shift') }
}

type Extension = ReturnType<PluginHost['at']>[number]

export function face(item: Extension) {
  const { id, label, icon } = item.contribution
  const manifest = item.plugin.record.manifest
  const visual = pluginIcon(manifest)
  const glyph = item.contribution.point === points.bars || item.contribution.point === points.settings ? visual.glyph : icon ?? visual.glyph
  return { id, owner: item.owner, label: label || manifest.name, glyph, color: visual.color }
}

/** Keep the same command catalogue for search and shortcut dispatch. */
export function contributedCommands(plugins: PluginHost, registry: Shortcuts, get: () => TabRecord | undefined) {
  let unbind: (() => void)[] = []
  let actions: Action[] = []
  function clear() {
    for (const remove of unbind) remove()
    unbind = []
    actions = []
  }
  function sync() {
    clear()
    for (const point of [points.shortcuts, points.commands]) {
      for (const item of plugins.at(point, get())) {
        const { id, label, glyph } = face(item)
        if (!id.startsWith('oa:user.')) continue
        const key = item.contribution.key && parseShortcut(item.contribution.key)
        const run = () => plugins.invoke(item, { tab: get() })
        const command = id as Action['id']
        if (key) {
          try { unbind.push(registry.register({ id: command, key, run })) }
          catch { continue }
        } else if (point === points.shortcuts) continue
        actions.push({ id: command, label, run, glyph, hint: item.contribution.key })
      }
    }
  }
  return { sync, clear, current: () => actions }
}

export function groups(plugins: PluginHost, tab: TabRecord | undefined, close: () => void): SearchGroup[] {
  return plugins.at(points.search, tab).map((item) => {
    const { label, glyph } = face(item)
    return {
      label,
      items: () => [{
        glyph, keys: { title: label, subtitle: item.contribution.text },
        choose() { close(); plugins.invoke(item, { tab }) },
      }],
    }
  })
}
