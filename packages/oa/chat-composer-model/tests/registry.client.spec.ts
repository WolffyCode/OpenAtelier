import { expect, it, vi } from 'vitest'
import { createComposerRegistry } from '../src/index.ts'

function store<T>(initial: T) {
  const listeners = new Set<() => void>()
  let value = initial
  return {
    getSnapshot: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next: T) {
      value = next
      for (const listener of listeners) listener()
    },
    listeners,
  }
}

it('retains a single directory per binding, selects exact routes and ignores obsolete detection replies', async () => {
  const groups = [{ id: 'p', name: 'Primary', models: [{ id: 'm', name: 'Model' }, { id: 'n', name: 'Next' }] }]
  const initial = { groups, failures: [], current: { provider: 'p', model: 'm' }, status: 'ready', error: null }
  const directory = store(initial)
  const select = vi.fn(async (current: typeof initial.current) => {
    directory.set({ ...initial, current })
    return { ok: true }
  })
  const directoryFor = vi.fn(() => ({ store: directory, select }))
  const catalog = Promise.withResolvers<{ ok: true; value: typeof initial }>()
  const submit = vi.fn()
  const on = () => () => {}
  const session = Object.assign(store({ blank: false, running: false }), {
    projections: { faceOf: () => store(undefined) },
  })
  const binding = { sessionId: 's', session, ctx: { effect: vi.fn() } }
  const ctx = {
    modelDirectories: { directoryFor },
    conversation: {
      input: { for: () => ({ state: store({ draft: 'message', phase: 'plain', attachmentIds: [] }), submit }) },
      blocks: { storeFor: () => store(undefined) },
    },
    uiSession: { sessionStatus: store(new Map()) }, workspaces: { list: store({ items: [] }) },
    hosts: { local: 'h', list: store([{ id: 'h', name: 'Test host' }]) },
    hostStatus: { of: () => ({ status: store({ state: 'connected' }) }) },
    remote: {
      $on: on, models: { catalog: () => catalog.promise },
      permissionPresets: { catalog: async () => ({ ok: true, value: { options: [] } }) },
    },
    on,
  }
  const registry = createComposerRegistry(ctx as never)
  const left = registry.open(binding as never, 'left')
  const right = registry.open(binding as never, 'right')
  expect(directoryFor).toHaveBeenCalledTimes(1)
  const refresh = left.refresh()
  left.toggle('model')
  left.pick('model', 'n', false)
  expect(select).toHaveBeenCalledWith({ provider: 'p', model: 'n' })
  catalog.resolve({ ok: true, value: { ...initial, groups: [] } })
  await refresh
  expect(right.getSnapshot().chosen?.model?.label).toBe('Next')
  expect(right.getSnapshot().picker).toBeNull()
  await right.submit('steer', 'enter')
  expect(submit).toHaveBeenCalledWith('steer', 'enter')
  left.dispose()
  expect(directory.listeners.size).toBe(1)
  right.dispose()
  registry.dispose()
  expect(directory.listeners.size).toBe(0)
})
