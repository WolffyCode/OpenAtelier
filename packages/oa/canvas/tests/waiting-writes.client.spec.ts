// @vitest-environment jsdom
/** Writes while the Host is away (S16 三): they stay shown, wait in order, go out once it is back, and survive a reload. */
import { describe, expect, it, vi } from 'vitest'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { OA_CANVAS_OUTBOX_FULL, OA_CANVAS_WRITE_REFUSED } from '../src/error-codes.ts'
import type { CanvasChange, CardId, CardRecord } from '../src/types.ts'
import type { WaitingWriteRecord } from '../src/client/records.ts'
import { CANVAS_ID, canvasHarness, settle } from './support/canvas-harness.client.ts'
import type { ToastRequest } from '@openatelier/shell/client/contract'
import { WaitingWritesNotice } from '../src/client/waiting-writes-notice.ts'
import { handPresence, memoryOutboxStorage, recordingReport, unreachable, WriteOutbox } from './support/waiting-writes.client.ts'

/** A harness whose sends fail as unreachable while `away` is set; its waiting writes are saved in `saved`. */
function awayHarness(limit = 200) {
  const saved: (readonly WaitingWriteRecord[])[] = []
  const report = recordingReport()
  // No retry by the clock here: the tests say when the Host is back with a frame from it.
  const harness = canvasHarness({ waiting: { store: { save: (writes) => { saved.push(writes) } }, report, limit, retryLater: () => {} } })
  return { harness, saved, report }
}

function cardOf(harness: ReturnType<typeof canvasHarness>, cardId: string): CardRecord | undefined {
  return harness.records.getSnapshot().cards.get(cardId)
}

/** Something another window commits: a frame from the Host, which says it is back. */
function frameFromHost(harness: ReturnType<typeof canvasHarness>): void {
  harness.externalWrite([{ type: 'create-canvas', id: 'other' as never, name: 'Other', color: 'blue' }])
}

async function blankCard(harness: ReturnType<typeof canvasHarness>, x: number): Promise<CardId> {
  let opened: CardId | undefined
  // Settles only once the write reaches the Host, or rejects when the Host refuses it: the tests read the records.
  void harness.model.createCard({ at: { x, y: 0 }, userInitiated: false }).then((result) => {
    if (result.status === 'opened') opened = result.cardId
  }, () => {})
  await settle()
  const card = [...harness.records.getSnapshot().cards.values()].find(record => record.x === x)
  if (card === undefined) throw new Error('the card is not shown')
  return opened ?? card.id
}

describe('writes while the Host is away (S16 三)', () => {
  it('keeps a blank card and its moves shown, waits with them in order, and sends them once a frame says the Host is back', async () => {
    const { harness, saved } = awayHarness()
    harness.failures.push(unreachable())
    const cardId = await blankCard(harness, 100)
    void harness.model.moveCard(cardId, { x: 300 })
    await settle()
    // Shown as the user left it, nothing sent, both writes kept on the device in order.
    expect(cardOf(harness, cardId)).toMatchObject({ x: 300, status: 'open' })
    expect(harness.sent).toEqual([])
    expect(saved.at(-1)).toHaveLength(2)
    frameFromHost(harness)
    await settle()
    expect(harness.sent).toHaveLength(2)
    expect(cardOf(harness, cardId)).toMatchObject({ x: 300, status: 'open' })
    expect(saved.at(-1)).toEqual([])
  })

  it('reverts a waiting write the Host refuses once it is back and tells it once, before it reverts', async () => {
    const { harness, report } = awayHarness()
    harness.failures.push(unreachable(), new HarnessError('canvas: refused', OA_CANVAS_WRITE_REFUSED))
    const cardId = await blankCard(harness, 100)
    expect(cardOf(harness, cardId)).toBeDefined()
    frameFromHost(harness)
    await settle()
    expect(cardOf(harness, cardId)).toBeUndefined()
    expect(report.told.map(([kind]) => kind)).toEqual(['refused', 'sent'])
  })

  it('reverts at once the write past the limit, says so, and keeps the ones before it', async () => {
    const { harness, report } = awayHarness(1)
    harness.failures.push(unreachable())
    const kept = await blankCard(harness, 100)
    const failed = vi.fn()
    harness.model.moveCard(kept, { x: 500 }).catch(failed)
    await settle()
    expect(cardOf(harness, kept)).toMatchObject({ x: 100 })
    expect(report.told).toEqual([['full']])
    expect(failed.mock.calls[0]?.[0]).toMatchObject({ code: OA_CANVAS_OUTBOX_FULL })
  })

  it('shows writes read back from the device before sending them', async () => {
    const { harness } = awayHarness()
    const card: CardRecord = { id: 'kept' as CardId, canvasId: CANVAS_ID, x: 40, y: 40, w: 480, h: 360, z: 1, status: 'open' }
    harness.records.restore([{ changes: [{ type: 'card', value: card }] }])
    expect(cardOf(harness, 'kept')).toMatchObject({ x: 40 })
    await settle()
    expect(harness.sent).toHaveLength(1)
  })
})

