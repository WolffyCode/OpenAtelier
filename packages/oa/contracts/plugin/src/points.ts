import type { Contribution, PluginManifest } from './types.ts'

/** Shared extension identifiers. The shell retains ownership of its private model and history. */
export const points = Object.freeze({
  newChat:'oa:chat.new', chatView:'oa:chat.view', chatModel:'oa:chat.model', tiles:'oa:canvas.tiles',
  tabMenu:'oa:tab.menu', cardMenu:'oa:card.menu', canvasMenu:'oa:canvas.menu',
  settings:'oa:app.settings', search:'oa:app.search', shortcuts:'oa:app.shortcuts', bars:'oa:app.bars',
  notifications:'oa:app.notifications', links:'oa:tab.links', commands:'oa:app.commands', dialog:'oa:app.dialog',
  history:'oa:chat.history',
})

const contributions = new Map<string,readonly Contribution['kind'][]>([
  [points.newChat, ['action']], [points.chatView, ['view']], [points.tiles, ['tab','tile']],
  [points.links, ['link']], [points.shortcuts, ['shortcut']], [points.commands, ['command']],
  [points.dialog, ['panel','slot']], [points.search, ['search','slot']], [points.notifications, ['notification']],
  [points.settings, ['settings','panel']], [points.bars, ['bar','button']],
  [points.canvasMenu, ['menu']], [points.tabMenu, ['menu']], [points.cardMenu, ['menu']],
])

function declared(id: string, providers: readonly PluginManifest[]) {
  const provider = providers.find(manifest => id.startsWith(manifest.id+'.'))
  return provider?.points?.find(point => point.id === id && point.replaceable)
}

/** Only an open point in the live owner list can accept an external contribution. */
export function acceptsPoint(id: string, kind: Contribution['kind'], providers: readonly PluginManifest[] = []): boolean {
  if (id.startsWith('oa:user.')) return declared(id,providers)?.kind === kind
  return contributions.get(id)?.includes(kind) ?? false
}

export function isOpenPoint(id: string, providers: readonly PluginManifest[] = []): boolean {
  return contributions.has(id) || (id.startsWith('oa:user.') && !!declared(id,providers))
}

export const apiIds = Object.freeze({
  list:'oa:plugins.list', install:'oa:plugins.install', enable:'oa:plugins.enable', disable:'oa:plugins.disable',
  uninstall:'oa:plugins.uninstall', prefer:'oa:plugins.prefer', priority:'oa:plugins.priority',
  history:'oa:agents.history', bootstrap:'oa:app.bootstrap',
})
export const apiWire = Object.freeze({ list:'oa:api.list', invoke:'oa:api.invoke',
  changes:'oa:api.changes',subscribe:'oa:api.subscribe',release:'oa:api.release',
  result:'oa:api.result',event:'oa:api.event',end:'oa:api.end',
})
