/** One tree per component, with shared facts and serialized component writes. */
import { required } from './required.ts'
import type {
  Catalog, Command, Detail, DetailField, TreeKey, Ports, ProjectId, Result, TreeRow, TreeSnapshot, TreeEvent, TreeModel, TreeState,
} from './types.ts'
import { directory, projectKey } from './directory.ts'

const ok = { ok: true } as const
const unavailable = { ok: false, code: 'unavailable' } as const

/** Start with no local project membership.
 * @returns A fresh component record.
 */
export function initialTreeState(): TreeState {
  return {
    projects: [], collapsed: [], expandedNodes: [], manual: [],
    preferences: { group: 'location', sort: 'prompt', filter: [], showTime: true, showProject: false },
  }
}

function sameRowValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Object.keys(left).length !== Object.keys(right).length) return false
  return Object.entries(left).every(([key, value]) =>
    Object.hasOwn(right, key) && sameRowValue(value, Reflect.get(right, key)))
}

function withProject(state: TreeState, id: ProjectId, replace?: ProjectId): TreeState {
  // Replacing a missing directory changes only the slot in this tree. Old sessions keep their original workspace.
  const projects = replace === undefined ? [...state.projects, id] : state.projects.map(item => item === replace ? id : item)
  const collapsed = state.collapsed.filter(key => key !== 'projects' && key !== projectKey(id)
    && (replace === undefined || key !== projectKey(replace)))
  return { ...state, projects, collapsed }
}

/** Connect this tab to its host. Dispose only when the component is released.
 * @param ports Observable host and component sources, and command handlers.
 * @returns A subscribable directory model.
 */
