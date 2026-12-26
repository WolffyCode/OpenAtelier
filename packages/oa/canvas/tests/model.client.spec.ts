import { CHAT_SCENES, type ConversationTarget } from '@openatelier/component-chat/contract'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { ComponentCreateContext, FocusTarget, OpenResult, SceneRequest } from '../src/contract.ts'
import { OA_CANVAS_WRITE_REFUSED } from '../src/error-codes.ts'
import { DEFAULT_MIN_SIZE } from '../src/client/canvas-model.ts'
import { GRID_CARD_SIZE, GRID_KIND } from '../src/client/grid-kind.ts'
import { committedChanges, newComponentRecord } from '../src/records.ts'
import { MEMORY_NOW, memoryStoredRecords } from './support/memory-canvas.client.ts'
import { CanvasRecords } from '../src/client/records.ts'
import type { CanvasChange, CanvasId, CardId, CardRecord, ComponentId } from '../src/types.ts'
import { CANVAS_ID, canvasHarness, LOCAL_HOST, settle } from './support/canvas-harness.client.ts'
import { DECLINED_SESSION, TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'
import { resolvePageCommand } from '../src/client/page-commands.ts'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { channelOf, NOWHERE_WAITING, recordingReport, unreachable } from './support/waiting-writes.client.ts'

function sessionTarget(session: string): ConversationTarget {
  return { type: 'session', session: brandString<OaSessionId>(session) }
}

function openRequest(session: string, host?: HostId): SceneRequest {
  return { scene: CHAT_SCENES.conversation, target: { target: sessionTarget(session) }, ...host === undefined ? {} : { host } }
}

/** A sent change as `type:status`, so a test can read the write order. */
function sentLabel(change: CanvasChange): string {
  switch (change.type) {
    case 'card-patch': return `card-patch:${change.fields.status ?? ''}`
    case 'card': return `card:${change.value.status}`
    case 'component':
    case 'component-state':
    case 'component-alias':
    case 'component-links':
    case 'close-tab':
    case 'close-card':
    case 'release-card':
    case 'merge-tab':
    case 'move-tab':
    case 'create-canvas':
    case 'canvas-patch':
    case 'move-canvas':
    case 'delete-canvas':
    case 'restore-canvas':
    case 'defaults-patch': return `${change.type}:`
  }
}

/** A card of its own holding one test note, as another window or an earlier run left it. */
function sameNoteCard(id: string, note: string, fields: Partial<CardRecord> = {}) {
  const card: CardRecord = { id: brandString<CardId>(id), canvasId: CANVAS_ID, x: 0, y: 0, w: 300, h: 200, z: 0, status: 'open', ...fields }
  const component = newComponentRecord({
    id: brandString<ComponentId>(`${id}-note`), cardId: card.id, order: 0, kind: TEST_NOTE_KIND, hostId: LOCAL_HOST, state: { note },
  })
  return { card, component, target: { cardId: card.id, componentId: component.id } }
}

const NOTE_IMPLEMENTATION = testNoteType().implementation

function noteHarness(options: Parameters<typeof canvasHarness>[0] = {}) {
  const harness = canvasHarness(options)
  harness.model.registerType(testNoteType())
  return harness
}

/** A test note whose `init` waits until the test answers it, as a Session being made does. */
function waitingNote() {
  const made = Promise.withResolvers<{ note: string } | undefined>()
  const component = { kind: TEST_NOTE_KIND, mode: 'init', init: () => made.promise } as const
  return { component, answer: made.resolve }
}

/** An opened result's place; throws for any other result. */
function placeOf(result: OpenResult): { readonly cardId: CardId; readonly componentId: ComponentId } {
  if (result.status !== 'opened' && result.status !== 'revealed') throw new Error(`not opened: ${result.status}`)
  return { cardId: result.cardId, componentId: result.componentId }
}

/** The one tab being made on the canvas. */
function placeholderTab(harness: ReturnType<typeof canvasHarness>) {
  const tab = harness.model.drawn.getSnapshot().flatMap(card => card.tabs).find(item => item.kind === 'placeholder')
  if (tab?.kind !== 'placeholder') throw new Error('no placeholder')
  return tab
}

function cardOf(harness: ReturnType<typeof canvasHarness>, cardId: string): CardRecord | undefined {
  return harness.records.getSnapshot().cards.get(cardId)
}

/** What the opener of a waiting open is told; fails the test for an open that waits for nothing. */
function pickedOf(result: OpenResult): Promise<FocusTarget | undefined> {
  if (result.status !== 'choosing') throw new Error('The open does not wait for a pick')
  return result.picked
}

describe('type registry', () => {
  it('refuses a second type of the same kind and priority, lets an extension win, and withdraws on dispose', () => {
    const { model, registry } = canvasHarness()
    const release = model.registerType(testNoteType())
    expect(() => model.registerType(testNoteType({ implementation: 'other#note' }))).toThrow('already has a builtin type')
    const extension = model.registerType(testNoteType({ implementation: 'ext#note', priority: 'extension' }))
    expect(registry.effective(TEST_NOTE_KIND)?.implementation).toBe('ext#note')
    extension()
    extension()
    expect(registry.effective(TEST_NOTE_KIND)?.implementation).toBe(NOTE_IMPLEMENTATION)
    release()
    expect(registry.effective(TEST_NOTE_KIND)).toBeUndefined()
  })
})

describe('open a scene', () => {
  it('rejects without an acceptor and when the acceptor declines, telling the user both times', async () => {
    const { model, notifyUnsupported, registry } = canvasHarness()
    expect(await model.open(openRequest('s1'), { userInitiated: true })).toEqual({ status: 'rejected', reason: 'no-acceptor' })
    registry.register(testNoteType())
    expect(await model.open(openRequest(DECLINED_SESSION), { userInitiated: true })).toEqual({ status: 'rejected', reason: 'unsupported' })
    expect(notifyUnsupported).toHaveBeenCalledTimes(2)
  })

  it('rejects a state the kind schema refuses', async () => {
    const { model } = canvasHarness()
    model.registerType(testNoteType({ accepts: { [CHAT_SCENES.conversation]: () => ({ note: 1 }) as never } }))
    expect(await model.open(openRequest('s1'), { userInitiated: false })).toEqual({ status: 'rejected', reason: 'invalid-target' })
  })

  it('opens a new card in view, writes it pending, then the component, then open, and brings it to the user', async () => {
    const harness = noteHarness()
    const { model, sent } = harness
    const result = await model.open(openRequest('s1'), { userInitiated: true })
    expect(result).toMatchObject({ status: 'opened' })
    if (result.status !== 'opened') return
    const card = cardOf(harness, result.cardId)
    expect(card).toMatchObject({ x: 12, y: 12, w: 300, h: 200, status: 'open', selected: result.componentId, canvasId: CANVAS_ID })
    expect(sent[0]?.map(sentLabel))
      .toEqual(['card:pending', 'component:', 'card-patch:open'])
    const component = harness.records.getSnapshot().components.get(result.componentId)
    expect(component).toMatchObject({ kind: TEST_NOTE_KIND, hostId: LOCAL_HOST, state: { note: 's1' }, release: 'none', order: 0 })
    expect(model.focused.getSnapshot()).toEqual({ cardId: result.cardId, componentId: result.componentId })
    expect(model.focusRequestOf(result.componentId).getSnapshot()).toEqual({ seq: 1, taken: 0 })
  })

  it('reveals the same target instead of a second component, and opens it again on another host', async () => {
    const harness = noteHarness()
    const { model } = harness
    const first = await model.open(openRequest('s1'), { userInitiated: false })
    const again = await model.open(openRequest('s1'), { userInitiated: false })
    expect(again).toEqual({ ...first, status: 'revealed' })
    const remote = await model.open(openRequest('s1', brandString<HostId>('host-2')), { userInitiated: false })
    expect(remote.status).toBe('opened')
    expect(model.components.getSnapshot()).toHaveLength(2)
  })

  it('places beside the card it opens from, and into a card the user named', async () => {
    const harness = noteHarness()
    const { model } = harness
    const first = await model.open(openRequest('s1'), { userInitiated: false })
    if (first.status !== 'opened') throw new Error('not opened')
    const beside = await model.open(openRequest('s2'), { userInitiated: false, from: first.componentId })
    if (beside.status !== 'opened') throw new Error('not opened')
    expect(cardOf(harness, beside.cardId)).toMatchObject({ x: 12 + 300 + 12, y: 12 })
    const into = await model.open(openRequest('s3'), { userInitiated: false, card: first.cardId })
    expect(into).toMatchObject({ status: 'opened', cardId: first.cardId })
    expect(model.cards.getSnapshot().find(card => card.id === first.cardId)?.componentIds).toHaveLength(2)
  })

  it('leaves a card pinned to the screen out of placement: a new card goes where it would without it', async () => {
    const harness = noteHarness()
    const { model } = harness
    const first = await model.open(openRequest('s1'), { userInitiated: false })
    if (first.status !== 'opened') throw new Error('not opened')
    const placed = cardOf(harness, first.cardId)
    harness.externalWrite([{ type: 'card-patch', id: first.cardId, fields: { pinned: { x: 500, y: 300, w: 300, h: 200, scale: 1 } } }])
    await settle()
    const next = await model.open(openRequest('s2'), { userInitiated: false })
    if (next.status !== 'opened') throw new Error('not opened')
    expect(cardOf(harness, next.cardId)).toMatchObject({ x: placed?.x, y: placed?.y })
  })

  it('leaves focus and camera alone for a background open', async () => {
    const harness = noteHarness()
    harness.camera.set({ x: 5000, y: 5000, zoom: 1 })
    const result = await harness.model.open(openRequest('s1'), { userInitiated: false })
    if (result.status !== 'opened') throw new Error('not opened')
    expect(harness.model.focused.getSnapshot()).toBeUndefined()
    expect(harness.camera.getSnapshot()).toEqual({ x: 5000, y: 5000, zoom: 1 })
    expect(harness.model.focusRequestOf(result.componentId).getSnapshot().seq).toBe(0)
  })

  it('reveals a card already there for a background open without moving the camera, the focus or a maximized card (L7)', async () => {
    const harness = noteHarness()
    const { model } = harness
    const shown = await model.open(openRequest('s1'), { userInitiated: true })
    const looked = await model.open(openRequest('s2'), { userInitiated: true })
    if (shown.status !== 'opened' || looked.status !== 'opened') throw new Error('not opened')
    model.maximize(looked.cardId)
    harness.camera.set({ x: 5000, y: 5000, zoom: 1 })
    expect(await model.open(openRequest('s1'), { userInitiated: false })).toEqual({ ...shown, status: 'revealed' })
    expect(harness.camera.getSnapshot()).toEqual({ x: 5000, y: 5000, zoom: 1 })
    expect(model.focused.getSnapshot()).toEqual({ cardId: looked.cardId, componentId: looked.componentId })
    expect(model.maximized.getSnapshot()).toBe(looked.cardId)
  })

  it('opens what the user opens beside the card named near, as from would (L5)', async () => {
    const harness = noteHarness()
    const first = await harness.model.open(openRequest('s1'), { userInitiated: false })
    if (first.status !== 'opened') throw new Error('not opened')
    const beside = await harness.model.open(openRequest('s2'), { userInitiated: true, near: first.cardId })
    if (beside.status !== 'opened') throw new Error('not opened')
    expect(cardOf(harness, beside.cardId)).toMatchObject({ x: 12 + 300 + 12, y: 12 })
  })

  it('opens a new card on this canvas when only another canvas shows the content (L5)', async () => {
    const elsewhere = sameNoteCard('elsewhere', 's1', { canvasId: brandString<CanvasId>('canvas-2') })
    const harness = noteHarness({ snapshot: { canvases: [], cards: [elsewhere.card], components: [elsewhere.component] } })
    const result = await harness.model.open(openRequest('s1'), { userInitiated: true })
    if (result.status !== 'opened') throw new Error('not opened')
    expect(cardOf(harness, result.cardId)?.canvasId).toBe(CANVAS_ID)
    expect(cardOf(harness, elsewhere.card.id)).toEqual(elsewhere.card)
  })

  it('asks which card when several open cards show what the user opens, moves nothing, and reveals the pick (L5)', async () => {
    const lower = sameNoteCard('lower', 's1', { z: 0 })
    const upper = sameNoteCard('upper', 's1', { x: 400, z: 1 })
    const closed = sameNoteCard('closed', 's1', { x: 800, z: 2, status: 'closed' })
    const harness = noteHarness({ snapshot: {
      canvases: [], cards: [lower.card, upper.card, closed.card], components: [lower.component, upper.component, closed.component],
    } })
    const { model } = harness
    harness.camera.set({ x: 5000, y: 5000, zoom: 1 })
    const candidates = [upper.target, lower.target]
    const choosing = await model.open(openRequest('s1'), { userInitiated: true })
    expect(choosing).toMatchObject({ status: 'choosing', candidates })
    expect(model.openChoice.getSnapshot()).toEqual({ candidates })
    expect(harness.camera.getSnapshot()).toEqual({ x: 5000, y: 5000, zoom: 1 })
    expect(model.focused.getSnapshot()).toBeUndefined()
    expect(await model.pickOpenChoice(closed.component.id)).toEqual({ status: 'rejected', reason: 'invalid-target' })
    expect(await model.pickOpenChoice(lower.component.id)).toEqual({ status: 'revealed', ...lower.target })
    expect(await pickedOf(choosing)).toEqual(lower.target)
    expect(model.openChoice.getSnapshot()).toBeUndefined()
    expect(model.focused.getSnapshot()).toEqual(lower.target)
    expect(harness.camera.getSnapshot()).not.toEqual({ x: 5000, y: 5000, zoom: 1 })
    expect(await model.open(openRequest('s1'), { userInitiated: false })).toMatchObject({ status: 'revealed' })
    expect(model.openChoice.getSnapshot()).toBeUndefined()
  })

  it('lets a waiting pick go on a newer open, on dismiss, and when one candidate is left (L5)', async () => {
    const left = sameNoteCard('left', 's1', { z: 0 })
    const right = sameNoteCard('right', 's1', { x: 400, z: 1 })
    const harness = noteHarness({
      snapshot: { canvases: [], cards: [left.card, right.card], components: [left.component, right.component] },
    })
    const { model } = harness
    const outdated = await model.open(openRequest('s1'), { userInitiated: true })
    expect(await model.open(openRequest('s2'), { userInitiated: true })).toMatchObject({ status: 'opened' })
    expect(model.openChoice.getSnapshot()).toBeUndefined()
    const dismissed = await model.open(openRequest('s1'), { userInitiated: true })
    model.dismissOpenChoice()
    expect(model.openChoice.getSnapshot()).toBeUndefined()
    const decided = await model.open(openRequest('s1'), { userInitiated: true })
    harness.externalWrite([{ type: 'close-card', id: left.card.id }])
    await settle()
    expect(model.openChoice.getSnapshot()).toBeUndefined()
    // Whoever opened it is told each time that nothing was picked, so none waits for ever.
    expect(await Promise.all([outdated, dismissed, decided].map(pickedOf))).toEqual([undefined, undefined, undefined])
  })

  it('shows another canvas with the same model: its cards only, and each canvas keeps its focus, maximized card and tabs being made (C7)', async () => {
    const other = brandString<CanvasId>('canvas-2')
    const elsewhere = sameNoteCard('elsewhere', 's9', { canvasId: other })
    const twin = sameNoteCard('twin', 's9', { canvasId: other, x: 400 })
    const harness = noteHarness({
      snapshot: { canvases: [], cards: [elsewhere.card, twin.card], components: [elsewhere.component, twin.component] },
    })
    const { model } = harness
    const here = await model.open(openRequest('s1'), { userInitiated: true })
    if (here.status !== 'opened') throw new Error('not opened')
    model.maximize(here.cardId)
    // A session still being made when the user switches away.
    const made = Promise.withResolvers<{ note: string }>()
    const making = model.addComponent(here.cardId, { kind: TEST_NOTE_KIND, mode: 'init', init: () => made.promise }, { userInitiated: true })
    await settle()
    harness.shownCanvas.set(other)
    expect(model.currentCanvas.getSnapshot()).toBe(other)
    expect(model.cards.getSnapshot().map(card => card.id).toSorted()).toEqual([elsewhere.card.id, twin.card.id])
    expect(model.focused.getSnapshot()).toBeUndefined()
    expect(model.maximized.getSnapshot()).toBeUndefined()
    const there = await model.open(openRequest('s2'), { userInitiated: true })
    if (there.status !== 'opened') throw new Error('not opened')
    expect(cardOf(harness, there.cardId)?.canvasId).toBe(other)
    expect(await model.open(openRequest('s9'), { userInitiated: true })).toMatchObject({ status: 'choosing' })
    const cameraHere = harness.camera.getSnapshot()
    made.resolve({ note: 's3' })
    const committed = await making
    if (committed.status !== 'opened') throw new Error('not made')
    expect(committed.cardId).toBe(here.cardId)
    expect(model.focused.getSnapshot()).toEqual({ cardId: there.cardId, componentId: there.componentId })
    expect(harness.camera.getSnapshot()).toEqual(cameraHere)
    harness.shownCanvas.set(CANVAS_ID)
    expect(model.openChoice.getSnapshot()).toBeUndefined()
    expect(model.cards.getSnapshot().map(card => card.id)).toEqual([here.cardId])
    expect(model.focused.getSnapshot()).toEqual({ cardId: here.cardId, componentId: committed.componentId })
    expect(model.maximized.getSnapshot()).toBe(here.cardId)
    harness.shownCanvas.set(other)
    expect(model.focused.getSnapshot()).toEqual({ cardId: there.cardId, componentId: there.componentId })
    expect(model.maximized.getSnapshot()).toBeUndefined()
  })

  it('comes back to the card focused where a canvas was left: at start, and on a canvas not shown yet (C7)', () => {
    const other = brandString<CanvasId>('canvas-2')
    const left = sameNoteCard('left', 'l')
    const leftThere = sameNoteCard('left-there', 'm', { canvasId: other })
    const closed = sameNoteCard('closed', 'n', { canvasId: brandString<CanvasId>('canvas-3'), status: 'closed' })
    const viewOn = (id: CanvasId, focusCardId: CardId) => ({
      id, name: id, color: 'purple', order: 0, status: 'open' as const, view: { camera: { x: 0, y: 0, zoom: 1 }, focusCardId },
    })
    const harness = noteHarness({
      snapshot: {
        canvases: [viewOn(CANVAS_ID, left.card.id), viewOn(other, leftThere.card.id), viewOn(brandString<CanvasId>('canvas-3'), closed.card.id)],
        cards: [left.card, leftThere.card, closed.card],
        components: [left.component, leftThere.component, closed.component],
      },
    })
    const { model } = harness
    expect(model.focused.getSnapshot()).toEqual(left.target)
    expect(model.focusedCardOn(CANVAS_ID)).toBe(left.card.id)
    harness.shownCanvas.set(other)
    expect(model.focused.getSnapshot()).toEqual(leftThere.target)
    expect(model.focusedCardOn(CANVAS_ID)).toBe(left.card.id)
    expect(model.focusedCardOn(other)).toBe(leftThere.card.id)
    harness.shownCanvas.set(brandString<CanvasId>('canvas-3'))
    expect(model.focused.getSnapshot()).toBeUndefined()
  })

  it('lists what the tabs of a canvas\'s open cards have not finished, as their kind says, on that canvas only (C7)', () => {
    const other = brandString<CanvasId>('canvas-2')
    const dirty = sameNoteCard('dirty', 'dirty', { canvasId: other })
    const clean = sameNoteCard('clean', 'clean', { canvasId: other })
    const closed = sameNoteCard('closed', 'dirty', { canvasId: other, status: 'closed' })
    const shown = sameNoteCard('shown', 'dirty')
    const records = [dirty, clean, closed, shown]
    const harness = canvasHarness({
      snapshot: { canvases: [], cards: records.map(record => record.card), components: records.map(record => record.component) },
    })
    harness.model.registerType(testNoteType({
      unfinished: ref => ({
        getSnapshot: () => ref.state.note === 'dirty' ? { kind: 'unsaved', detail: '3 changes' } : undefined,
        subscribe: () => () => {},
      }),
    }))
    const work = { kind: 'unsaved', detail: '3 changes' }
    expect(harness.model.unfinishedOn(other)).toEqual([{ ...dirty.target, work }])
    expect(harness.model.unfinishedOn(CANVAS_ID)).toEqual([{ ...shown.target, work }])
  })

  it('tells whether a scene can open as types come and go', () => {
    const { model } = canvasHarness()
    const canOpen = model.canOpen(openRequest('s1'))
    const seen: boolean[] = []
    const unsubscribe = canOpen.subscribe(() => { seen.push(canOpen.getSnapshot()) })
    expect(canOpen.getSnapshot()).toBe(false)
    const release = model.registerType(testNoteType())
    release()
    unsubscribe()
    expect(seen).toEqual([true, false])
  })
})

describe('cards inside the canvas range (S14, C8)', () => {
  const screen = { left: 0, top: 0, right: 1000, bottom: 800 }

  it('pushes a card the user puts down by the bottom edge of one screen wholly inside it', async () => {
    const harness = noteHarness({ extent: { mode: 'fixed', bounds: screen } })
    const result = placeOf(await harness.model.createCard({ pointer: { x: 500, y: 790 }, userInitiated: true }))
    expect(cardOf(harness, result.cardId)).toMatchObject({ x: 500 - GRID_CARD_SIZE.w / 2, y: screen.bottom - GRID_CARD_SIZE.h })
  })

  it('opens a card beside its source in the row below where a range that grows down ends the row', async () => {
    const harness = noteHarness({ extent: { mode: 'down', bounds: { left: 0, right: 700 } } })
    const first = placeOf(await harness.model.createCard({ at: { x: 0, y: 0 }, userInitiated: false }))
    const next = placeOf(await harness.model.createCard({
      near: first.cardId, first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'x' } }, userInitiated: false,
    }))
    expect(cardOf(harness, next.cardId)).toMatchObject({ x: 0, y: GRID_CARD_SIZE.h + 12 })
  })

  it('plans where cards outside a new range go and moves them in one write, one that lies over cards on top', async () => {
    const harness = noteHarness()
    const first = placeOf(await harness.model.createCard({ at: { x: 0, y: 0 }, userInitiated: false }))
    const outside = placeOf(await harness.model.createCard({ at: { x: 600, y: 0 }, userInitiated: false }))
    const range = { canvasId: CANVAS_ID, extent: harness.extent.getSnapshot() }
    expect(harness.model.planFitInto(range, { left: 0, top: 0, right: 2000, bottom: 2000 })).toEqual([])
    const roomy = harness.model.planFitInto(range, { left: 0, top: 0, right: 900, bottom: 800 })
    expect(roomy).toEqual([{ id: outside.cardId, rect: { x: 0, y: GRID_CARD_SIZE.h + 12, ...GRID_CARD_SIZE }, isOnTop: false }])
    const cramped = harness.model.planFitInto(range, { left: 0, top: 0, right: 900, bottom: 400 })
    expect(cramped).toEqual([{ id: outside.cardId, rect: { x: 900 - GRID_CARD_SIZE.w, y: 0, ...GRID_CARD_SIZE }, isOnTop: true }])
    const sentBefore = harness.sent.length
    const topBefore = Math.max(cardOf(harness, first.cardId)?.z ?? 0, cardOf(harness, outside.cardId)?.z ?? 0)
    await harness.model.moveCards(CANVAS_ID, cramped)
    expect(harness.sent.length - sentBefore).toBe(1)
    expect(cardOf(harness, outside.cardId)).toMatchObject({ x: 900 - GRID_CARD_SIZE.w, y: 0, z: topBefore + 1 })
  })
})