describe('a full storage while writes wait (审查 5.4)', () => {
  it('sends every waiting write once the Host is back, though the list cannot be kept on the device, and calls none refused', async () => {
    const storage = memoryOutboxStorage()
    let isFull = false
    const fullStorage = { ...storage, setItem: (key: string, value: string) => {
      if (isFull) throw new Error('QuotaExceededError')
      storage.setItem(key, value)
    } }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const report = recordingReport()
    const store = new WriteOutbox(fullStorage, handPresence(), 'window')
    const harness = canvasHarness({ waiting: { store, report, limit: 200, retryLater: () => {} } })
    // The first write does not reach the Host; the second waits behind it unsent.
    harness.failures.push(unreachable())
    const first = await blankCard(harness, 100)
    const second = await blankCard(harness, 700)
    isFull = true
    frameFromHost(harness)
    await settle()
    expect(harness.sent).toHaveLength(2)
    expect([cardOf(harness, first)?.status, cardOf(harness, second)?.status]).toEqual(['open', 'open'])
    expect(report.told).toEqual([])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('the waiting writes on the device', () => {
  const write: CanvasChange[] = [{ type: 'close-card', id: 'a' as CardId }]

  it('hands over the list of a window that is gone, once, and leaves a live window\'s alone', async () => {
    const storage = memoryOutboxStorage()
    const presence = handPresence()
    const ticket = { writer: 'gone', seq: 3, answeredThrough: 2 }
    new WriteOutbox(storage, presence, 'gone').save([{ ticket, changes: write }, { changes: write }])
    new WriteOutbox(storage, presence, 'alive').save([{ changes: write }])
    presence.alive.delete('gone')
    const next = new WriteOutbox(storage, presence, 'next')
    // A write that was sent keeps its number, to go again under it; one never sent gets one when it goes.
    expect(await next.claimOrphans()).toEqual([{ ticket, changes: write }, { changes: write }])
    expect(await next.claimOrphans()).toEqual([])
    expect([...storage.entries.keys()]).toEqual(['oa.canvas.outbox.alive'])
  })

  it('drops only a malformed write on startup and logs the missing move source', async () => {
    const storage = memoryOutboxStorage()
    const old = { type: 'move-tab', id: 'a', cardId: 'target', before: null }
    const current = { changes: [{ ...old, sourceId: 'source' }] }
    storage.setItem('oa.canvas.outbox.gone', JSON.stringify({
      version: 1, writes: [{ changes: write }, { changes: [old, ...write] }, current],
    }))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await new WriteOutbox(storage, handPresence(), 'next').claimOrphans()).toEqual([{ changes: write }, current])
      expect(logged).toHaveBeenCalledTimes(1)
      expect(String(logged.mock.calls[0]?.[1])).toContain('sourceId')
    } finally {
      logged.mockRestore()
    }
  })

  it('logs a malformed write and a list that is not JSON', async () => {
    const storage = memoryOutboxStorage()
    const presence = handPresence()
    storage.setItem('oa.canvas.outbox.broken', JSON.stringify({ version: 1, writes: [[{ type: 'close-card' }]] }))
    storage.setItem('oa.canvas.outbox.garbled', '{not json')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await new WriteOutbox(storage, presence, 'next').claimOrphans()).toEqual([])
    expect(logged.mock.calls.map(([line]) => String(line))).toEqual([
      'canvas: dropped invalid waiting write 0 under oa.canvas.outbox.broken',
      'canvas: dropped the waiting writes under oa.canvas.outbox.garbled: they are not JSON',
    ])
    expect(storage.entries.size).toBe(0)
    logged.mockRestore()
  })
})

describe('telling what became of the waiting writes (S6 提示条)', () => {
  const view = { canvases: new Map(), cards: new Map(), components: new Map([['tab', { cardId: 'b' }]]) } as never
  function notice() {
    const shown: ToastRequest[] = []
    const names: Record<string, string> = { a: 'Draft', b: 'Plan' }
    const words = new WaitingWritesNotice({
      show: (request) => { shown.push(request) },
      t: (key, values) => (values === undefined ? key : `${key} ${JSON.stringify(values)}`),
      records: () => view,
      cardNameOf: cardId => names[cardId],
    })
    return { words, shown }
  }

  it('names the one card whose change was not kept, once all the waiting writes went out', () => {
    const { words, shown } = notice()
    words.refused([{ type: 'close-card', id: 'a' as CardId }])
    words.refused([{ type: 'card-patch', id: 'a' as CardId, fields: { x: 1 } }])
    expect(shown).toEqual([])
    words.sent()
    expect(shown).toEqual([{
      kind: 'hint', icon: 'warning', text: 'waiting.refusedOne {"name":"Draft"}', detail: 'waiting.refusedDetail', ms: 6000,
    }])
  })

  it('counts the cards when more were refused, finds a tab\'s card, and says only that a change was not kept without one', () => {
    const { words, shown } = notice()
    words.refused([{ type: 'close-card', id: 'a' as CardId }, { type: 'component-alias', id: 'tab' as never, alias: 'x' }])
    words.sent()
    words.refused([{ type: 'canvas-patch', id: 'c' as never, fields: { name: 'n' } }])
    words.sent()
    words.full()
    expect(shown.map(request => request.text)).toEqual([
      'waiting.refusedMany {"count":2}', 'waiting.refusedSome', 'waiting.full',
    ])
  })
})
