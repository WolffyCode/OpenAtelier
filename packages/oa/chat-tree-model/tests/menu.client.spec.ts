import { brandString } from '@deepseek-ai/dsh-brand'
import { expect, it } from 'vitest'
import { createTreeModel, initialTreeState } from '../src/index.ts'
import type { Catalog, Effect, Id, Ports, ProjectId, Receipt, TreeCardId, TreeSession } from '../src/types.ts'

const project = brandString<ProjectId>('repo')
const id = brandString<Id>('one')
const peer = brandString<Id>('two')
const idle = { unread: false, failed: false, running: false }
const first: TreeSession = {
  id, title: 'first', kind: 'ordinary', status: idle, project, cwd: '/repo', archived: false,
  can: ['open', 'archive', 'pin', 'rename', 'unread', 'stop', 'restore'],
}

function fixture(sessions: TreeSession[]) {
  let catalog: Catalog = {
    sessions, projects: [{ id: project, title: 'repo', path: '/repo', availability: 'ok', createdAt: 0, can: ['archive', 'rename'] }],
    edges: [], open: [], pinnedSessionIds: [], archiveOrder: [], searchLimit: 50, canPick: true, connection: { phase: 'ready' },
  }
  const effects: Effect[] = []
  const observers = new Set<() => void>()
  const replies: Receipt[] = []
  const ports: Ports = {
    catalog: { getSnapshot: () => catalog, subscribe(listener) { observers.add(listener); return () => observers.delete(listener) } },
    state: { getSnapshot: () => ({ ...initialTreeState(), projects: [project] }), subscribe: () => () => {} },
    save: async () => ({ ok: true }), onFirstSend: () => () => {}, pluginActions: () => [],
    run: async (effect) => {
      effects.push(effect)
      return replies.shift() ?? { ok: true }
    },
  }
  const model = createTreeModel(ports)
  const key = (type: 'node' | 'project') => {
    const row = model.rows(0, model.getSnapshot().rowCount).find(item => item.type === type)
    if (!row) throw new Error('Expected a visible ' + type)
    return row.key
  }
  const update = (change: Partial<Catalog>) => {
    catalog = { ...catalog, ...change }
    for (const notify of observers) notify()
  }
  return { model, key, effects, update, replies, ports }
}

it('rechecks menu permission and hides the draft fork until first-send support lands', async () => {
  const { model, key, effects, update } = fixture([{ ...first, can: [...first.can, 'fork'] }])
  const node = key('node')
  const items = model.menu(node).flatMap(group => group.type === 'actions' ? group.items : [])
  expect(items.map(item => item.action)).toEqual(['open', 'pin', 'unread', 'select', 'copy', 'rename', 'archive'])
  expect(items[0]?.items?.map(item => item.action)).toEqual(['open', 'openNew'])
  expect(items.find(item => item.action === 'copy')?.items?.map(item => item.value)).toEqual(['first', 'one', '/repo'])
  update({ sessions: [{ ...first, can: [] }] })
  expect(await model.dispatch({ type: 'invoke', action: 'pin', key: node })).toMatchObject({ ok: false })
  expect(effects).toEqual([])
})

it('offers an archived conversation the same ways to open, and opens one in the card named', async () => {
  const { model, key, effects, update } = fixture([first])
  const card = brandString<TreeCardId>('card')
  await model.dispatch({ type: 'openIn', key: key('node'), card })
  await model.dispatch({ type: 'invoke', key: key('project'), action: 'archiveProject' })
  expect(effects).toEqual([{ type: 'open', id, mode: { card } }])
  update({ sessions: [{ ...first, archived: true }] })
  await model.dispatch({ type: 'invoke', key: 'tab', action: 'showArchive' })
  const [open] = model.menu(key('node'))
  expect(open?.type === 'actions' && open.items[0]?.items?.map(item => item.action)).toEqual(['open', 'openNew'])
})

