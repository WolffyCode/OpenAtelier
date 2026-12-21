/** Closing a card or a tab (卡片实现规格 8.1, 8.2, K8): when it asks, the bar that undoes it, and ⇧⌘T. */
import { describe, expect, it, vi } from 'vitest'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ValueSource } from '../src/client/observable.ts'
import { StageController } from '../src/client/stage.ts'
import type { UnfinishedWork } from '../src/contract.ts'
import type { CardId, ComponentId } from '../src/types.ts'
import { canvasHarness, settle, type HarnessOptions } from './support/canvas-harness.client.ts'
import { recordingShell } from './support/stage-services.client.ts'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'
import { recordingReport, unreachable } from './support/waiting-writes.client.ts'

const UNSAVED: UnfinishedWork = { kind: 'unsaved', detail: '3 changes' }
const DIRTY_NOTE = 'dirty'

const nothingUnfinished: HostObservable<UnfinishedWork | undefined> = { getSnapshot: () => undefined, subscribe: () => () => {} }
const unsaved: HostObservable<UnfinishedWork | undefined> = { getSnapshot: () => UNSAVED, subscribe: () => () => {} }

/** A canvas whose notes reading 「dirty」 have not saved, and a stage closing on it with the given answer. */
function closingStage(answer = true, options: HarnessOptions = {}) {
  const harness = canvasHarness(options)
  harness.model.registerType(testNoteType({ unfinished: ref => (ref.state.note === DIRTY_NOTE ? unsaved : nothingUnfinished) }))
  const closing = recordingShell(answer)
  const menus = { open: () => {}, close: () => {}, opener: new ValueSource<string | null>(null) }
  const stage = new StageController(harness.model, harness.registry, harness.cameraControl, new ValueSource(true), menus, closing.services)
  return { harness, stage, closing }
}

async function openNote(harness: ReturnType<typeof canvasHarness>, note: string) {
  const opened = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note } }, userInitiated: true })
  if (opened.status !== 'opened') throw new Error('not opened')
  return opened
}

async function addNote(harness: ReturnType<typeof canvasHarness>, cardId: CardId, note: string): Promise<ComponentId> {
  const added = await harness.model.addComponent(cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note } }, { userInitiated: true })
  if (added.status !== 'opened') throw new Error('not opened')
  return added.componentId
}

function statusOf(harness: ReturnType<typeof canvasHarness>, cardId: CardId) {
  return harness.model.cards.getSnapshot().find(card => card.id === cardId)?.status
}