describe('cards on a range that follows the window, drawn to scale (S14 五, C8b)', () => {
  const base = { left: 0, top: 0, right: 1000, bottom: 800 }
  const fixedTo = (right: number, bottom: number) => ({ mode: 'fixed', bounds: { left: 0, top: 0, right, bottom }, base }) as const
  const drawnOf = (harness: ReturnType<typeof canvasHarness>, cardId: CardId) =>
    harness.model.drawn.getSnapshot().find(card => card.record.id === cardId)?.rect

  it('draws the cards scaled as the window shrinks, never under the least card, and as stored once it is back', async () => {
    const harness = noteHarness({ extent: fixedTo(1000, 800) })
    const far = placeOf(await harness.model.createCard({ at: { x: 500, y: 400 }, userInitiated: false }))
    const stored = cardOf(harness, far.cardId)
    expect(drawnOf(harness, far.cardId)).toEqual({ x: 500, y: 400, ...GRID_CARD_SIZE })
    harness.extent.set(fixedTo(600, 480))
    expect(drawnOf(harness, far.cardId)).toEqual({ x: 300, y: 240, w: GRID_CARD_SIZE.w * 0.6, h: GRID_CARD_SIZE.h * 0.6 })
    expect(harness.model.cards.getSnapshot()[0]?.rect).toEqual(drawnOf(harness, far.cardId))
    harness.extent.set(fixedTo(400, 320))
    expect(drawnOf(harness, far.cardId)).toEqual({ x: 200, y: 160, ...DEFAULT_MIN_SIZE })
    // Only drawn so: the record never changes, and the window dragged back draws it as stored again.
    expect(cardOf(harness, far.cardId)).toBe(stored)
    harness.extent.set(fixedTo(1000, 800))
    expect(drawnOf(harness, far.cardId)).toEqual({ x: 500, y: 400, ...GRID_CARD_SIZE })
  })

  it('stores a drag, a resize and a new card made on a scaled range back from the scale', async () => {
    const harness = noteHarness({ extent: fixedTo(500, 400) })
    const card = placeOf(await harness.model.createCard({ pointer: { x: 250, y: 20 }, userInitiated: true }))
    // A new card is drawn at its own size where the user clicked; stored for the range it was laid out in.
    expect(drawnOf(harness, card.cardId)).toEqual({ x: 250 - GRID_CARD_SIZE.w / 2, y: 1, ...GRID_CARD_SIZE })
    expect(cardOf(harness, card.cardId)).toMatchObject({ x: 20, y: 2, w: GRID_CARD_SIZE.w * 2, h: GRID_CARD_SIZE.h * 2 })
    await harness.model.moveCard(card.cardId, { x: 20, y: 30 })
    expect(cardOf(harness, card.cardId)).toMatchObject({ x: 40, y: 60, w: GRID_CARD_SIZE.w * 2 })
    await harness.model.moveCard(card.cardId, { w: 300 })
    expect(cardOf(harness, card.cardId)).toMatchObject({ x: 40, w: 600 })
    expect(drawnOf(harness, card.cardId)).toMatchObject({ x: 20, y: 30, w: 300 })
  })
})

