/** TreeProject and session membership before viewport materialization. */
import { nearestArchiveOwner } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { activityOf, aggregateForest, includeChild } from './aggregate.ts'
import { buildForest } from './forest.ts'
import { highlight } from './search.ts'
import { required } from './required.ts'
import type { Action, Catalog, Common, Edge, HitRange, Id, Priority, TreeKey, ProjectId, TreeRow, TreeSession, TreeState } from './types.ts'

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
  const difference = Math.max(right.lastPromptAt ?? 0, right.detached?.at ?? 0)
    - Math.max(left.lastPromptAt ?? 0, left.detached?.at ?? 0)
  return difference || left.id.localeCompare(right.id)
}

interface Entry {
  info: { readonly key: TreeKey; readonly type: TreeRow['type']; readonly underProject: boolean }
  sessionId?: Id
  materialize: () => TreeRow
}

interface Mode {
  query: string | null
  archive?: { project?: ProjectId | null; limit: number }
}

/** Index visible rows only. Each viewport owns its slice, never the navigation state.
 * @param catalog Host-wide facts already accounting for project membership.
 * @param state Saved organization of this component.
 * @param shown Groups expanded beyond the initial page.
 * @param mode Per-tab temporary search and archive state.
 * @returns Flat index and totals including collapsed groups.
 */
