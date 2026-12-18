/** Counting stacked cards and taking them apart from the stage (S10 二、三, C6). */
import { describe, expect, it } from 'vitest'
import { ValueSource } from '../src/client/observable.ts'
import { STACK_ICON, unstackItem } from '../src/client/card-stacking.ts'
import { StageController } from '../src/client/stage.ts'
import type { CardId } from '../src/types.ts'
import { namedMenuIcon } from '@openatelier/ui-brand/client/icons'
import { canvasHarness, settle, type HarnessOptions } from './support/canvas-harness.client.ts'
import { recordingShell } from './support/stage-services.client.ts'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'
import { recordingReport, unreachable } from './support/waiting-writes.client.ts'

function stackingStage(options: HarnessOptions = {}) {
  const harness = canvasHarness(options)
  harness.model.registerType(testNoteType())
  const shell = recordingShell()
  const menus = { open: () => {}, close: () => {}, opener: new ValueSource<string | null>(null) }
  const stage = new StageController(harness.model, harness.registry, harness.cameraControl, new ValueSource(true), menus, shell.services)
  return { harness, stage, shell }
}

async function noteAt(harness: ReturnType<typeof canvasHarness>, x: number, y: number): Promise<CardId> {
  const opened = await harness.model.createCard({ at: { x, y }, first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: String(x) } }, userInitiated: true })
  if (opened.status !== 'opened') throw new Error('not opened')
  return opened.cardId
}

function placeOf(harness: ReturnType<typeof canvasHarness>, cardId: CardId) {
  const record = harness.model.drawn.getSnapshot().find(card => card.record.id === cardId)?.record
  return { x: record?.x, y: record?.y, z: record?.z }
}

/** A card dropped over another, as a drag onto its body leaves it. */
async function stackedPair(harness: ReturnType<typeof canvasHarness>) {
  const below = await noteAt(harness, 0, 0)
  const over = await noteAt(harness, 400, 400)
  await harness.model.moveCards([{ id: over, rect: { x: 100, y: 100, w: 300, h: 200 }, isOnTop: false }])
  return { below, over }
}

describe('stacked cards on the stage', () => {
  it('counts a card lying under another, and nothing once they are apart', async () => {
    const { harness, stage } = stackingStage()
    await stackedPair(harness)
    expect(harness.model.stackedCount.getSnapshot()).toBe(1)
    stage.unstack()
    await settle()
    expect(harness.model.stackedCount.getSnapshot()).toBe(0)
    expect(stage.unstackBlockedReason()).toBe('nothing stacked')
  })

  it('moves the card on top to a free spot in one write, keeps the focus, and offers to undo it for six seconds', async () => {
    const { harness, stage, shell } = stackingStage()
    const { below, over } = await stackedPair(harness)
    const focus = harness.model.focused.getSnapshot()
    stage.unstack()
    await settle()
    expect(placeOf(harness, below)).toMatchObject({ x: 0, y: 0 })
    // Down is nearer than right: 112 against 212.
    expect(placeOf(harness, over)).toMatchObject({ x: 100, y: 212 })
    expect(harness.model.focused.getSnapshot()).toEqual(focus)
    expect(shell.shown).toEqual([expect.objectContaining({ kind: 'undo', text: 'unstacked 1', ms: 6000, undoTitle: 'works for 6 seconds' })])
  })

  it('takes the stacks apart and offers the undo at once while the Host is away (S16 一)', async () => {
    // No retry by the clock: the moves wait for the Host.
    const waiting = { store: { save: () => {} }, report: recordingReport(), limit: 200, retryLater: () => {} }
    const { harness, stage, shell } = stackingStage({ waiting })
    const { over } = await stackedPair(harness)
    harness.failures.push(unreachable())
    stage.unstack()
    await settle()
    expect(placeOf(harness, over)).toMatchObject({ x: 100, y: 212 })
    expect(shell.shown).toEqual([expect.objectContaining({ kind: 'undo', text: 'unstacked 1' })])
  })

  it('puts the cards back with their height on undo, except one the user moved since', async () => {
    const { harness, stage, shell } = stackingStage()
    const { over } = await stackedPair(harness)
    const third = await noteAt(harness, 2000, 0)
    await harness.model.moveCards([{ id: third, rect: { x: 150, y: 150, w: 300, h: 200 }, isOnTop: false }])
    const before = { over: placeOf(harness, over), third: placeOf(harness, third) }
    stage.unstack()
    await settle()
    await harness.model.moveCards([{ id: third, rect: { x: 3000, y: 0, w: 300, h: 200 }, isOnTop: false }])
    shell.shown[0]?.onUndo?.()
    await settle()
    expect(placeOf(harness, over)).toEqual(before.over)
    expect(placeOf(harness, third)).toMatchObject({ x: 3000, y: 0 })
  })

  it('greys taking apart while a card is maximized, still counting the stack', async () => {
    const { harness, stage } = stackingStage()
    const { below, over } = await stackedPair(harness)
    harness.model.maximize(below)
    expect(harness.model.stackedCount.getSnapshot()).toBe(1)
    expect(stage.unstackBlockedReason()).toBe('restore first')
    stage.unstack()
    await settle()
    expect(placeOf(harness, over)).toMatchObject({ x: 100, y: 100 })
  })

  it('shows the badge\'s stack icon on the row that takes the stacks apart, in the zoom menu and the canvas menu alike', () => {
    const row = unstackItem({ unstack: () => {}, unstackBlockedReason: () => undefined }, 'unstack')
    expect(row.icon).toEqual(namedMenuIcon(STACK_ICON))
  })
})