describe('new cards and components', () => {
  it.each([{ x: 400, y: 300 }, { x: 313, y: 12 }])('opens a new card with one grid tab, its header centred where the user clicked: %j', async (pointer) => {
    const harness = noteHarness()
    const result = placeOf(await harness.model.createCard({ pointer, userInitiated: true }))
    expect(cardOf(harness, result.cardId)).toMatchObject({
      x: pointer.x - GRID_CARD_SIZE.w / 2, y: pointer.y - 19, ...GRID_CARD_SIZE, status: 'open', selected: result.componentId,
    })
    expect(harness.model.component(result.componentId)).toMatchObject({ kind: GRID_KIND, state: null })
    expect(harness.sent).toHaveLength(1)
    // Its first icon takes the keyboard (卡片实现规格 10.1).
    expect(harness.model.focusRequestOf(result.componentId).getSnapshot().seq).toBe(1)
  })

  it('lays a card the user puts on another card over it, on top, instead of moving it aside', async () => {
    const harness = noteHarness()
    const below = placeOf(await harness.model.createCard({ at: { x: 0, y: 0 }, userInitiated: false }))
    const above = placeOf(await harness.model.createCard({ pointer: { x: 240, y: 19 }, userInitiated: true }))
    expect(cardOf(harness, above.cardId)).toMatchObject({ x: 0, y: 0 })
    expect(cardOf(harness, above.cardId)?.z).toBeGreaterThan(cardOf(harness, below.cardId)?.z ?? 0)
  })

  it('places a new card beside the card it is created near', async () => {
    const harness = noteHarness()
    const first = placeOf(await harness.model.createCard({ userInitiated: false }))
    const next = placeOf(await harness.model.createCard({ near: first.cardId, first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'x' } }, userInitiated: false }))
    expect(cardOf(harness, next.cardId)).toMatchObject({ x: 12 + GRID_CARD_SIZE.w + 12, y: 12 })
  })

  it('holds a pending card while init runs, lets other cards through, then commits', async () => {
    const harness = noteHarness()
    const { model } = harness
    const init = Promise.withResolvers<{ note: string } | undefined>()
    const pending = model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init: () => init.promise }, userInitiated: true })
    await settle()
    const drawn = model.drawn.getSnapshot()
    expect(drawn).toHaveLength(1)
    expect(drawn[0]?.record.status).toBe('pending')
    expect(drawn[0]?.tabs[0]?.kind).toBe('placeholder')
    expect(model.cards.getSnapshot()).toEqual([])
    const other = await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'other' } }, userInitiated: false })
    expect(other.status).toBe('opened')
    init.resolve({ note: 'made' })
    const result = await pending
    expect(result.status).toBe('opened')
    if (result.status !== 'opened') return
    expect(cardOf(harness, result.cardId)?.status).toBe('open')
    expect(model.drawn.getSnapshot().every(card => card.tabs.every(tab => tab.kind === 'component'))).toBe(true)
  })

  it('withdraws the placeholder and its new card when init gives up', async () => {
    const harness = noteHarness()
    const { model } = harness
    expect(await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init: async () => undefined }, userInitiated: true }))
      .toEqual({ status: 'cancelled' })
    await settle()
    expect(harness.records.getSnapshot().cards.size).toBe(0)
    expect(model.drawn.getSnapshot()).toEqual([])
    expect(model.focused.getSnapshot()).toBeUndefined()
  })

  it('keeps the tab and its new card when init fails, until the user closes it (没建成，请重试)', async () => {
    const harness = noteHarness()
    const { model } = harness
    const failure = new Error('no session')
    await expect(model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init: async () => { throw failure } }, userInitiated: true }))
      .rejects.toBe(failure)
    const tab = placeholderTab(harness)
    expect(tab.failed).toBe(true)
    expect(model.focused.getSnapshot()?.componentId).toBe(tab.placeholder.id)
    expect([...harness.records.getSnapshot().cards.values()].map(card => card.status)).toEqual(['pending'])
    await model.close(tab.placeholder.id)
    await settle()
    expect(harness.records.getSnapshot().cards.size).toBe(0)
    expect(model.drawn.getSnapshot()).toEqual([])
    expect(model.focused.getSnapshot()).toBeUndefined()
  })

  it('drops a late init result after the card was closed, and does not bring it back', async () => {
    const harness = noteHarness()
    const { model } = harness
    const init = Promise.withResolvers<{ note: string }>()
    let signal: AbortSignal | undefined
    const pending = model.createCard({
      first: { kind: TEST_NOTE_KIND, mode: 'init', init: (given) => { signal = given; return init.promise } }, userInitiated: true,
    })
    await settle()
    const [card] = model.drawn.getSnapshot()
    if (card === undefined) throw new Error('no card')
    // The header's × closes the card the user sees, even while its first tab is still waiting.
    expect(await model.close(card.record.id)).toBe(true)
    expect(signal?.aborted).toBe(true)
    expect(model.drawn.getSnapshot()).toEqual([])
    expect(model.focused.getSnapshot()).toBeUndefined()
    expect(await model.close(card.record.id)).toBe(false)
    let isAnswered = false
    void pending.then(() => { isAnswered = true })
    await settle()
    expect(isAnswered).toBe(false)
    init.resolve({ note: 'late' })
    expect(await pending).toEqual({ status: 'cancelled' })
    expect(harness.records.getSnapshot().components.size).toBe(0)
    expect(harness.records.getSnapshot().cards.size).toBe(0)
  })

  it('withdraws a waiting tab closed by its placeholder id, and answers once its init finished', async () => {
    const harness = noteHarness()
    const { model } = harness
    const init = Promise.withResolvers<{ note: string }>()
    let signal: AbortSignal | undefined
    const pending = model.createCard({
      first: { kind: TEST_NOTE_KIND, mode: 'init', init: (given) => { signal = given; return init.promise } }, userInitiated: true,
    })
    await settle()
    const [tab] = model.drawn.getSnapshot()[0]?.tabs ?? []
    if (tab?.kind !== 'placeholder') throw new Error('no placeholder')
    expect(await model.close(tab.placeholder.id)).toBe(true)
    expect(signal?.aborted).toBe(true)
    init.resolve({ note: 'late' })
    expect(await pending).toEqual({ status: 'cancelled' })
    expect(harness.records.getSnapshot().cards.size).toBe(0)
  })

  it('keeps a closed waiting card gone when its init fails late', async () => {
    const harness = noteHarness()
    const { model } = harness
    const init = Promise.withResolvers<{ note: string }>()
    const pending = model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init: () => init.promise }, userInitiated: true })
    await settle()
    const [card] = model.drawn.getSnapshot()
    if (card === undefined) throw new Error('no card')
    expect(await model.close(card.record.id)).toBe(true)
    init.reject(new Error('late failure'))
    expect(await pending).toEqual({ status: 'cancelled' })
    expect(model.drawn.getSnapshot()).toEqual([])
    expect(harness.records.getSnapshot().cards.size).toBe(0)
  })

  it('answers cancelled to an init that fails after its placeholder is gone', async () => {
    const { model } = noteHarness()
    const init = Promise.withResolvers<{ note: string }>()
    const pending = model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init: () => init.promise }, userInitiated: false })
    await settle()
    const [card] = model.drawn.getSnapshot()
    const [tab] = card?.tabs ?? []
    if (tab?.kind !== 'placeholder') throw new Error('no placeholder')
    await model.close(tab.placeholder.id)
    const failure = new Error('late failure')
    init.reject(failure)
    expect(await pending).toEqual({ status: 'cancelled' })
  })

  it('opens one component when the same target is created twice at once', async () => {
    const harness = noteHarness()
    const { model } = harness
    const first = model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init: async () => ({ note: 'same' }) }, userInitiated: false })
    const second = model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init: async () => ({ note: 'same' }) }, userInitiated: true })
    const [one, two] = await Promise.all([first, second])
    expect(one.status).toBe('opened')
    expect(two).toEqual({ ...one, status: 'revealed' })
    await settle()
    expect(harness.records.getSnapshot().cards.size).toBe(1)
    expect(harness.records.getSnapshot().components.size).toBe(1)
  })

  it('adds a grid tab after the last tab, shows it and gives it the keyboard', async () => {
    const harness = noteHarness()
    const { model } = harness
    const opened = placeOf(await model.open(openRequest('a'), { userInitiated: false }))
    const grid = placeOf(await model.addGridTab(opened.cardId))
    expect(grid.cardId).toBe(opened.cardId)
    expect(model.drawn.getSnapshot()[0]?.tabs.map(tab => tab.kind === 'component' ? tab.record.kind : 'placeholder'))
      .toEqual([TEST_NOTE_KIND, GRID_KIND])
    expect(cardOf(harness, opened.cardId)?.selected).toBe(grid.componentId)
    expect(model.focused.getSnapshot()).toEqual(grid)
    expect(model.focusRequestOf(grid.componentId).getSnapshot().seq).toBe(1)
    expect(await model.addGridTab(brandString<CardId>('missing'))).toEqual({ status: 'rejected', reason: 'invalid-target' })
  })

  it('turns a grid tab into the picked kind where it is, in one write, keeping the card as it is', async () => {
    const harness = noteHarness()
    const { model } = harness
    const opened = placeOf(await model.open(openRequest('a'), { userInitiated: false }))
    const grid = placeOf(await model.addGridTab(opened.cardId))
    await model.addComponent(opened.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'last' } }, { userInitiated: false })
    await model.selectTab(opened.cardId, grid.componentId)
    const before = cardOf(harness, opened.cardId)
    const writes = harness.sent.length
    const turned = placeOf(await model.convertGrid(grid.componentId, TEST_NOTE_KIND))
    // The test note's start gives { note: 'initial' } (support/test-note.client.ts).
    expect(model.component(turned.componentId)).toMatchObject({ kind: TEST_NOTE_KIND, state: { note: 'initial' } })
    expect(model.component(grid.componentId)).toBeUndefined()
    expect(model.drawn.getSnapshot()[0]?.tabs.map(tab => tab.kind === 'component' ? tab.record.id : 'placeholder'))
      .toEqual([opened.componentId, turned.componentId, expect.any(String)])
    expect(harness.sent.slice(writes).map(write => write.map(sentLabel))).toEqual([['component:', 'close-tab:', 'card-patch:']])
    expect(cardOf(harness, opened.cardId))
      .toMatchObject({ x: before?.x, y: before?.y, w: before?.w, h: before?.h, selected: turned.componentId })
    expect(model.focused.getSnapshot()).toEqual(turned)
  })

  it('shows the tab being made in the grid tab\'s place, with the grid tab hidden, and gives the grid back when start gives nothing', async () => {
    const harness = canvasHarness()
    const made = Promise.withResolvers<{ note: string } | undefined>()
    let context: ComponentCreateContext | undefined
    harness.model.registerType(testNoteType({ start: (given) => { context = given; return made.promise } }))
    const { model } = harness
    const grid = placeOf(await model.createCard({ userInitiated: true }))
    const turning = model.convertGrid(grid.componentId, TEST_NOTE_KIND)
    await settle()
    const [tab] = model.drawn.getSnapshot()[0]?.tabs ?? []
    if (tab?.kind !== 'placeholder') throw new Error('no placeholder')
    expect(model.drawn.getSnapshot()[0]?.tabs).toHaveLength(1)
    expect(model.drawn.getSnapshot()[0]?.selected).toBe(tab.placeholder.id)
    expect(context).toMatchObject({ canvasId: CANVAS_ID, cardId: grid.cardId, host: LOCAL_HOST, near: grid.componentId })
    expect(context?.signal).toBe(tab.placeholder.controller.signal)
    // A second pick before the first is made finds the grid tab taken.
    expect(await model.convertGrid(grid.componentId, TEST_NOTE_KIND)).toEqual({ status: 'rejected', reason: 'invalid-target' })
    made.resolve(undefined)
    expect(await turning).toEqual({ status: 'cancelled' })
    expect(model.drawn.getSnapshot()[0]?.tabs).toEqual([{ kind: 'component', record: model.component(grid.componentId) }])
    expect(model.drawn.getSnapshot()[0]?.selected).toBe(grid.componentId)
  })

  it('keeps a tab whose start failed, says so, and makes it on a retry', async () => {
    const harness = canvasHarness()
    const attempts = [Promise.withResolvers<{ note: string }>(), Promise.withResolvers<{ note: string }>()]
    let attempt = 0
    harness.model.registerType(testNoteType({ start: () => attempts[attempt++]?.promise ?? Promise.reject(new Error('no more')) }))
    const { model } = harness
    const grid = placeOf(await model.createCard({ userInitiated: true }))
    const turning = model.convertGrid(grid.componentId, TEST_NOTE_KIND)
    await settle()
    attempts[0]?.reject(new Error('Host down'))
    await expect(turning).rejects.toThrow('Host down')
    const [failed] = model.drawn.getSnapshot()[0]?.tabs ?? []
    if (failed?.kind !== 'placeholder') throw new Error('no placeholder')
    expect(failed.failed).toBe(true)
    expect(model.hasFailedStart(failed.placeholder.id)).toBe(true)
    expect(model.focused.getSnapshot()?.componentId).toBe(failed.placeholder.id)
    model.retryStart(failed.placeholder.id)
    expect(model.hasFailedStart(failed.placeholder.id)).toBe(false)
    expect(model.drawn.getSnapshot()[0]?.tabs[0]).toMatchObject({ kind: 'placeholder', failed: false })
    attempts[1]?.resolve({ note: 'made' })
    await settle()
    const [made] = model.drawn.getSnapshot()[0]?.tabs ?? []
    expect(made).toMatchObject({ kind: 'component', record: { kind: TEST_NOTE_KIND, state: { note: 'made' } } })
    expect(model.component(grid.componentId)).toBeUndefined()
    // A retry of a tab that did not fail, or is gone, does nothing.
    model.retryStart(failed.placeholder.id)
    expect(attempt).toBe(2)
  })

  it('closes the grid tab with the tab being made in its place', async () => {
    const harness = canvasHarness()
    const made = Promise.withResolvers<{ note: string }>()
    harness.model.registerType(testNoteType({ start: () => made.promise }))
    const { model } = harness
    const opened = placeOf(await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false }))
    const grid = placeOf(await model.addGridTab(opened.cardId))
    const turning = model.convertGrid(grid.componentId, TEST_NOTE_KIND)
    await settle()
    const tab = model.drawn.getSnapshot()[0]?.tabs[1]
    if (tab?.kind !== 'placeholder') throw new Error('no placeholder')
    expect(await model.close(tab.placeholder.id)).toBe(true)
    await settle()
    expect(model.component(grid.componentId)).toBeUndefined()
    expect(model.drawn.getSnapshot()[0]?.tabs).toHaveLength(1)
    made.resolve({ note: 'late' })
    expect(await turning).toEqual({ status: 'cancelled' })
    expect(model.drawn.getSnapshot()[0]?.tabs).toHaveLength(1)
  })

  it('offers only the kinds a grid lists, by order then name, and turns only a grid tab into them', async () => {
    const harness = noteHarness()
    const { model, registry } = harness
    registry.register(testNoteType({ kind: 'openatelier.test-early' as never, implementation: 'early', label: () => 'B', order: 5 }))
    registry.register(testNoteType({ kind: 'openatelier.test-same' as never, implementation: 'same', label: () => 'A', order: 20 }))
    registry.register(testNoteType({ kind: 'openatelier.test-hidden' as never, implementation: 'hidden', inGrid: false }))
    const { start: _start, ...withoutStart } = testNoteType({ kind: 'openatelier.test-bare' as never, implementation: 'bare' })
    registry.register(withoutStart)
    expect(registry.gridItems().map(type => type.kind)).toEqual(['openatelier.test-early', 'openatelier.test-same', TEST_NOTE_KIND])
    const opened = placeOf(await model.open(openRequest('a'), { userInitiated: false }))
    expect(await model.convertGrid(opened.componentId, TEST_NOTE_KIND)).toEqual({ status: 'rejected', reason: 'unsupported' })
    const grid = placeOf(await model.addGridTab(opened.cardId))
    expect(await model.convertGrid(grid.componentId, 'openatelier.test-hidden')).toEqual({ status: 'rejected', reason: 'unsupported' })
    expect(await model.convertGrid(grid.componentId, GRID_KIND)).toEqual({ status: 'rejected', reason: 'unsupported' })
  })

  it('reveals content already on the canvas when the start picks it, and gives the grid tab back', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType({ start: () => ({ note: 'picked' }) }))
    const { model } = harness
    const existing = placeOf(await model.open(openRequest('picked'), { userInitiated: false }))
    const grid = placeOf(await model.createCard({ userInitiated: true }))
    expect(await model.convertGrid(grid.componentId, TEST_NOTE_KIND)).toEqual({ ...existing, status: 'revealed' })
    expect(model.component(grid.componentId)).toMatchObject({ kind: GRID_KIND })
  })

  it('gives the grid tab back when the start\'s answer does not fit the kind', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType({ start: () => ({ note: 3 }) as never }))
    const grid = placeOf(await harness.model.createCard({ userInitiated: false }))
    expect(await harness.model.convertGrid(grid.componentId, TEST_NOTE_KIND)).toEqual({ status: 'rejected', reason: 'invalid-target' })
    expect(harness.model.drawn.getSnapshot()[0]?.tabs).toMatchObject([{ kind: 'component', record: { kind: GRID_KIND } }])
  })

  it('refuses unknown kinds, bad states and closed or missing cards', async () => {
    const harness = noteHarness()
    const { model } = harness
    const unknown = { kind: 'missing.kind', mode: 'state', state: {} } as never
    expect(await model.createCard({ first: unknown, userInitiated: false })).toEqual({ status: 'rejected', reason: 'unsupported' })
    expect(await model.createCard({ first: { kind: 'missing.kind', mode: 'init', init: async () => ({}) } as never, userInitiated: false }))
      .toEqual({ status: 'rejected', reason: 'unsupported' })
    expect(await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 1 } as never }, userInitiated: false }))
      .toEqual({ status: 'rejected', reason: 'invalid-target' })
    const missing = brandString<CardId>('missing')
    expect(await model.addComponent(missing, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, { userInitiated: false }))
      .toEqual({ status: 'rejected', reason: 'invalid-target' })
    expect(await model.addComponent(missing, { kind: TEST_NOTE_KIND, mode: 'init', init: async () => ({ note: 'a' }) }, { userInitiated: false }))
      .toEqual({ status: 'rejected', reason: 'invalid-target' })
    expect(await model.open(openRequest('s'), { userInitiated: false, card: missing })).toMatchObject({ status: 'opened' })
  })

  it('rejects when the write of a new card fails, and shows nothing of it', async () => {
    const harness = noteHarness()
    harness.failures.push(new Error('disk full'))
    await expect(harness.model.createCard({ userInitiated: false })).rejects.toThrow('disk full')
    expect(harness.model.drawn.getSnapshot()).toEqual([])
  })
})