export function createTreeModel(ports: Ports): TreeModel {
  let state = ports.state.getSnapshot()
  let catalog: Catalog = ports.catalog.getSnapshot()
  const shown = new Set<TreeKey>()
  const observers = new Set<() => void>()
  const events = new Set<(event: TreeEvent) => void>()
  const cache = new Map<TreeKey, TreeRow>()
  let view = directory(catalog, state, shown)
  let focus: TreeKey | null = null
  let issue: TreeSnapshot['issue'] = null
  let disposed = false
  const isDisposed = () => disposed
  let writing = false
  let queue = Promise.resolve()
  let current = snapshot()

  function snapshot(): TreeSnapshot {
    return {
      toolbar: ['new'], canCreate: catalog.connection.phase === 'ready',
      state, connection: catalog.connection, projects: view.projects, rowCount: view.entries.length,
      ...(catalog.active === undefined ? {} : { active: catalog.active }),
      canPick: catalog.canPick, focus, issue, archivedCount: view.archivedCount,
      filtered: state.preferences.filter.length > 0, search: null, selection: null, archive: null,
      matches: 0, overflow: false, editing: null, confirmation: null, undo: null, busy: [],
    }
  }

  function publish(structural = true): void {
    if (disposed) return
    if (structural) {
      view = directory(catalog, state, shown)
      if (focus && !view.positions.has(focus)) focus = null
      for (const key of cache.keys()) {
        if (!view.positions.has(key)) cache.delete(key)
      }
    }
    current = snapshot()
    for (const notify of observers) notify()
  }

  function emit(event: TreeEvent): void {
    for (const listener of events) listener(event)
  }

  function rowAt(index: number): TreeRow | undefined {
    const entry = view.entries[index]
    if (!entry) return undefined
    const previous = cache.get(entry.info.key)
    const row = entry.materialize()
    if (previous && sameRowValue(previous, row)) return previous
    cache.set(row.key, row)
    return row
  }

  function find(key: TreeKey): TreeRow | undefined {
    return rowAt(view.positions.get(key) ?? -1)
  }

  function detail(key: TreeKey): Detail | undefined {
    const row = find(key)
    if (!row) return undefined
    const unknown: DetailField[] = []
    const basic = { row, unknown, members: [], children: [] }
    if (row.type === 'project') return { ...basic, project: row.project }
    if (row.type !== 'node' || !('session' in row.node)) return undefined
    const session = row.node.session
    if (!session.model) unknown.push('model')
    if (session.lastPromptAt === undefined) unknown.push('lastPromptAt')
    const project = session.project === null ? undefined : view.projectsById.get(session.project)
    const fork = session.forkOf && view.sessions.get(session.forkOf)
    if (session.forkOf && !fork) unknown.push('forkOf')
    return { ...basic, ...(project ? { project } : {}), ...(fork?.title ? { forkTitle: fork.title } : {}) }
  }

  async function save(next: TreeState): Promise<Result> {
    writing = true
    try {
      const result = await ports.save(next)
      state = result.ok ? next : ports.state.getSnapshot()
      publish()
      return result
    } finally {
      writing = false
    }
  }

  async function add(id: ProjectId, replace?: ProjectId): Promise<Result> {
    if (state.projects.includes(id)) return { ok: false, code: 'alreadyAdded', action: 'addProject' }
    if (replace !== undefined && !state.projects.includes(replace)) return { ok: false, code: 'stale' }
    const result = await save(withProject(state, id, replace))
    const key = projectKey(id)
    const index = view.positions.get(key)
    if (result.ok && index !== undefined) emit({ type: 'added', key, index })
    return result
  }

  function expand(row: TreeRow, value: boolean): Promise<Result> {
    if (row.expanded === undefined || row.expanded === value) return Promise.resolve(ok)
    const collapsed = new Set(state.collapsed)
    if (value) {
      collapsed.delete(row.key)
    } else {
      collapsed.add(row.key)
      shown.delete(row.key)
      if (row.key === 'projects') {
        for (const id of state.projects) shown.delete(projectKey(id))
      }
    }
    return save({ ...state, collapsed: [...collapsed] })
  }

  function move(direction: 'up' | 'down' | 'left' | 'right'): Result | Promise<Result> {
    if (direction === 'left' || direction === 'right') {
      const row = focus && find(focus)
      if (!row) return unavailable
      if (direction === 'left' && !row.expanded && row.parentKey) {
        focus = row.parentKey
        publish(false)
        return ok
      }
      return expand(row, direction === 'right')
    }
    const offset = direction === 'up' ? -1 : 1
    let index = focus ? required(view.positions.get(focus)) : -1
    if (!focus && offset < 0) index = view.entries.length
    for (index += offset; index >= 0 && index < view.entries.length; index += offset) {
      const row = required(rowAt(index))
      if (row.type !== 'node' && row.type !== 'section' && row.type !== 'project') continue
      focus = row.key
      publish(false)
      emit({ type: 'reveal', key: focus, index })
      break
    }
    return ok
  }

  function activate(row: TreeRow, forceNew: boolean): Promise<Result> | Result {
    if (row.type === 'more' || row.type === 'less') {
      if (!row.parentKey) return unavailable
      if (row.type === 'more') shown.add(row.parentKey)
      else shown.delete(row.parentKey)
      publish()
      return ok
    }
    if (row.type !== 'node') return expand(row, !row.expanded)
    if (!('session' in row.node)) return unavailable
    const session = row.node.session
    if (session.kind !== 'ordinary') {
      emit({ type: 'notice', reason: 'openUnsupported' })
      return ok
    }
    if (!session.can.includes('open')) return unavailable
    return ports.run({ type: 'open', id: session.id, mode: forceNew ? 'new' : 'reuse' })
  }

  async function execute(command: Command): Promise<Result> {
    if (disposed) return unavailable
    if (command.type === 'retry') return ports.run({ type: 'retry' })
    if (command.type === 'directoryError') return { ok: false, code: 'actionFailed', reason: command.reason }
    if (command.type === 'dismiss') return ok
    if (catalog.connection.phase !== 'ready') return { ok: false, code: 'offline' }
    switch (command.type) {
      case 'focus':
        if (command.key && !find(command.key)) return unavailable
        focus = command.key
        publish(false)
        return ok
      case 'move':
        return move(command.direction)
      case 'directory': {
        if (!catalog.canPick) return unavailable
        const receipt = await ports.run({ type: 'resolveProject', path: command.path })
        if (!receipt.ok) return receipt
        if (!receipt.project || isDisposed()) return unavailable
        return add(receipt.project, command.replace)
      }
      case 'showAll': {
        const row = find(command.key)
        if (!row) return unavailable
        const key = (row.type === 'more' || row.type === 'less') ? row.parentKey : row.key
        if (!key) return unavailable
        if (command.value) shown.add(key)
        else shown.delete(key)
        publish()
        return ok
      }
      case 'expand': {
        const row = find(command.key)
        return row ? expand(row, command.value) : unavailable
      }
      case 'activate': {
        const row = find(command.key)
        return row ? activate(row, command.shift || command.middle) : unavailable
      }
      case 'invoke': {
        const row = command.key === 'tab' || command.key === 'display' ? undefined : find(command.key)
        if (command.action === 'addProject' && catalog.canPick) {
          emit({ type: 'pickDirectory' })
          return ok
        }
        if (command.action === 'new') {
          if (command.kind && command.kind !== 'ordinary') {
            emit({ type: 'notice', reason: 'newUnsupported' })
            return ok
          }
          if (command.key !== 'tab' && !row) return unavailable
          if (row?.type === 'project' && row.project.availability === 'missing') return unavailable
          return ports.run({ type: 'draft', project: row?.type === 'project' ? row.project.id : null })
        }
        if (row && (command.action === 'open' || command.action === 'openNew')) {
          return activate(row, command.action === 'openNew')
        }
        return unavailable
      }
      default:
        return unavailable
    }
  }

  function schedule(command: Command): Promise<Result> {
    const result = queue.then(async (): Promise<Result> => {
      let outcome: Result
      try {
        outcome = await execute(command)
      } catch (error) {
        const reason = error instanceof Error ? error.message : error
        outcome = { ok: false, code: 'actionFailed', ...(typeof reason === 'string' ? { reason } : {}) }
      }
      if (!outcome.ok || issue) {
        const action = command.type === 'invoke' ? command.action : undefined
        issue = null
        if (!outcome.ok) {
          issue = action ? { ...outcome, action } : outcome
        }
        if ((command.type === 'directory' || command.type === 'directoryError') && issue) {
          issue = { ...issue, action: command.replace ? 'relocate' : 'addProject' }
        }
        publish(false)
      }
      return outcome
    })
    queue = result.then(() => undefined)
    return result
  }

  const disconnect = [
    ports.catalog.subscribe(() => {
      const next = ports.catalog.getSnapshot()
      catalog = next.connection.phase === 'offline' ? { ...catalog, connection: next.connection } : next
      publish()
    }),
    ports.state.subscribe(() => {
      if (writing) return
      state = ports.state.getSnapshot()
      publish()
    }),
  ]

  return {
    getSnapshot: () => current,
    subscribe(listener) {
      observers.add(listener)
      return () => observers.delete(listener)
    },
    onEvent(listener) {
      events.add(listener)
      return () => events.delete(listener)
    },
    rowInfo: index => view.entries[index]?.info,
    rows(start, endExclusive) {
      const rows: TreeRow[] = []
      const end = Math.min(endExclusive, view.entries.length)
      for (let index = Math.max(0, start); index < end; index++) rows.push(required(rowAt(index)))
      return rows
    },
    detail,
    indexOf: key => view.positions.get(key) ?? -1,
    menu: () => [],
    drag: () => undefined,
    dispatch: schedule,
    dispose() {
      if (disposed) return
      disposed = true
      for (const stop of disconnect) stop()
      observers.clear()
      events.clear()
      cache.clear()
    },
  }
}
