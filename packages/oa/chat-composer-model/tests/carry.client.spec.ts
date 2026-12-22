/** A blank conversation set to everything another one is set to, and what is told when the Host does not follow. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { afterEach, expect, it, vi } from 'vitest'
import { carrySettings, resetSettings, settingsKey } from '../src/carry.ts'

const [from, to] = [brandString<SessionId>('from'), brandString<SessionId>('to')]

afterEach(() => { vi.useRealTimers() })

function store<T>(initial: T) {
  const listeners = new Set<() => void>()
  let value = initial
  return {
    getSnapshot: () => value,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (next: T) => {
      value = next
      for (const listener of listeners) listener()
    },
  }
}

const groups = [{ id: 'p', name: 'P', models: [
  { id: 'big', name: 'Big', reasoning: { defaultEffort: 'low', efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } }, { id: 'small', name: 'Small' },
] }]

interface Own { readonly model: string; readonly reasoningEffort?: string; readonly mode: string; readonly isPlanning: boolean }

/** A Session whose Host takes what it is told, unless it only says so. */
function session({ model, reasoningEffort, mode, isPlanning }: Own, deaf: readonly string[] = []) {
  const current = { provider: 'p', model, ...reasoningEffort === undefined ? {} : { reasoningEffort } }
  const directory = store({ status: 'ready', current, groups })
  const faces = { permissions: store({ currentValue: mode }), plan: store({ active: isPlanning, pending: false }) }
  const lines: string[] = []
  const command = vi.fn((line: string) => {
    lines.push(line)
    const [name = '', argument] = line.slice(1).split(' ')
    if (deaf.includes(name)) return Promise.resolve({ ok: true, value: { matched: true } })
    if (name === 'permission') faces.permissions.set({ currentValue: argument ?? '' })
    else faces.plan.set({ active: argument !== 'off', pending: false })
    return Promise.resolve({ ok: true, value: { matched: true } })
  })
  const select = vi.fn((next: typeof current) => {
    lines.push('model')
    if (deaf.includes('model')) return Promise.resolve({ ok: false, error: new Error('no such model') })
    directory.set({ ...directory.getSnapshot(), current: next })
    return Promise.resolve({ ok: true, value: undefined })
  })
  const binding = { session: { command, projections: { faceOf: (key: keyof typeof faces) => faces[key] } } }
  return { binding, directory: { store: directory, select, load: () => Promise.resolve() }, lines }
}

function setup(before: Own, after: Own, deaf?: readonly string[]) {
  const all = { [from]: session(before), [to]: session(after, deaf) }
  const copyDraft = vi.fn(() => Promise.resolve({}))
  const bindingOf = (id: SessionId) => ({ sessionId: id, ...all[id]!.binding })
  const models = vi.fn<() => Promise<unknown>>(() => Promise.resolve({ ok: true, value: { groups, failures: [], default: { provider: 'p', model: 'big' } } }))
  const modes = vi.fn<() => Promise<unknown>>(() => Promise.resolve({ ok: true, value: { options: [], defaultPreset: 'workspace-write' } }))
  const ctx = {
    sessions: {
      binding: bindingOf, list: store({ byId: { [to]: { cwd: '/new' } } }),
      using: (id: SessionId, _options: unknown, use: (reference: unknown) => unknown) => Promise.resolve(use({ binding: bindingOf(id) })),
    },
    modelDirectories: { directoryFor: (id: SessionId) => all[id]!.directory },
    remote: { models: { catalog: models }, permissionPresets: { catalog: modes } },
    agentSessions: {
      copyDraft, draftKey: () => 'none', switchWords: ({ id }: { id: string }) => id === 'tone' ? { label: '语气' } : undefined,
      offers: store(new Map([[from, { options: [{ id: 'tone', name: 'Tone' }] }]])),
    },
  } as never as Context
  return { ctx, copyDraft, models, modes, lines: all[to]!.lines }
}

const usual: Own = { model: 'big', mode: 'workspace-write', isPlanning: false }

it('sets model, strength, planning and mode, the mode last, and leaves alone what is the same', async () => {
  const chosen: Own = { model: 'big', reasoningEffort: 'high', mode: 'read-only', isPlanning: true }
  const { ctx, copyDraft, lines } = setup(chosen, usual)
  expect(settingsKey(ctx, from)).not.toBe(settingsKey(ctx, to))
  expect(await carrySettings(ctx, from, to)).toEqual([])
  expect(copyDraft).toHaveBeenCalledExactlyOnceWith(from, to)
  expect(lines).toEqual(['model', '/plan', '/permission read-only'])
  expect(settingsKey(ctx, from)).toBe(settingsKey(ctx, to))
  // The strength is the model's own there, and named here.
  const same = setup({ ...usual, reasoningEffort: 'low' }, usual)
  expect(await carrySettings(same.ctx, from, to)).toEqual([])
  expect(same.lines).toEqual([])
})

it('takes back what a blank conversation used before was set to', async () => {
  const { ctx, lines } = setup(usual, { model: 'small', mode: 'danger-full-access', isPlanning: true })
  expect(await carrySettings(ctx, from, to)).toEqual([])
  expect(lines).toEqual(['model', '/plan off', '/permission workspace-write'])
})

it('tells of a setting the Host said it took and did not', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
  const { ctx } = setup({ ...usual, mode: 'read-only' }, usual, ['permission'])
  const carried = carrySettings(ctx, from, to)
  await vi.runAllTimersAsync()
  expect(await carried).toEqual([{ kind: 'mode' }])
})

it('leaves the mode alone once another setting was refused', async () => {
  vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
  const { ctx, lines } = setup({ model: 'small', mode: 'danger-full-access', isPlanning: false }, usual, ['model'])
  expect(await carrySettings(ctx, from, to)).toEqual([{ kind: 'model' }])
  expect(lines).toEqual(['model'])
})

it('names what the agent does not offer in the other directory, and sets nothing more there', async () => {
  const { ctx, copyDraft, lines } = setup({ ...usual, mode: 'read-only' }, usual)
  copyDraft.mockResolvedValueOnce({ personaId: 'reviewer', config: [{ configId: 'tone', value: 'warm' }] })
  expect(await carrySettings(ctx, from, to)).toEqual([{ kind: 'switch', name: '语气' }, { kind: 'persona' }])
  expect(lines).toEqual([])
})

const left: Own = { model: 'small', mode: 'danger-full-access', isPlanning: true }

it('sets a blank conversation that was left back to what a new one has', async () => {
  const { ctx, lines } = setup(usual, left)
  expect(await resetSettings(ctx, to)).toBe(true)
  expect(lines).toEqual(['model', '/plan off', '/permission workspace-write'])
  expect(settingsKey(ctx, to)).toBe(settingsKey(ctx, from))
  expect(await resetSettings(ctx, to)).toBe(true)
  expect(lines).toHaveLength(3)
})

it('does not take a blank conversation for a new one when what a new one has is not known or was not set', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(await resetSettings(setup(usual, left, ['model']).ctx, to)).toBe(false)
  const unknown = setup(usual, left)
  unknown.modes.mockResolvedValueOnce({ ok: false, error: new Error('offline') })
  expect(await resetSettings(unknown.ctx, to)).toBe(false)
  unknown.models.mockResolvedValueOnce({ ok: false, error: new Error('offline') })
  expect(await resetSettings(unknown.ctx, to)).toBe(false)
  expect(unknown.lines).toEqual([])
})
