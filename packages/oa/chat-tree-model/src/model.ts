/** One tree per component, with shared facts and serialized component writes. */
import { menuFor, enabledItem } from './menu.ts'
import type { Id, MenuTarget, MenuGroup, Invoke, PluginAction, TreeSession } from './types.ts'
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
  let confirmation: TreeSnapshot['confirmation'] = null
  let editing: TreeSnapshot['editing'] = null
  let undo: TreeSnapshot['undo'] = null
  let forkSource: Id | undefined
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
      matches: 0, overflow: false, editing, confirmation, undo, busy: [],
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

  function rowOf(key: MenuTarget): TreeRow | undefined {
    return key === 'tab' || key === 'display' ? undefined : find(key)
  }

  function menu(key: MenuTarget, plugins?: readonly PluginAction[]): readonly MenuGroup[] {
    if (disposed || catalog.connection.phase !== 'ready') return []
    const row = rowOf(key)
    const session = row?.type === 'node' && 'session' in row.node ? row.node.session : undefined
    const actions = plugins ?? (session ? ports.pluginActions(session.id) : [])
    return menuFor(key, row, { view, canPick: catalog.canPick, shortcut: command => ports.shortcut(command), plugins: actions })
  }

  async function resolveMenu(key: MenuTarget): Promise<readonly MenuGroup[]> {
    const row = rowOf(key)
    if (row?.type !== 'node' || !('session' in row.node) || !ports.resolvePlugins) return menu(key)
    return menu(key, await ports.resolvePlugins(row.node.session.id))
  }

  function edit(text: string): Result {
    if (!editing) return unavailable
    const key = editing.key
    const row = find(key)
    const value = text.trim()
    if (!value) editing = { key, text, error: 'empty' }
    else if (row?.type === 'project' && view.projects.some(project => project.id !== row.project.id && project.title === value)) {
      editing = { key, text, error: 'duplicate' }
    } else editing = { key, text }
    publish(false)
    return ok
  }

  async function commitEdit(): Promise<Result> {
    if (!editing) return unavailable
    edit(editing.text)
    const { key, text, error } = editing
    if (error) return { ok: false, code: error, action: 'rename' }
    const row = find(key)
    const title = text.trim()
    if (!row || !enabledItem(menu(key, []), { type: 'invoke', action: 'rename', key })) return { ok: false, code: 'stale' }
    let result: Result
    if (row.type === 'project') {
      result = title === row.project.title ? ok : await ports.run({ type: 'renameProject', project: row.project.id, title })
    } else if (row.type === 'node' && 'session' in row.node) {
      // Confirming the current auto-title explicitly fixes it.
      result = await ports.run({ type: 'rename', id: row.node.session.id, title })
    } else return unavailable
    if (result.ok) editing = null
    publish(false)
    return result
  }

  function ask(sessions: readonly TreeSession[], work: readonly string[], project?: ProjectId): Result {
    const ids = sessions.map(session => session.id)
    const titles = sessions.map(session => session.title ?? '')
    const running = ids.filter(id => view.totals.get(id)?.running).length
    confirmation = { ids, titles, running, work, ...(project ? { project } : {}) }
    publish(false)
    return ok
  }

  async function archive(sessions: readonly TreeSession[], stop: boolean, project?: ProjectId): Promise<Result> {
    const ids = sessions.map(session => session.id)
    const receipt = await ports.run({ type: 'archive', ids, stop, ...(project ? { project } : {}) })
    if (!receipt.ok && receipt.code === 'busy' && !stop && !project) {
      return ask(sessions, receipt.work ?? [])
    }
    const changed = new Set(receipt.changed)
    const added = sessions.filter(session => changed.has(session.id))
    if (added.length) {
      undo = { ids: added.map(session => session.id), titles: added.map(session => session.title ?? '') }
    }
    publish(false)
    return receipt
  }

  async function confirmArchive(): Promise<Result> {
    if (!confirmation) return unavailable
    const { ids, project } = confirmation
    confirmation = null
    publish(false)
    const selected = project ? view.byProject.get(project) ?? [] : ids.flatMap(id => view.sessions.get(id) ?? [])
    const expected = new Set(ids)
    if (selected.length !== ids.length || selected.some(item =>
      !expected.has(item.id) || item.archived || !item.can.includes('archive') || !view.forest.roots.includes(item.id))) {
      if (project) return { ok: false, code: 'stale', action: 'archiveProject', project }
      return { ok: false, code: 'stale' }
    }
    if (project) {
      if (!view.projectsById.get(project)?.can.includes('archive')) return unavailable
      const busy = selected.filter(item => view.totals.get(item.id)?.running)
      if (busy.length) return { ok: false, code: 'busy', action: 'archiveProject', project, failed: busy.map(item => item.id) }
    }
    return archive(selected, project === undefined, project)
  }

  async function restore(): Promise<Result> {
    const previous = undo
    if (!previous) return unavailable
    const ids = previous.ids.filter(id => view.sessions.get(id)?.archived)
    if (!ids.length) {
      undo = null
      publish(false)
      return ok
    }
    const result = await ports.run({ type: 'restore', ids })
    if (result.ok) undo = null
    else {
      const failed = new Set(result.failed ?? ids)
      undo = {
        ids: previous.ids.filter(id => failed.has(id)),
        titles: previous.titles.filter((_, index) => failed.has(required(previous.ids[index]))),
      }
    }
    publish(false)
    return result
  }

  async function invoke(command: Invoke): Promise<Result> {
    const { key, action } = command
    const row = rowOf(key)
    if (row && (action === 'open' || action === 'openNew')) return activate(row, action === 'openNew')
    if (action === 'plugin') {
      const groups = await resolveMenu(key)
      for (const group of groups) {
        if (group.type !== 'plugins') continue
        const chosen = group.actions.find(item => item.id === command.pluginId)
        if (chosen && !chosen.disabled) return ports.run({ type: 'plugin', session: group.session, pluginId: chosen.id })
      }
      return unavailable
    }
    if (action === 'archive' && row?.type === 'node' && row.aggregate.running) {
      return invoke({ type: 'invoke', action: 'stopArchive', key })
    }
    const item = enabledItem(menu(key, []), command)
    if (action === 'fork' && row?.type === 'node' && 'session' in row.node) {
      const { session } = row.node
      if (!session.can.includes('fork') || session.archived) return unavailable
      const result = await ports.run({ type: 'draft', project: session.project, forkOf: session.id })
      if (!result.ok && result.code === 'forkRequiresOpen') forkSource = session.id
      return result
    }
    if (!item) return unavailable
    if (command.action === 'copy' && item.value !== undefined) return ports.run({ type: 'copy', text: item.value })
    if (action === 'new') {
      if (command.kind && command.kind !== 'ordinary') {
        emit({ type: 'notice', reason: 'newUnsupported' })
        return ok
      }
      const project = row?.type === 'project' ? row.project.id : null
      return ports.run({ type: 'draft', project })
    }
    if (action === 'addProject') {
      emit({ type: 'pickDirectory' })
      return ok
    }
    if (action === 'expandAll' || action === 'collapseAll') {
      const folded = new Set(state.collapsed)
      for (const id of state.projects) {
        if (action === 'expandAll') folded.delete(projectKey(id))
        else folded.add(projectKey(id))
      }
      folded.delete('projects' as TreeKey)
      if (action === 'collapseAll') shown.clear()
      return save({ ...state, collapsed: [...folded] })
    }
    if (!row) return unavailable
    if (action === 'rename' && (row.type === 'node' || row.type === 'project')) {
      editing = { key: row.key, text: row.type === 'node' ? row.title ?? '' : row.project.title }
      confirmation = null
      publish(false)
      return ok
    }
    if (row.type === 'section' && action === 'unpinAll') {
      return ports.run({ type: 'unpin', ids: view.pinRows.map(session => session.id) })
    }
    if (row.type === 'project') {
      const project = row.project.id
      const members = view.byProject.get(project) ?? []
      switch (action) {
        case 'removeProject':
          return save({
            ...state, projects: state.projects.filter(id => id !== project),
            collapsed: state.collapsed.filter(id => id !== row.key),
            manual: state.manual.filter(order => order.project !== project),
            preferences: { ...state.preferences, filter: state.preferences.filter.filter(id => id !== project) },
          })
        case 'relocate':
          emit({ type: 'pickDirectory', replace: project })
          return ok
        case 'reveal':
          return ports.run({ type: 'reveal', project, path: row.project.path })
        case 'readProject': {
          const unread = members.filter(session => session.status.unread && session.can.includes('read'))
          return ports.run({ type: 'mark', ids: unread.map(session => session.id), unread: false })
        }
        case 'archiveProject': {
          const busy = members.filter(session => view.totals.get(session.id)?.running)
          if (busy.length) return { ok: false, code: 'busy', project, failed: busy.map(session => session.id) }
          if (members.some(session => !session.can.includes('archive'))) return { ok: false, code: 'denied' }
          return ask(members, [], project)
        }
        default: return unavailable
      }
    }
    if (row.type !== 'node' || !('session' in row.node)) return unavailable
    const session = row.node.session
    const { id } = session
    switch (action) {
      case 'pin': return ports.run({ type: 'pin', id })
      case 'unpin': return ports.run({ type: 'unpin', ids: [id] })
      case 'read': case 'unread': return ports.run({ type: 'mark', ids: [id], unread: action === 'unread' })
      case 'stop': return ports.run({ type: 'stop', id })
      case 'reveal': return session.cwd && session.project
        ? ports.run({ type: 'reveal', project: session.project, path: session.cwd })
        : unavailable
      case 'stopArchive': return ask([session], ports.runningWork?.(session, row.aggregate.runningAgents) ?? [])
      case 'archive': return archive([session], false)
      default: return unavailable
    }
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
      case 'toggleRead': {
        const row = find(command.key)
        if (row?.type !== 'node' || !('session' in row.node)) return unavailable
        return invoke({ type: 'invoke', key: command.key, action: row.node.session.status.unread ? 'read' : 'unread' })
      }
      case 'invoke': return invoke(command)
      case 'edit': return edit(command.value)
      case 'confirm': return editing ? commitEdit() : confirmArchive()
      case 'escape':
      case 'cancel':
        editing = null
        confirmation = null
        publish(false)
        return ok
      case 'undo': return restore()
      case 'dismissUndo':
        undo = null
        publish(false)
        return ok
      case 'openForkSource': {
        if (!forkSource || issue?.code !== 'forkRequiresOpen') return unavailable
        return ports.run({ type: 'open', id: forkSource, mode: 'reuse' })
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
    menu, resolveMenu,
    watchMenu(key, listener) {
      const row = rowOf(key)
      if (row?.type === 'node' && 'session' in row.node && ports.watchPlugins) {
        return ports.watchPlugins(row.node.session.id, actions => listener(menu(key, actions)))
      }
      let active = true
      void resolveMenu(key).then((groups) => { if (active) listener(groups) })
      return () => { active = false }
    },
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