it('names who under a conversation is not done, the most pressing first', () => {
  const child = (name: string, status: Partial<TreeSession['status']>): TreeSession =>
    ({ ...first, id: brandString<Id>(name), title: name, status: { ...idle, ...status } })
  const { model, key, update } = fixture([first])
  expect(model.detail(key('node'))).not.toHaveProperty('descendants')
  update({
    sessions: [first, child('runs', { running: true }), child('failed', { failed: true }), child('done', {})],
    edges: [
      { parent: id, child: brandString<Id>('runs'), role: 'agent', order: 1 },
      { parent: brandString<Id>('runs'), child: brandString<Id>('failed'), role: 'agent', order: 1 },
      { parent: id, child: brandString<Id>('done'), role: 'agent', order: 2 },
    ],
  })
  expect(model.detail(key('node'))?.descendants).toEqual({
    count: 3, busy: [{ title: 'failed', priority: 'failed' }, { title: 'runs', priority: 'running' }],
  })
})

it('does not unarchive an id that another writer already archived', async () => {
  const { model, key, replies } = fixture([first])
  replies.push({ ok: true, changed: [] })
  await model.dispatch({ type: 'invoke', action: 'archive', key: key('node') })
  expect(model.getSnapshot().undo).toBeNull()
})

it('keeps the undo strip for a partially restored batch and clears it after the last individual restore', async () => {
  const second = { ...first, id: peer, title: 'second' }
  const { model, key, replies, update, effects } = fixture([first, second])
  await model.dispatch({ type: 'invoke', key: key('project'), action: 'archiveProject' })
  replies.push({ ok: true, changed: [id, peer] })
  await model.dispatch({ type: 'confirm' })
  update({ sessions: [{ ...first, archived: true }, { ...second, archived: true }] })
  expect(model.getSnapshot().undo?.ids).toEqual([id, peer])
  await model.dispatch({ type: 'invoke', key: 'tab', action: 'showArchive' })
  await model.dispatch({ type: 'invoke', key: key('node'), action: 'restore' })
  update({ sessions: [first, { ...second, archived: true }] })
  expect(model.getSnapshot().undo).toEqual({ ids: [peer], titles: ['second'] })
  await model.dispatch({ type: 'invoke', key: key('node'), action: 'restore' })
  update({ sessions: [first, second] })
  expect(model.getSnapshot().undo).toBeNull()
  expect(effects.slice(1)).toEqual([
    { type: 'restore', ids: [id] }, { type: 'open', id, mode: 'reuse' },
    { type: 'restore', ids: [peer] }, { type: 'open', id: peer, mode: 'reuse' },
  ])
})

it('leaves the archived row in place without opening a card when restoration fails', async () => {
  const { model, key, replies, effects } = fixture([{ ...first, archived: true }])
  await model.dispatch({ type: 'invoke', key: 'tab', action: 'showArchive' })
  const row = key('node')
  replies.push({ ok: false, code: 'actionFailed' })
  expect(await model.dispatch({ type: 'invoke', key: row, action: 'restore' })).toMatchObject({ ok: false, code: 'actionFailed' })
  expect(key('node')).toBe(row)
  expect(effects).toEqual([{ type: 'restore', ids: [id] }])
})

it('keeps undo scoped to this batch when a restored conversation is archived again elsewhere', async () => {
  const second = { ...first, id: peer }
  const { model, key, replies, update, effects } = fixture([first, second])
  await model.dispatch({ type: 'invoke', key: key('project'), action: 'archiveProject' })
  replies.push({ ok: true, changed: [id, peer] })
  await model.dispatch({ type: 'confirm' })
  const archived = [{ ...first, archived: true }, { ...second, archived: true }]
  update({ sessions: archived })
  update({ sessions: [first, { ...second, archived: true }] })
  update({ sessions: archived })
  await model.dispatch({ type: 'undo' })
  expect(effects.at(-1)).toEqual({ type: 'restore', ids: [peer] })
  expect(model.getSnapshot().undo).toBeNull()
})

it('rejects the complete group on activity or a changed membership, including pinned roots', async () => {
  const second = { ...first, id: peer }
  const { model, key, effects, update } = fixture([first, second])
  const command = { type: 'invoke', action: 'archiveProject', key: key('project') } as const
  update({ pinnedSessionIds: [peer], sessions: [first, { ...second, status: { ...idle, running: true } }] })
  await model.dispatch(command)
  expect(model.getSnapshot().issue).toMatchObject({ code: 'busy', project, failed: [peer] })
  update({ sessions: [first, second] })
  await model.dispatch(command)
  expect(model.getSnapshot().confirmation?.ids).toEqual([id, peer])
  update({ sessions: [first] })
  expect(await model.dispatch({ type: 'confirm' })).toMatchObject({ code: 'stale' })
  expect(effects).toEqual([])
})

