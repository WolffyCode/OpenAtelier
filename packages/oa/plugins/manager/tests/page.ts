/** The real registered manager in a disposable settings frame. Only the service replies are fixtures. */
import { PluginFeed, type ManagementCatalog, type PluginManagement } from '@openatelier/contracts-backend'
import { apiIds, parseCatalog, points, type PluginRecord } from '@openatelier/contracts-plugin'
import { createPluginHost, type SettingsPage, type Surfaces } from '@openatelier/frontend-plugin-kernel'
import { installStyle, popupStyle, theme } from '@openatelier/frontend-ui-base'
import { managerManifest, managerPage, managerTabs } from '@openatelier/plugin-manager/manifest'
import { managerPlugin } from '@openatelier/plugin-manager/plugin'

const official: PluginRecord = { kind:'official', priority:0, enabled:true, state:'active',
  manifest: { id:'oa:terminal', name:'终端', version:'1.0.0', permissions:[], apis:[], contributes:[],
    author: 'WolffyCode', source: 'https://github.com/WolffyCode/OpenAtelier',
    icon:{ glyph:'g-term', color:'graphite' }, description:'在画布里开终端，关掉网页程序也不停。' } }
const note: PluginRecord = { kind:'user', priority:0, enabled:false, state:'available', digest:'a'.repeat(64),
  manifest: { id:'oa:user.note', name:'便签', description:'随手记几行字', author:'示例作者', version:'1.0.0',
    category:'cards', permissions:['oa:frontend.run'], frontend:'frontend.mjs', apis:[], contributes:[] },
  publishedAt:'2026-12-20T12:00:00Z' }
const online: PluginRecord = { kind:'user', priority:0, enabled:false, state:'available',
  manifest: { id:'oa:user.theme', name:'主题示例', version:'2.0.0', category:'themes', permissions:[], apis:[], contributes:[] },
  downloads:{ total:12345,countedAt:'2026-12-21' }, publishedAt:'2026-12-21T12:00:00Z', listName:'示例清单',
  releases:[{ version:'2.0.0',notes:[] },{ version:'1.0.0',notes:['旧版说明'] }] }

const unused = (): never => { throw new Error('Unexpected call') }
const calls: string[] = []
let revision = 1
const snapshot = () => parseCatalog(structuredClone({ revision, plugins:[official,note,online], apis:[], preferences:{} }))
let interrupt = () => {}
const stream = new PluginFeed<ManagementCatalog>(() => {})
const management: PluginManagement = {
  catalog: async () => snapshot(),
  changes: () => stream,
  inspect: async () => structuredClone(note),
  onInterrupted(listener) { interrupt = listener; return () => { interrupt = unused } },
  async apply(event, action, raw, seen) {
    const approval = action === apiIds.install || action === apiIds.uninstall
    const marker = approval ? '[data-oa-plugin-confirm]' : '[data-oa-plugin-settings]'
    if (event.type !== 'click' || !event.isTrusted || !event.composedPath().some(node => node instanceof Element && node.matches(marker))) {
      throw new Error('Missing original click')
    }
    const input = raw as { id: string; digest?: string; grants?: string[] }
    if (seen !== revision || input.id !== note.manifest.id) throw new Error('Wrong revision or plugin')
    if (action === apiIds.install && (input.digest !== note.digest || input.grants?.join() !== 'oa:frontend.run')) {
      throw new Error('Wrong package or grants')
    }
    calls.push(action)
    revision++
    note.enabled = action === apiIds.enable
    note.state = note.enabled ? 'active' : 'disabled'
    if (action === apiIds.uninstall) note.state = 'available'
    return snapshot()
  },
}

installStyle(theme + popupStyle + `
*{box-sizing:border-box} [hidden]{display:none!important} body{margin:0;--oa-shell-font-delta:0px}
main{position:relative;width:830px;max-width:100%;height:690px}
section[data-oa-settings-page]{height:100%;overflow:auto}
`)
const connection = { online:true, subscribe:() => () => {}, reconnect:unused }
const manager = managerPlugin({ management, connection, retry:unused, failed:() => false, cards:() => 2 })
let surfaces: Surfaces
const host = createPluginHost(connection, [manager])
host.attach({
  current: () => undefined, open: unused, notify: unused, dialog: unused, close: unused,
  patch: unused, status: unused, saved: unused, layer: unused,
}, () => {}, [{
  manifest: { id:'oa:test', name:'测试', version:'1', permissions:[], apis:[], contributes:[] },
  activate(context) { surfaces = context.surfaces! },
}])
host.prepare({ revision:1, plugins:[{ ...official, manifest:managerManifest }], apis:[], preferences:{} })
const main = document.createElement('main')
const scroller = document.createElement('section')
main.append(scroller)
document.body.append(main)
let current: string = managerTabs.installed
let openedSettings = 0
const listeners = new Set<(id: string | undefined) => void>()
const page: SettingsPage = {
  scroller,
  current: () => current,
  show(id) {
    current = id
    scroller.dataset.oaSettingsPage = id
    for (const notify of listeners) notify(id)
  },
  pageOf: id => id === official.manifest.id ? () => { openedSettings++ } : undefined,
  subscribe: () => () => {},
  onShow(listener) { listeners.add(listener); return () => { listeners.delete(listener) } }, failed: unused,
}
page.show(current)
const entry = surfaces!.at(points.settings).find(item => item.contribution.id === managerPage)!
const view = surfaces!.mount(scroller, entry, { page })
const gallery = {
  calls, opened: () => openedSettings,
  disconnect() { interrupt() },
  resume() { stream.push(snapshot()) },
  change() { note.digest = 'b'.repeat(64); stream.push(snapshot()) },
  dispose() { view.dispose(); host.dispose() },
}
declare global { interface Window { gallery: typeof gallery } }
window.gallery = gallery