describe('reveal and close', () => {
  async function twoTabs() {
    const harness = noteHarness()
    const first = await harness.model.open(openRequest('a'), { userInitiated: true })
    if (first.status !== 'opened') throw new Error('not opened')
    const second = await harness.model.open(openRequest('b'), { userInitiated: true, card: first.cardId })
    if (second.status !== 'opened') throw new Error('not opened')
    return { harness, cardId: first.cardId, a: first.componentId, b: second.componentId }
  }

  it('closes the selected tab, selects the next one and keeps the focus in the card', async () => {
    const { harness, cardId, a, b } = await twoTabs()
    const { model } = harness
    expect(cardOf(harness, cardId)?.selected).toBe(b)
    expect(await model.close(b)).toBe(true)
    expect(cardOf(harness, cardId)?.selected).toBe(a)
    expect(model.focused.getSnapshot()).toEqual({ cardId, componentId: a })
    expect(await model.close(a)).toBe(true)
    expect(cardOf(harness, cardId)).toMatchObject({ status: 'closed', closedAt: 1000 })
    expect(model.focused.getSnapshot()).toBeUndefined()
    expect(await model.close(cardId)).toBe(false)
    expect(await model.close(brandString<CardId>('missing'))).toBe(false)
  })

  it('closes a card with its tabs kept, and reopens it in place or further right', async () => {
    const { harness, cardId, a } = await twoTabs()
    const { model } = harness
    expect(await model.close(cardId)).toBe(true)
    expect(model.cards.getSnapshot()[0]).toMatchObject({ status: 'closed', componentIds: [a, expect.any(String)] })
    expect(model.drawn.getSnapshot()).toEqual([])
    expect(await model.reveal(a, { userInitiated: true, focus: true })).toEqual({ status: 'revealed', cardId, componentId: a })
    expect(cardOf(harness, cardId)).toMatchObject({ status: 'open', x: 12, selected: a })
    expect(cardOf(harness, cardId)?.closedAt).toBeUndefined()
    expect(model.focusRequestOf(a).getSnapshot().seq).toBe(2)
    await model.close(cardId)
    await model.createCard({ at: { x: 12, y: 12 }, userInitiated: false })
    await model.reveal(cardId, { userInitiated: false, focus: false })
    expect(cardOf(harness, cardId)?.x).toBe(12 + GRID_CARD_SIZE.w + 12)
  })

  it('leaves the camera alone when the user opens or goes to a card in the window, and centres it only when aimed at (owner 2026-12-23)', async () => {
    const harness = noteHarness()
    const { model, camera } = harness
    const first = placeOf(await model.open(openRequest('s1'), { userInitiated: true }))
    await model.open(openRequest('s2'), { userInitiated: true })
    const arranged = camera.getSnapshot()
    expect(await model.open(openRequest('s1'), { userInitiated: true })).toEqual({ ...first, status: 'revealed' })
    await model.reveal(first.cardId, { userInitiated: true, focus: true })
    await model.reveal(first.componentId, { userInitiated: true, focus: true })
    expect(model.focused.getSnapshot()).toEqual({ cardId: first.cardId, componentId: first.componentId })
    expect(camera.getSnapshot()).toBe(arranged)
    await model.aimAt(first.cardId)
    const card = cardOf(harness, first.cardId)
    const area = harness.area.getSnapshot()
    expect(camera.getSnapshot()).toEqual({
      x: (card?.x ?? 0) + (card?.w ?? 0) / 2 - area.width / 2, y: (card?.y ?? 0) + (card?.h ?? 0) / 2 - area.height / 2, zoom: 1,
    })
  })

  it('reveals a grid card through its grid tab, and refuses an old card with no tab and what is not there', async () => {
    const harness = noteHarness()
    const grid = placeOf(await harness.model.createCard({ userInitiated: false }))
    expect(await harness.model.reveal(grid.cardId, { userInitiated: true, focus: true })).toEqual({ ...grid, status: 'revealed' })
    await harness.model.close(grid.cardId)
    expect(await harness.model.reveal(grid.cardId, { userInitiated: false, focus: false })).toEqual({ ...grid, status: 'revealed' })
    expect(cardOf(harness, grid.cardId)?.status).toBe('open')
    // Cards are made with a grid tab; an old card without a tab is not repaired (负责人 12-17).
    const bare: CardRecord = { id: brandString<CardId>('bare'), canvasId: CANVAS_ID, x: 900, y: 0, w: 300, h: 200, z: 9, status: 'open' }
    harness.external({ type: 'card', value: bare })
    expect(await harness.model.reveal(bare.id, { userInitiated: true, focus: true })).toEqual({ status: 'rejected', reason: 'invalid-target' })
    expect(await harness.model.reveal(brandString<CardId>('missing'), { userInitiated: true, focus: true }))
      .toEqual({ status: 'rejected', reason: 'invalid-target' })
  })

  it('reveals a card through its selected tab and leaves an unchanged card unwritten', async () => {
    const { harness, cardId, b } = await twoTabs()
    const writes = harness.sent.length
    expect(await harness.model.reveal(cardId, { userInitiated: false, focus: true })).toEqual({ status: 'revealed', cardId, componentId: b })
    expect(harness.sent).toHaveLength(writes)
  })

  it('selects the next tab after closing one in the middle', async () => {
    const { harness, cardId, a, b } = await twoTabs()
    const third = await harness.model.open(openRequest('c'), { userInitiated: false, card: cardId })
    if (third.status !== 'opened') throw new Error('not opened')
    await harness.model.selectTab(cardId, b)
    await harness.model.close(b)
    expect(cardOf(harness, cardId)?.selected).toBe(third.componentId)
    expect(harness.model.cards.getSnapshot()[0]?.componentIds).toEqual([a, third.componentId])
  })

  it('reopens a closed card when its content is opened again', async () => {
    const { harness, cardId, a } = await twoTabs()
    await harness.model.close(cardId)
    expect(await harness.model.open(openRequest('a'), { userInitiated: false })).toEqual({ status: 'revealed', cardId, componentId: a })
    expect(cardOf(harness, cardId)?.status).toBe('open')
  })

  it('marks a queued close as closing until it runs', async () => {
    const { harness, cardId, a } = await twoTabs()
    const closing = harness.model.close(a)
    expect(harness.model.isClosing({ cardId, componentId: a })).toBe(true)
    await closing
    expect(harness.model.isClosing({ cardId, componentId: a })).toBe(false)
    const card = harness.model.close(cardId)
    expect(harness.model.isClosing({ cardId, componentId: a })).toBe(true)
    await card
  })
})

