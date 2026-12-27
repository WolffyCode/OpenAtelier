// @vitest-environment jsdom
/** The local Sessions' content provider puts references into a held Session's draft (「添加到对话…」, S9 七). */
import { expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ChatContentProvider } from '@openatelier/component-chat/client/service'
import { formatSessionReferenceMention } from '@deepseek-ai/dsh-session-reference/grammar'
import { referencedSessionId } from '../src/client/session-reference.ts'
import { toOaSessionId } from '../src/session-ids.ts'
import { apply, inject } from '../src/client/index.ts'

function provideComposerServices(runtime: SlotTestRuntime) {
  runtime.ctx.provide('locale', new LocaleRuntime(runtime.ctx))
  runtime.ctx.provide('permissionOptions', { read: () => [], subscribe: () => () => {} })
  runtime.ctx.provide('canvas', { open: vi.fn() } as never)
  runtime.ctx.provide('hostStatus', {} as never)
  runtime.ctx.provide('sessionSources', {} as never)
  runtime.ctx.provide('modelDirectories', {} as never)
  runtime.ctx.provide('agentSessions', { onCommand: () => () => {} } as never)
  runtime.ctx.provide('remote.models', {} as never)
  runtime.ctx.provide('remote.permissionPresets', {} as never)
}

const target = (id: string) => ({ type: 'session' as const, session: toOaSessionId(brandString<SessionId>(id)) })
const file = { source: 'reference', ref: '@"/w/a.ts"', label: 'a.ts', appearance: 'file', clipboardText: '@"/w/a.ts"' } as const

it('takes references into the draft of a Session this window holds, and says when the draft cannot', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  await runtime.sessions.add({ id: 'held' })
  const owner = runtime.sessions.retain(brandString<SessionId>('held'))
  onTestFinished(() => { owner.release() })
  const draft = { phase: 'plain', draft: '', attachmentIds: [] as string[] }
  const input = {
    canInsertReferences: vi.fn(() => true), addReferences: vi.fn(() => true), state: { getSnapshot: () => draft },
  }
  runtime.ctx.provide('conversation', { input: { for: () => input } } as never)
  runtime.ctx.provide('hosts', { local: undefined } as never)
  runtime.ctx.provide('shortcuts', { platform: 'macos' } as never)
  let provider: ChatContentProvider | undefined
  runtime.ctx.provide('chatComponent', {
    registerContentProvider: (registered: ChatContentProvider) => {
      provider = registered
      return () => {}
    },
  } as never)
  provideComposerServices(runtime)
  await runtime.mount({ apply, inject })
  expect(provider?.canAttach?.(target('held'), undefined)).toBe(true)
  expect(provider?.attach?.(target('held'), undefined, [file])).toBe(true)
  expect(input.addReferences).toHaveBeenCalledWith([file])
  // A Session this window does not hold has no draft here.
  expect(provider?.canAttach?.(target('elsewhere'), undefined)).toBe(false)
  expect(provider?.attach?.(target('elsewhere'), undefined, [file])).toBe(false)
  input.canInsertReferences.mockReturnValueOnce(false)
  expect(provider?.canAttach?.(target('held'), undefined)).toBe(false)
  expect(provider?.isUnwritten?.(target('held'), undefined)).toBe(true)
  expect(provider?.isUnwritten?.(target('elsewhere'), undefined)).toBe(false)
  draft.attachmentIds.push('image')
  expect(provider?.isUnwritten?.(target('held'), undefined)).toBe(false)
  Object.assign(draft, { draft: 'half a sentence', attachmentIds: [] })
  expect(provider?.isUnwritten?.(target('held'), undefined)).toBe(false)
})

it('makes what was typed into a card being made the whole draft of its Session, the attachments a reused one held let go', async () => {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  await runtime.sessions.add({ id: 'reused' })
  const owner = runtime.sessions.retain(brandString<SessionId>('reused'))
  onTestFinished(() => { owner.release() })
  const requestDraftInitialization = vi.fn(() => 'applied' as const)
  runtime.ctx.provide('conversation', { input: { requestDraftInitialization } } as never)
  runtime.ctx.provide('hosts', { local: undefined } as never)
  runtime.ctx.provide('shortcuts', { platform: 'macos' } as never)
  let provider: ChatContentProvider | undefined
  runtime.ctx.provide('chatComponent', {
    registerContentProvider: (registered: ChatContentProvider) => {
      provider = registered
      return () => {}
    },
  } as never)
  provideComposerServices(runtime)
  await runtime.mount({ apply, inject })
  provider?.adoptDraft?.(target('reused'), undefined, '')
  expect(requestDraftInitialization).toHaveBeenCalledExactlyOnceWith(
    runtime.sessions.binding(brandString<SessionId>('reused')),
    { prompt: '', whenDraftExists: 'replace', releaseAttachments: true },
  )
})

it('reads the opaque ID despite an old, escaped title and refuses malformed references', () => {
  const sessionId = brandString<SessionId>('目标/é🌲')
  const mention = formatSessionReferenceMention({ sessionId, label: 'old ](dsh-session:ImEi) title' })
  expect(referencedSessionId(mention)).toBe(sessionId)
  expect(referencedSessionId('@[old](dsh-session:%%%)')).toBeUndefined()
  expect(referencedSessionId('dsh-session:MQ')).toBeUndefined()
  expect(referencedSessionId('@[file](file:///x)')).toBeUndefined()
})
