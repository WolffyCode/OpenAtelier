/** K9: a conversation's activity comes from DSH's Session status table once, by S7's order, with its running time. */
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionStatus, SessionStatusSnapshot } from '@deepseek-ai/dsh-client-ui-session-status/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { toOaSessionId } from '@openatelier/chat-content-embedded/session-ids'
import { activityOf, SessionStatusModel, type SessionActivityFacts } from '../src/client/session-status.ts'

const IDLE: SessionStatus = { running: false, pendingInteraction: undefined, completionUnread: false, completionFailed: false }
/** A request waiting on the user: only that there is one counts. */
const PENDING = { key: 'p', kind: 'approval', sessionId: brandString<SessionId>('s') }

function table(rows: Record<string, Partial<SessionStatus>>): SessionStatusSnapshot {
  return new Map(Object.entries(rows).map(([id, row]) => [brandString<SessionId>(id), { ...IDLE, ...row }]))
}

function oa(id: string): OaSessionId {
  return toOaSessionId(brandString<SessionId>(id))
}

describe('activityOf', () => {
  it('goes error > waiting on the user > replied > running', () => {
    const all: Partial<SessionActivityFacts> = {
      running: true, pendingInteraction: PENDING, completionUnread: true, completionFailed: true,
    }
    expect(activityOf({ ...IDLE, ...all }, 1)).toEqual({ kind: 'error' })
    expect(activityOf({ ...IDLE, ...all, completionFailed: false }, 1)).toEqual({ kind: 'approval' })
    expect(activityOf({ ...IDLE, running: true, completionUnread: true }, 1)).toEqual({ kind: 'replied' })
    expect(activityOf({ ...IDLE, running: true }, 1)).toEqual({ kind: 'running', since: 1 })
    expect(activityOf(IDLE, undefined)).toBeUndefined()
    expect(activityOf(undefined, undefined)).toBeUndefined()
  })
})

describe('SessionStatusModel', () => {
  it('restores a turn that started before the window opened, even if its time arrives later', () => {
    const id = brandString<SessionId>('a')
    const store = createSnapshotStore<SessionStatusSnapshot>(table({ a: { running: true } }))
    const starts = createSnapshotStore<ReadonlyMap<SessionId, number>>(new Map())
    const model = new SessionStatusModel(store, () => 900, starts)
    const release = model.follow()
    const status = model.statusOf(oa('a'))
    starts.set(new Map([[id, 100]]))
    expect(status.getSnapshot()).toEqual({ kind: 'running', since: 100 })
    starts.set(new Map())
    expect(status.getSnapshot()).toEqual({ kind: 'running', since: 100 })
    release()
  })

  it('counts a run from when this window first saw it, and starts again for the next run', () => {
    let now = 100
    const store = createSnapshotStore<SessionStatusSnapshot>(table({}))
    const model = new SessionStatusModel(store, () => now, createSnapshotStore(new Map<SessionId, number>()))
    const release = model.follow()
    const status = model.statusOf(oa('a'))
    expect(status).toBe(model.statusOf(oa('a')))
    let heard = 0
    status.subscribe(() => { heard += 1 })
    store.set(table({ a: { running: true } }))
    expect(status.getSnapshot()).toEqual({ kind: 'running', since: 100 })
    now = 200
    const running = status.getSnapshot()
    store.set(table({ a: { running: true }, b: { running: true } }))
    expect(status.getSnapshot()).toBe(running)
    store.set(table({ a: { running: false, completionUnread: true } }))
    expect(status.getSnapshot()).toEqual({ kind: 'replied' })
    store.set(table({ a: { running: true } }))
    expect(status.getSnapshot()).toEqual({ kind: 'running', since: 200 })
    expect(heard).toBeGreaterThan(0)
    release()
    expect(status.getSnapshot()).toBeUndefined()
  })
})
