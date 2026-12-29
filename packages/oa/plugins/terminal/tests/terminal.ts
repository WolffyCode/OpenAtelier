/** One terminal tab drawn by the official view on its model, with the backend answered in memory. */
import { Terminals } from '../src/client/model/index.ts'
import { mountTerminal } from '../src/client/views/terminal.ts'
import { FakeBackend, FakeWindow, info, settle, tab } from './backend.ts'

function openTerminal(zoom = 1) {
  const backend = new FakeBackend()
  const page = new FakeWindow()
  const pool = new Terminals(backend.api, page)
  const toasts: string[] = []
  pool.reconcile([tab('one')])
  const root = document.body.appendChild(document.createElement('div'))
  root.id = 'card'
  root.style.cssText = `display:flex;flex-direction:column;width:871px;height:616px;transform-origin:0 0;transform:scale(${zoom})`
  const view = mountTerminal({
    root, model: pool.model(tab('one'))!,
    ui: { confirm: async () => false, toast: (message) => { toasts.push(message); return () => {} } },
  })
  const outside = document.body.appendChild(document.createElement('button'))
  outside.id = 'outside'
  outside.style.cssText = 'position:fixed;right:0;bottom:0'
  view.onZoom!(zoom)
  view.onShow!()
  return { backend, page, pool, view, root, toasts, info, settle, tab, sizes: () => backend.last.sent.filter(sent => sent.type === 'size') }
}

declare global { interface Window { openTerminal: typeof openTerminal; app: ReturnType<typeof openTerminal> } }
window.openTerminal = openTerminal
