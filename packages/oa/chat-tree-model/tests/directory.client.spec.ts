import { brandString } from '@deepseek-ai/dsh-brand'
import { describe, expect, it } from 'vitest'
import { createTreeModel, initialTreeState, resolveTreeKey } from '../src/index.ts'
import type { Catalog, Effect, Id, Ports, ProjectId, TreeRow, TreeSession, TreeState } from '../src/types.ts'

function observable<T>(value: T) {
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set(next: T) {
      value = next
      for (const listener of listeners) listener()
    },
    listeners,
  }
}

const repo = brandString<ProjectId>('repo')
const other = brandString<ProjectId>('other')
const loose = brandString<Id>('loose')
const idle = { running: false, failed: false, unread: false }
const session = (id: string, project: ProjectId | null, rank = 1): TreeSession => ({
  id: brandString<Id>(id), kind: 'ordinary', title: id, project, lastPromptAt: rank, archived: false, status: idle, can: ['open', 'archive'],
})

function source(sessions: TreeSession[]) {
  return observable<Catalog>({
    sessions, projects: [repo, other].map(id => ({ id, path: '/' + id, title: id, availability: 'ok', createdAt: 1, can: ['new'] })),
    edges: [], open: [], pinnedSessionIds: [], archiveOrder: [], searchLimit: 100, canPick: true, connection: { phase: 'ready' },
  })
}

function tree(catalog: ReturnType<typeof source>, projects: ProjectId[] = [], run?: Ports['run']) {
  const effects: Effect[] = []
  const saved = observable<TreeState>({ ...initialTreeState(), projects })
  const ports: Ports = {
    catalog, state: saved, pluginActions: () => [], shortcut: () => undefined, onFirstSend: () => () => {},
    save: async (next) => {
      saved.set(next)
      return { ok: true }
    },
    run: async (effect) => {
      effects.push(effect)
      if (run) return run(effect)
      if (effect.type === 'resolveProject') return { ok: true, project: brandString<ProjectId>(effect.path) }
      return { ok: true }
    },
  }
  const model = createTreeModel(ports)
  const rows = () => model.rows(0, model.getSnapshot().rowCount)
  const ids = () => rows().flatMap(row => row.type === 'node' && 'session' in row.node ? [row.node.session.id] : [])
  const first = (type: TreeRow['type']) => {
    const row = rows().find(item => item.type === type)
    if (!row) throw new Error('Missing ' + type)
    return row
  }
  return { model, saved, effects, ids, first, rows }
}