it('asks before stopping and restores only the mutation receipt without restarting work', async () => {
  const { model, key, effects, update, replies } = fixture([{ ...first, status: { ...idle, running: true } }])
  const command = { type: 'invoke', action: 'stopArchive', key: key('node') } as const
  await model.dispatch(command)
  expect(model.getSnapshot().confirmation?.titles).toEqual(['first'])
  await model.dispatch({ type: 'cancel' })
  expect(effects).toEqual([])
  await model.dispatch(command)
  replies.push({ ok: true, changed: [id] })
  await model.dispatch({ type: 'confirm' })
  update({ sessions: [{ ...first, archived: true }] })
  await model.dispatch({ type: 'undo' })
  expect(effects).toEqual([{ type: 'archive', ids: [id], stop: true }, { type: 'restore', ids: [id] }])
})

it('fixes an automatic conversation title but skips an unchanged project rename', async () => {
  const { model, key, effects } = fixture([first])
  for (const type of ['project', 'node'] as const) {
    await model.dispatch({ type: 'invoke', action: 'rename', key: key(type) })
    await model.dispatch({ type: 'confirm' })
  }
  expect(effects).toEqual([{ type: 'rename', id, title: 'first' }])
})

it('never gives a conversation a name of nothing but blanks, and drops the blanks around one', async () => {
  const { model, key, effects } = fixture([first])
  await model.dispatch({ type: 'invoke', action: 'rename', key: key('node') })
  for (const value of ['', ' \t ']) {
    await model.dispatch({ type: 'edit', value })
    await model.dispatch({ type: 'confirm' })
  }
  expect(effects).toEqual([])
  await model.dispatch({ type: 'edit', value: ' Harbour ' })
  await model.dispatch({ type: 'confirm' })
  expect(effects).toEqual([{ type: 'rename', id, title: 'Harbour' }])
})

it('uses the actual working directory inside the owning project for reveal', async () => {
  const { model, key, effects } = fixture([{ ...first, cwd: '/repo/nested', can: ['open', 'reveal'] }])
  await model.dispatch({ type: 'invoke', action: 'reveal', key: key('node') })
  expect(effects).toEqual([{ type: 'reveal', project, path: '/repo/nested' }])
})

for (const role of ['agent', 'logical'] as const) {
  it.each([
    { running: false, archived: false }, { running: true, archived: false },
    { running: false, archived: true }, { running: true, archived: true },
  ])(`reveals the ${role} child's own cwd (running=$running, parent archived=$archived)`, async ({ running, archived }) => {
    const parent = { ...first, archived }
    const child: TreeSession = {
      ...first, id: peer, project: null, cwd: '/repo/worktree', status: { ...idle, running },
      can: [...first.can, 'reveal', 'detach'],
    }
    const { model, key, update, effects } = fixture([parent, child])
    update({ edges: [{ role, parent: id, child: peer, order: 1 }] })
    if (archived) await model.dispatch({ type: 'invoke', key: 'tab', action: 'showArchive' })
    await model.dispatch({ type: 'expand', key: key('node'), value: true })
    const row = model.rows(0, model.getSnapshot().rowCount).find(item => item.depth === 2)
    if (!row) throw new Error('Expected the child under its parent')
    const items = model.menu(row.key).flatMap(group => group.type === 'actions' ? group.items : [])
    const actions = items.map(item => item.action)
    const copy = actions.indexOf('copy')
    expect(actions.slice(copy, copy + 3)).toEqual(['copy', 'reveal', 'detach'])
    if (archived) expect(actions).not.toContain('restore')
    const command = items.find(item => item.action === 'reveal')?.command
    if (!command) throw new Error('Missing working directory command')
    expect(await model.dispatch(command)).toEqual({ ok: true })
    expect(effects).toEqual([{ type: 'reveal', project, path: '/repo/worktree' }])
    update({ sessions: [parent, { ...child, can: ['open'] }] })
    expect(await model.dispatch(command)).toMatchObject({ ok: false })
    expect(effects).toHaveLength(1)
  })
}
