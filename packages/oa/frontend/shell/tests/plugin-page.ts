/** Real plugin host and canvas. The catalogue changes without restarting the page. */
import { PluginFeed } from '@openatelier/contracts-backend'
import { points, type PluginCatalog, type PluginManifest } from '@openatelier/contracts-plugin'
import { createCanvas, mountCanvas } from '@openatelier/frontend-canvas'
import { createPluginHost } from '@openatelier/frontend-plugin-kernel'
import { installStyle, theme } from '@openatelier/frontend-ui-base'

type State = 'active' | 'disabled' | 'failed' | 'removed'
declare global {
  interface Window {
    publishPlugins(state: State): void
    disconnectPlugins(): void
    connectPlugins(state: State): void
  }
}

const builtin: PluginManifest = {
  id: 'oa:terminal', name: '终端', version: '1', permissions: [], apis: [], contributes: [
    { kind: 'tile', id: 'oa:terminal.tile', point: points.tiles },
    { kind: 'view', id: 'oa:terminal.view', point: 'oa:terminal.view', text: '终端内容' },
  ],
}
const notes: PluginManifest = {
  id: 'oa:user.notes', name: '笔记', version: '1.0.0', permissions: [points.tiles], apis: [],
  contributes: [{ kind: 'tab', id: 'oa:user.notes.page', point: points.tiles, text: '笔记内容' }],
}
let revision = 0
function catalog(state: State): PluginCatalog {
  const snapshot: PluginCatalog = { revision: revision++, apis: [], preferences: {}, plugins: [
    { manifest: builtin, kind: 'official', priority: 0, state: 'active', enabled: true },
  ] }
  if (state !== 'removed') snapshot.plugins.push({
    manifest: notes, kind: 'user', priority: 0, state, enabled: state === 'active', digest: 'a'.repeat(64), grants: [points.tiles],
  })
  return snapshot
}

installStyle(theme)
const unused = (): never => { throw new Error('Unexpected backend call') }
const host = createPluginHost({ online: false, subscribe: () => () => {}, reconnect: unused }, [{ manifest: builtin, activate() {} }])
let feed: PluginFeed<PluginCatalog>
window.disconnectPlugins = host.disconnect
window.connectPlugins = (state) => {
  host.prepare(catalog(state))
  feed = new PluginFeed<PluginCatalog>(() => {})
  void host.connect({ changes: () => feed, catalog: unused, invoke: unused, connect: unused, subscribe: unused })
}
window.publishPlugins = state => feed.push(catalog(state))
window.connectPlugins('active')
const root = document.createElement('div')
root.style.cssText = 'position:fixed;inset:0'
document.body.append(root)
const canvas = createCanvas('画布')
canvas.cards = ['single', 'multi', 'notes'].map((id, index) => ({
  id, x: 20, y: 10 + index * 255, w: 700, h: 240, z: index + 1, selected: id,
  tabs: [{ id, kind: id === 'single' ? 'oa:terminal' : 'oa:user.notes.page', name: id },
    ...(id === 'multi' ? [{ id: 'other', kind: 'oa:grid' as const }] : [])],
}))
const controller = mountCanvas(root, {
  canvas, mount: host.mount, get tiles() { return host.tiles() }, unfinished: host.unfinished,
  change(next) { controller.sync(next) }, history: unused,
})