describe('focus, tabs and edits', () => {
  it('asks for the keyboard only on header and tab clicks, and remembers what the body took', async () => {
    const harness = noteHarness()
    const opened = await harness.model.open(openRequest('a'), { userInitiated: false })
    if (opened.status !== 'opened') throw new Error('not opened')
    const target = { cardId: opened.cardId, componentId: opened.componentId }
    const requests = harness.model.focusRequestOf(opened.componentId)
    harness.model.focus(target, false)
    expect(requests.getSnapshot()).toEqual({ seq: 0, taken: 0 })
    harness.model.focus(target, true)
    expect(requests.getSnapshot()).toEqual({ seq: 1, taken: 0 })
    harness.model.focusTaken(opened.componentId, 1)
    harness.model.focusTaken(opened.componentId, 1)
    harness.model.focusTaken(opened.componentId, 5)
    expect(requests.getSnapshot()).toEqual({ seq: 1, taken: 1 })
    harness.model.focus(target, true)
    harness.model.focusTaken(opened.componentId, 2)
    harness.model.focusTaken(opened.componentId, 1)
    expect(requests.getSnapshot()).toEqual({ seq: 2, taken: 2 })
    expect(harness.model.focusRequestOf(opened.componentId)).toBe(requests)
    harness.model.focus(undefined, true)
    expect(harness.model.focused.getSnapshot()).toBeUndefined()
  })

  it('gives up a keyboard request the focus has left, so a body mounting later does not take the keyboard back', async () => {
    const harness = noteHarness()
    const first = await harness.model.open(openRequest('a'), { userInitiated: false })
    const second = await harness.model.open(openRequest('b'), { userInitiated: false })
    if (first.status !== 'opened' || second.status !== 'opened') throw new Error('not opened')
    const firstRequests = harness.model.focusRequestOf(first.componentId)
    const secondRequests = harness.model.focusRequestOf(second.componentId)
    harness.model.focus({ cardId: first.cardId, componentId: first.componentId }, true)
    expect(firstRequests.getSnapshot()).toEqual({ seq: 1, taken: 0 })
    harness.model.focus({ cardId: second.cardId, componentId: second.componentId }, true)
    expect(firstRequests.getSnapshot()).toEqual({ seq: 1, taken: 1 })
    expect(secondRequests.getSnapshot()).toEqual({ seq: 1, taken: 0 })
    harness.model.focus(undefined, false)
    expect(secondRequests.getSnapshot()).toEqual({ seq: 1, taken: 1 })
  })

  it('raises a focused card above the others once', async () => {
    const harness = noteHarness()
    const first = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false })
    await harness.model.createCard({ userInitiated: false })
    if (first.status !== 'opened') throw new Error('not opened')
    const target = { cardId: first.cardId, componentId: first.componentId }
    harness.model.focus(target, false)
    await settle()
    expect(cardOf(harness, first.cardId)?.z).toBe(3)
    const writes = harness.sent.length
    harness.model.focus(target, false)
    harness.model.focus({ cardId: brandString<CardId>('gone'), componentId: first.componentId }, false)
    await settle()
    expect(harness.sent).toHaveLength(writes)
  })

  it('selects committed and placeholder tabs, ignoring tabs of other cards', async () => {
    const harness = noteHarness()
    const { model } = harness
    const opened = await model.open(openRequest('a'), { userInitiated: false })
    if (opened.status !== 'opened') throw new Error('not opened')
    void model.addComponent(opened.cardId, waitingNote().component, { userInitiated: false })
    await settle()
    const card = model.drawn.getSnapshot()[0]
    const placeholderTab = card?.tabs[1]
    if (placeholderTab?.kind !== 'placeholder') throw new Error('no placeholder')
    expect(card?.selected).toBe(placeholderTab.placeholder.id)
    await model.selectTab(opened.cardId, opened.componentId)
    expect(model.drawn.getSnapshot()[0]?.selected).toBe(opened.componentId)
    await model.selectTab(opened.cardId, placeholderTab.placeholder.id)
    expect(model.drawn.getSnapshot()[0]?.selected).toBe(placeholderTab.placeholder.id)
    const writes = harness.sent.length
    await model.selectTab(opened.cardId, opened.componentId)
    await model.selectTab(brandString<CardId>('other'), opened.componentId)
    expect(harness.sent).toHaveLength(writes)
  })

  it('moves cards and replaces state only when the kind accepts it', async () => {
    const harness = noteHarness()
    const opened = await harness.model.open(openRequest('a'), { userInitiated: false })
    if (opened.status !== 'opened') throw new Error('not opened')
    await harness.model.moveCard(opened.cardId, { x: 50, y: 60, w: 400, h: 300 })
    expect(cardOf(harness, opened.cardId)).toMatchObject({ x: 50, y: 60, w: 400, h: 300 })
    await harness.model.moveCard(brandString<CardId>('missing'), { x: 0, y: 0, w: 1, h: 1 })
    await expect(harness.model.setState(opened.componentId, { note: 'b' })).resolves.toEqual({ status: 'written' })
    expect(harness.model.components.getSnapshot()[0]?.state).toEqual({ note: 'b' })
    await expect(harness.model.setState(opened.componentId, { note: 2 })).rejects.toThrow('does not fit')
    await expect(harness.model.setState(brandString<ComponentId>('missing'), {}))
      .resolves.toEqual({ status: 'rejected', reason: 'missing' })
  })
})

