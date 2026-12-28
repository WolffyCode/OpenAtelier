/** Node's Web Locks exercise competing page lifetimes sharing one origin's storage. */
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { Unsent } from '../src/client/send/unsent.ts'

function storage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
  }
}

beforeEach(() => { vi.stubGlobal('localStorage', storage()) })
afterEach(() => { vi.unstubAllGlobals() })

function load(tab = storage()) {
  vi.stubGlobal('sessionStorage', tab)
  const page = new Unsent<string>()
  onTestFinished(() => { page.dispose() })
  return page
}

const draft = { text: 'first', attachments: ['not persisted'] }
const empty = new Set<string>()

it('claims immediately on reload, waits for both reads, ignores delivered entries and keeps the rest in order', async () => {
  const tab = storage()
  const page = load(tab)
  await page.ready
  const oldId = tab.getItem('oa.unsent.window')
  for (const id of ['first', 'in history', 'in queue', 'last']) page.sending('a', id, { ...draft, text: id })
  expect(localStorage.getItem('oa.unsent')).not.toContain('not persisted')
  page.dispose()
  const next = load(tab)
  await next.ready
  expect(tab.getItem('oa.unsent.window')).not.toBe(oldId)
  await vi.waitFor(() => { expect(next.recovering.getSnapshot().get('a')).toHaveLength(4) })
  next.recover('a', undefined, empty, 'unknown')
  next.recover('a', empty, undefined, 'unknown')
  expect(next.current.getSnapshot().size).toBe(0)
  next.recover('a', new Set(['in history']), new Set(['in queue']), 'unknown')
  expect(next.current.getSnapshot().get('a')?.separate).toMatchObject({
    text: 'first\n\nlast', kind: 'unknown', missingAttachments: true, combined: ['first', 'last'],
  })
  expect(next.recovering.getSnapshot().size).toBe(0)
  next.dismiss('a', 'separate')
  expect(localStorage.getItem('oa.unsent')).toBeNull()
})

it('keeps a live sender private and waits until another window loads to claim after closure', async () => {
  const sender = load()
  await sender.ready
  sender.sending('a', 'm', draft)
  const other = load()
  await other.ready
  expect(other.recovering.getSnapshot().size).toBe(0)
  sender.dispose()
  other.recover('a', empty, empty, 'unknown')
  expect(other.current.getSnapshot().size).toBe(0)
  const opened = load()
  await opened.ready
  expect(opened.recovering.getSnapshot().get('a')).toHaveLength(1)
  opened.recover('a', empty, new Set(['m']), 'unknown')
  expect(opened.current.getSnapshot().size).toBe(0)
  expect(localStorage.getItem('oa.unsent')).toBeNull()
})

it('lets only one of two windows claim messages left by a closed window', async () => {
  const sender = load()
  await sender.ready
  sender.sending('a', 'one', draft)
  sender.sending('a', 'two', draft)
  sender.dispose()
  await vi.waitFor(async () => {
    const held = (await navigator.locks.query()).held ?? []
    expect(held.some(lock => lock.name?.startsWith('oa.window/'))).toBe(false)
  })
  const pages = [load(), load()]
  await Promise.all(pages.map(page => page.ready))
  expect(pages.map(page => page.recovering.getSnapshot().get('a')?.length ?? 0).sort()).toEqual([0, 2])
})

it('waits for a previous lock outside the claim lock and takes that window only when released', async () => {
  const tab = storage()
  const prior = load(tab)
  await prior.ready
  prior.sending('a', 'one', draft)
  const next = load(tab)
  await next.ready
  expect(next.recovering.getSnapshot().size).toBe(0)
  const available = await navigator.locks.request('oa.unsent/claim', { ifAvailable: true }, lock => !!lock)
  expect(available).toBe(true)
  prior.dispose()
  await vi.waitFor(() => { expect(next.recovering.getSnapshot().get('a')).toHaveLength(1) })
  next.recover('a', empty, empty, 'unknown')
  expect(next.takeBack('a', { text: 'new', attachments: [] })).toEqual({ text: 'new\n\nfirst', attachments: [] })
})

it('without Web Locks only recovers the previous document of the same tab', async () => {
  vi.stubGlobal('navigator', {})
  const tab = storage()
  const sender = load(tab)
  sender.sending('a', 'own', draft)
  const other = load()
  other.sending('a', 'another', draft)
  expect(other.recovering.getSnapshot().size).toBe(0)
  const next = load(tab)
  await next.ready
  expect(next.recovering.getSnapshot().get('a')?.map(item => item.messageId)).toEqual(['own'])
})

it('keeps restored text and appends unmatched in-flight messages to the other notice across reloads', async () => {
  const tab = storage()
  const page = load(tab)
  await page.ready
  const lost = { ...draft, kind: 'unknown', restored: true, messageId: 'one', words: 'lost' } as const
  page.failed('a', lost)
  page.failed('a', { ...lost, restored: false, messageId: 'two', text: 'second' })
  page.sending('a', 'three', { text: 'third', attachments: [] })
  page.dispose()
  const next = load(tab)
  await next.ready
  await vi.waitFor(() => { expect(next.recovering.getSnapshot().get('a')).toHaveLength(1) })
  next.recover('a', empty, empty, 'unknown')
  expect(next.current.getSnapshot().get('a')).toMatchObject({
    restored: { text: 'first', messageId: 'one' },
    separate: { text: 'second\n\nthird', missingAttachments: true, combined: ['two', 'three'] },
  })
  next.dismiss('a', 'restored')
  expect(next.current.getSnapshot().get('a')?.separate?.text).toBe('second\n\nthird')
  next.dismiss('a', 'separate')
  expect(localStorage.getItem('oa.unsent')).toBeNull()
})
