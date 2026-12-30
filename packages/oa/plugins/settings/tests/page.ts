/** The settings over the real plugin host, with a window that only has room for a layer and a backend that only manages plugins. */
import { BackendError, lifecycleApis, PluginFeed, type ManagementCatalog, type PluginManagement } from '@openatelier/contracts-backend'
import { apiIds, points, type PluginCatalog, type PluginManifest, type PluginRecord } from '@openatelier/contracts-plugin'
import { createPluginHost, type Builtin, type SettingsPage } from '@openatelier/frontend-plugin-kernel'
import { element as el, installStyle, popupStyle, theme } from '@openatelier/frontend-ui-base'
import { settingsManifest } from '@openatelier/plugin-settings/manifest'
import { settingsCore, settingsPlugin } from '@openatelier/plugin-settings/plugin'

const galleryManifest: PluginManifest = {
  id: 'oa:gallery', name: '画廊', version: '1.0.0', permissions: [], apis: [], icon: { glyph: 'lucide/puzzle', color: 'graphite' },
  contributes: [{ kind: 'settings', id: 'oa:gallery.page', point: points.settings, group: 'system', order: 2, opensFirstChild: true,
    pages: [{ id: 'oa:gallery.page.first', label: '第一间', isTab: true }, { id: 'oa:gallery.page.second', label: '第二间', isTab: true }] }],
}
const plainManifest: PluginManifest = {
  id: 'oa:plain', name: '素页', version: '1.0.0', permissions: [], apis: [],
  contributes: [{ kind: 'settings', id: 'oa:plain.page', point: points.settings, label: '素页', group: 'system', order: 1,
    rows: [{ anchor: 'paper', words: ['白纸'] }] }],
}
/** Draws the panel in one line, only from what every panel is given. */
const userPanel: PluginManifest = {
  id: 'oa:user.panel', name: '我的设置', version: '1.0.0', permissions: [points.settingsView], apis: [],
  contributes: [{ kind: 'view', id: 'oa:user.panel.view', point: points.settingsView, text: '我画的设置' }],
}

const notesManifest: PluginManifest = {
  id: 'oa:user.notes', name: '便签', version: '1.0.0', permissions: [points.settings], apis: [],
  contributes: [{ kind: 'settings', id: 'oa:user.notes.page', point: points.settings, text: '便签的设置' }],
}

const state = {
  /** Plugins that throw when they start. */
  broken: new Set<string>(),
  /** Pages or panels that throw when they are drawn. */
  undrawable: new Set<string>(),
  log: [] as string[],
  page: undefined as SettingsPage | undefined,
  quits: 0,
  isManaged: true,
  /** The code of the page called plain does not arrive. */
  isMissing: false,
  reloads: 0,
  canReload: true,
  folded: [] as readonly string[],
}
const start = (id: string) => { if (state.broken.has(id)) throw new Error(id + ' cannot start') }
const drawn = (id: string) => { if (state.undrawable.has(id)) throw new Error(id + ' cannot be drawn') }

const gallery: Builtin = { manifest: galleryManifest, activate(context) {
  start('oa:gallery')
  context.mark('oa:gallery.page', (show) => {
    show({ text: '3', title: '3 个出错', tone: 'bad' })
    state.log.push('mark')
    return () => state.log.push('unmark')
  })
  context.view('oa:gallery.page', ({ root, page }) => {
    drawn('oa:gallery.page')
    state.page = page
    state.log.push('mount ' + page!.current())
    const text = el('p', '', page!.current()!)
    root.append(text)
    const stop = page!.onShow((id) => { text.textContent = id!; state.log.push('show ' + id) })
    return () => { stop(); text.remove(); state.log.push('unmount') }
  })
} }
const plain: Builtin = { manifest: plainManifest, activate(context) {
  context.view('oa:plain.page', ({ root, page }) => { drawn('oa:plain.page'); if (state.isMissing) {
    queueMicrotask(() => { page!.failed('missing') })
    return
  }
  const paper = el('p', '', '一张白纸')
  paper.dataset.oaSettingsItem = 'paper'
  // Something on a page may turn for as long as it is shown.
  paper.animate({ opacity: [1, .9] }, { duration: 500, iterations: Infinity })
  root.append(paper)
  return () => { paper.remove(); state.log.push('paper away') } })
} }
const panel: Builtin = { manifest: settingsPlugin.manifest, activate(context) {
  start('oa:settings')
  settingsPlugin.activate({ ...context, view: (id, mount) => context.view(id, (given) => {
    drawn('oa:settings.view')
    return mount(given as never)
  }) })
} }

