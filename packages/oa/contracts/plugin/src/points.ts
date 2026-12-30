import { chatPoints } from './builtins/chat.ts'
export { apiIds } from './builtins/ids.ts'
import type { Contribution, PluginManifest } from './types.ts'

/** Shared extension identifiers. The shell retains ownership of its private model and history. */
export const points = Object.freeze({
  openUrl:'oa:url.open', openFile:'oa:file.open', openAgent:'oa:chat.open',
  ...chatPoints, tiles:'oa:canvas.tiles',
  tabMenu:'oa:tab.menu', cardMenu:'oa:card.menu', canvasMenu:'oa:canvas.menu',
  settings:'oa:app.settings', settingsView:'oa:settings.view', openSettings:'oa:settings.open', search:'oa:app.search', shortcuts:'oa:app.shortcuts', bars:'oa:app.bars',
  links:'oa:tab.links', commands:'oa:app.commands', dialog:'oa:app.dialog',
})

/** The gear also shows the mark of this page when the panel is closed. */
export const aboutPage = 'oa:app.about'
/** The settings page of the plugins, where the user goes when the page of a plugin has left. */
export const pluginsPage = 'oa:manager.plugins'
/** The side of it that offers plugins to install. */
export const pluginMarketPage = pluginsPage + '.market'

const contributions = new Map<string,readonly Contribution['kind'][]>([
  [points.openUrl, ['action']], [points.openFile, ['action']], [points.openAgent, ['action']],
  [points.tiles, ['tab','tile']],
  [points.links, ['link']], [points.shortcuts, ['shortcut']], [points.commands, ['command']],
  [points.dialog, ['panel','slot']], [points.search, ['search','slot']],
  [points.settings, ['settings','panel']], [points.bars, ['bar','button']],
  [points.canvasMenu, ['menu']], [points.tabMenu, ['menu']], [points.cardMenu, ['menu']],
])

function officialPoint(id: string) {
  const suffix = /^oa:([a-z][a-z0-9-]*)\.(view|new)$/u.exec(id)
  if (!suffix || suffix[1] === 'user') return
  return suffix[2] === 'view' ? 'view' : 'action'
}

function declared(id: string, providers: readonly PluginManifest[]) {
  const provider = providers.find(manifest => id.startsWith(manifest.id+'.'))
  return provider?.points?.find(point => point.id === id && point.replaceable)
}

/** Only an open point in the live owner list can accept an external contribution. */
export function acceptsPoint(id: string, kind: Contribution['kind'], providers: readonly PluginManifest[] = []): boolean {
  if (id.startsWith('oa:user.')) return declared(id,providers)?.kind === kind
  return officialPoint(id) === kind || !!contributions.get(id)?.includes(kind)
}

export function isOpenPoint(id: string, providers: readonly PluginManifest[] = []): boolean {
  return !!officialPoint(id) || contributions.has(id) || (id.startsWith('oa:user.') && !!declared(id,providers))
}

export const apiWire = Object.freeze({ list:'oa:api.list', invoke:'oa:api.invoke',
  changes:'oa:api.changes',release:'oa:api.release',
  result:'oa:api.result',event:'oa:api.event',end:'oa:api.end',
})