describe('directory tabs', () => {
  it('does not publish empty rows before the first authoritative list', () => {
    const catalog = source([])
    catalog.set({ ...catalog.getSnapshot(), connection: { phase: 'loading' } })
    const { model, rows } = tree(catalog, [repo])
    expect(model.getSnapshot().rowCount).toBe(0)
    expect(rows()).toEqual([])
    catalog.set({ ...catalog.getSnapshot(), connection: { phase: 'ready' } })
    expect(rows().filter(row => row.type === 'emptyConversations')).toHaveLength(2)
  })

  it('shares pin order while keeping missing projects out of unassigned and replacing one local slot', async () => {
    const catalog = source([session('one', repo), session('two', other), session(loose, null)])
    const left = tree(catalog, [repo])
    const node = left.first('node')
    expect(left.model.rowInfo(left.model.indexOf(node.key))).toEqual({ type: 'node', key: node.key, underProject: true })
    const right = tree(catalog)
    expect(left.ids()).toEqual(['one', loose])
    expect(right.ids()).toEqual([loose])
    await right.model.dispatch({ type: 'directory', path: repo })
    catalog.set({ ...catalog.getSnapshot(), pinnedSessionIds: [loose, brandString<Id>('two'), brandString<Id>('one')] })
    expect(left.ids()).toEqual([loose, 'one'])
    expect(left.model.rowInfo(left.model.indexOf(node.key))?.underProject).toBe(false)
    expect(right.ids()).toEqual([loose, 'one'])
    expect(left.saved.getSnapshot()).not.toHaveProperty('pins')
    await right.model.dispatch({ type: 'directory', path: other, replace: repo })
    expect(left.ids()).toEqual([loose, 'one'])
    expect(left.model.rowInfo(left.model.indexOf(node.key))?.underProject).toBe(false)
    expect(right.ids()).toEqual([loose, 'two'])
    expect(right.saved.getSnapshot().projects).toEqual([other])
  })

  it('includes every attention item and open conversation beyond five, expanding and collapsing in one action', async () => {
    const sessions = Array.from({ length: 100 }, (_, index) => session(String(index), repo, 100 - index))
    sessions.push({ ...session('busy', repo), status: { ...idle, running: true } })
    const catalog = source(sessions)
    catalog.set({ ...catalog.getSnapshot(), open: [brandString<Id>('80')] })
    const { first, model, ids } = tree(catalog, [repo])
    expect(ids()).toEqual(['0', '1', '2', '3', '4', '80', 'busy'])
    const unchanged = first('node')
    await model.dispatch({ type: 'showAll', key: first('more').key, value: true })
    expect(ids()).toHaveLength(101)
    expect(first('node')).toBe(unchanged)
    await model.dispatch({ type: 'expand', key: first('project').key, value: false })
    expect(ids()).toEqual([])
    expect(first('project').aggregate.priority).toBe('running')
    await model.dispatch({ type: 'expand', key: first('project').key, value: true })
    expect(ids()).toHaveLength(7)
  })

  it('replaces the previous directory failure and dismisses it once', async () => {
    const { model } = tree(source([]))
    await model.dispatch({ type: 'directoryError', reason: 'first' })
    await model.dispatch({ type: 'directoryError', reason: 'second' })
    expect(model.getSnapshot().issue).toMatchObject({ action: 'addProject', reason: 'second' })
    await model.dispatch({ type: 'dismiss' })
    expect(model.getSnapshot().issue).toBeNull()
  })

  it('routes Enter, modifier clicks and drafts and retains the last list while offline', async () => {
    const catalog = source([session(loose, null)])
    const { model, effects, first, ids } = tree(catalog)
    const key = first('node').key
    await model.dispatch({ type: 'focus', key })
    expect(resolveTreeKey({
      key: 'Enter', shift: true, alt: false, primary: false, composing: false, scope: 'row',
    }, model.getSnapshot())).toEqual({ type: 'invoke', key, action: 'openNew' })
    await model.dispatch({ type: 'activate', key, shift: false, middle: true, at: { x: 20, y: 21 } })
    await model.dispatch({ type: 'invoke', key: 'tab', action: 'new' })
    expect(effects).toEqual([
      { type: 'open', id: loose, mode: 'new' }, { type: 'draft', project: null },
    ])
    catalog.set({ ...catalog.getSnapshot(), connection: { phase: 'offline' }, sessions: [] })
    expect(ids()).toEqual([loose])
    expect(await model.dispatch({ type: 'invoke', key, action: 'open' })).toMatchObject({ ok: false, code: 'offline' })
    expect(effects).toHaveLength(2)
    model.dispose()
    expect(catalog.listeners.size).toBe(0)
  })
})

