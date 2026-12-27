// @vitest-environment jsdom
/** Draft recovery follows the stored cards on every canvas. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { beforeEach, expect, it } from 'vitest'
import { draftCreationKey } from '../src/client/directory/creation-key.ts'
import { DraftStore, newDraftId, type DraftPlace } from '../src/client/directory/draft-store.ts'

const project: DraftPlace = { kind: 'project', path: '/work' }
const choice = { provider: 'test', model: 'small', modeId: 'plan', thinkingOptionId: 'high', providerOptions: { fast: true } }
const origin = {
  agentId: 'source', title: 'First',
  attachment: { type: 'text', mimeType: 'text/plain', contextKind: 'chat_history', text: 'earlier' },
} as const
beforeEach(() => { localStorage.clear() })

it('matches Paseo v0.22.4 for Unicode and reordered keys, preserving array order', () => {
  const request = { files: ['one', 'two'], options: { a: false, b: 2 }, text: '第一句😀' }
  expect(draftCreationKey('draft-1', request)).toBe('draft-1:gy39vdy8v2')
  expect(draftCreationKey('draft-1', { ...request, options: { b: 2, a: false } })).toBe('draft-1:gy39vdy8v2')
  expect(draftCreationKey('draft-1', { ...request, files: ['two', 'one'] })).not.toBe('draft-1:gy39vdy8v2')
})

it('keeps a pending card through reconciliation, then removes it only after the last card is gone', () => {
  const drafts = new DraftStore()
  const id = newDraftId()
  expect(id).toMatch(/^draft-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u)
  drafts.open(id, project, { choice, origin })
  drafts.keep(new Map())
  expect(drafts.placeOf(id)).toEqual(project)
  expect(drafts.record(id)).toEqual({ choice, origin })
  expect(localStorage).toHaveLength(1)
  const saved = localStorage.getItem('oa.drafts')
  drafts.setPlace(id, { kind: 'none' })
  expect(drafts.placeOf(id)).toEqual({ kind: 'none' })
  expect(localStorage.getItem('oa.drafts')).toBe(saved)
  drafts.keep(new Map([[id, project]]))
  expect(drafts.placeOf(id)).toEqual(project)
  const reopened = new DraftStore()
  expect(reopened.placeOf(id)).toBeUndefined()
  reopened.keep(new Map([[id, project]]))
  expect(reopened.record(id)).toEqual({ choice, origin })
  reopened.keep(new Map())
  expect(reopened.record(id)).toEqual({})
  expect(localStorage).toHaveLength(0)
})

it('discards failed opens and keeps a created receipt until reconciliation sees no remaining reference', () => {
  const drafts = new DraftStore()
  const ids = Array.from({ length: 10 }, newDraftId)
  for (const id of ids) {
    drafts.open(id, project, { choice })
    drafts.setPlace(id, { kind: 'none' })
    drafts.discard(id)
    expect(drafts.placeOf(id)).toBeUndefined()
  }
  expect(localStorage).toHaveLength(0)
  const draft = newDraftId()
  drafts.open(draft, project, { choice, origin })
  drafts.keep(new Map([[draft, project]]))
  drafts.rememberCreated(draft, brandString<OaSessionId>('agent'))
  const reopened = new DraftStore()
  expect(reopened.created.getSnapshot().get(draft)).toBe('agent')
  reopened.keep(new Map([[draft, project]]))
  expect(reopened.created.getSnapshot().get(draft)).toBe('agent')
  reopened.keep(new Map())
  expect(reopened.created.getSnapshot().size).toBe(0)
  expect(localStorage).toHaveLength(0)
})
