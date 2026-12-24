/** One tree per component, with shared facts and serialized component writes. */
import { menuFor, enabledItem } from './menu.ts'
import type { Id, MenuTarget, MenuGroup, Invoke, PluginAction, TreeSession } from './types.ts'
import { required } from './required.ts'
import type {
  Catalog, Command, Drag, Detail, DetailField, Effect, Priority, TreeKey,
  Ports, ProjectId, Result, TreeRow, TreeSnapshot, TreeEvent, TreeModel, TreeState,
} from './types.ts'
import { activityOf, byUrgency } from './aggregate.ts'
import { directory, projectKey } from './directory.ts'
import { openTargetOf } from './open-target.ts'

const ARCHIVE_PAGE = 12
const ok = { ok: true } as const
type OpenMode = Extract<Effect, { type: 'open' }>['mode']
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
  const mode: Parameters<typeof directory>[3] = { query: null }
  let view = directory(catalog, state, shown, mode)
  let focus: TreeKey | null = null
  let issue: TreeSnapshot['issue'] = null
  let confirmation: TreeSnapshot['confirmation'] = null
  let editing: TreeSnapshot['editing'] = null
  let undo: TreeSnapshot['undo'] = null
  let selectedIds: Set<Id> | null = null
  let anchor: TreeKey | undefined
  let forkSource: Id | undefined
  let disposed = false
  const isDisposed = () => disposed
  let writing = false
  let queue = Promise.resolve()
  let current = snapshot()

  function snapshot(): TreeSnapshot {
    let archive: TreeSnapshot['archive'] = null
    if (mode.archive) {
      const { project } = mode.archive
      archive = { count: view.archiveCount, ...(project === undefined ? {} : { project }) }
    }
    return {
      toolbar: view.archivedCount ? ['new', 'showArchive', 'display', 'search'] : ['new', 'display', 'search'],
      canCreate: catalog.connection.phase === 'ready',
      state, connection: catalog.connection, projects: view.projects, rowCount: view.entries.length,
      ...(catalog.active === undefined ? {} : { active: catalog.active }),
      canPick: catalog.canPick, focus, issue, archivedCount: view.archivedCount,
      filtered: state.preferences.filter.length > 0, search: mode.query === null ? null : { query: mode.query },
      selection: selectedIds ? { count: selectedIds.size } : null,
      archive,
      matches: view.matches, overflow: view.overflow, editing, confirmation, undo, busy: [],
    }
  }

  function publish(structural = true): void {
    if (disposed) return
    if (structural) {
      const previous = view
      view = directory(catalog, state, shown, mode)
      if (undo && catalog.connection.phase === 'ready') {
        // Only drop observed restorations. A write receipt can arrive ahead of the archive snapshot.
        const restored = new Set(undo.ids.filter(id =>
          previous.sessions.get(id)?.archived && !view.sessions.get(id)?.archived))
        if (restored.size === undo.ids.length) undo = null
        else if (restored.size) {
          const { ids, titles } = undo
          undo = {
            ids: ids.filter(id => !restored.has(id)),
            titles: titles.filter((_, index) => !restored.has(required(ids[index]))),
          }
        }
      }
      if (selectedIds) {
        const permitted = new Set(view.forest.roots)
        for (const id of selectedIds) {
          const session = view.sessions.get(id)
          if (!session || session.archived || !permitted.has(id) || !session.can.includes('archive')
            || (session.project !== null && !state.projects.includes(session.project))) selectedIds.delete(id)
        }
      }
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
    let row = entry.materialize()
    if (selectedIds) {
      if (row.type === 'node' && 'session' in row.node) {
        row = { ...row, checked: selectedIds.has(row.node.session.id), quick: [] }
      } else if (row.quick.length) row = { ...row, quick: [] }
    }
    if (previous && sameRowValue(previous, row)) return previous
    cache.set(row.key, row)
    return row
  }

  function find(key: TreeKey): TreeRow | undefined {
    return rowAt(view.positions.get(key) ?? -1)
  }

  function descendantsOf(id: Id): Detail['descendants'] {
    const count = view.totals.get(id)?.descendants ?? 0
    if (count === 0) return undefined
    const busy: { title: string | null; priority: Priority }[] = []
    const pending = [id]
    while (pending.length) {
      for (const child of view.forest.nodes.get(required(pending.pop()))?.children ?? []) {
        if (child.type !== 'session') continue
        pending.push(child.id)
        const session = view.sessions.get(child.id)
        const { priority } = activityOf(session?.status)
        if (priority !== 'done') busy.push({ title: session?.title ?? null, priority })
      }
    }
    return { count, busy: busy.toSorted((left, right) => byUrgency(left.priority, right.priority)) }
  }

  function detail(key: TreeKey): Detail | undefined {
    const row = find(key)
    if (!row) return undefined
    const unknown: DetailField[] = []
    const basic = { row, unknown, members: [], children: [], ...(row.missingParent ? { missingParent: true } : {}) }
    if (row.type === 'project') return { ...basic, project: row.project }
    if (row.type !== 'node' || !('session' in row.node)) return undefined
    const session = row.node.session
    if (session.archived && session.archivedAt === undefined) unknown.push('archivedAt')
    if (session.createdAt === undefined) unknown.push('createdAt')
    if (!session.model) unknown.push('model')
    if (session.lastPromptAt === undefined) unknown.push('lastPromptAt')
    const project = session.project === null ? undefined : view.projectsById.get(session.project)
    const fork = session.forkOf && view.sessions.get(session.forkOf)
    if (session.forkOf && !fork) unknown.push('forkOf')
    const parent = row.node.edge && view.sessions.get(row.node.edge.parent)
    const origin = session.detached
    const descendants = descendantsOf(session.id)
    const detachedFrom = origin && { id: origin.parent, title: view.sessions.get(origin.parent)?.title ?? null, at: origin.at }
    return { ...basic, ...(detachedFrom ? { detachedFrom } : {}), ...(parent ? { parent } : {}),
      ...(descendants ? { descendants } : {}),
      ...(row.restoreOwner ? { restoreOwner: row.restoreOwner } : {}),
      ...(project ? { project } : {}), ...(fork?.title ? { forkTitle: fork.title } : {}) }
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
    if (row.type === 'node' && 'session' in row.node) {
      const expanded = new Set(state.expandedNodes)
      if (value) expanded.add(row.node.session.id)
      else {
        expanded.delete(row.node.session.id)
        shown.delete(row.key)
      }
      return save({ ...state, expandedNodes: [...expanded] })
    }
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
      if (mode.query !== null && row.type !== 'node') continue
      if (row.type !== 'node' && row.type !== 'section' && row.type !== 'project') continue
      focus = row.key
      publish(false)
      emit({ type: 'reveal', key: focus, index })
      break
    }
    return ok
  }

  function drag(key: TreeKey): Drag | undefined {
    if (mode.archive || mode.query !== null || selectedIds || editing || confirmation || catalog.connection.phase !== 'ready') return undefined
    const row = find(key)
    if (row?.type === 'project') return { key, reorderGroup: 'projects' as TreeKey }
    if (row?.type !== 'node' || !('session' in row.node)) return undefined
    const session = row.node.session
    if (session.archived) return undefined
    const movable = row.pinned ? session.can.includes('pin') : state.preferences.group === 'location'
    const reorderGroup = !row.node.edge && movable ? row.parentKey : undefined
    const transfer = session.kind === 'ordinary' && session.can.includes('open')
      ? { mime: 'application/x-dsh-session' as const, value: session.id }
      : undefined
    if (!reorderGroup && !transfer) return undefined
    return { key, ...(reorderGroup ? { reorderGroup } : {}), ...(transfer ? { transfer } : {}) }
  }

  function groupOrder(group: TreeKey): TreeKey[] {
    if (group === 'projects') return view.projects.map(item => projectKey(item.id))
    return (view.order.get(group) ?? []).map(item => ('session:' + item.id) as TreeKey)
  }

  function reorderAt(key: TreeKey, target: TreeKey, edge: 'before' | 'after'): Extract<Command, { type: 'reorder' }> | undefined {
    const group = drag(key)?.reorderGroup
    if (!group || key === target || group !== drag(target)?.reorderGroup) return undefined
    const keys = groupOrder(group)
    const position = keys.indexOf(target)
    const before = edge === 'before' ? target : keys[position + 1] ?? null
    if (position < 0 || before === key || (keys[keys.indexOf(key) + 1] ?? null) === before) return undefined
    return { type: 'reorder', key, group, before }
  }

  function reorder({ key, group, before }: Extract<Command, { type: 'reorder' }>): Result | Promise<Result> {
    if (drag(key)?.reorderGroup !== group) return unavailable
    const keys = groupOrder(group)
    const from = keys.indexOf(key)
    if (from < 0 || before === key || (before && !keys.includes(before))) return unavailable
    const moved = <T>(ids: readonly T[]): T[] => {
      const ordered = ids.filter((_, index) => index !== from)
      const to = before ? keys.indexOf(before) : ids.length
      ordered.splice(to > from ? to - 1 : to, 0, required(ids[from]))
      return ordered
    }
    if (group === 'projects') return save({ ...state, projects: moved(view.projects.map(item => item.id)) })
    const members = view.order.get(group)
    if (!members?.length) return unavailable
    const visible = members.map(item => item.id)
    if (group === 'pins') {
      const next = before === null ? null : required(visible[keys.indexOf(before)])
      return ports.run({ type: 'orderPins', id: required(visible[from]), before: next, visible })
    }
    const project = required(members[from]).project
    const manual = [...state.manual.filter(item => item.project !== project), { project, ids: moved(visible) }]
    return save({ ...state, manual, preferences: { ...state.preferences, sort: 'manual' } })
  }

  function toggle(row: TreeRow, range: boolean): Result {
    if (row.type !== 'node' || !('session' in row.node) || row.node.edge) return unavailable
    const { session } = row.node
    if (session.archived || !session.can.includes('archive')) return unavailable
    selectedIds ??= new Set<Id>()
    const start = anchor ? view.positions.get(anchor) : undefined
    const end = required(view.positions.get(row.key))
    if (range && start !== undefined) {
      for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
        const id = view.entries[i]?.sessionId
        if (id && !view.forest.nodes.get(id)?.owner && !view.missing.has(id) && view.sessions.get(id)?.can.includes('archive')) selectedIds.add(id)
      }
    } else {
      if (selectedIds.has(session.id)) selectedIds.delete(session.id)
      else selectedIds.add(session.id)
      anchor = row.key
    }
    focus = row.key
    publish(false)
    return ok
  }

  function archiveSelection(): Result | Promise<Result> {
    if (!selectedIds?.size) return unavailable
    const chosen = [...selectedIds].map(id => required(view.sessions.get(id)))
    const active = chosen.filter(session => view.totals.get(session.id)?.running)
    if (!active.length) return archive(chosen, false)
    return ask(chosen, active.flatMap(session => ports.runningWork?.(session, view.totals.get(session.id)?.runningAgents ?? 0) ?? []))
  }

  async function revealSession(id: Id, key: TreeKey): Promise<Result> {
    mode.query = null
    const expanded = new Set(state.expandedNodes)
    const collapsed = new Set(state.collapsed)
    let root = id
    let edge = view.forest.nodes.get(root)?.owner
    while (edge) {
      root = edge.parent
      expanded.add(root)
      shown.add(('session:' + root) as TreeKey)
      edge = view.forest.nodes.get(root)?.owner
    }
    const session = view.sessions.get(root)
    if (!session) return unavailable
    let group = 'unassigned' as TreeKey
    if (catalog.pinnedSessionIds.includes(root)) group = 'pins' as TreeKey
    else if (state.preferences.group === 'status') group = ('status:' + required(view.totals.get(root)).priority) as TreeKey
    else if (session.project) {
      collapsed.delete('projects' as TreeKey)
      group = projectKey(session.project)
    }
    collapsed.delete(group)
    shown.add(group)
    if (collapsed.size !== state.collapsed.length || expanded.size !== state.expandedNodes.length) {
      const result = await save({ ...state, collapsed: [...collapsed], expandedNodes: [...expanded] })
      if (!result.ok) return result
    } else publish()
    const index = view.positions.get(key)
    if (index === undefined) return unavailable
    focus = key
    publish(false)
    emit({ type: 'reveal', key, index })
    return ok
  }

  function activate(row: TreeRow, openMode: OpenMode): Promise<Result> | Result {
    if (row.type === 'reference') {
      const target = view.branchKeys.get(row.target)
      return target ? revealSession(target, row.target) : unavailable
    }
    if (row.type === 'loadArchive') return moreArchive()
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
    const target = openTargetOf(row)
    if (!target) return unavailable
    const opening = ports.run({ type: 'open', ...target, mode: openMode })
    if (mode.query === null) return opening
    return opening.then(result => result.ok ? revealSession(session.id, row.key) : result)
  }

  function rowOf(key: MenuTarget): TreeRow | undefined {
    return key === 'tab' || key === 'display' ? undefined : find(key)
  }

  function menu(key: MenuTarget, plugins?: readonly PluginAction[]): readonly MenuGroup[] {
    if (disposed || selectedIds || catalog.connection.phase !== 'ready') return []
    const row = rowOf(key)
    const session = row?.type === 'node' && 'session' in row.node ? row.node.session : undefined
    const actions = plugins ?? (session ? ports.pluginActions(session.id) : [])
    return menuFor(key, row, { view, canPick: catalog.canPick, plugins: actions })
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

    const changed = new Set(receipt.changed)
    if (selectedIds) {
      for (const id of changed) selectedIds.delete(id)
      if (receipt.ok || !selectedIds.size) {
        selectedIds = null
        anchor = undefined
      }
    }
    const added = sessions.filter(session => changed.has(session.id))
    if (added.length) {
      let hidden = 0
      const stack = added.map(item => item.id)
      while (stack.length) {
        const id = required(stack.pop())
        for (const child of view.forest.nodes.get(id)?.children ?? []) {
          if (child.type !== 'session' || view.sessions.get(child.id)?.archived) continue
          stack.push(child.id)
          hidden++
        }
      }
      undo = { ids: added.map(session => session.id), titles: added.map(session => session.title ?? ''), ...(hidden ? { hidden } : {}) }
    }
    if (!receipt.ok && receipt.code === 'busy' && !stop && !project) {
      return ask(sessions.filter(session => !changed.has(session.id)), receipt.work ?? [])
    }
    publish(false)
    return receipt
  }

  function offerDetach(session: TreeSession, parent: Id, failed = false): Result {
    const aggregate = view.totals.get(session.id)
    const running = aggregate?.running ? 1 : 0
    confirmation = {
      ids: [session.id], titles: [session.title ?? ''], running,
      detach: {
        parent, parentTitle: view.sessions.get(parent)?.title ?? null, failed,
        project: session.project, projectTitle: session.project ? view.projectsById.get(session.project)?.title ?? null : null,
        descendants: aggregate?.descendants ?? 0,
      },
      work: running ? ports.runningWork?.(session, aggregate?.runningAgents ?? 0) ?? [] : [],
    }
    publish(false)
    return ok
  }

  async function confirmDetach(request: NonNullable<TreeSnapshot['confirmation']>): Promise<Result> {
    const id = required(request.ids[0])
    const { parent, descendants } = required(request.detach)
    const session = view.sessions.get(id)
    const edge = view.forest.nodes.get(id)?.owner ?? view.missing.get(id)
    if (!session || session.archived || !session.can.includes('detach') || parent !== edge?.parent) {
      return { ok: false, code: 'stale', action: 'detach' }
    }
    if (!request.running && view.totals.get(id)?.running) return offerDetach(session, parent)
    let result: Awaited<ReturnType<Ports['run']>>
    try {
      result = await ports.run({ type: 'detach', id, parent, stop: request.running > 0 })
    } catch {
      result = { ok: false, code: 'actionFailed' }
    }
    if (!result.ok) {
      offerDetach(session, parent, true)
      return { ...result, action: 'detach' }
    }
    if (result.changed?.includes(id)) {
      delete mode.archive
      await revealSession(id, ('session:' + id) as TreeKey)
      emit({ type: 'detached', id, descendants, title: session.title, project: session.project })
    }
    return result
  }

  async function confirmArchive(): Promise<Result> {
    if (!confirmation) return unavailable
    const request = confirmation
    const { ids, project } = request
    confirmation = null
    publish(false)
    if (request.detach) return confirmDetach(request)
    const selected = project ? view.byProject.get(project) ?? [] : ids.flatMap(id => view.sessions.get(id) ?? [])
    const expected = new Set(ids)
    if (selected.length !== ids.length || selected.some(item =>
      !expected.has(item.id) || item.archived || !item.can.includes('archive') || view.owners.has(item.id) || (project && !view.forest.roots.includes(item.id)))) {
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
    if (ids.some(id => view.owners.has(id))) return { ok: false, code: 'denied', action: 'restore' }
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

  function moreArchive(): Result {
    if (!mode.archive) return unavailable
    mode.archive.limit += ARCHIVE_PAGE
    publish()
    return ok
  }

  function search(query: string | null): Result {
    mode.query = query
    delete mode.archive
    focus = null
    publish()
    return ok
  }

  function preferences(value: Partial<TreeState['preferences']>): Promise<Result> | Result {
    if (mode.archive || selectedIds) return unavailable
    if (value.filter?.some(id => id !== null && !state.projects.includes(id))) return unavailable
    return save({ ...state, preferences: { ...state.preferences, ...value } })
  }

  async function invoke(command: Invoke): Promise<Result> {
    const { key, action } = command
    const row = rowOf(key)
    if (row && (action === 'open' || action === 'openNew')) {
      if (selectedIds && row.type === 'node') return toggle(row, action === 'openNew')
      return activate(row, action === 'openNew' ? 'new' : 'reuse')
    }
    if (action === 'preferences' && key === 'display') return preferences(command.value)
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
    if (action === 'search') {
      search(mode.query ?? '')
      emit({ type: 'focusSearch' })
      return ok
    }
    if (action === 'showArchive') {
      mode.query = null
      mode.archive = { limit: ARCHIVE_PAGE }
      if (row) mode.archive.project = row.type === 'project' ? row.project.id : null
      focus = null
      publish()
      return ok
    }
    if (action === 'select' && row) return toggle(row, false)
    if (command.action === 'copy' && item.value !== undefined) return ports.run({ type: 'copy', text: item.value })
    if (action === 'new') {
      if (command.kind && command.kind !== 'ordinary') {
        emit({ type: 'notice', reason: 'newUnsupported' })
        return ok
      }
      const project = row?.type === 'project' ? row.project.id : null
      const inNewCard = command.action === 'new' && command.inNewCard === true
      return ports.run({ type: 'draft', project, ...(inNewCard ? { inNewCard } : {}) })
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
      case 'detach': return row.node.edge ? offerDetach(session, row.node.edge.parent) : unavailable
      case 'restore': return ports.run({ type: 'restore', ids: [id] })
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
      case 'preferences': return preferences(command.value)
      case 'query': return search(command.value.replaceAll('\0', '').slice(0, 500))
      case 'blurSearch': return mode.query === '' ? search(null) : ok
      case 'exitSearch': return mode.query === null ? ok : search(null)
      case 'moreArchive': return moreArchive()
      case 'clearArchiveFilter':
        if (!mode.archive) return unavailable
        mode.archive = { limit: ARCHIVE_PAGE }
        publish()
        return ok
      case 'reorder': return reorder(command)
      case 'archiveSelection': return archiveSelection()
      case 'exitSelection':
        selectedIds = null
        anchor = undefined
        confirmation = null
        publish(false)
        return ok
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
        if (selectedIds && row?.type === 'node') return toggle(row, command.shift)
        if (!row) return unavailable
        return activate(row, command.shift || command.middle ? 'new' : 'reuse')
      }
      case 'openIn': {
        const row = find(command.key)
        return row && !selectedIds ? activate(row, { card: command.card }) : unavailable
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
        if (!confirmation && !editing && !selectedIds && command.type === 'escape') {
          if (mode.query !== null) return search(mode.query ? '' : null)
          if (mode.archive) return search(null)
        }
        if (!confirmation && !editing) {
          selectedIds = null
          anchor = undefined
        }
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
        if (command.type === 'directory' && issue) {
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
        return ports.watchPlugins(row.node.session.id, (actions) => { listener(menu(key, actions)) })
      }
      let active = true
      void resolveMenu(key).then((groups) => { if (active) listener(groups) })
      return () => { active = false }
    },
    drag, reorderAt,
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
