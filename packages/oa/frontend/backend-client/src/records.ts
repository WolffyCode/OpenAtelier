/** The canvas as data shared by all windows. */
import {
  applyEdits, methods, parseLayoutFeed, type Backend, type Edit, type LayoutFeed,
} from '@openatelier/contracts-backend'
import { SharedRecords, type SharedModel } from './shared.ts'

type LayoutBackend = Pick<Backend, typeof methods.readLayout | typeof methods.editLayout>
type Update = Extract<Edit, { set: object }>

type StateChange = NonNullable<Extract<Update['set'], { state?: object }>['state']>

function mergeState(previous: StateChange, next: StateChange): StateChange {
  // Null is a stored value. Only an explicit drop removes a state key.
  const set = { ...previous.set, ...next.set }
  const drop = new Set(previous.drop)
  for (const key of Object.keys(next.set ?? {})) drop.delete(key)
  for (const key of next.drop ?? []) {
    delete set[key]
    drop.add(key)
  }
  return { set, drop: [...drop] }
}

function compact(edits: Edit[]): Edit[] {
  const result: Edit[] = []
  const changes = new Map<string, Update>()
  const states = new Map<string, { state: StateChange }>()
  for (const edit of edits) {
    const { id } = edit
    if (!('set' in edit)) {
      changes.delete(id)
      states.delete(id)
      result.push(edit)
      continue
    }
    // Closing a parent changes which moves its children can make. Draft keys remain editable.
    if ('closedAt' in edit.set || 'deletedAt' in edit.set) {
      changes.clear()
      result.push(edit)
      continue
    }
    let fields = edit.set
    if ('state' in fields && fields.state) {
      const { state, ...rest } = fields
      const prior = states.get(id)
      if (prior) prior.state = mergeState(prior.state, state)
      else {
        const patch = { state }
        states.set(id, patch)
        result.push({ id, set: patch })
      }
      if (!Object.keys(rest).length) continue
      fields = rest
    }
    const prior = changes.get(id)
    if (prior) prior.set = { ...prior.set, ...fields }
    else {
      const update = { id, set: fields }
      changes.set(id, update)
      result.push(update)
    }
  }
  return result
}

const layout: SharedModel<LayoutBackend, LayoutFeed, Edit> = {
  read: backend => backend[methods.readLayout](),
  write: (backend, batch) => backend[methods.editLayout](batch),
  parse: value => parseLayoutFeed(value),
  apply: applyEdits, compact,
}

export class LayoutRecords extends SharedRecords<LayoutBackend, LayoutFeed, Edit> {
  constructor(display: (value: LayoutFeed) => void, report: (error: unknown, isUndone?: boolean) => void) {
    super(layout, display, report)
  }
}
