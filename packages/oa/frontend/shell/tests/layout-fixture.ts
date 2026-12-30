/** Exercise the same flat records and window projection as a connected page. */
import { applyEdits, parseLayoutFeed, parseLayoutView, type LayoutFeed } from '@openatelier/contracts-backend'
import { composeLayout, startingView, viewOf } from '../src/compose.ts'
import { editsBetween } from '../src/edits.ts'
import type { Layout } from '../src/layout.ts'

export const initial: LayoutFeed = {
  hostId: 'host', revision: 0, records: [
    { id: 'root', type: 'layout', primary: 'primary' },
    { id: 'primary', type: 'canvas', name: '画布 1', color: 'purple', extent: { mode: 'free' }, order: 0 },
  ],
}
export function fresh() {
  return composeLayout(initial, startingView)
}
export function saved(doc: Layout) {
  const edits = editsBetween(initial.records, fresh(), doc, 17)
  return { ...initial, revision: 1, records: applyEdits(initial.records, edits) }
}
export function reload(doc: Layout) {
  const feed = parseLayoutFeed(JSON.parse(JSON.stringify(saved(doc))))
  return composeLayout(feed, parseLayoutView(viewOf(doc))!)
}