describe('same content entering one card', () => {
  function pair(overrides: Parameters<typeof testNoteType>[0] = {}) {
    const present = sameNoteCard('target', 'shared')
    const incoming = sameNoteCard('source', 'shared', { linkGroups: ['source#all'] })
    const harness = canvasHarness({ snapshot: {
      canvases: [], cards: [present.card, incoming.card], components: [present.component, incoming.component],
    } })
    harness.model.registerType(testNoteType(overrides))
    return { ...harness, present, incoming }
  }

  it('merges a tab with an omitted host and one naming the client host explicitly', async () => {
    const present = sameNoteCard('target', 'shared')
    const incoming = sameNoteCard('source', 'shared')
    const { hostId: _host, ...local } = present.component
    const client = { ...incoming.component, hostId: brandString<HostId>('client') }
    const { model } = canvasHarness({ snapshot: {
      canvases: [], cards: [present.card, incoming.card], components: [local, client],
    } })
    model.registerType(testNoteType({ host: 'client', mergeSame: current => current }))
    await model.mergeTab(client.id, present.card.id)
    expect(model.cards.getSnapshot()[0]?.componentIds).toEqual([local.id])
    expect(model.focused.getSnapshot()).toEqual(present.target)
  })

  it.each(['incoming', 'kept'])('rejects the entire move when the %s state changes before settlement', async (side) => {
    const { model, present, incoming, records, echoes, externalWrite } = pair({ mergeSame: current => current })
    model.focus(incoming.target, false)
    await settle()
    const before = records.getSnapshot()
    const changed = side === 'incoming' ? incoming : present
    echoes.hold()
    externalWrite([{ type: 'component-state', id: changed.component.id, state: { note: 'other' } }])
    await expect(model.mergeCard(incoming.card.id, present.card.id)).rejects.toMatchObject({ code: OA_CANVAS_WRITE_REFUSED })
    expect(records.getSnapshot().components).toEqual(before.components)
    expect(records.getSnapshot().cards).toEqual(before.cards)
    expect(model.focused.getSnapshot()).toEqual(incoming.target)
    echoes.release()
    expect(model.component(changed.component.id)?.state).toEqual({ note: 'other' })
    expect(model.component(incoming.component.id)?.cardId).toBe(incoming.card.id)
  })

  it('keeps a concurrent rename and card move when both states still match', async () => {
    const { model, present, incoming, echoes, externalWrite, records } = pair({ mergeSame: current => current })
    echoes.hold()
    externalWrite([
      { type: 'component-alias', id: present.component.id, alias: 'renamed' },
      { type: 'card-patch', id: present.card.id, fields: { x: 237, w: 450 } },
    ])
    await model.mergeTab(incoming.component.id, present.card.id)
    echoes.release()
    expect(model.component(incoming.component.id)).toBeUndefined()
    expect(model.component(present.component.id)?.alias).toBe('renamed')
    expect(records.getSnapshot().cards.get(present.card.id)).toMatchObject({ x: 237, w: 450 })
  })

  it('rejects a queued merge after only the parent session changes', async () => {
    const present = sameNoteCard('target', 'shared')
    const incoming = sameNoteCard('source', 'shared')
    const state = { note: 'shared', target: { type: 'session', session: 'one', parent: 'old' } }
    const changed = { ...state, target: { ...state.target, parent: 'new' } }
    const report = recordingReport()
    const { model, failures, externalWrite } = canvasHarness({
      snapshot: {
        canvases: [], cards: [present.card, incoming.card],
        components: [{ ...present.component, state }, { ...incoming.component, state }],
      },
      waiting: { ...NOWHERE_WAITING, limit: 10, report },
    })
    model.registerType(testNoteType({
      state: z.object({ note: z.string(), target: z.object({ type: z.string(), session: z.string(), parent: z.string() }) }),
      identity: () => 'one', mergeSame: current => current,
    }))
    failures.push(unreachable())
    const pending = model.mergeTab(incoming.component.id, present.card.id)
    await settle()
    expect(model.component(incoming.component.id)).toBeUndefined()
    externalWrite([{ type: 'component-state', id: present.component.id, state: changed }])
    await expect(pending).rejects.toMatchObject({ code: OA_CANVAS_WRITE_REFUSED })
    expect(model.component(incoming.component.id)?.state).toEqual(state)
    expect(model.component(present.component.id)?.state).toEqual(changed)
    expect(report.told.map(([event]) => event)).toEqual(['refused', 'sent'])
  })

  it('keeps the original, selecting it and handing over the last tab’s link groups', async () => {
    const { model, present, incoming, records } = pair({ mergeSame: current => current })
    const kept = present.component.id
    const id = incoming.component.id
    const outgoing = model.focusRequestOf(id)
    const survivor = model.focusRequestOf(kept)
    expect(model.planIntoCard(incoming.card.id, [id], present.card.id, id)).toEqual({
      moved: [], merged: [{ incoming: id, kept }], shown: kept,
    })
    await model.mergeTab(id, present.card.id)
    expect(records.getSnapshot().cards.has(incoming.card.id)).toBe(false)
    expect(records.getSnapshot().cards.get(present.card.id)).toMatchObject({ selected: kept, linkGroups: ['source#all'] })
    expect(model.component(id)).toBeUndefined()
    expect(model.focusRequestOf(id)).not.toBe(outgoing)
    expect(model.focusRequestOf(kept)).toBe(survivor)
    expect(model.focused.getSnapshot()).toEqual(present.target)
  })

  it.each(['absent', 'declined', 'invalid', 'threw'])('keeps both tabs when the hook is %s', async (answer) => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    const mergeSame = () => {
      if (answer === 'threw') throw new Error('broken hook')
      if (answer === 'invalid') return { note: 'shared', unexpected: true }
      return undefined
    }
    const { model, present, incoming } = pair(answer === 'absent' ? {} : { mergeSame })
    const moved = model.focusRequestOf(incoming.component.id)
    await model.mergeTab(incoming.component.id, present.card.id)
    expect(model.focusRequestOf(incoming.component.id)).toBe(moved)
    expect(model.cards.getSnapshot()[0]?.componentIds).toEqual([present.component.id, incoming.component.id])
    if (answer === 'invalid' || answer === 'threw') {
      expect(report).toHaveBeenCalledWith(expect.any(String), TEST_NOTE_KIND, expect.anything())
    } else {
      expect(report).not.toHaveBeenCalled()
    }
    report.mockRestore()
  })

  it('restores the source and its focus if the write that would merge away its tab fails', async () => {
    const { model, present, incoming, failures } = pair({ mergeSame: current => current })
    const oldRequest = model.focusRequestOf(incoming.component.id)
    model.focus(incoming.target, false)
    await settle()
    failures.push(new Error('refused'))
    await expect(model.mergeTab(incoming.component.id, present.card.id)).rejects.toThrow('refused')
    expect(model.component(incoming.component.id)).toEqual(incoming.component)
    expect(model.focused.getSnapshot()).toEqual(incoming.target)
    const restored = model.focusRequestOf(incoming.component.id)
    expect(restored).not.toBe(oldRequest)
    expect(restored.getSnapshot()).toEqual({ seq: 1, taken: 0 })
  })

  it('applies a new state on a move and on a directed open in the same card', async () => {
    const { model, present, incoming } = pair({
      identity: () => 'same', mergeSame: (current, next) => ({ note: current.note + '/' + next.note }),
    })
    await model.mergeTab(incoming.component.id, present.card.id)
    expect(model.component(present.component.id)?.state).toEqual({ note: 'shared/shared' })
    const result = await model.open(openRequest('again'), { card: present.card.id, alwaysNew: true, userInitiated: true })
    expect(result).toEqual({ status: 'revealed', ...present.target })
    expect(model.component(present.component.id)?.state).toEqual({ note: 'shared/shared/again' })
  })

  it('checks each merge against the state left by the preceding merge into a newly moved tab', async () => {
    const present = sameNoteCard('target', 'other')
    const first = sameNoteCard('source', 'a')
    const second = { ...sameNoteCard('second', 'b').component, cardId: first.card.id, order: 1 }
    const third = { ...sameNoteCard('third', 'c').component, cardId: first.card.id, order: 2 }
    const { model } = canvasHarness({ snapshot: {
      canvases: [], cards: [present.card, first.card], components: [present.component, first.component, second, third],
    } })
    model.registerType(testNoteType({
      identity: state => state.note === 'other' ? 'other' : 'shared',
      mergeSame: (current, next) => ({ note: current.note + next.note }),
    }))
    await model.mergeCard(first.card.id, present.card.id)
    expect(model.component(first.component.id)).toMatchObject({ cardId: present.card.id, state: { note: 'abc' } })
    expect(model.cards.getSnapshot()[0]?.componentIds).toEqual([present.component.id, first.component.id])
  })

  it('appends both neighbours in order and selects the survivor of the middle tab', async () => {
    const present = sameNoteCard('target', 'middle')
    const left = sameNoteCard('source', 'left')
    const middle = { ...sameNoteCard('middle', 'middle').component, cardId: left.card.id, order: 1 }
    const right = { ...sameNoteCard('right', 'right').component, cardId: left.card.id, order: 2 }
    const { model } = canvasHarness({ snapshot: {
      canvases: [], cards: [present.card, { ...left.card, selected: middle.id }],
      components: [present.component, left.component, middle, right],
    } })
    model.registerType(testNoteType({ mergeSame: current => current }))
    await model.mergeCard(left.card.id, present.card.id)
    expect(model.cards.getSnapshot()[0]).toMatchObject({
      componentIds: [present.component.id, left.component.id, right.id], selected: present.component.id,
    })
  })

  it('checks again on release when another tab arrived after the preview', async () => {
    const { model, present, incoming, externalWrite } = pair({ mergeSame: current => current })
    const id = incoming.component.id
    await expect(model.setState(present.component.id, { note: 'different' })).resolves.toEqual({ status: 'written' })
    expect(model.planIntoCard(incoming.card.id, [id], present.card.id, id).moved).toEqual([id])
    const arrived = { ...sameNoteCard('arrival', 'shared').component, cardId: present.card.id, order: 1 }
    externalWrite([{ type: 'component', value: arrived }])
    await settle()
    await model.mergeCard(incoming.card.id, present.card.id)
    expect(model.component(id)).toBeUndefined()
    expect(model.cards.getSnapshot()[0]?.selected).toBe(arrived.id)
  })
})

describe('published views', () => {
  it('counts only the requested kind across stored tabs, including a closed card on a recoverable canvas', () => {
    const other = brandString<CanvasId>('other')
    const here = sameNoteCard('here', 'first')
    const closed = sameNoteCard('closed', 'second', { canvasId: other, status: 'closed' })
    const grid = newComponentRecord({
      id: brandString<ComponentId>('grid'), cardId: here.card.id, order: 1, kind: GRID_KIND, state: null,
    })
    const { model } = noteHarness({ snapshot: {
      canvases: [{ id: other, name: 'Other', color: 'purple', order: 1, status: 'deleted', deletedAt: MEMORY_NOW }],
      cards: [here.card, closed.card],
      components: [here.component, closed.component, grid],
    } })
    expect(model.components.getSnapshot().map(item => item.id)).toEqual([here.component.id, grid.id])
    expect(model.storedComponentsOf(TEST_NOTE_KIND)).toEqual([
      { hostId: LOCAL_HOST, state: here.component.state, status: 'open' },
      { hostId: LOCAL_HOST, state: closed.component.state, status: 'closed' },
    ])
  })

  it('lists cards and components of this canvas only, with closed ones and unregistered kinds', async () => {
    const otherCanvas = { id: brandString<CardId>('elsewhere'), canvasId: brandString('other') as never, x: 0, y: 0, w: 10, h: 10, z: 0, status: 'open' as const }
    const card = { id: brandString<CardId>('here'), canvasId: CANVAS_ID, x: 0, y: 0, w: 10, h: 10, z: 0, status: 'open' as const }
    const orphan = newComponentRecord({ id: brandString<ComponentId>('k'), cardId: card.id, order: 0, kind: 'unknown.kind', state: null })
    const harness = canvasHarness({ snapshot: { canvases: [], cards: [card, otherCanvas], components: [orphan] } })
    expect(harness.model.cards.getSnapshot()).toEqual([{
      id: card.id, canvasId: CANVAS_ID, status: 'open', rect: { x: 0, y: 0, w: 10, h: 10 },
      componentIds: [orphan.id], selected: orphan.id, placed: true, z: 0,
    }])
    expect(harness.model.components.getSnapshot()).toEqual([{
      id: orphan.id, cardId: card.id, kind: 'unknown.kind', hostId: undefined, state: null, title: 'unknown.kind', status: 'open',
      openedFrom: undefined,
    }])
    expect(harness.model.currentCanvas.getSnapshot()).toBe(CANVAS_ID)
    const unsubscribe = harness.model.currentCanvas.subscribe(() => {})
    unsubscribe()
  })

  it('keeps snapshots identical while nothing they show changes', async () => {
    const harness = noteHarness()
    const seen: unknown[] = []
    const unsubscribe = harness.model.cards.subscribe(() => { seen.push(harness.model.cards.getSnapshot()) })
    const before = harness.model.drawn.getSnapshot()
    expect(harness.model.drawn.getSnapshot()).toBe(before)
    await harness.model.open(openRequest('a'), { userInitiated: false })
    const after = harness.model.cards.getSnapshot()
    harness.camera.set({ x: 1, y: 1, zoom: 1 })
    expect(harness.model.cards.getSnapshot()).toBe(after)
    unsubscribe()
    expect(seen.length).toBeGreaterThan(0)
  })
})

