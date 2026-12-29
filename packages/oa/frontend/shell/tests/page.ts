/** The whole window as the application mounts it, without a backend and without plugins. */
import { PluginFeed, type AgentHistory, type ManagementCatalog } from '@openatelier/contracts-backend'
import { createPluginHost } from '@openatelier/frontend-plugin-kernel'
import { installStyle } from '@openatelier/frontend-ui-base'
import { search } from '../src/search.ts'
import { panels } from '../src/panel.ts'
import { active } from '../src/layout.ts'
import { mountShell, parseLayout, shellStyles, type Layout } from '../src/index.ts'

declare global { interface Window { shell: { layout: Layout } } }

installStyle(shellStyles)
const unused = () => Promise.reject(new Error('No backend here'))
const plugins = createPluginHost({ add() { throw new Error('No plugin here') }, reconnect() { /* No backend here. */ } }, [])
const layout = parseLayout({ revision: 0, layout: null })
window.shell = { layout }
mountShell(document.body, {
  layout, plugins, quit: unused,
  api: { invoke: unused, subscribe: () => new PluginFeed<never>(() => { /* Nothing to release. */ }) },
  change(next) { window.shell.layout = next },
  navigate() { /* The address stays. */ },
  management: {
    catalog: unused, inspect: unused, apply: unused,
    changes: () => new PluginFeed<ManagementCatalog>(() => { /* Nothing to release. */ }),
  },
})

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
function reply(index: number, start: number, count: number, nextCursor: string | null) {
  const entries = Array.from({ length: count }, (_, i) => ({
    agent: { id: String(start + i), title: '对话 ' + (start + i), provider: 'example' }, project: null,
  })) as AgentHistory['entries']
  waiting[index]!.resolve({ requestId: String(index), entries, pageInfo: { nextCursor, prevCursor: null, hasMore: !!nextCursor } })
}
const historyTest = {
  open, calls, chosen, reply,
  fail(index: number, message: string) { waiting[index]!.reject(new Error(message)) },
}
declare global { interface Window { historyTest: typeof historyTest } }
window.historyTest = historyTest
