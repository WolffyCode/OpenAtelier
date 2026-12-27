// @vitest-environment jsdom
/** Failures remain actionable without blocking another submission. */
import { beforeEach, expect, it, vi } from 'vitest'
import { Unsent, appendDraft } from '../src/client/send/unsent.ts'

const image = { id: 'local-image-data' }
const original = { text: 'first', attachments: [image] }
const refused = { ...original, kind: 'rejected', messageId: 'm1', words: 'Directory missing', restored: true } as const
const lost = { ...refused, kind: 'unknown', words: 'Disconnected' } as const
const separate = { ...lost, restored: false }
const edited = { text: 'next', attachments: [{ id: 'file' }] }

beforeEach(() => { localStorage.clear() })

it('keeps the rejection reason until dismissal or the next successful send', () => {
  const notices = new Unsent<typeof image>()
  notices.failed('a', refused)
  expect(notices.observed('a', 'm1', original)).toBe(false)
  expect(notices.current.getSnapshot().get('a')?.words).toBe('Directory missing')
  notices.succeeded('b', 'm1')
  expect(notices.current.getSnapshot().has('a')).toBe(true)
  notices.succeeded('a', 'm1')
  expect(notices.current.getSnapshot().size).toBe(0)
  notices.failed('a', refused)
  notices.dismiss('a')
  expect(localStorage.getItem('oa.unsent')).toBeNull()
})

it('only matching history or queue evidence clears the unchanged restored draft', () => {
  const notices = new Unsent<typeof image>()
  notices.failed('a', lost)
  expect(notices.observed('a', 'other', original)).toBe(false)
  expect(notices.observed('a', 'm1', original)).toBe(true)
  expect(notices.current.getSnapshot().size).toBe(0)
  for (const changed of [edited, { ...original, attachments: edited.attachments }]) {
    notices.failed('a', lost)
    expect(notices.observed('a', 'm1', changed)).toBe(false)
    expect(notices.current.getSnapshot().size).toBe(0)
  }
  notices.failed('a', lost)
  notices.succeeded('a', 'm1')
  expect(notices.current.getSnapshot().size).toBe(0)
})

it('keeps a separate message across success and appends on explicit recovery', () => {
  const notices = new Unsent<typeof image>()
  notices.failed('a', separate)
  notices.succeeded('a', 'm1')
  expect(notices.takeBack('a', edited)).toEqual({ text: 'next\n\nfirst', attachments: [...edited.attachments, image] })
  expect(notices.takeBack('a', edited)).toBeUndefined()
  expect(appendDraft({ text: '', attachments: [] }, original)).toEqual(original)
})

it('keeps words and the missing attachment reminder after reload without persisting file data', () => {
  const notices = new Unsent<typeof image>()
  notices.failed('a', lost)
  notices.failed('b', separate)
  expect(localStorage.getItem('oa.unsent')).not.toContain(image.id)
  const reopened = new Unsent<typeof image>()
  expect(reopened.current.getSnapshot().get('a')).toEqual({ ...lost, attachments: [], missingAttachments: true })
  reopened.dismiss('a')
  reopened.dismiss('b')
  expect(new Unsent().current.getSnapshot().size).toBe(0)
})

it('replaces an already restored failure and combines separate messages in send order', () => {
  const notices = new Unsent<typeof image>()
  notices.failed('a', refused)
  notices.failed('a', separate)
  expect(notices.current.getSnapshot().get('a')?.text).toBe('first')
  notices.failed('a', { ...separate, ...edited, messageId: 'm2' })
  expect(notices.current.getSnapshot().get('a')).toMatchObject({
    text: 'first\n\nnext', attachments: [image, ...edited.attachments], restored: false,
  })
  expect(notices.observed('a', 'm2', edited)).toBe(false)
  notices.succeeded('a', 'm1')
  expect(notices.current.getSnapshot().has('a')).toBe(true)
})

it('only updates the reason when the next failure was already returned to the editor', () => {
  const notices = new Unsent<typeof image>()
  notices.failed('a', separate)
  notices.failed('a', { ...refused, ...edited, messageId: 'm2' })
  expect(notices.current.getSnapshot().get('a')).toMatchObject({ ...separate, words: refused.words })
  expect(notices.takeBack('a', edited)?.text).toBe('next\n\nfirst')
})

it('removes a single detached unknown message when found without clearing a different draft', () => {
  const notices = new Unsent<typeof image>()
  notices.failed('a', separate)
  expect(notices.observed('a', 'm1', edited)).toBe(false)
  expect(notices.current.getSnapshot().size).toBe(0)
})

it('keeps the only copy on screen when storage fills and logs no private details', () => {
  const notices = new Unsent<typeof image>()
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('private details', 'QuotaExceededError') })
  try {
    notices.failed('a', refused)
    expect(notices.current.getSnapshot().get('a')).toMatchObject(refused)
    expect(warn).toHaveBeenCalledExactlyOnceWith('unsent save', 22)
  } finally {
    full.mockRestore()
    warn.mockRestore()
  }
})
