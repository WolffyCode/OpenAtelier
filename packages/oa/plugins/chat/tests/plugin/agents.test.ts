import assert from 'node:assert/strict'
import { test } from 'node:test'
import { methods, PluginFeed, type AgentsItem } from '@openatelier/contracts-backend'
import type { Business } from '@openatelier/frontend-plugin-kernel'
import { Sessions } from '../../src/client/plugin/sessions.ts'
import { agent, fixture, flush, target } from '../model/fixtures.ts'

test('每窗口只订一份清单，给已打开的目标分发原快照，关闭最后一张才释放', async (t) => {
  const f = fixture({ [methods.get]: async input => ({
    agent: { ...agent, id: typeof input === 'string' ? input : input.agentId }, project: null,
  }) })
  const opened: unknown[] = []
  let stopped = 0
  const stream = new PluginFeed<AgentsItem>(() => { stopped++ })
  const api: Business = {
    ...f.api,
    subscribe(method, args) {
      if (method !== methods.watchAgents) return f.api.subscribe(method, args)
      opened.push(args)
      return stream as ReturnType<Business['subscribe']>
    },
  }
  const pool = new Sessions({
    api, connection: { online: true, subscribe(fn) { void fn(true); return () => {} }, reconnect: assert.fail },
    events: { async saved() {}, status() {}, patch() {}, close() {} },
  })
  t.after(() => pool.dispose())
  const a = { kind: 'oa:chat', hostId: 'local', id: 'one', target } as const
  const copy = { ...a, id: 'copy' }
  const b = { ...a, id: 'two', target: { agentId: 'another' } }
  pool.reconcile([a, copy, b])
  await flush()
  assert.deepEqual(opened, [[]])
  assert.equal(f.feeds.length, 2)
  const changed = { ...agent, currentModeId: 'plan', updatedAt: '2026-01-05T00:00:00Z' }
  stream.push({ kind: 'snapshot', value: { requestId: 's', entries: [{ agent: changed, project: null }] } } as AgentsItem)
  await flush()
  assert.equal(pool.model(copy)!.getSnapshot().session.agent, changed)
  const other = { ...agent, id: 'another', title: 'changed' }
  const push = (value: typeof agent) => stream.push({ kind: 'update', value: {
    type: 'agent_update', payload: { kind: 'upsert', agent: value, project: null },
  } } as AgentsItem)
  push(other)
  push(agent)
  await flush()
  assert.equal(pool.model(b)!.getSnapshot().session.agent, other)
  assert.equal(pool.model(a)!.getSnapshot().session.agent, changed)
  pool.reconcile([copy])
  assert.equal(stopped, 0)
  pool.reconcile([])
  assert.equal(stopped, 1)
  assert.deepEqual(f.feeds.map(item => item.releases), [1, 1])
  assert.deepEqual(opened, [[]])
})

test('清单里没了就重新查这段对话：归档的转为归档，删掉的打不开，还在的照旧', async (t) => {
  const found: Record<string, typeof agent | null> = {}
  const reads: string[] = []
  const f = fixture({ [methods.get]: async (input) => {
    const id = typeof input === 'string' ? input : input.agentId
    reads.push(id)
    const latest = found[id] === undefined ? { ...agent, id } : found[id]
    return latest && { agent: latest, project: null }
  } })
  const stream = new PluginFeed<AgentsItem>(() => {})
  const pool = new Sessions({
    api: { ...f.api, subscribe: (method, args) => method === methods.watchAgents
      ? stream as ReturnType<Business['subscribe']> : f.api.subscribe(method, args) },
    connection: { online: true, subscribe(fn) { void fn(true); return () => {} }, reconnect: assert.fail },
    events: { async saved() {}, status() {}, patch() {}, close() {} },
  })
  t.after(() => pool.dispose())
  const tabs = ['archived', 'deleted', 'hidden', 'missed'].map(id =>
    ({ kind: 'oa:chat', hostId: 'local', id, target: { agentId: id } }) as const)
  const session = (index: number) => pool.model(tabs[index]!)!.getSnapshot().session
  pool.reconcile([...tabs])
  await flush()
  const list = (...ids: string[]) => stream.push({ kind: 'snapshot', value: {
    requestId: 's', entries: ids.map(id => ({ agent: { ...agent, id }, project: null })),
  } } as AgentsItem)
  const remove = (agentId: string) => stream.push({ kind: 'update', value: {
    type: 'agent_update', payload: { kind: 'remove', agentId },
  } } as AgentsItem)
  list('archived', 'deleted', 'hidden', 'missed')
  await flush()
  reads.length = 0

  const later = '2026-02-01T00:00:00Z'
  const archive = (id: string) => ({ ...agent, id, archivedAt: later, updatedAt: later })
  Object.assign(found, { archived: archive('archived'), deleted: null })
  for (const id of ['archived', 'deleted', 'hidden', 'unopened']) remove(id)
  await flush()
  assert.deepEqual(reads, ['archived', 'deleted', 'hidden'])
  assert.equal(session(0).agent?.archivedAt, later)
  assert.equal(session(1).error?.code, 'oa:error.not-found')
  assert.deepEqual([session(2).connection, session(2).agent?.archivedAt], ['oa:ready', undefined])

  reads.length = 0
  found.missed = archive('missed')
  list('hidden')
  await flush()
  assert.deepEqual(reads, ['missed'])
  assert.equal(session(3).agent?.archivedAt, later)

  const restored = { ...agent, id: 'archived', updatedAt: '2026-02-02T00:00:00Z' }
  stream.push({ kind: 'update', value: { type: 'agent_update', payload: { kind: 'upsert', agent: restored, project: null } } } as AgentsItem)
  await flush()
  assert.equal(session(0).agent, restored)
})
