// @vitest-environment jsdom
/** The comparison store: served and missing comparisons stay, failures retry, resets and disposal forget. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { changesDiffUrl, changesSummaryUrl, type ChangesDiff } from '../src/changes.ts'
import { ChangesDiffStore } from '../src/client/changes-diff.ts'
import { ChangesSources, type ChangesListener } from '../src/client/changes-sources.ts'
import { ChangesSummaryStore } from '../src/client/changes-summary.ts'
import { brandString } from '@deepseek-ai/dsh-brand'

afterEach(() => { vi.unstubAllGlobals() })

const SESSION = brandString<SessionId>('viewed')
const URL_ = changesDiffUrl(SESSION, 5, 1)
const text: ChangesDiff = {
  kind: 'text', path: 'a.ts', display: 'a.ts', before: true, after: true, coarse: false,
  hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }],
}

describe('ChangesDiffStore', () => {
  it('keeps served and missing comparisons, retries failures, and forgets on reset and disposal', async () => {
    const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
    vi.stubGlobal('fetch', fetcher)
    const store = new ChangesDiffStore(new ChangesSources())
    fetcher.mockResolvedValueOnce(Response.json(text))
    await store.load(SESSION, 5, 1)
    expect(store.state.getSnapshot()[URL_]).toEqual(text)
    await store.load(SESSION, 5, 1)
    expect(fetcher).toHaveBeenCalledTimes(1)
    fetcher.mockResolvedValueOnce(new Response('gone', { status: 404 }))
    await store.load(SESSION, 5, 2)
    expect(store.state.getSnapshot()[changesDiffUrl(SESSION, 5, 2)]).toBe('missing')
    await store.load(SESSION, 5, 2)
    expect(fetcher).toHaveBeenCalledTimes(2)
    fetcher.mockResolvedValueOnce(new Response('boom', { status: 500 }))
    await store.load(SESSION, 5, 3)
    expect(store.state.getSnapshot()[changesDiffUrl(SESSION, 5, 3)]).toBe('error')
    fetcher.mockResolvedValueOnce(Response.json({ kind: 'text' }))
    await store.load(SESSION, 5, 3)
    expect(store.state.getSnapshot()[changesDiffUrl(SESSION, 5, 3)]).toBe('error')
    fetcher.mockRejectedValueOnce(new Error('offline'))
    await store.load(SESSION, 5, 3)
    expect(store.state.getSnapshot()[changesDiffUrl(SESSION, 5, 3)]).toBe('error')
    fetcher.mockResolvedValueOnce(Response.json({ kind: 'oversized', path: 'p', display: 'p' }))
    await store.load(SESSION, 5, 3)
    expect(store.state.getSnapshot()[changesDiffUrl(SESSION, 5, 3)]).toEqual({ kind: 'oversized', path: 'p', display: 'p' })
    store.reset()
    expect(store.state.getSnapshot()).toEqual({})
    let settle!: (response: Response) => void
    fetcher.mockReturnValueOnce(new Promise<Response>((resolve) => { settle = resolve }))
    const stale = store.load(SESSION, 5, 1)
    expect(store.state.getSnapshot()[URL_]).toBe('loading')
    store.reset()
    settle(Response.json(text))
    await stale
    expect(store.state.getSnapshot()[URL_]).toBeUndefined()
    fetcher.mockReturnValueOnce(new Promise<Response>((resolve) => { settle = resolve }))
    const late = store.load(SESSION, 5, 1)
    const disposal = store.dispose()
    settle(Response.json(text))
    await Promise.all([late, disposal])
    expect(store.state.getSnapshot()[URL_]).toBe('loading')
    await store.load(SESSION, 6, 0)
    expect(store.state.getSnapshot()[changesDiffUrl(SESSION, 6, 0)]).toBeUndefined()
  })
})

describe('ChangesSources', () => {
  it('answers for its own Sessions without asking the Host, until it leaves', async () => {
    const fetcher = vi.fn<(url: string) => Promise<Response>>(() => Promise.resolve(new Response('gone', { status: 404 })))
    vi.stubGlobal('fetch', fetcher)
    const sources = new ChangesSources()
    const summary = { turn: 1, cwd: '/w', files: [{ path: 'a.ts', display: 'a.ts', added: 1, deleted: 1 }], total: 1, added: 1, deleted: 1 }
    let changed: ChangesListener | undefined
    const unsubscribe = vi.fn<() => void>()
    const leave = sources.register({
      subscribe: (listener) => {
        changed = listener
        return unsubscribe
      },
      owns: id => id === SESSION, summary: (_id, seq) => seq === 5 ? summary : undefined,
      diff: (_id, _seq, index) => index === 1 ? text : undefined,
    })
    const [summaries, diffs] = [new ChangesSummaryStore(sources), new ChangesDiffStore(sources)]
    await Promise.all([summaries.load(SESSION, 5), summaries.load(SESSION, 6), diffs.load(SESSION, 5, 1), diffs.load(SESSION, 5, 0)])
    expect(summaries.state.getSnapshot()).toEqual({ [changesSummaryUrl(SESSION, 5)]: summary, [changesSummaryUrl(SESSION, 6)]: 'missing' })
    expect(diffs.state.getSnapshot()).toEqual({ [URL_]: text, [changesDiffUrl(SESSION, 5, 0)]: 'missing' })
    changed?.(SESSION, 6)
    changed?.(brandString<SessionId>('another'))
    const kept = () => [summaries, diffs].map(store => Object.values(store.state.getSnapshot()).filter(state => state !== undefined).length)
    expect(kept()).toEqual([1, 2])
    changed?.(SESSION)
    expect(kept()).toEqual([0, 0])
    expect(fetcher).not.toHaveBeenCalled()
    leave()
    expect(unsubscribe).toHaveBeenCalledOnce()
    await diffs.load(SESSION, 5, 2)
    expect(fetcher).toHaveBeenCalledOnce()
  })
})
