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

function tree(catalog: ReturnType<typeof source>, projects: ProjectId[] = []) {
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
