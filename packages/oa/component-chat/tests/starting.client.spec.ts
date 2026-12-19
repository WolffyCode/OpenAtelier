import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { expect, it, vi } from 'vitest'
import type { ChatContentProvider } from '../src/client/service.ts'
import { StartingDrafts } from '../src/client/starting.tsx'

const target = { type: 'session' as const, session: brandString<OaSessionId>('made') }

function drafts(provider: Partial<ChatContentProvider>) {
  const adoptDraft = vi.fn<NonNullable<ChatContentProvider['adoptDraft']>>()
  const providers = createSnapshotStore<readonly ChatContentProvider[]>([
    { id: 'local', resolve: async () => 'mine', adoptDraft, ...provider },
  ])
  return { starting: new StartingDrafts(providers), adoptDraft }
}

it('gives what was typed while the Session was made to its draft, then every later change (K12)', async () => {
  const { starting, adoptDraft } = drafts({ claimNow: () => 'mine' })
  const tab = new AbortController()
  // The starting view mounts first and the user types; the init learns the Session afterwards.
  starting.draftOf(tab.signal).write('hel')
  await starting.settle(tab.signal, target, undefined)
  expect(adoptDraft).toHaveBeenLastCalledWith(target, undefined, 'hel')
  starting.draftOf(tab.signal).write('hello')
  expect(adoptDraft).toHaveBeenLastCalledWith(target, undefined, 'hello')
  expect(adoptDraft).toHaveBeenCalledTimes(2)
})

it('asks a provider that cannot answer at once, and empties the draft when nothing was typed (12-19 「ni\'hao」)', async () => {
  // The Session made may be a blank one a closed tab left with its text; the new tab's draft is only what it typed.
  const resolve = vi.fn(async () => 'mine' as const)
  const { starting, adoptDraft } = drafts({ resolve })
  const tab = new AbortController()
  await starting.settle(tab.signal, target, undefined)
  expect(resolve).toHaveBeenCalledOnce()
  expect(adoptDraft).toHaveBeenCalledExactlyOnceWith(target, undefined, '')
  starting.draftOf(tab.signal).write('x')
  expect(adoptDraft).toHaveBeenLastCalledWith(target, undefined, 'x')
})

it('forgets the draft of a tab that went away', () => {
  const { starting } = drafts({})
  const tab = new AbortController()
  const first = starting.draftOf(tab.signal)
  expect(starting.draftOf(tab.signal)).toBe(first)
  tab.abort()
  expect(starting.draftOf(tab.signal)).not.toBe(first)
})
