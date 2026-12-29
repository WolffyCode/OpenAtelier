import { points, type PluginManifest } from '@openatelier/contracts-plugin'
import type { Builtin } from '@openatelier/frontend-plugin-kernel'

export const manifest: PluginManifest = {
  id: 'oa:sample', name: '计数器', version: '1', permissions: [], apis: [],
  contributes: [
    { kind: 'tile', id: 'oa:sample.tile', point: points.tiles, label: '计数器', action: 'oa:sample.new' },
    { kind: 'action', id: 'oa:sample.new', point: 'oa:sample.new' },
    { kind: 'model', id: 'oa:sample.model', point: 'oa:sample.model' },
    { kind: 'view', id: 'oa:sample.view', point: 'oa:sample.view' },
    { kind: 'shortcut', id: 'oa:sample.key', point: points.shortcuts, key: 'Primary+Shift+KeyY', action: 'oa:sample.new' },
  ],
}

function counter() {
  let hidden = 0
  let count = 0
  return {
    getSnapshot: () => ({ hidden, count }),
    commands: { activity: { increment() { count++ }, hide() { hidden++ } } },
  }
}

export const sample: Builtin = {
  manifest,
  activate(context) {
    const models = new Map<string, ReturnType<typeof counter>>()
    context.action('oa:sample.new', ({ open }) => open({ kind: manifest.id }))
    context.model('oa:sample.model', () => ({
      exposed: ['getSnapshot', 'commands'],
      reconcile(tabs) {
        const active = new Set(tabs.map(tab => tab.id))
        for (const id of models.keys()) if (!active.has(id)) models.delete(id)
        for (const id of active) if (!models.has(id)) models.set(id, counter())
      },
      unfinished: tab => models.has(tab.id) ? ['计数未结束：' + tab.id] : [],
      model: tab => models.get(tab.id),
      dispose: () => models.clear(),
    }))
    context.view<ReturnType<typeof counter>>('oa:sample.view', ({ root, ui, model, tab, open, closeSelf }) => {
      if (!model || !tab) throw new Error('Missing counter')
      const label = ui.element('output')
      const redraw = () => {
        const { count, hidden } = model.getSnapshot()
        label.textContent = `计数 ${count} · 隐藏 ${hidden}`
      }
      const button = (text: string, run: () => void) => {
        const node = ui.element('button', 'oa-retry', text)
        node.onclick = run
        return node
      }
      const result = ui.element('output')
      root.append(ui.element('div', 'oa-plugin-body', ui.element('p', '', tab.id),
        ui.element('p', '', JSON.stringify(tab.state ?? null)), label,
        button('累加', () => { model.commands.activity.increment(); redraw() }),
        button('在旁边打开', () => {
          result.textContent = open({ kind: manifest.id, beside: tab.id, id: 'sample-task', state: { args: [1, false, null] } })
        }), button('自行关闭', closeSelf), result))
      return { onShow: redraw, onHide: model.commands.activity.hide, dispose() {} }
    })
  },
}
