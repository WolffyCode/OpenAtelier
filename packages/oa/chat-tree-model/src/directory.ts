/** TreeProject and session membership before viewport materialization. */
import { activityOf, aggregateForest, includeChild } from './aggregate.ts'
import { buildForest } from './forest.ts'
import { required } from './required.ts'
import type { Action, Catalog, Common, Id, TreeKey, ProjectId, TreeRow, TreeSession, TreeState } from './types.ts'

const INITIAL_COUNT = 5
/** A project and its conversation rows have different identity domains.
 * @param id Canonical project id.
 * @returns TreeKey of the project header.
 */
export function projectKey(id: ProjectId): TreeKey {
  return ('project:' + id) as TreeKey
}

function base(key: TreeKey, parentKey?: TreeKey): Common {
  const parent = parentKey === undefined ? {} : { parentKey }
  return { key, ...parent, depth: 0, aggregate: activityOf(), containsActive: false, hits: [], quick: [] }
}

function quickFor(session: TreeSession, pinned: boolean, running: boolean): readonly Action[] {
  if (pinned) return session.can.includes('unpin') ? ['unpin', 'more'] : ['more']
  if (running || !session.can.includes('archive')) return ['more']
  return ['archive', 'more']
}

function byPrompt(left: TreeSession, right: TreeSession): number {
  const difference = (right.lastPromptAt ?? 0) - (left.lastPromptAt ?? 0)
  return difference || left.id.localeCompare(right.id)
}

interface Entry {
  info: { readonly key: TreeKey; readonly type: TreeRow['type']; readonly underProject: boolean }
  sessionId?: Id
  materialize: () => TreeRow
}

/** Index visible roots only. Each viewport owns its slice, never the navigation state.
 * @param catalog Host-wide facts already accounting for project membership.
 * @param state Saved organization of this component.
 * @param shown Groups expanded beyond the initial page.
 * @returns Flat index and totals including collapsed groups.
 */
