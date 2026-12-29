import type { PluginManifest } from './types.ts'

/** Shared extension identifiers. The shell retains ownership of its private model and history. */
export const points = Object.freeze({
  newChat:'oa:chat.new', chatView:'oa:chat.view', chatModel:'oa:chat.model', tiles:'oa:canvas.tiles',
  tabMenu:'oa:tab.menu', cardMenu:'oa:card.menu', canvasMenu:'oa:canvas.menu',
  settings:'oa:app.settings', search:'oa:app.search', shortcuts:'oa:app.shortcuts', bars:'oa:app.bars',
  notifications:'oa:app.notifications', links:'oa:tab.links', commands:'oa:app.commands', dialog:'oa:app.dialog',
  history:'oa:chat.history',
})

export function isOpenPoint(id: string, providers: readonly PluginManifest[] = []): boolean {
  if (id.startsWith('oa:user.')) return providers.some(manifest => manifest.points?.some(p => p.id === id && p.replaceable))
  return id !== points.history && id !== points.chatModel && Object.values(points).some(point => point === id)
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