describe('closing a card (8.1)', () => {
  it('settles the fade on disposal without writing a close or offering undo', async () => {
    const { harness, stage, closing } = closingStage()
    const { cardId } = await openNote(harness, 'clean')
    const close = vi.spyOn(harness.model, 'closeHere')
    vi.spyOn(closing.services, 'isMotionReduced').mockReturnValue(false)
    vi.useFakeTimers()
    try {
      stage.closeCard(cardId)
      expect(stage.closingCards.getSnapshot().has(cardId)).toBe(true)
      expect(vi.getTimerCount()).toBe(1)
      stage.dispose()
      await settle()
      expect.soft(vi.getTimerCount()).toBe(0)
      expect.soft(stage.closingCards.getSnapshot().size).toBe(0)
      await vi.runAllTimersAsync()
      expect(close).not.toHaveBeenCalled()
      expect(closing.shown).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not close a card when confirmation arrives after disposal', async () => {
    const { harness, stage, closing } = closingStage()
    const { cardId } = await openNote(harness, DIRTY_NOTE)
    stage.closeCard(cardId)
    expect(closing.asked).toHaveLength(1)
    stage.dispose()
    await settle()
    expect(statusOf(harness, cardId)).toBe('open')
    expect(closing.shown).toEqual([])
  })

  it('closes a card with nothing unfinished at once, then offers to undo it for six seconds', async () => {
    const { harness, stage, closing } = closingStage()
    const { cardId } = await openNote(harness, 'clean')
    stage.closeCard(cardId)
    await settle()
    expect(closing.asked).toEqual([])
    expect(statusOf(harness, cardId)).toBe('closed')
    expect(closing.shown).toHaveLength(1)
    expect(closing.shown[0]).toMatchObject({ kind: 'undo', ms: 6000, undoTitle: 'undo for 6 seconds' })
  })

  it('asks first, listing the unsaved tab, and keeps the card on no', async () => {
    const { harness, stage, closing } = closingStage(false)
    const { cardId } = await openNote(harness, DIRTY_NOTE)
    stage.closeCard(cardId)
    await settle()
    expect(closing.asked).toHaveLength(1)
    expect(closing.asked[0]).toMatchObject({ itemsTitle: 'going with it:', confirmLabel: 'close', danger: true, align: 'end' })
    expect(closing.asked[0]?.items?.map(item => item.state)).toEqual(['not saved'])
    expect(statusOf(harness, cardId)).toBe('open')
    expect(closing.shown).toEqual([])
  })

  it('brings the card back as it was, focused, when the bar is undone', async () => {
    const { harness, stage, closing } = closingStage()
    const { cardId } = await openNote(harness, 'clean')
    const second = await addNote(harness, cardId, 'second')
    const placeOf = () => {
      const record = harness.model.drawn.getSnapshot().find(card => card.record.id === cardId)?.record
      return { x: record?.x, y: record?.y, w: record?.w, h: record?.h, selected: record?.selected }
    }
    const before = placeOf()
    stage.closeCard(cardId)
    await settle()
    closing.shown[0]?.onUndo?.()
    await settle()
    expect(before.x).toBeTypeOf('number')
    expect(placeOf()).toEqual(before)
    expect(harness.model.cards.getSnapshot().find(card => card.id === cardId)).toMatchObject({ status: 'open', selected: second })
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId, componentId: second })
  })

  it('closes at once and offers the undo while the Host is away; undone, the Host gets the close and then the open (S16 一)', async () => {
    // No retry by the clock: a frame from the Host says it is back.
    const waiting = { store: { save: () => {} }, report: recordingReport(), limit: 200, retryLater: () => {} }
    const { harness, stage, closing } = closingStage(true, { waiting })
    const { cardId } = await openNote(harness, 'clean')
    const sentBefore = harness.sent.length
    harness.failures.push(unreachable())
    stage.closeCard(cardId)
    await settle()
    expect(statusOf(harness, cardId)).toBe('closed')
    expect(closing.shown).toHaveLength(1)
    closing.shown[0]?.onUndo?.()
    await settle()
    expect(statusOf(harness, cardId)).toBe('open')
    expect(harness.sent).toHaveLength(sentBefore)
    harness.externalWrite([{ type: 'create-canvas', id: 'other' as never, name: 'Other', color: 'blue' }])
    await settle()
    const order = harness.sent.slice(sentBefore).flat().map(change => (change.type === 'card-patch' ? change.fields.status : change.type))
    expect(order).toEqual(['close-card', 'open'])
    expect(statusOf(harness, cardId)).toBe('open')
  })

  it('reopens the cards closed last with ⇧⌘T until none is left, putting a maximized card back first', async () => {
    const { harness, stage } = closingStage()
    const first = await openNote(harness, 'one')
    const second = await openNote(harness, 'two')
    stage.closeCard(first.cardId)
    await settle()
    harness.model.maximize(second.cardId)
    expect(stage.reopenLastClosed()).toBe(true)
    await settle()
    expect(statusOf(harness, first.cardId)).toBe('open')
    expect(harness.model.maximized.getSnapshot()).toBeUndefined()
    expect(stage.reopenLastClosed()).toBe(false)
  })
})

describe('closing a tab (8.2)', () => {
  it('closes a finished tab without asking and without a bar', async () => {
    const { harness, stage, closing } = closingStage()
    const { cardId, componentId } = await openNote(harness, 'clean')
    await addNote(harness, cardId, 'kept')
    stage.closeTab(componentId)
    await settle()
    expect(closing.asked).toEqual([])
    expect(closing.shown).toEqual([])
    expect(harness.model.component(componentId)).toBeUndefined()
  })

  it('asks before closing an unsaved tab, and keeps it on no', async () => {
    const { harness, stage, closing } = closingStage(false)
    const { cardId } = await openNote(harness, 'clean')
    const dirty = await addNote(harness, cardId, DIRTY_NOTE)
    stage.closeTab(dirty)
    await settle()
    expect(closing.asked.map(question => question.title)).toEqual(['close tab Note?'])
    expect(harness.model.component(dirty)).toBeDefined()
  })

  it('closes the card, with its question and its bar, when the tab is the only one (D13)', async () => {
    const { harness, stage, closing } = closingStage()
    const { cardId, componentId } = await openNote(harness, DIRTY_NOTE)
    stage.closeTab(componentId)
    await settle()
    expect(closing.asked[0]?.title).toMatch(/^close card /u)
    expect(statusOf(harness, cardId)).toBe('closed')
    expect(closing.shown).toHaveLength(1)
  })
})
