// @vitest-environment jsdom
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { expect, it, vi } from 'vitest'
import { carrySettings } from '../src/carry.ts'

const from = brandString<SessionId>('from')
const to = brandString<SessionId>('to')
const source = <T>(value: T) => ({ getSnapshot: () => value, subscribe: () => () => {} })

function setup() {
  const copyDraft = vi.fn((..._sessions: unknown[]): Promise<object> => Promise.resolve({}))
  const ctx = {
    sessions: { list: source({ byId: { [to]: { cwd: '/new' } } }) },
    agentSessions: {
      copyDraft, switchWords: ({ id }: { id: string }) => id === 'tone' ? { label: '语气' } : undefined,
      offers: source(new Map([[from, { options: [{ id: 'tone', name: 'Tone' }] }]])),
    },
  } as never as Context
  return { ctx, copyDraft }
}

it('has the other conversation start as this one was to', async () => {
  const { ctx, copyDraft } = setup()
  expect(await carrySettings(ctx, from, to)).toEqual([])
  expect(copyDraft).toHaveBeenCalledExactlyOnceWith(from, to)
})

it('names what the agent does not offer in the other directory', async () => {
  const { ctx, copyDraft } = setup()
  copyDraft.mockResolvedValueOnce({ personaId: 'reviewer', config: [{ configId: 'tone', value: 'warm' }, { configId: 'other', value: true }] })
  expect(await carrySettings(ctx, from, to)).toEqual([{ kind: 'switch', name: '语气' }, { kind: 'switch', name: 'other' }, { kind: 'persona' }])
})
