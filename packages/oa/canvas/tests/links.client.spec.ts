import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { OpenResult, SceneRequest } from '../src/contract.ts'
import { CARD_GAP } from '../src/layout/world.ts'
import type { CardId, CardRecord, ComponentId } from '../src/types.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { testNoteType } from './support/test-note.client.ts'

/** A note that opens addresses through its card's links and shows one per tab. */
const linkingNote = testNoteType({
  accepts: {
    'openatelier.core/conversation': target => ({ note: target.target.session }),
    'openatelier.core/resource': target => ({ note: target.address }),
  },
  opens: ['openatelier.core/resource'],
})

function resource(address: string): SceneRequest {
  return { scene: 'openatelier.core/resource', target: { address } }
}

function conversation(session: string): SceneRequest {
  return { scene: 'openatelier.core/conversation', target: { target: { type: 'session', session: brandString<OaSessionId>(session) } } }
}

function opened(result: OpenResult): { readonly cardId: CardId; readonly componentId: ComponentId } {
  if (result.status !== 'opened' && result.status !== 'revealed') throw new Error(`not opened: ${result.status}`)
  return result
}

function linkingHarness() {
  const harness = canvasHarness()
  harness.model.registerType(linkingNote)
  const cardOf = (cardId: CardId): CardRecord | undefined => harness.records.getSnapshot().cards.get(cardId)
  const tabsOf = (cardId: CardId) => [...harness.records.getSnapshot().components.values()].filter(tab => tab.cardId === cardId)
  const source = async () => opened(await harness.model.open(conversation('source'), { userInitiated: true }))
  return { harness, cardOf, tabsOf, source }
}

describe('linkage: what a tab opens goes into the card its card links to (卡片实现规格 20, owner 2026-12-17)', () => {
  it('opens the first one in a new card right of the source, top edges aligned, and links the source card to it', async () => {
    const { harness, cardOf, source } = linkingHarness()
    const from = await source()
    const sent = harness.sent.length
    const first = opened(await harness.model.open(resource('a.ts'), { from: from.componentId, userInitiated: true }))
    await settle()
    expect(first.cardId).not.toBe(from.cardId)
    const sourceCard = cardOf(from.cardId)
    expect(sourceCard?.links).toEqual({ all: first.cardId })
    const besideSource = (sourceCard?.x ?? 0) + (sourceCard?.w ?? 0) + CARD_GAP
    expect(cardOf(first.cardId)).toMatchObject({ x: besideSource, y: sourceCard?.y, status: 'open' })
    expect(harness.records.getSnapshot().components.get(first.componentId)?.openedFrom).toBe(from.componentId)
    // One write: the new card, its tab and the link, so no window ever sees the link without the card.
    expect(harness.sent.length).toBe(sent + 1)
  })

  it('opens everything after that into the same card, as new tabs, and shows again what is already there', async () => {
    const { harness, tabsOf, source } = linkingHarness()
    const from = await source()
    const first = opened(await harness.model.open(resource('a.ts'), { from: from.componentId, userInitiated: true }))
    const second = opened(await harness.model.open(resource('https://example.com'), { from: from.componentId, userInitiated: true }))
    expect(second.cardId).toBe(first.cardId)
    expect(tabsOf(first.cardId).map(tab => tab.state)).toEqual([{ note: 'a.ts' }, { note: 'https://example.com' }])
    const again = await harness.model.open(resource('a.ts'), { from: from.componentId, userInitiated: true })
    expect(again).toEqual({ status: 'revealed', cardId: first.cardId, componentId: first.componentId })
    expect(tabsOf(first.cardId)).toHaveLength(2)
  })

  it('looks for the same content only in the linked card: shown in another card, it still opens there', async () => {
    const { harness, tabsOf, source } = linkingHarness()
    const elsewhere = opened(await harness.model.open(resource('a.ts'), { userInitiated: true }))
    const from = await source()
    const linked = opened(await harness.model.open(resource('a.ts'), { from: from.componentId, userInitiated: true }))
    expect(linked.cardId).not.toBe(elsewhere.cardId)
    expect(linked.componentId).not.toBe(elsewhere.componentId)
    expect(tabsOf(elsewhere.cardId)).toHaveLength(1)
  })

  it('treats a closed linked card as not wanted: a new card beside the source takes the link, and says so (owner 2026-12-17)', async () => {
    const { harness, cardOf, tabsOf, source } = linkingHarness()
    const retargets: unknown[] = []
    harness.model.onLinkRetargeted((retarget) => { retargets.push(retarget) })
    const from = await source()
    const first = opened(await harness.model.open(resource('a.ts'), { from: from.componentId, userInitiated: true }))
    await harness.model.close(first.cardId)
    const next = opened(await harness.model.open(resource('b.ts'), { from: from.componentId, userInitiated: true }))
    expect(next.cardId).not.toBe(first.cardId)
    expect(cardOf(first.cardId)?.status).toBe('closed')
    expect(tabsOf(first.cardId)).toHaveLength(1)
    const sourceCard = cardOf(from.cardId)
    expect(sourceCard?.links).toEqual({ all: next.cardId })
    expect(cardOf(next.cardId)).toMatchObject({ x: (sourceCard?.x ?? 0) + (sourceCard?.w ?? 0) + CARD_GAP, y: sourceCard?.y })
    expect(retargets).toEqual([{ sourceCardId: from.cardId, group: 'all', previous: first.cardId, next: next.cardId }])
  })

  it('opens a new card and links to it when the linked card is gone', async () => {
    const { harness, cardOf, source } = linkingHarness()
    const from = await source()
    const first = opened(await harness.model.open(resource('a.ts'), { from: from.componentId, userInitiated: true }))
    // The linked card's only tab goes into the source card, so the linked card goes and the link names no card.
    await harness.model.mergeTab(first.componentId, from.cardId)
    await settle()
    expect(cardOf(first.cardId)).toBeUndefined()
    const next = opened(await harness.model.open(resource('b.ts'), { from: from.componentId, userInitiated: true }))
    expect(next.cardId).not.toBe(first.cardId)
    expect(next.cardId).not.toBe(from.cardId)
    expect(cardOf(from.cardId)?.links).toEqual({ all: next.cardId })
  })

  it('leaves opens that are not linked as they were: no source, a kind that does not open the scene, or a card named', async () => {
    const { harness, cardOf, source } = linkingHarness()
    const shown = opened(await harness.model.open(resource('a.ts'), { userInitiated: true }))
    const from = await source()
    const conversationAgain = await harness.model.open(conversation('source'), { from: from.componentId, userInitiated: true })
    expect(conversationAgain).toEqual({ status: 'revealed', cardId: from.cardId, componentId: from.componentId })
    const named = opened(await harness.model.open(resource('b.ts'), { from: from.componentId, card: shown.cardId, userInitiated: true }))
    expect(named.cardId).toBe(shown.cardId)
    expect(cardOf(from.cardId)?.links).toBeUndefined()
  })
})