export function directory(catalog: Catalog, state: TreeState, shown: ReadonlySet<TreeKey>, mode: Mode) {
  const query = mode.query?.trim() ?? ''
  const idPrefix = query.toLowerCase().replace(/^session-/, '')
  const archive = mode.archive
  const { preferences } = state
  const filter = new Set(preferences.filter)
  const visible = (project: ProjectId | null) => !filter.size || filter.has(project)
  const titleHits = new Map<Id, HitRange[]>()
  const projectHits = new Map<ProjectId, HitRange[]>()
  let matches = 0
  const entries: Entry[] = []
  const positions = new Map<TreeKey, number>()
  const collapsed = new Set(state.collapsed)
  const projectsById = new Map(catalog.projects.map(project => [project.id, project]))
  const projects = state.projects.flatMap(id => projectsById.get(id) ?? [])
  const groups = new Map<ProjectId | null, TreeSession[]>([[null, []]])
  for (const project of projects) groups.set(project.id, [])
  const sessions = new Map(catalog.sessions.map(session => [session.id, session]))
  const relations = catalog.edges.filter(edge => !sessions.get(edge.child)?.detached)
  if (catalog.connection.phase !== 'ready') {
    const pending = new Map<Id, Id[]>()
    for (const edge of relations) {
      const children = pending.get(edge.parent) ?? []
      children.push(edge.child)
      pending.set(edge.parent, children)
    }
    const unavailable = new Set([...pending.keys()].filter(id => !sessions.has(id)))
    for (const id of unavailable) {
      sessions.delete(id)
      for (const child of pending.get(id) ?? []) unavailable.add(child)
    }
  }
  const forest = buildForest([...sessions.keys()], relations)
  const branchKeys = new Map<TreeKey, Id>()
  const owners = new Map<Id, TreeSession>()
  const parentOf = (key: Id) => forest.nodes.get(key)?.owner?.parent
  const isArchived = (key: Id) => sessions.get(key)?.archived === true
  const archiveRoots = new Map<ProjectId | null, TreeSession[]>()
  const byProject = new Map<ProjectId | null, TreeSession[]>()
  const archived = new Map<ProjectId | null, number>()
  let archivedCount = 0
  const activeIds: Id[] = []
  for (const id of forest.nodes.keys()) {
    branchKeys.set(('session:' + id) as TreeKey, id)
    const branch = required(forest.nodes.get(id))
    let session = required(sessions.get(id))
    if (branch.owner) {
      const parent = required(sessions.get(branch.owner.parent))
      if (session.project !== parent.project) {
        session = { ...session, project: parent.project }
        sessions.set(id, session)
      }
      const owner = nearestArchiveOwner(id, parentOf, isArchived)
      if (owner) owners.set(id, required(sessions.get(owner)))
    }
    const project = session.project
    if (!groups.has(project)) continue
    if (session.archived) {
      archived.set(project, (archived.get(project) ?? 0) + 1)
      archivedCount++
      if (!owners.has(id) && archive && (archive.project === undefined || archive.project === project)) {
        const roots = archiveRoots.get(project) ?? []
        roots.push(session)
        archiveRoots.set(project, roots)
      }
    } else if (!owners.has(id)) {
      activeIds.push(id)
      if (!branch.owner) {
        const members = byProject.get(project) ?? []
        members.push(session)
        byProject.set(project, members)
      }
    }
  }
  function pathOf(id: Id): string[] {
    const path: string[] = []
    let edge = forest.nodes.get(id)?.owner
    while (edge) {
      path.push(sessions.get(edge.parent)?.title ?? '')
      edge = forest.nodes.get(edge.parent)?.owner
    }
    return path.reverse()
  }
  const sourceOrder = new Map(catalog.sessions.map((item, index) => [item.id, index]))
  const missing = new Map<Id, Edge>()
  if (catalog.connection.phase === 'ready') {
    for (const edge of relations) {
      if ((edge.role === 'agent' || edge.role === 'logical') && !sessions.has(edge.parent)
        && !forest.nodes.get(edge.child)?.owner) missing.set(edge.child, edge)
    }
  }
  const statuses = new Map(catalog.sessions.map(session => [session.id, session.status]))
  const totals = aggregateForest(forest, statuses)
  const opened = new Set(catalog.open)
  const pins = new Set(catalog.pinnedSessionIds)
  const pinned = new Map<Id, TreeSession>()
  if (query) {
    for (const project of projects) projectHits.set(project.id, highlight(project.title, query))
  }
  for (const id of query ? activeIds : forest.roots) {
    const session = required(sessions.get(id))
    const group = groups.get(session.project)
    if (!group || session.archived || !visible(session.project)) continue
    if (query) {
      const hits = highlight(session.title, query)
      const idMatch = idPrefix.length >= 4 && id.toLowerCase().replace(/^session-/, '').startsWith(idPrefix)
      if (!hits.length && !(session.project && projectHits.get(session.project)?.length) && !idMatch) continue
      matches++
      if (matches > catalog.searchLimit) continue
      titleHits.set(id, hits)
    }
    if (pins.has(id)) pinned.set(id, session)
    else group.push(session)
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
    return { ...base(key, parent), expanded: !!query || !collapsed.has(key), containsActive, aggregate }
  }
  const order = new Map<TreeKey, TreeSession[]>()
  const expanded = new Set(state.expandedNodes)
  function node(session: TreeSession, key: TreeKey, underProject: boolean, depth = 1): void {
    const { id } = session
    const branch = required(forest.nodes.get(id))
    const nodeKey = ('session:' + id) as TreeKey
    const owner = owners.get(id)
    const edge = branch.owner ?? missing.get(id)
    const isPinned = pins.has(id)
    const aggregate = required(totals.get(id))
    const children = !query && branch.children.some((child) => {
      if (child.type === 'session') return !!archive || !sessions.get(child.id)?.archived
      return true
    })
    const unfold = children && expanded.has(id)
    add({
      sessionId: id,
      info: { key: nodeKey, type: 'node', underProject },
      materialize: () => {
        let time = branch.owner ? session.lastActiveAt : session.lastPromptAt
        if (session.detached) time = Math.max(time ?? 0, session.detached.at)
        let quick = quickFor(session, isPinned, aggregate.running)
        if (archive) {
          time = session.archivedAt
          quick = !owner && session.archived && session.can.includes('restore') ? ['restore', 'more'] : ['more']
        }
        return {
          ...base(nodeKey, key), type: 'node', node: { session, ...(edge ? { edge } : {}) },
          ...(missing.has(id) ? { missingParent: true } : {}),
          ...(owner ? { restoreOwner: { id: owner.id, title: owner.title } } : {}),
          title: session.title, path: pathOf(id), depth, checked: false, hits: titleHits.get(id) ?? [],
          opened: opened.has(id), pinned: isPinned, aggregate, quick,
          priority: unfold ? activityOf(session.status).priority : aggregate.priority,
          ...(children ? { expanded: unfold } : {}),
          ...(time === undefined || (!archive && !preferences.showTime) ? {} : { time }),
        }
      },
    })
    if (!unfold) return
    let index = 0
    let more = 0
    for (const child of branch.children) {
      if (child.type === 'session') {
        const item = required(sessions.get(child.id))
        if (!archive && item.archived) continue
        if (index++ >= INITIAL_COUNT && !opened.has(child.id) && totals.get(child.id)?.priority === 'done') {
          more++
          if (!shown.has(nodeKey)) continue
        }
        node(item, nodeKey, underProject, depth + 1)
      } else if (child.type === 'limit') {
        append({ ...base(('limit:' + id) as TreeKey, nodeKey), type: 'limit', depth: depth + 1 }, underProject)
      } else if (child.type === 'reference') {
        const target = required(sessions.get(child.target))
        if (!!archive !== (target.archived || owners.has(target.id))) continue
        const parent = forest.nodes.get(child.target)?.owner?.parent
        append({
          ...base(('ref:' + id + ':' + child.target) as TreeKey, nodeKey), type: 'reference', depth: depth + 1,
          target: ('session:' + child.target) as TreeKey, title: target.title ?? '',
          owner: (parent && sessions.get(parent)?.title) ?? '',
        }, underProject)
      }
    }
    if (more) append({
      ...base(('page:' + nodeKey) as TreeKey, nodeKey), type: shown.has(nodeKey) ? 'less' : 'more',
      count: more, depth: depth + 1,
    }, underProject)
  }

  function list(key: TreeKey, members: TreeSession[], underProject = false): void {
    if (members !== pinRows) {
      if (preferences.sort === 'created' && preferences.group === 'location') {
        members.sort((left, right) => (right.createdAt ?? -1) - (left.createdAt ?? -1)
          || required(sourceOrder.get(left.id)) - required(sourceOrder.get(right.id)))
      } else members.sort(byPrompt)
      if (preferences.sort === 'manual' && preferences.group === 'location') {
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
      if (!query && index >= INITIAL_COUNT && !isOpen && aggregate.priority === 'done') {
        extra++
        if (!showAll) continue
      }
      node(session, key, underProject)
    }
    if (extra) append({ ...base(('page:' + key) as TreeKey, key), type: showAll ? 'less' : 'more', count: extra }, underProject)
  }

  const archiveCount = archive?.project === undefined ? archivedCount : archived.get(archive.project) ?? 0
  const result = {
    entries, positions, projects, projectsById, sessions, forest, archivedCount, byProject, pinRows, archived, totals, order,
    matches: Math.min(matches, catalog.searchLimit), overflow: matches > catalog.searchLimit, preferences,
    missing, branchKeys, searching: mode.query !== null, owners, archiveCount,
  }
  if (catalog.connection.phase === 'loading') return result
  if (archive) {
    const rank = new Map(catalog.archiveOrder.map((id, index) => [id, index]))
    let remaining = archive.limit
    for (const project of [...projects.map(item => item.id), null]) {
      const roots = archiveRoots.get(project)
      if (!roots?.length) continue
      roots.sort((a, b) => (b.archivedAt ?? -1) - (a.archivedAt ?? -1)
        || (rank.get(b.id) ?? -1) - (rank.get(a.id) ?? -1))
      const key = ('archive:' + (project ?? '')) as TreeKey
      if (remaining > 0) {
        append({ ...base(key), type: 'section', section: 'archive', project, count: roots.length })
        for (const item of roots.slice(0, remaining)) node(item, key, true)
      }
      remaining -= roots.length
    }
    if (remaining < 0) append({ ...base('archive-more' as TreeKey), type: 'loadArchive', count: -remaining })
    if (!entries.length) append({ ...base('archive-empty' as TreeKey), type: 'emptyArchive' })
    return result
  }
  if (pinRows.length) {
    const pinsHeader = header('pins' as TreeKey, pinRows)
    append({ ...pinsHeader, type: 'section', section: 'pins', count: pinRows.length, quick: ['more'] })
    if (pinsHeader.expanded) list(pinsHeader.key, pinRows)
  }
  if (preferences.group === 'status') {
    const members = [...groups.values()].flat()
    const priorities: Priority[] = ['attention', 'failed', 'unread', 'running', 'done']
    for (const section of priorities) {
      const items = members.filter(item => totals.get(item.id)?.priority === section)
      if (!items.length) continue
      const part = header(('status:' + section) as TreeKey, items)
      append({ ...part, type: 'section', section, count: items.length })
      if (part.expanded) list(part.key, items)
    }
    return result
  }
  const locations = projects.filter(project => visible(project.id) && (!query || groups.get(project.id)?.length))
  const projectMembers = locations.flatMap(project => required(groups.get(project.id)))
  const projectHeader = header('projects' as TreeKey, projectMembers)
  if (locations.length || (!query && !filter.size)) append({
    ...projectHeader, type: 'section', section: 'projects', count: locations.length,
    quick: catalog.canPick ? ['addProject', 'more'] : ['more'],
  })
  if (projectHeader.expanded) {
    if (!projects.length && !query) append({ ...base('no-projects' as TreeKey, projectHeader.key), type: 'emptyProjects' })
    for (const project of locations) {
      const members = required(groups.get(project.id))
      const allMembers = byProject.get(project.id) ?? []
      const item = header(projectKey(project.id), allMembers, projectHeader.key)
      append({
        ...item, type: 'project', project, hits: projectHits.get(project.id) ?? [], archived: archived.get(project.id) ?? 0,
        unread: allMembers.filter(member => member.status.unread && member.can.includes('read')).length,
        archivable: allMembers.filter(member => member.can.includes('archive')).length,
        quick: project.availability === 'missing' || !project.can.includes('new') ? ['more'] : ['more', 'new'],
      })
      if (item.expanded) list(item.key, members, true)
    }
  }
  const unassigned = required(groups.get(null))
  if (!visible(null) || (query && !unassigned.length)) return result
  const last = header('unassigned' as TreeKey, unassigned)
  append({ ...last, type: 'section', section: 'unassigned', count: unassigned.length, quick: ['new', 'more'] })
  if (last.expanded) list(last.key, unassigned)
  return result
}