describe('drag and selection', () => {
  it('reorders a location only, rejects cross-group drops and transfers only ordinary ids', async () => {
    const catalog = source([session('a', repo, 3), session('b', repo, 2), session('c', repo), session(loose, null)])
    const { model, saved, rows, ids } = tree(catalog, [repo])
    const nodes = rows().filter(row => row.type === 'node')
    const [a, b, c, other] = nodes
    if (!a || !b || !c || !other) throw new Error('missing rows')
    expect(model.drag(a.key)?.transfer).toEqual({ mime: 'application/x-dsh-session', value: 'a' })
    expect(model.reorderAt(a.key, other.key, 'before')).toBeUndefined()
    const command = model.reorderAt(a.key, b.key, 'after')
    if (!command) throw new Error('missing move')
    await model.dispatch(command)
    expect(ids()).toEqual(['b', 'a', 'c', loose])
    expect(saved.getSnapshot().preferences.sort).toBe('manual')
    expect(model.drag(rows()[0]!.key)).toBeUndefined()
    catalog.set({ ...catalog.getSnapshot(), sessions: [{ ...session('other', repo), kind: 'groupChat' }] })
    expect(model.drag(rows().find(row => row.type === 'node')!.key)?.transfer).toBeUndefined()
  })

  it('selects a visible range without opening cards, confirms active work and releases selection', async () => {
    const catalog = source([session('a', repo, 3), { ...session('b', repo, 2), status: { ...idle, running: true } }, session('c', repo)])
    const { model, rows, effects } = tree(catalog, [repo])
    const nodes = rows().filter(row => row.type === 'node')
    const [first, , last] = nodes
    if (!first || !last) throw new Error('missing rows')
    await model.dispatch({ type: 'invoke', key: first.key, action: 'select' })
    await model.dispatch({ type: 'activate', key: last.key, shift: true, middle: false, at: { x: 0, y: 0 } })
    expect(model.getSnapshot().selection?.count).toBe(3)
    expect(model.menu(last.key)).toEqual([])
    expect(model.drag(first.key)).toBeUndefined()
    expect(rows().filter(row => row.type === 'node' && row.checked)).toHaveLength(3)
    const archive = resolveTreeKey({
      key: 'Backspace', code: 'Backspace', shift: false, primary: true, alt: false, composing: false, scope: 'row',
    }, model.getSnapshot())
    expect(archive).toEqual({ type: 'archiveSelection' })
    await model.dispatch({ type: 'archiveSelection' })
    await model.dispatch({ type: 'escape' })
    expect(model.getSnapshot().confirmation).toBeNull()
    expect(model.getSnapshot().selection?.count).toBe(3)
    await model.dispatch({ type: 'escape' })
    expect(model.getSnapshot().selection).toBeNull()
    await model.dispatch({ type: 'invoke', key: first.key, action: 'select' })
    await model.dispatch({ type: 'activate', key: last.key, shift: true, middle: false, at: { x: 0, y: 0 } })
    await model.dispatch({ type: 'archiveSelection' })
    expect(model.getSnapshot().confirmation?.running).toBe(1)
    expect(effects).toEqual([])
    await model.dispatch({ type: 'confirm' })
    expect(effects).toEqual([{ type: 'archive', ids: ['a', 'b', 'c'], stop: true }])
    expect(model.getSnapshot().selection).toBeNull()
  })
})