describe('edge cases of the open queue', () => {
  it('keeps going after a step throws, such as a state that is not JSON', async () => {
    const harness = canvasHarness()
    harness.model.registerType(testNoteType({ state: z.custom<{ note: string }>(() => true) }))
    await expect(harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'x', when: new Date(0) } as never }, userInitiated: false }))
      .rejects.toThrow()
    expect((await harness.model.createCard({ userInitiated: false })).status).toBe('opened')
  })

  it('cancels a placeholder whose card disappeared under it, and reveals nothing for an orphan', async () => {
    const harness = noteHarness()
    const empty = placeOf(await harness.model.createCard({ userInitiated: false }))
    const note = waitingNote()
    const adding = harness.model.addComponent(empty.cardId, note.component, { userInitiated: false })
    await settle()
    const tab = harness.model.drawn.getSnapshot()[0]?.tabs[1]
    if (tab?.kind !== 'placeholder') throw new Error('no placeholder')
    harness.external({ type: 'delete', table: 'cards', id: empty.cardId })
    note.answer({ note: 'x' })
    expect(await adding).toEqual({ status: 'cancelled' })
    const orphan = newComponentRecord({ id: brandString<ComponentId>('orphan'), cardId: empty.cardId, order: 0, kind: TEST_NOTE_KIND, state: { note: 'o' } })
    harness.external({ type: 'component', value: orphan })
    expect(await harness.model.reveal(orphan.id, { userInitiated: true, focus: true })).toEqual({ status: 'rejected', reason: 'invalid-target' })
  })

  it('withdraws the placeholders of a closed card and shows the card\'s stored tab when the shown placeholder goes', async () => {
    const harness = noteHarness()
    const empty = placeOf(await harness.model.createCard({ userInitiated: false }))
    const notes = [waitingNote(), waitingNote()]
    const first = harness.model.addComponent(empty.cardId, notes[0]!.component, { userInitiated: false })
    const second = harness.model.addComponent(empty.cardId, notes[1]!.component, { userInitiated: false })
    await settle()
    const [, one, two] = harness.model.drawn.getSnapshot()[0]?.tabs ?? []
    if (one?.kind !== 'placeholder' || two?.kind !== 'placeholder') throw new Error('no placeholders')
    expect(harness.model.drawn.getSnapshot()[0]?.selected).toBe(two.placeholder.id)
    await harness.model.selectTab(empty.cardId, one.placeholder.id)
    await harness.model.close(two.placeholder.id)
    expect(harness.model.drawn.getSnapshot()[0]?.selected).toBe(one.placeholder.id)
    await harness.model.selectTab(empty.cardId, one.placeholder.id)
    void harness.model.addComponent(empty.cardId, waitingNote().component, { userInitiated: false })
    await settle()
    const third = harness.model.drawn.getSnapshot()[0]?.tabs[2]
    if (third?.kind !== 'placeholder') throw new Error('no placeholder')
    await harness.model.close(third.placeholder.id)
    expect(harness.model.drawn.getSnapshot()[0]?.selected).toBe(empty.componentId)
    expect(await harness.model.close(empty.cardId)).toBe(true)
    for (const note of notes) note.answer(undefined)
    expect(await first).toEqual({ status: 'cancelled' })
    expect(await second).toEqual({ status: 'cancelled' })
    expect(harness.model.drawn.getSnapshot()).toEqual([])
  })

  it('opens beside nothing when the component it opens from is gone', async () => {
    const harness = noteHarness()
    const result = await harness.model.open(openRequest('a'), { userInitiated: false, from: brandString<ComponentId>('gone') })
    expect(result.status).toBe('opened')
  })

  it('never folds kinds without an identity, keeps a single-instance kind single, and gives client kinds no host', async () => {
    const harness = canvasHarness()
    const { identity: _identity, ...withoutIdentity } = testNoteType()
    harness.model.registerType(withoutIdentity)
    const first = await harness.model.open(openRequest('a'), { userInitiated: false })
    const second = await harness.model.open(openRequest('a'), { userInitiated: false })
    expect([first.status, second.status]).toEqual(['opened', 'opened'])
    const single = canvasHarness()
    single.model.registerType(testNoteType({ multiple: false, host: 'client' }))
    const one = await single.model.open(openRequest('a'), { userInitiated: false })
    const other = await single.model.open(openRequest('b'), { userInitiated: false })
    expect(other).toEqual({ ...one, status: 'revealed' })
    expect(single.model.components.getSnapshot()[0]?.hostId).toBeUndefined()
  })

  it('hides cards another window is still creating, and reports closed components', async () => {
    const pending = { id: brandString<CardId>('pending'), canvasId: CANVAS_ID, x: 0, y: 0, w: 10, h: 10, z: 0, status: 'pending' as const }
    const closed = { id: brandString<CardId>('closed'), canvasId: CANVAS_ID, x: 0, y: 0, w: 10, h: 10, z: 1, status: 'closed' as const }
    const inPending = newComponentRecord({ id: brandString<ComponentId>('p'), cardId: pending.id, order: 0, kind: TEST_NOTE_KIND, state: { note: 'p' } })
    const inClosed = newComponentRecord({ id: brandString<ComponentId>('c'), cardId: closed.id, order: 0, kind: TEST_NOTE_KIND, state: { note: 'c' } })
    const harness = noteHarness({ snapshot: { canvases: [], cards: [pending, closed], components: [inPending, inClosed] } })
    expect(harness.model.drawn.getSnapshot()).toEqual([])
    expect(harness.model.components.getSnapshot()).toEqual([expect.objectContaining({ id: inClosed.id, status: 'closed', title: 'Note' })])
    expect(await harness.model.reveal(pending.id, { userInitiated: false, focus: false })).toEqual({ status: 'rejected', reason: 'invalid-target' })
  })
})

describe('drawn cards and failures', () => {
  it('redraws as placeholders come and go, and writes another committed tab as selected', async () => {
    const harness = noteHarness()
    const { model } = harness
    const first = await model.open(openRequest('a'), { userInitiated: false })
    const second = await model.open(openRequest('b'), { userInitiated: false })
    if (first.status !== 'opened' || second.status !== 'opened') throw new Error('not opened')
    const draws: unknown[] = []
    const unsubscribe = model.drawn.subscribe(() => { draws.push(model.drawn.getSnapshot()) })
    const closed = waitingNote()
    const adding = model.addComponent(first.cardId, closed.component, { userInitiated: false })
    const note = waitingNote()
    const other = model.addComponent(second.cardId, note.component, { userInitiated: false })
    await settle()
    const count = draws.length
    model.focus(undefined, false)
    expect(draws).toHaveLength(count)
    await model.selectTab(first.cardId, first.componentId)
    await model.close(first.cardId)
    // A running init is waited for, so its caller hears back once it finished and can release what it made.
    closed.answer({ note: 'late' })
    expect(await adding).toEqual({ status: 'cancelled' })
    expect(model.drawn.getSnapshot().flatMap(card => card.tabs).some(tab => tab.kind === 'placeholder')).toBe(true)
    note.answer({ note: 'c' })
    const added = await other
    if (added.status !== 'opened') throw new Error('not opened')
    await model.selectTab(second.cardId, second.componentId)
    expect(cardOf(harness, second.cardId)?.selected).toBe(second.componentId)
    unsubscribe()
  })

  it('reports a failed raise without breaking the focus', async () => {
    const harness = noteHarness()
    const first = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false })
    await harness.model.createCard({ userInitiated: false })
    if (first.status !== 'opened') throw new Error('not opened')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    harness.failures.push(new Error('disk full'))
    harness.model.focus({ cardId: first.cardId, componentId: first.componentId }, false)
    await settle()
    expect(error).toHaveBeenCalledWith('canvas: a card write failed', expect.any(Error))
    expect(harness.model.focused.getSnapshot()?.componentId).toBe(first.componentId)
    error.mockRestore()
  })
})

/** Session holds as the chat component keeps them: an init takes one, the caller lets it go on a cancel or failure. */
function sessionHolds() {
  const counts: number[] = []
  let held = 0
  return {
    take: () => { counts.push(++held) },
    release: () => { counts.push(--held) },
    get held() { return held },
    counts,
  }
}

describe('another window and failed writes', () => {
  it('keeps a card another window closed closed when a late add arrives, with its component kept', async () => {
    const harness = noteHarness()
    const { model, records, external } = harness
    const first = await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: true })
    if (first.status !== 'opened') throw new Error('not opened')
    const init = Promise.withResolvers<{ note: string }>()
    let signal: AbortSignal | undefined
    const adding = model.addComponent(first.cardId, {
      kind: TEST_NOTE_KIND, mode: 'init', init: (given) => { signal = given; return init.promise },
    }, { userInitiated: true })
    await settle()
    const card = records.getSnapshot().cards.get(first.cardId)
    if (card === undefined) throw new Error('no card')
    external({ type: 'card', value: { ...card, status: 'closed', closedAt: 5 } })
    expect(signal?.aborted).toBe(true)
    expect(model.focused.getSnapshot()).toBeUndefined()
    init.resolve({ note: 'late' })
    expect(await adding).toEqual({ status: 'cancelled' })
    expect(records.getSnapshot().cards.get(first.cardId)?.status).toBe('closed')
    expect([...records.getSnapshot().components.keys()]).toEqual([first.componentId])
  })

  it('lets the focus go when another window closes the focused card or tab, so ⌘W has nothing to act on', async () => {
    const { model, records, external } = noteHarness()
    const first = await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: true })
    const second = await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, userInitiated: true })
    if (first.status !== 'opened' || second.status !== 'opened') throw new Error('not opened')
    const removed = model.focusRequestOf(second.componentId)
    external({ type: 'delete', table: 'components', id: second.componentId })
    expect(model.focusRequestOf(second.componentId)).not.toBe(removed)
    expect(model.focused.getSnapshot()).toBeUndefined()
    model.focus({ cardId: first.cardId, componentId: first.componentId }, false)
    await settle()
    const card = records.getSnapshot().cards.get(first.cardId)
    if (card === undefined) throw new Error('no card')
    external({ type: 'card', value: { ...card, status: 'closed', closedAt: 5 } })
    expect(model.focused.getSnapshot()).toBeUndefined()
    expect(resolvePageCommand('close', model, { noFocus: () => 'no focus', closing: () => 'closing', noRefresh: () => 'no refresh' }))
      .toEqual({ status: 'blocked', reason: 'no focus' })
  })

  it('keeps the components of a card another window closed when one of them is closed here', async () => {
    const { model, records, external } = noteHarness()
    const first = await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: true })
    if (first.status !== 'opened') throw new Error('not opened')
    const card = records.getSnapshot().cards.get(first.cardId)
    if (card === undefined) throw new Error('no card')
    external({ type: 'card', value: { ...card, status: 'closed', closedAt: 5 } })
    expect(await model.close(first.componentId)).toBe(false)
    expect(records.getSnapshot().components.has(first.componentId)).toBe(true)
  })

  it('treats an init that throws before returning as one that rejects, and cleans up once its tab is closed', async () => {
    const harness = noteHarness()
    const { model, records } = harness
    let signal: AbortSignal | undefined
    const failure = new Error('no session')
    const creating = model.createCard({
      first: { kind: TEST_NOTE_KIND, mode: 'init', init: (given) => { signal = given; throw failure } }, userInitiated: true,
    })
    await expect(creating).rejects.toBe(failure)
    expect(signal?.aborted).toBe(false)
    await model.close(placeholderTab(harness).placeholder.id)
    await settle()
    expect(signal?.aborted).toBe(true)
    expect(model.drawn.getSnapshot()).toEqual([])
    expect(records.getSnapshot().cards.size).toBe(0)
    expect(model.focused.getSnapshot()).toBeUndefined()
  })

  it('cleans up after an init that rejects, once its holds are released and its tab is closed', async () => {
    const harness = noteHarness()
    const { model, records } = harness
    const holds = sessionHolds()
    let signal: AbortSignal | undefined
    const failure = new Error('no session')
    const creating = model.createCard({
      first: { kind: TEST_NOTE_KIND, mode: 'init', init: async (given) => { signal = given; holds.take(); await Promise.resolve(); throw failure } },
      userInitiated: true,
    }).catch((error: unknown) => { holds.release(); throw error })
    await expect(creating).rejects.toBe(failure)
    await model.close(placeholderTab(harness).placeholder.id)
    await settle()
    expect(signal?.aborted).toBe(true)
    expect(model.drawn.getSnapshot()).toEqual([])
    expect(records.getSnapshot().cards.size).toBe(0)
    expect(model.focused.getSnapshot()).toBeUndefined()
    expect(holds.counts).toEqual([1, 0])
  })

  it('never starts the init when its placeholder cannot be written', async () => {
    const harness = noteHarness()
    const { model, records } = harness
    const refused = new Error('refused')
    harness.failures.push(refused)
    const init = vi.fn(async () => ({ note: 'made' }))
    const creating = model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'init', init }, userInitiated: true })
    await expect(creating).rejects.toBe(refused)
    expect(init).not.toHaveBeenCalled()
    expect(model.drawn.getSnapshot()).toEqual([])
    expect(model.focused.getSnapshot()).toBeUndefined()
    expect(records.getSnapshot().cards.size).toBe(0)
  })

  it('cancels a tab being made when its card is closed', async () => {
    const { model, records } = noteHarness()
    const note = waitingNote()
    const creating = model.createCard({ first: note.component, userInitiated: true })
    await settle()
    const [drawn] = model.drawn.getSnapshot()
    const [tab] = drawn?.tabs ?? []
    if (drawn === undefined || tab?.kind !== 'placeholder') throw new Error('no placeholder')
    expect(await model.close(drawn.record.id)).toBe(true)
    expect(tab.placeholder.controller.signal.aborted).toBe(true)
    note.answer({ note: 'late' })
    expect(await creating).toEqual({ status: 'cancelled' })
    expect(model.drawn.getSnapshot()).toEqual([])
    expect(records.getSnapshot().cards.size).toBe(0)
    expect(model.focused.getSnapshot()).toBeUndefined()
  })
})