let revision = 0
let preferences: Record<string, string> = {}
const records: PluginRecord[] = [settingsManifest, galleryManifest, plainManifest]
  .map(manifest => ({ manifest, kind: 'official', priority: 0, state: 'active', enabled: true }))
const snapshot = (): PluginCatalog => structuredClone({
  revision, plugins: records, apis: Object.values(lifecycleApis), preferences,
})
const managers = new Set<PluginFeed<ManagementCatalog>>()
let feed = new PluginFeed<PluginCatalog>(() => {})
function publish() {
  revision++
  feed.push(snapshot())
  for (const reader of managers) reader.push(snapshot())
}
/** What the backend says of a plugin of the user. */
function set(id: string, state: PluginRecord['state']) {
  Object.assign(records.find(item => item.manifest.id === id)!, { enabled: state === 'active', state })
  publish()
}
const unused = (): never => { throw new Error('Unexpected call') }
const management: PluginManagement = {
  catalog: unused, inspect: unused, onInterrupted: () => () => {},
  changes() {
    if (!state.isManaged) throw new BackendError('oa:error.rejected')
    const reader = new PluginFeed<ManagementCatalog>(() => managers.delete(reader))
    managers.add(reader)
    reader.push(snapshot())
    return reader
  },
  async apply(event, id, input, seen) {
    const isAllowed = event.isTrusted && event.composedPath().some(node => node instanceof Element && node.matches('[data-oa-plugin-settings]'))
    if (!isAllowed) throw new BackendError('oa:error.forbidden')
    if (seen !== revision) throw new BackendError('oa:error.conflict')
    const { id: plugin, slot } = input as { id: string; slot?: string }
    if (id === apiIds.enable) set(plugin, 'active')
    else if (id === apiIds.prefer) {
      preferences = { [slot!]: plugin }
      publish()
    } else unused()
    return snapshot()
  },
}

installStyle(theme + popupStyle + '*{box-sizing:border-box} [hidden]{display:none!important}')
const host = createPluginHost({ online: true, subscribe: () => () => {}, reconnect: unused },
  [settingsCore({ management, updates: window.shellUpdates, async quit() { state.quits++ }, async reload() {
    if (!state.canReload) throw new Error('Offline')
    state.reloads++
  }, folded: { read: () => state.folded, write(ids) { state.folded = ids } } }), panel, gallery, plain])
let close: (() => void) | undefined
host.attach({
  current: () => undefined, open: unused, notify: unused, dialog: unused, close: unused, patch: unused, status: unused, saved: unused,
  layer(_name, box) {
    close?.()
    const lifetime = new AbortController()
    close = () => { box.remove(); lifetime.abort() }
    document.body.append(box)
    return { signal: lifetime.signal, close }
  },
}, () => {})
const control = {
  state, set,
  connect() {
    host.prepare(snapshot())
    feed = new PluginFeed<PluginCatalog>(() => {})
    void host.connect({ changes: () => feed, catalog: unused, connect: unused, subscribe: unused,
      invoke: async () => ({ terminals: [], conversations: [] }) })
    publish()
  },
  disconnect: () => host.disconnect(),
  open: (page?: string) => host.dispatch(points.openSettings, { input: page }).then(() => {}),
  close: () => close?.(),
  retry: (id: string) => host.retry(id),
  install(name: 'panel' | 'notes') {
    const manifest = name === 'panel' ? userPanel : notesManifest
    records.push({ manifest, kind: 'user', priority: 1, state: 'active', enabled: true, digest: 'a'.repeat(64), grants: manifest.permissions })
    publish()
  },
}
declare global { interface Window { settings: typeof control } }
window.settings = control