describe('search, display and archive', () => {
  it('matches only a sufficiently long UUID prefix and never the shared session prefix', async () => {
    const first = { ...session('session-a12b3456-dddd-4123-8123-abcdef123456', null), title: '记录' }
    const second = { ...session('session-ccccaaaa-a12b-4021-b890-0123456789ab', null), title: '摘要' }
    const { model, ids } = tree(source([first, second]))
    for (const value of ['s', 'a', 'a1', 'a12', 'session-', 'session-a12', '3456']) {
      await model.dispatch({ type: 'query', value })
      expect(ids()).toEqual([])
    }
    for (const value of ['A12B', 'a12b34', first.id]) {
      await model.dispatch({ type: 'query', value })
      expect(ids()).toEqual([first.id])
    }
  })

  it('matches consecutive characters only, ignoring case in titles and project names', async () => {
    const item = { ...session('example', repo), title: '测量的试验 DOC' }
    const { model, ids } = tree(source([item]), [repo])
    for (const value of ['测试', 'rpo']) {
      await model.dispatch({ type: 'query', value })
      expect(ids()).toEqual([])
    }
    for (const value of ['试验', 'doc', 'REPO']) {
      await model.dispatch({ type: 'query', value })
      expect(ids()).toEqual([item.id])
    }
  })

  it('highlights only the first occurrence in each title and project name', async () => {
    const catalog = source([{ ...session('example', repo), title: '🐱Cat cat' }])
    catalog.set({ ...catalog.getSnapshot(), projects: catalog.getSnapshot().projects.map(item => ({ ...item, title: 'CatCat' })) })
    const { model, first } = tree(catalog, [repo])
    await model.dispatch({ type: 'query', value: 'cat' })
    expect(first('node').hits).toEqual([[2, 5]])
    expect(first('project').hits).toEqual([[0, 3]])
  })

  it('searches collapsed descendants by name, id and project, without persisting a query', async () => {
    const root = session('root', repo)
    const child = { ...session('child-id', null), title: '🐱开始' }
    const catalog = source([root, child, { ...session('hidden', repo), archived: true }])
    catalog.set({ ...catalog.getSnapshot(), edges: [{ role: 'agent', order: 1, parent: root.id, child: child.id }] })
    const { model, first, saved, ids } = tree(catalog, [repo])
    await model.dispatch({ type: 'expand', key: first('project').key, value: false })
    const before = saved.getSnapshot()
    await model.dispatch({ type: 'invoke', action: 'search', key: 'tab' })
    await model.dispatch({ type: 'query', value: '开始' })
    expect(first('node')).toMatchObject({ hits: [[2, 4]], path: ['root'] })
    await model.dispatch({ type: 'blurSearch' })
    expect(model.getSnapshot().search?.query).toBe('开始')
    await model.dispatch({ type: 'query', value: 'CHIL' })
    expect(first('node').hits).toEqual([])
    await model.dispatch({ type: 'query', value: 'repo' })
    expect(first('project').hits).toEqual([[0, 4]])
    expect(ids()).toEqual(['child-id', 'root'])
    await model.dispatch({ type: 'escape' })
    expect(model.getSnapshot().search?.query).toBe('')
    await model.dispatch({ type: 'escape' })
    expect(model.getSnapshot().search).toBeNull()
    expect(saved.getSnapshot()).toBe(before)
    expect(ids()).toEqual([])
  })

  it('opens a search hit by its direct parent and reveals it through a folded project', async () => {
    const parent = session('owner', repo)
    const child = session('needle', repo)
    const catalog = source([parent, child])
    catalog.set({ ...catalog.getSnapshot(), edges: [{ role: 'agent', order: 1, parent: parent.id, child: child.id }] })
    const { model, first, effects, ids } = tree(catalog, [repo])
    await model.dispatch({ type: 'expand', key: first('project').key, value: false })
    await model.dispatch({ type: 'query', value: 'needle' })
    const key = first('node').key
    await model.dispatch({ type: 'invoke', action: 'open', key })
    expect(effects).toEqual([{ type: 'open', mode: 'reuse', parent: parent.id, id: child.id }])
    expect(model.getSnapshot()).toMatchObject({ search: null, focus: key })
    expect(ids()).toEqual([parent.id, child.id])
  })

  it('waits for the catalog, keeps a deleted parent’s branch together and permits restoring its root', async () => {
    const parent = brandString<Id>('deleted')
    const orphan: TreeSession = { ...session('child', repo), can: ['open', 'restore'] }
    const leaf = session('leaf', null)
    const catalog = source([orphan, leaf])
    catalog.set({ ...catalog.getSnapshot(), connection: { phase: 'loading' }, edges: [
      { role: 'agent', order: 1, parent, child: orphan.id },
      { role: 'agent', order: 1, parent: orphan.id, child: leaf.id },
    ] })
    const { model, ids, first, effects } = tree(catalog, [repo])
    expect(ids()).toEqual([])
    catalog.set({ ...catalog.getSnapshot(), connection: { phase: 'ready' } })
    const key = first('node').key
    expect(first('node')).toMatchObject({ depth: 1, missingParent: true })
    expect(model.detail(key)?.missingParent).toBe(true)
    await model.dispatch({ type: 'expand', key, value: true })
    expect(ids()).toEqual(['child', 'leaf'])
    catalog.set({ ...catalog.getSnapshot(), sessions: [{ ...orphan, archived: true }, leaf] })
    expect(ids()).toEqual([])
    await model.dispatch({ type: 'invoke', action: 'showArchive', key: 'tab' })
    expect(first('node')).toMatchObject({ depth: 1, missingParent: true, quick: ['restore', 'more'] })
    expect(ids()).toEqual(['child', 'leaf'])
    await model.dispatch({ type: 'invoke', action: 'restore', key })
    expect(effects).toEqual([{ type: 'restore', ids: [orphan.id] }])
  })

  it('waits for a ready list before promoting a missing branch after offline startup', () => {
    const child = session('child', repo)
    const catalog = source([child, session('local', repo)])
    catalog.set({ ...catalog.getSnapshot(), connection: { phase: 'offline' }, edges: [
      { role: 'agent', parent: brandString<Id>('gone'), child: child.id, order: 1 },
    ] })
    const { ids, rows } = tree(catalog, [repo])
    expect(ids()).toEqual(['local'])
    expect(rows().some(row => row.missingParent)).toBe(false)
    catalog.set({ ...catalog.getSnapshot(), connection: { phase: 'ready' } })
    expect(ids()).toEqual(['child', 'local'])
    expect(rows().filter(row => row.missingParent)).toHaveLength(1)
  })

  it('orders by known creation dates and preserves the order of unknown dates, filters locally and groups by state', async () => {
    const catalog = source([session('z', repo), session('a', repo, 2), { ...session('b', repo), createdAt: 3 }, session('c', null)])
    const { model, ids, rows } = tree(catalog, [repo])
    await model.dispatch({ type: 'preferences', value: { sort: 'created', filter: [repo] } })
    expect(ids()).toEqual(['b', 'z', 'a'])
    expect(model.getSnapshot().filtered).toBe(true)
    await model.dispatch({ type: 'preferences', value: { group: 'status', showTime: false } })
    expect(rows()[0]).toMatchObject({ section: 'done' })
    expect(rows()[1]).not.toHaveProperty('time')
    expect(model.menu('display').flatMap(group => group.type === 'actions' ? group.items.map(i => i.option) : []))
      .toEqual(['group', 'show', 'filter'])
  })

  it('blocks restoration at the nearest marked ancestor, retaining independent child markers', async () => {
    const root = { ...session('root', repo), archived: true, can: ['open', 'restore'] as const }
    const child = { ...root, id: brandString<Id>('child'), title: 'child' }
    const leaf = session('leaf', repo)
    const catalog = source([leaf, child, root])
    catalog.set({ ...catalog.getSnapshot(), edges: [
      { role: 'agent', order: 1, parent: root.id, child: child.id },
      { role: 'agent', order: 1, parent: child.id, child: leaf.id },
    ] })
    const { model, ids, first, rows, effects } = tree(catalog, [repo])
    await model.dispatch({ type: 'invoke', key: 'tab', action: 'showArchive' })
    expect(model.getSnapshot().archive?.count).toBe(2)
    const parent = first('node')
    await model.dispatch({ type: 'expand', key: parent.key, value: true })
    const second = rows().find(row => row.depth === 2)!
    expect(second.restoreOwner?.id).toBe(root.id)
    expect(second.quick).not.toContain('restore')
    expect(await model.dispatch({ type: 'invoke', key: second.key, action: 'restore' })).toMatchObject({ ok: false })
    await model.dispatch({ type: 'expand', key: second.key, value: true })
    const third = rows().find(row => row.depth === 3)!
    expect(model.detail(third.key)?.restoreOwner?.id).toBe(child.id)
    expect(model.drag(third.key)).toBeUndefined()
    await model.dispatch({ type: 'invoke', key: parent.key, action: 'restore' })
    expect(effects).toEqual([{ type: 'restore', ids: [root.id] }])
    catalog.set({ ...catalog.getSnapshot(), sessions: [{ ...root, archived: false }, child, leaf] })
    expect(ids()).toEqual(['child', 'leaf'])
    expect(first('node').quick).toContain('restore')
    await model.dispatch({ type: 'escape' })
    expect(ids()).toEqual(['root'])
  })

  it('paginates twelve marked roots and falls back to archive order for undated rows', async () => {
    const items = Array.from({ length: 14 }, (_, i) => ({ ...session(String(i), null), archived: true }))
    const catalog = source(items)
    catalog.set({ ...catalog.getSnapshot(), archiveOrder: items.map(item => item.id) })
    const { model, ids, first } = tree(catalog)
    await model.dispatch({ type: 'invoke', action: 'showArchive', key: 'tab' })
    expect(ids()).toHaveLength(12)
    expect(ids()[0]).toBe('13')
    expect(model.detail(first('node').key)?.unknown).toContain('archivedAt')
    expect(first('loadArchive')).toMatchObject({ count: 2 })
    await model.dispatch({ type: 'moreArchive' })
    expect(ids()).toHaveLength(14)
  })
})

