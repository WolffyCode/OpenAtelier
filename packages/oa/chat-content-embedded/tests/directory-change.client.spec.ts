/** A message sent while a tab changes its directory: it leaves once, from where the tab ends up, or not at all. */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { WaitingSubmission } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { DirectoryChange } from '../src/client/directory-change.ts'

const sid = (id: string) => brandString<SessionId>(id)
const ENTER: WaitingSubmission = { mode: 'queue', source: 'enter' }
/** Neither is asked for by a change of directory itself. */
const unused = { state: createSnapshotStore({ phase: 'plain' }) as never, notify: vi.fn() }

/** Composers that keep what is sent while held, as DSH's do, and what each of them sent. */
function conversations({ areFilesReady = true } = {}) {
  const sent: string[] = []
  const waiting = new Map<SessionId, WaitingSubmission>()
  const holds = new Map<SessionId, number>()
  const inputOf = (session: SessionId) => ({
    ...unused,
    holdSending: (taken?: WaitingSubmission) => {
      holds.set(session, (holds.get(session) ?? 0) + 1)
      if (taken !== undefined) waiting.set(session, taken)
      return { end: () => {
        holds.set(session, (holds.get(session) ?? 0) - 1)
        const kept = waiting.get(session)
        waiting.delete(session)
        return kept
      } }
    },
    submit: () => {
      if ((holds.get(session) ?? 0) > 0) waiting.set(session, ENTER)
      else sent.push(session)
    },
  })
  const change = new DirectoryChange({ inputOf, filesReady: () => Promise.resolve(areFilesReady) })
  const pick = (shown: string, to: string, isSendable = true) => {
    const written = Promise.withResolvers<boolean>()
    const move = vi.fn()
    const done = change.run(sid(shown), async (moveDraft) => { if (await written.promise) moveDraft(sid(to), move, isSendable) })
    return { written, move, done }
  }
  const isHeld = () => [...holds.values()].some(count => count > 0)
  return { sent, pick, change, isHeld, enter: (session: string) => { inputOf(sid(session)).submit() } }
}

it('sends once from the new conversation what was sent meanwhile, however often', async () => {
  const { sent, pick, isHeld, enter } = conversations()
  const { written, move, done } = pick('old', 'new')
  enter('old')
  enter('old')
  expect(sent).toEqual([])
  written.resolve(true)
  await done
  expect(move).toHaveBeenCalledOnce()
  expect(sent).toEqual(['new'])
  expect(isHeld()).toBe(false)
})

it('sends nothing when nothing was sent meanwhile, and lets messages leave again', async () => {
  const { sent, pick, enter } = conversations()
  const { written, done } = pick('old', 'new')
  written.resolve(true)
  await done
  expect(sent).toEqual([])
  enter('new')
  expect(sent).toEqual(['new'])
})

it('leaves the message in the draft, unsent, when the directory was not changed', async () => {
  const { sent, pick, isHeld, enter } = conversations()
  const { written, done } = pick('old', 'new')
  enter('old')
  written.reject(new Error('the directory is gone'))
  await expect(done).rejects.toThrow('the directory is gone')
  expect(sent).toEqual([])
  expect(isHeld()).toBe(false)
})

it('waits for the last of several picks', async () => {
  const { sent, pick, enter } = conversations()
  const first = pick('old', 'between')
  enter('old')
  const second = pick('old', 'last')
  first.written.resolve(true)
  await first.done
  expect(sent).toEqual([])
  second.written.resolve(true)
  await second.done
  expect(sent).toEqual(['last'])
})

it.each(['the first', 'the last'])('sends nothing when the last pick failed and %s is through first', async (first) => {
  const { sent, pick, isHeld, enter } = conversations()
  const moved = pick('old', 'between')
  enter('old')
  const failed = pick('old', 'last')
  const settle = [
    async () => { moved.written.resolve(true); await moved.done },
    async () => { failed.written.reject(new Error('gone')); await expect(failed.done).rejects.toThrow('gone') },
  ]
  for (const next of first === 'the first' ? settle : settle.toReversed()) await next()
  expect(sent).toEqual([])
  expect(isHeld()).toBe(false)
})

it('keeps the message when the conversation it was moved to is not set as the one before', async () => {
  const { sent, pick, isHeld, enter } = conversations()
  const { written, move, done } = pick('old', 'new', false)
  enter('old')
  written.resolve(true)
  await done
  expect(move).toHaveBeenCalledOnce()
  expect(sent).toEqual([])
  expect(isHeld()).toBe(false)
})

it.each(['made', 'not made'])('begins with the directory given, before its project is %s', async (outcome) => {
  const { sent, pick, change, isHeld, enter } = conversations()
  const registered = Promise.withResolvers<undefined>()
  const registering = change.run(sid('old'), async () => { await registered.promise })
  enter('old')
  expect(sent).toEqual([])
  if (outcome === 'made') {
    const { written, done } = pick('old', 'new')
    registered.resolve(undefined)
    await registering
    expect(sent).toEqual([])
    written.resolve(true)
    await done
    expect(sent).toEqual(['new'])
  } else {
    registered.resolve(undefined)
    await registering
    expect(sent).toEqual([])
  }
  expect(isHeld()).toBe(false)
})

it('keeps the message when its files could not be uploaded for the new conversation', async () => {
  const { sent, pick, isHeld, enter } = conversations({ areFilesReady: false })
  const { written, done } = pick('old', 'new')
  enter('old')
  written.resolve(true)
  await done
  expect(sent).toEqual([])
  expect(isHeld()).toBe(false)
})