export function directory(catalog: Catalog, state: TreeState, shown: ReadonlySet<TreeKey>) {
  const entries: Entry[] = []
  const positions = new Map<TreeKey, number>()
  const collapsed = new Set(state.collapsed)
  const projectsById = new Map(catalog.projects.map(project => [project.id, project]))
  const projects = state.projects.flatMap(id => projectsById.get(id) ?? [])
  const groups = new Map<ProjectId | null, TreeSession[]>([[null, []]])
  for (const project of projects) groups.set(project.id, [])
  const sessions = new Map(catalog.sessions.map(session => [session.id, session]))
  const forest = buildForest([...sessions.keys()], catalog.edges)
  const statuses = new Map(catalog.sessions.map(session => [session.id, session.status]))
  const totals = aggregateForest(forest, statuses)
  const opened = new Set(catalog.open)
  const pins = new Set(catalog.pinnedSessionIds)
  const pinned = new Map<Id, TreeSession>()
  const byProject = new Map<ProjectId | null, TreeSession[]>()
  const archived = new Map<ProjectId | null, number>()
  let archivedCount = 0
  for (const id of forest.roots) {
    const session = required(sessions.get(id))
    const group = groups.get(session.project)
    if (!group) continue
    if (session.archived) {
      archivedCount++
      archived.set(session.project, (archived.get(session.project) ?? 0) + 1)
      continue
    }
    const projectRoots = byProject.get(session.project) ?? []
    projectRoots.push(session)
    byProject.set(session.project, projectRoots)
    if (pins.has(id)) {
      pinned.set(id, session)
    } else {
      group.push(session)
    }
  }
  const pinRows = [...pins].flatMap(id => pinned.get(id) ?? [])
  function add(entry: Entry): void {
    positions.set(entry.info.key, entries.length)
    entries.push(entry)
  }
  function append(row: TreeRow, underProject = false): void {
    add({ info: { key: row.key, type: row.type, underProject }, materialize: () => row })
  }
  function header(key: TreeKey, members: TreeSession[], parent?: TreeKey) {
    let aggregate = activityOf()
    let containsActive = false
    for (const member of members) {
      aggregate = includeChild(aggregate, required(totals.get(member.id)), false)
      if (opened.has(member.id)) containsActive = true
    }
    return { ...base(key, parent), expanded: !collapsed.has(key), containsActive, aggregate }
  }
  const order = new Map<TreeKey, TreeSession[]>()
  function list(key: TreeKey, members: TreeSession[], underProject = false): void {
    if (members !== pinRows) {
      members.sort(byPrompt)
      if (state.preferences.sort === 'manual') {
        const saved = state.manual.find(group => group.project === members[0]?.project)?.ids ?? []
        const rank = new Map(saved.map((id, index) => [id, index]))
        const position = (item: TreeSession): number => {
          if (rank.has(item.id)) return required(rank.get(item.id))
          if (item.forkOf && rank.has(item.forkOf)) return required(rank.get(item.forkOf)) - 0.5
          return -1
        }
        members.sort((left, right) => position(left) - position(right))
      }
    }
    order.set(key, members)
    if (!members.length) {
      append({ ...base(('empty:' + key) as TreeKey, key), type: 'emptyConversations' }, underProject)
      return
    }
    const showAll = shown.has(key)
    let extra = 0
    for (const [index, session] of members.entries()) {
      const aggregate = required(totals.get(session.id))
      const isOpen = opened.has(session.id)
      const isPinned = pins.has(session.id)
      if (index >= INITIAL_COUNT && !isOpen && aggregate.priority === 'done') {
        extra++
        if (!showAll) continue
      }
      const nodeKey = ('session:' + session.id) as TreeKey
      add({
        sessionId: session.id,
        info: { key: nodeKey, type: 'node', underProject },
        materialize: () => ({
          ...base(nodeKey, key), type: 'node', node: { session }, title: session.title,
          path: [], depth: 1, checked: false, opened: isOpen, pinned: isPinned, aggregate,
          priority: aggregate.priority, quick: quickFor(session, isPinned, aggregate.running),
          ...(session.lastPromptAt === undefined ? {} : { time: session.lastPromptAt }),
        }),
      })
    }
    if (extra) append({ ...base(('page:' + key) as TreeKey, key), type: showAll ? 'less' : 'more', count: extra }, underProject)
  }

  if (catalog.connection.phase === 'loading') {
    return { entries, positions, projects, projectsById, sessions, forest, archivedCount, byProject, pinRows, archived, totals, order }
  }
  if (pinRows.length) {
    const pinsHeader = header('pins' as TreeKey, pinRows)
    append({ ...pinsHeader, type: 'section', section: 'pins', count: pinRows.length, quick: ['more'] })
    if (pinsHeader.expanded) list(pinsHeader.key, pinRows)
  }
  const projectMembers = projects.flatMap(project => required(groups.get(project.id)))
  const projectHeader = header('projects' as TreeKey, projectMembers)
  append({
    ...projectHeader, type: 'section', section: 'projects', count: projects.length,
    quick: catalog.canPick ? ['addProject', 'more'] : ['more'],
  })
  if (projectHeader.expanded) {
    if (!projects.length) append({ ...base('no-projects' as TreeKey, projectHeader.key), type: 'emptyProjects' })
    for (const project of projects) {
      const members = required(groups.get(project.id))
      const allMembers = byProject.get(project.id) ?? []
      const item = header(projectKey(project.id), allMembers, projectHeader.key)
      append({
        ...item, type: 'project', project, archived: archived.get(project.id) ?? 0,
        unread: allMembers.filter(member => member.status.unread && member.can.includes('read')).length,
        archivable: allMembers.filter(member => member.can.includes('archive')).length,
        quick: project.availability === 'missing' || !project.can.includes('new') ? ['more'] : ['more', 'new'],
      })
      if (item.expanded) list(item.key, members, true)
    }
  }
  const unassigned = required(groups.get(null))
  const last = header('unassigned' as TreeKey, unassigned)
  append({ ...last, type: 'section', section: 'unassigned', count: unassigned.length, quick: ['new', 'more'] })
  if (last.expanded) list(last.key, unassigned)
  return { entries, positions, projects, projectsById, sessions, forest, archivedCount, byProject, pinRows, archived, totals, order }
}
