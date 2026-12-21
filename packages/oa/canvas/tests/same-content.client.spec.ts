import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { OpenResult, SceneRequest } from '../src/contract.ts'
import type { CardId, ComponentId } from '../src/types.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { testNoteType } from './support/test-note.client.ts'

/** A note a conversation opens, one per Session: the same Session is the same content. */
const sessionNote = testNoteType({
  accepts: { [CHAT_SCENES.conversation]: target => ({ note: target.target.session }) },
})

function conversation(session: string): SceneRequest {
  return { scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session: brandString<OaSessionId>(session) } } }
}

function opened(result: OpenResult): { readonly cardId: CardId; readonly componentId: ComponentId } {
  if (result.status !== 'opened' && result.status !== 'revealed') throw new Error(`not opened: ${result.status}`)
  return result
}

function sessionHarness() {
  const harness = canvasHarness()
  harness.model.registerType(sessionNote)
  const openCards = () => [...harness.records.getSnapshot().cards.values()].filter(card => card.status === 'open')
  return { harness, openCards }
}

describe('one content open in several cards (K12, S12 6.1)', () => {
  it('opens the same Session in a second card only when asked for a new card, beside the focused card', async () => {
    const { harness, openCards } = sessionHarness()
    const first = opened(await harness.model.open(conversation('a'), { userInitiated: true }))
    await settle()
    const again = opened(await harness.model.open(conversation('a'), { userInitiated: true }))
    expect(again.componentId).toBe(first.componentId)
    const second = opened(await harness.model.open(conversation('a'), { userInitiated: true, inNewCard: true, near: first.cardId }))
    await settle()
    expect(second.cardId).not.toBe(first.cardId)
    expect(openCards()).toHaveLength(2)
    const [left, right] = [first.cardId, second.cardId].map(id => harness.records.getSnapshot().cards.get(id))
    expect(right?.x).toBeGreaterThan((left?.x ?? 0) + (left?.w ?? 0))
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId: second.cardId, componentId: second.componentId })
  })

  it('opens the new card in the middle of the view, over the card there, when no card is near (S12 一)', async () => {
    const { harness } = sessionHarness()
    const first = opened(await harness.model.open(conversation('a'), { userInitiated: true }))
    await settle()
    harness.model.focus(undefined, false)
    // The view the user had when asking; the camera may move on to the card after.
    const view = harness.cameraControl.viewport()
    const second = opened(await harness.model.open(conversation('a'), { userInitiated: true, inNewCard: true }))
    await settle()
    const card = harness.records.getSnapshot().cards.get(second.cardId)
    expect(card === undefined ? undefined : [card.x + card.w / 2, card.y + card.h / 2]).toEqual([view.x + view.w / 2, view.y + view.h / 2])
    expect(second.cardId).not.toBe(first.cardId)
  })

  it('says where a content is open, on every canvas, and leaves out closed cards', async () => {
    const { harness } = sessionHarness()
    const places = harness.model.placesOf(conversation('a'))
    const seen: number[] = []
    const stop = places.subscribe(() => { seen.push(places.getSnapshot().length) })
    expect(places.getSnapshot()).toEqual([])
    const first = opened(await harness.model.open(conversation('a'), { userInitiated: true }))
    const second = opened(await harness.model.open(conversation('a'), { userInitiated: true, inNewCard: true }))
    await settle()
    expect(places.getSnapshot().map(place => place.componentId).toSorted()).toEqual([first.componentId, second.componentId].toSorted())
    expect(harness.model.placesOfComponent(first.componentId).getSnapshot()).toHaveLength(2)
    expect(harness.model.placesOf(conversation('b')).getSnapshot()).toEqual([])
    await harness.model.close(second.cardId)
    await settle()
    expect(places.getSnapshot().map(place => place.cardId)).toEqual([first.cardId])
    expect(seen).toEqual([1, 2, 1])
    stop()
  })

  it('pairs the other cards that show what the focused card shows, and nothing once the focus leaves', async () => {
    const { harness } = sessionHarness()
    const first = opened(await harness.model.open(conversation('a'), { userInitiated: true }))
    const second = opened(await harness.model.open(conversation('a'), { userInitiated: true, inNewCard: true }))
    const other = opened(await harness.model.open(conversation('b'), { userInitiated: true }))
    await settle()
    const paired = harness.model.pairedCards
    harness.model.focus({ cardId: first.cardId, componentId: first.componentId }, false)
    expect([...paired.getSnapshot()]).toEqual([second.cardId])
    harness.model.focus({ cardId: other.cardId, componentId: other.componentId }, false)
    expect(paired.getSnapshot().size).toBe(0)
    harness.model.focus(undefined, false)
    expect(paired.getSnapshot().size).toBe(0)
  })
})

