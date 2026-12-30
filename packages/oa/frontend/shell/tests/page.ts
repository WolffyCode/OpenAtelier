/** The whole window as the application mounts it, without a backend and without plugins. */
import { applyEdits, type AgentHistory } from '@openatelier/contracts-backend'
import { points } from '@openatelier/contracts-plugin'
import { createPluginHost, type Builtin } from '@openatelier/frontend-plugin-kernel'
import { element, installStyle } from '@openatelier/frontend-ui-base'
import { search } from '../src/search.ts'
import { panels } from '../src/panel.ts'
import { composeLayout, startingView } from '../src/compose.ts'
import { initial } from './layout-fixture.ts'
import { active, type Layout } from '../src/layout.ts'
// Its page is made of what was built, as the stylesheets of React are modules only there.
import { mountShell, shellStyles } from '@openatelier/frontend-shell'

interface Control {
  layout: Layout
  /** The page of the settings that a page asked for. */
  shown?: string
  bars(value: NonNullable<Layout['boards'][number]['bars']>): void
  /** Put a card with an empty tab on the first canvas. */
  card(rect: { x: number; y: number; w: number; h: number }): void
}
declare global { interface Window { shell: Control } }

installStyle(shellStyles)
/** Shows one contributed page. The settings themselves are another plugin's. */
const settings: Builtin = {
  public: true,
  manifest: { id: 'oa:settings', name: '设置', version: '1', permissions: [], apis: [],
    contributes: [{ kind: 'action', id: points.openSettings, point: points.openSettings }] },
  activate({ action, surfaces }) {
    action(points.openSettings, ({ input }) => {
      const item = surfaces!.at(points.settings).find(({ contribution }) => contribution.id === input)!
      const box = element('div')
      box.style.cssText = 'position:fixed;inset:40px 60px;overflow:auto;background:var(--oa-alias-bg-layer-1)'
      const { signal } = surfaces!.layer(points.settings, box)
      const page = surfaces!.mount(box, item, { page: {
        scroller: box, current: () => undefined, show(id) { window.shell.shown = id }, onShow: () => () => {}, subscribe: () => () => {},
        pageOf: () => undefined, failed() { throw new Error('The page was not drawn') },
      } })
      signal.addEventListener('abort', () => page.dispose())
    })
  },
}
const plugins = createPluginHost({ online: false, subscribe: () => () => {}, reconnect() { /* No backend here. */ } }, [settings])
plugins.prepare({ revision: 0, plugins: [], apis: [], preferences: {} })
let feed = initial
let own = startingView
const shell = mountShell(document.body, {
  feed, view: null, plugins,
  edit(edits) {
    feed = { ...feed, records: applyEdits(feed.records, edits) }
    shell.receive(feed)
  },
  async save() { /* Applied above. */ },
  remember(next) { own = next },
  navigate() { /* The address stays. */ },
})

window.shell = {
  get layout() { return composeLayout(feed, own) },
  bars(bars) {
    feed = { ...feed, records: applyEdits(feed.records, [{ id: 'primary', set: { bars } }]) }
    shell.receive(feed)
  },
  card(rect) {
    feed = { ...feed, records: applyEdits(feed.records, [
      { id: 'card', add: { type: 'card', canvasId: 'primary', rect } },
      { id: 'tab', add: { type: 'tab', cardId: 'card', order: 0, kind: 'oa:grid' } },
    ]) }
    shell.receive(feed)
  },
}

const layers = panels(document.body)
const calls: unknown[] = []
const waiting: PromiseWithResolvers<AgentHistory>[] = []
const chosen: string[] = []
function open() {
  search({
    panels: layers, board: () => active(window.shell.layout), memory: { group: 0, query: '' },
    actions: [], extensions: [], glyph: () => 'g-chat', title: tab => tab.id,
    reveal() { throw new Error('Unexpected existing tab') }, open(agent) { chosen.push(agent.id) },
    history(options) {
      calls.push(options)
      const page = Promise.withResolvers<AgentHistory>()
      waiting.push(page)
      return page.promise
    },
  })
}
function reply(index: number, start: number, count: number, nextCursor: string | null, searchTruncated = false) {
  const entries = Array.from({ length: count }, (_, i) => ({
    agent: { id: String(start + i), title: '对话 ' + (start + i), provider: 'example', cwd: '/elsewhere' },
    project: { checkout: { currentBranch: 'feature' } },
  })) as AgentHistory['entries']
  waiting[index]!.resolve({ requestId: String(index), entries, searchTruncated,
    pageInfo: { nextCursor, prevCursor: null, hasMore: !!nextCursor } })
}
const historyTest = {
  open, calls, chosen, reply,
  fail(index: number, message: string) { waiting[index]!.reject(new Error(message)) },
}
declare global { interface Window { historyTest: typeof historyTest } }
window.historyTest = historyTest