describe('tab actions (K11)', () => {
  async function threeTabs() {
    const harness = noteHarness()
    const { model } = harness
    const a = placeOf(await model.open(openRequest('a'), { userInitiated: true }))
    const b = placeOf(await model.open(openRequest('b'), { userInitiated: true, card: a.cardId }))
    const c = placeOf(await model.open(openRequest('c'), { userInitiated: true, card: a.cardId }))
    return { harness, model, cardId: a.cardId, a: a.componentId, b: b.componentId, c: c.componentId }
  }

  it('splits a tab into a card as large as its card, right of it with the gap, top edges level, with the focus', async () => {
    const { harness, model, cardId, b } = await threeTabs()
    await model.moveCard(cardId, { w: 420, h: 300 })
    const source = cardOf(harness, cardId)
    await model.splitTab(b)
    const moved = model.component(b)
    expect(moved?.cardId).not.toBe(cardId)
    expect(cardOf(harness, moved?.cardId ?? '')).toMatchObject({
      x: (source?.x ?? 0) + 420 + 12, y: source?.y, w: 420, h: 300, status: 'open',
    })
    expect(model.focused.getSnapshot()).toEqual({ cardId: moved?.cardId, componentId: b })
    expect(model.drawn.getSnapshot().find(card => card.record.id === cardId)?.tabs).toHaveLength(2)
  })

  it('goes on rightwards past a card in the way, and leaves the only tab of a card where it is', async () => {
    const { harness, model, cardId, c } = await threeTabs()
    const source = cardOf(harness, cardId)
    const besideSource = { x: (source?.x ?? 0) + (source?.w ?? 0) + 12, y: source?.y ?? 0 }
    const inTheWay = placeOf(await model.createCard({ at: besideSource, userInitiated: false }))
    await model.splitTab(c)
    const split = cardOf(harness, model.component(c)?.cardId ?? '')
    const blocker = cardOf(harness, inTheWay.cardId)
    expect(split?.x).toBeGreaterThanOrEqual((blocker?.x ?? 0) + (blocker?.w ?? 0) + 12)
    const writes = harness.sent.length
    await model.splitTab(inTheWay.componentId)
    expect(harness.sent).toHaveLength(writes)
  })

  it('names a tab as typed, cut to 60, and gives it back its kind\'s name when cleared or typed the same', async () => {
    const { harness, model, b } = await threeTabs()
    await model.renameTab(b, '  我的笔记  ', 'Note')
    expect(model.component(b)?.alias).toBe('我的笔记')
    expect(model.components.getSnapshot().find(summary => summary.id === b)?.title).toBe('我的笔记')
    await model.renameTab(b, '长'.repeat(70), 'Note')
    expect(model.component(b)?.alias).toBe('长'.repeat(60))
    await model.renameTab(b, 'Note', 'Note')
    expect(model.component(b)?.alias).toBeUndefined()
    await model.renameTab(b, 'x', 'Note')
    await model.renameTab(b, '', 'Note')
    expect(model.component(b)?.alias).toBeUndefined()
    const writes = harness.sent.length
    await model.renameTab(b, '   ', 'Note')
    expect(harness.sent).toHaveLength(writes)
  })

  it('copies a tab as a new one of its kind right of it, made near it, and refuses a kind with no start', async () => {
    const harness = canvasHarness()
    let near: ComponentId | undefined
    harness.model.registerType(testNoteType({ start: (context) => { near = context.near; return { note: 'fresh' } } }))
    const { model } = harness
    const a = placeOf(await model.open(openRequest('a'), { userInitiated: true }))
    const b = placeOf(await model.open(openRequest('b'), { userInitiated: true, card: a.cardId }))
    const copy = placeOf(await model.duplicateTab(a.componentId))
    const insertion = harness.sent.find(batch => batch.some(change => change.type === 'component' && change.value.id === copy.componentId))
    expect(insertion).toMatchObject([
      { type: 'component', value: { id: copy.componentId, order: 2 } },
      { type: 'move-tab', id: copy.componentId, sourceId: a.cardId, cardId: a.cardId, before: b.componentId },
      { type: 'card-patch', id: a.cardId, fields: { selected: copy.componentId } },
    ])
    expect(near).toBe(a.componentId)
    expect(model.drawn.getSnapshot()[0]?.tabs.map(tab => tab.kind === 'component' ? tab.record.id : 'placeholder'))
      .toEqual([a.componentId, copy.componentId, b.componentId])
    expect(model.component(copy.componentId)?.state).toEqual({ note: 'fresh' })
    expect(model.focused.getSnapshot()).toEqual(copy)
    const bare = canvasHarness()
    const { start: _start, ...withoutStart } = testNoteType()
    bare.model.registerType(withoutStart)
    const only = placeOf(await bare.model.open(openRequest('a'), { userInitiated: true }))
    expect(await bare.model.duplicateTab(only.componentId)).toEqual({ status: 'rejected', reason: 'unsupported' })
  })

  it('draws a copy being made right of the tab it copies', async () => {
    const harness = canvasHarness()
    const made = Promise.withResolvers<{ note: string }>()
    harness.model.registerType(testNoteType({ start: () => made.promise }))
    const { model } = harness
    const a = placeOf(await model.open(openRequest('a'), { userInitiated: true }))
    const b = placeOf(await model.open(openRequest('b'), { userInitiated: true, card: a.cardId }))
    const copying = model.duplicateTab(a.componentId)
    await settle()
    expect(model.drawn.getSnapshot()[0]?.tabs.map(tab => tab.kind === 'component' ? tab.record.id : 'placeholder'))
      .toEqual([a.componentId, 'placeholder', b.componentId])
    made.resolve({ note: 'made' })
    await copying
  })

  it('closes the other tabs of a card in one write and shows the kept one with the focus', async () => {
    const { harness, model, cardId, a, b, c } = await threeTabs()
    const note = waitingNote()
    void model.addComponent(cardId, note.component, { userInitiated: false })
    await settle()
    const writes = harness.sent.length
    await model.closeOtherTabs(b)
    expect(harness.sent.slice(writes).map(write => write.map(sentLabel))).toEqual([['close-tab:', 'close-tab:', 'card-patch:']])
    expect([a, c].map(id => model.component(id))).toEqual([undefined, undefined])
    expect(model.drawn.getSnapshot()[0]?.tabs).toEqual([{ kind: 'component', record: model.component(b) }])
    expect(cardOf(harness, cardId)?.selected).toBe(b)
    expect(model.focused.getSnapshot()).toEqual({ cardId, componentId: b })
    note.answer({ note: 'late' })
  })
})

describe('closing the last stored tab', () => {
  it('keeps the card open while this window still waits for another tab in it, and closes it otherwise', async () => {
    const harness = noteHarness()
    const { model } = harness
    const opened = await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: false })
    if (opened.status !== 'opened') throw new Error('not opened')
    const waiting = model.addComponent(opened.cardId, { kind: TEST_NOTE_KIND, mode: 'init', init: () => new Promise(() => {}) }, { userInitiated: false })
    await settle()
    expect(await model.close(opened.componentId)).toBe(true)
    expect(harness.sent.at(-1)).toEqual([{ type: 'close-tab', id: opened.componentId, keepsCard: true }])
    expect(cardOf(harness, opened.cardId)).toMatchObject({ status: 'open' })
    expect(model.drawn.getSnapshot()[0]?.tabs.map(tab => tab.kind)).toEqual(['placeholder'])
    const other = await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, userInitiated: false })
    if (other.status !== 'opened') throw new Error('not opened')
    expect(await model.close(other.componentId)).toBe(true)
    expect(harness.sent.at(-1)).toEqual([{ type: 'close-tab', id: other.componentId, keepsCard: false }])
    expect(cardOf(harness, other.cardId)).toMatchObject({ status: 'closed' })
    void waiting
  })

  it('closes a card through its last tab the way closing the card does, so reopening the last closed card brings the tab and its content back', async () => {
    const harness = noteHarness()
    const { model } = harness
    const opened = placeOf(await model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'kept' } }, userInitiated: false }))
    expect(await model.close(opened.componentId)).toBe(true)
    expect(harness.sent.at(-1)).toEqual([{ type: 'close-tab', id: opened.componentId, keepsCard: false }])
    expect(cardOf(harness, opened.cardId)).toMatchObject({ status: 'closed', selected: opened.componentId })
    expect(model.lastClosedCard()).toBe(opened.cardId)
    await model.reopenCard(opened.cardId)
    expect(cardOf(harness, opened.cardId)).toMatchObject({ status: 'open', selected: opened.componentId })
    const [reopened] = model.drawn.getSnapshot()
    expect(reopened?.tabs.map(tab => (tab.kind === 'component' ? tab.record.id : undefined))).toEqual([opened.componentId])
    expect(harness.records.getSnapshot().components.get(opened.componentId)?.state).toEqual({ note: 'kept' })
  })
})

/** One Host shared by two windows; frames to a window wait in its inbox until the test delivers them. */
function twoWindows() {
  const stored = memoryStoredRecords({ canvases: [], cards: [], components: [] })
  let seq = 0
  const inboxes: (() => void)[][] = [[], []]
  const windows = [0, 1].map((index) => {
    const records: CanvasRecords = new CanvasRecords(channelOf(async (changes) => {
      const committed = committedChanges(changes, stored, MEMORY_NOW)
      for (const change of committed) {
        stored.put(change)
        const revision = { epoch: 'shared', seq: ++seq }
        for (const [other, inbox] of inboxes.entries()) inbox.push(() => { windowRecords[other]?.confirm(change, revision) })
      }
      await Promise.resolve()
      return { epoch: 'shared', seq }
    }), () => MEMORY_NOW, NOWHERE_WAITING)
    records.replace({ canvases: [], cards: [], components: [] }, { epoch: 'shared', seq: 0 })
    return { records, deliver: () => { for (const frame of inboxes[index]?.splice(0) ?? []) frame() } }
  })
  const windowRecords = windows.map(window => window.records)
  return { stored, windows }
}

describe('two windows on one Host', () => {
  it('keeps a card another window closed closed when this window moves it from a stale view, and falls back', async () => {
    const { stored, windows: [a, b] } = twoWindows()
    if (a === undefined || b === undefined) throw new Error('no windows')
    const opened = cardFixture({ status: 'open' })
    await b.records.write([{ type: 'card', value: opened }])
    a.deliver()
    b.deliver()
    await b.records.write([{ type: 'close-card', id: opened.id }])
    const moving = a.records.write([{ type: 'card', value: { ...opened, x: 400, z: 5 } }])
    expect(a.records.getSnapshot().cards.get(opened.id)?.x).toBe(400)
    await expect(moving).rejects.toThrow('is closed')
    expect(stored.card(opened.id)).toMatchObject({ status: 'closed', x: opened.x })
    expect(a.records.getSnapshot().cards.get(opened.id)).toMatchObject({ status: 'open', x: opened.x })
    a.deliver()
    expect(a.records.getSnapshot().cards.get(opened.id)).toMatchObject({ status: 'closed', x: opened.x })
  })

  it('lets two windows change different fields of one card without overwriting each other', async () => {
    const { stored, windows: [a, b] } = twoWindows()
    if (a === undefined || b === undefined) throw new Error('no windows')
    const opened = cardFixture({ status: 'open' })
    await a.records.write([{ type: 'card', value: opened }])
    a.deliver()
    b.deliver()
    await Promise.all([
      a.records.write([{ type: 'card', value: { ...opened, x: 400 } }]),
      b.records.write([{ type: 'card', value: { ...opened, z: 8 } }]),
    ])
    a.deliver()
    b.deliver()
    expect(stored.card(opened.id)).toMatchObject({ x: 400, z: 8 })
    expect(a.records.getSnapshot().cards.get(opened.id)).toMatchObject({ x: 400, z: 8 })
    expect(b.records.getSnapshot().cards.get(opened.id)).toMatchObject({ x: 400, z: 8 })
  })
})

function cardFixture(fields: Partial<CardRecord>): CardRecord {
  return { id: brandString<CardId>('shared-card'), canvasId: CANVAS_ID, x: 10, y: 10, w: 300, h: 200, z: 1, status: 'open', ...fields }
}