describe('child conversations', () => {
  it('retains the address when the parent is gone and archives only the child', async () => {
    const catalog = source([session(loose, null)])
    const parent = brandString<Id>('deleted')
    catalog.set({ ...catalog.getSnapshot(), edges: [{ role: 'agent', order: 1, parent, child: loose }] })
    const { model, first, effects } = tree(catalog)
    const row = first('node')
    expect(row).toMatchObject({ missingParent: true, depth: 1 })
    await model.dispatch({ type: 'invoke', key: row.key, action: 'open' })
    await model.dispatch({ type: 'invoke', key: row.key, action: 'archive' })
    expect(effects).toEqual([
      { type: 'open', id: loose, parent, mode: 'reuse' }, { type: 'archive', ids: [loose], stop: false },
    ])
  })

  it('retries a failed detach, keeps the same child id and preserves descendants after release', async () => {
    const parent = session('parent', repo)
    const child: TreeSession = {
      ...session('child', repo), status: { ...idle, running: true }, can: ['open', 'archive', 'detach'],
    }
    const leaf = session('leaf', repo)
    const catalog = source([parent, child, leaf])
    catalog.set({ ...catalog.getSnapshot(), edges: [
      { role: 'logical', order: 1, parent: parent.id, child: child.id },
      { role: 'agent', order: 1, parent: child.id, child: leaf.id },
    ] })
    let attempts = 0
    const { model, first, rows, ids } = tree(catalog, [repo], async (effect) => {
      expect(effect).toEqual({ type: 'detach', id: child.id, parent: parent.id, stop: true })
      if (!attempts++) return { ok: false, code: 'writeFailed' }
      catalog.set({ ...catalog.getSnapshot(), sessions: [parent, { ...child, detached: { parent: parent.id, at: 10 } }, leaf] })
      return { ok: true, changed: [child.id] }
    })
    await model.dispatch({ type: 'expand', key: first('node').key, value: true })
    const key = rows().find(row => row.depth === 2)!.key
    const events: unknown[] = []
    model.onEvent(event => events.push(event))
    await model.dispatch({ type: 'invoke', key, action: 'detach' })
    expect(model.getSnapshot().confirmation?.detach).toMatchObject({
      parentTitle: 'parent', project: repo, projectTitle: 'repo', descendants: 1,
    })
    expect(model.getSnapshot().confirmation).toMatchObject({ running: 1, detach: { failed: false } })
    expect(attempts).toBe(0)
    await model.dispatch({ type: 'confirm' })
    expect(model.getSnapshot().confirmation?.detach?.failed).toBe(true)
    expect(ids()).toEqual(['parent', 'child'])
    await model.dispatch({ type: 'confirm' })
    expect(ids()).toEqual(['child', 'parent'])
    expect(events).toContainEqual({ type: 'detached', id: child.id, title: 'child', project: repo, descendants: 1 })
    expect(model.detail(key)?.detachedFrom).toEqual({ id: parent.id, title: 'parent', at: 10 })
    expect(model.getSnapshot().undo).toBeNull()
    await model.dispatch({ type: 'expand', key, value: true })
    expect(ids()).toEqual(['child', 'leaf', 'parent'])
  })
})