describe('a tab whose content is still being made (K12: ⇧⌘N)', () => {
  it('keeps the pending keyboard request when a record change reconciles a tab still being made', async () => {
    const harness = canvasHarness({ startingViews: [sessionNote.implementation] })
    harness.model.registerType(sessionNote)
    const made = Promise.withResolvers<{ note: string }>()
    const opening = harness.model.createCard({
      first: { kind: sessionNote.kind, mode: 'init', init: () => made.promise },
      userInitiated: true,
    })
    await settle()
    const focus = harness.model.focused.getSnapshot()
    if (focus === undefined) throw new Error('no focus on the tab being made')
    const request = harness.model.focusRequestOf(focus.componentId)
    const pending = request.getSnapshot()
    expect(pending.seq).toBeGreaterThan(pending.taken)
    const card = harness.records.getSnapshot().cards.get(focus.cardId)
    if (card === undefined) throw new Error('no pending card')
    harness.external({ type: 'card', value: { ...card, x: card.x + 1 } })
    expect(harness.records.getSnapshot().cards.get(card.id)?.x).toBe(card.x + 1)
    expect(harness.model.focusRequestOf(focus.componentId)).toBe(request)
    expect(request.getSnapshot()).toEqual(pending)
    made.resolve({ note: 'a' })
    await opening
  })

  it('asks the starting view of a tab the user started for the keyboard, and passes the keyboard on to the made tab', async () => {
    const harness = canvasHarness({ startingViews: [sessionNote.implementation] })
    harness.model.registerType(sessionNote)
    const made = Promise.withResolvers<{ note: string }>()
    const opening = harness.model.createCard({
      first: { kind: sessionNote.kind, mode: 'init', init: () => made.promise },
      userInitiated: true,
    })
    await settle()
    const focus = harness.model.focused.getSnapshot()
    if (focus === undefined) throw new Error('no focus on the tab being made')
    const placeholderRequest = harness.model.focusRequestOf(focus.componentId).getSnapshot()
    expect(placeholderRequest.seq).toBeGreaterThan(placeholderRequest.taken)
    made.resolve({ note: 'a' })
    const result = opened(await opening)
    const madeRequest = harness.model.focusRequestOf(result.componentId).getSnapshot()
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId: result.cardId, componentId: result.componentId })
    expect(madeRequest.seq).toBeGreaterThan(madeRequest.taken)
  })

  it('asks for no keyboard while a kind without a starting view is made', async () => {
    const harness = canvasHarness()
    harness.model.registerType(sessionNote)
    const made = Promise.withResolvers<{ note: string }>()
    void harness.model.createCard({ first: { kind: sessionNote.kind, mode: 'init', init: () => made.promise }, userInitiated: true })
    await settle()
    const focus = harness.model.focused.getSnapshot()
    if (focus === undefined) throw new Error('no focus on the tab being made')
    expect(harness.model.focusRequestOf(focus.componentId).getSnapshot().seq).toBe(0)
    made.resolve({ note: 'a' })
  })
})

it('says how a kind looks as registered now, the extension over the built-in, and nothing for a kind nobody registers', () => {
  const harness = canvasHarness()
  const release = harness.model.registerType(testNoteType({ implementation: 'notes#extension', priority: 'extension', glyph: 'g-chat', color: 'sky' }))
  harness.model.registerType(testNoteType())
  const look = harness.model.kindOf(testNoteType().kind)
  expect([look?.label(), look?.glyph, look?.color]).toEqual(['Note', 'g-chat', 'sky'])
  release()
  expect(harness.model.kindOf(testNoteType().kind)?.glyph).toBe('g-note')
  expect(harness.model.kindOf('nobody')).toBeUndefined()
  expect(harness.model.titleOf('nobody' as never)).toBeUndefined()
})
