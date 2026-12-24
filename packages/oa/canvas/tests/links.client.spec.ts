import { paletteVar } from '@openatelier/ui-brand/client/palette'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { LinkItem, OpenResult, SceneKind, SceneRequest } from '../src/contract.ts'
import { CARD_GAP } from '../src/layout/world.ts'
import type { CanvasId, CardId, CardRecord, ComponentId } from '../src/types.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { unreachable } from './support/waiting-writes.client.ts'
import { testNoteType } from './support/test-note.client.ts'
import { followLinkArrivalHint } from '../src/client/link-hints.ts'
import { ValueSource } from '../src/client/observable.ts'
import { StageController } from '../src/client/stage.ts'
import { recordingShell } from './support/stage-services.client.ts'
import type { ToastRequest, ToastService } from '@openatelier/shell/client/contract'

const CODE: SceneKind = CHAT_SCENES.code
const WEB: SceneKind = CHAT_SCENES.web
const DOCUMENT: SceneKind = CHAT_SCENES.document
const IMAGE: SceneKind = CHAT_SCENES.image

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    'fixture.other': { readonly note: string }
  }
}

const codeItem: LinkItem = { scene: CODE, label: () => 'Code', look: { icon: 'fileTypes/typeScript', color: 'lime' }, rule: 'pin' }
const webItem: LinkItem = { scene: WEB, label: () => 'Web', look: { icon: 'oi/general/web', color: 'orchid' }, rule: 'pin' }
/** An item as the canvas draws it: with its look worked out. */
const shownOf = ({ look, ...item }: LinkItem) => ({ ...item, ...look })

/**
 * A note that shows code, web addresses and documents, one per tab, and opens them through its links: code and web
 * pinned together out of the box, documents in a new card each time, images too though nothing shows them.
 */
const linkingNote = testNoteType({
  mergeSame: current => current,
  accepts: {
    [CHAT_SCENES.conversation]: target => ({ note: target.target.session }),
    [CHAT_SCENES.code]: target => ({ note: target.address }),
    [CHAT_SCENES.web]: target => ({ note: target.address }),
    [CHAT_SCENES.document]: target => ({ note: target.address }),
  },
  opens: [
    codeItem, webItem,
    { scene: DOCUMENT, label: () => 'Document', look: { icon: 'fileTypes/markdown', color: 'paper' }, rule: 'new' },
    { scene: IMAGE, label: () => 'Image', look: { icon: 'image/fitContent', color: 'apricot' }, rule: 'pin' },
  ],
})

function address(scene: SceneKind, value: string): SceneRequest {
  return { scene, target: { address: value } } as SceneRequest
}

function conversation(session: string): SceneRequest {
  return { scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session: brandString<OaSessionId>(session) } } }
}

function opened(result: OpenResult): { readonly cardId: CardId; readonly componentId: ComponentId } {
  if (result.status !== 'opened' && result.status !== 'revealed') throw new Error(`not opened: ${result.status}`)
  return result
}

function linkingHarness() {
  const harness = canvasHarness()
  harness.model.registerType(linkingNote)
  const links = harness.model.links
  const cardOf = (cardId: CardId): CardRecord | undefined => harness.records.getSnapshot().cards.get(cardId)
  const tabsOf = (cardId: CardId) => [...harness.records.getSnapshot().components.values()].filter(tab => tab.cardId === cardId)
  const rulesOf = (componentId: ComponentId) => harness.records.getSnapshot().components.get(componentId)?.linkRules
  const featureOf = (componentId: ComponentId, scene: SceneKind) => links.features.getSnapshot()
    .find(feature => feature.componentId === componentId && feature.scene === scene)
  const source = async (session = 'source') => opened(await harness.model.open(conversation(session), { userInitiated: true }))
  const openFrom = async (from: ComponentId, request: SceneRequest, extra: { alwaysNew?: boolean } = {}) =>
    opened(await harness.model.open(request, { from, userInitiated: true, ...extra }))
  return { harness, links, cardOf, tabsOf, rulesOf, featureOf, source, openFrom }
}

describe('linkage out of the box: what a tab pins goes into one card of its own (S9, owner 2026-12-17)', () => {
  it('opens the first one in a new card right of the source, top edges aligned, which becomes the tab group\'s card', async () => {
    const { harness, cardOf, source, openFrom } = linkingHarness()
    const from = await source()
    const sent = harness.sent.length
    const first = await openFrom(from.componentId, address(CODE, 'a.ts'))
    await settle()
    expect(first.cardId).not.toBe(from.cardId)
    const sourceCard = cardOf(from.cardId)
    const besideSource = (sourceCard?.x ?? 0) + (sourceCard?.w ?? 0) + CARD_GAP
    expect(cardOf(first.cardId)).toMatchObject({ x: besideSource, y: sourceCard?.y, status: 'open', linkGroups: [`${from.componentId}#all`] })
    expect(harness.records.getSnapshot().components.get(first.componentId)?.openedFrom).toBe(from.componentId)
    // One write: the new card with its group and its tab, so no window ever sees the group without the card.
    expect(harness.sent.length).toBe(sent + 1)
    expect(sourceCard).not.toHaveProperty('linkGroups')
  })

  it('opens a second linked tab when its kind has no merge hook', async () => {
    const { mergeSame: _merge, ...separate } = linkingNote
    const { model } = canvasHarness()
    model.registerType(separate)
    const from = opened(await model.open(conversation('source'), { userInitiated: true }))
    const open = () => model.open(address(CODE, 'file.ts'), { from: from.componentId, userInitiated: true })
    const first = opened(await open())
    const second = await open()
    expect(second).toMatchObject({ status: 'opened', cardId: first.cardId })
    expect(opened(second).componentId).not.toBe(first.componentId)
  })

  it('opens every pinned scene after that into the same card, and shows again what is already there', async () => {
    const { tabsOf, source, openFrom } = linkingHarness()
    const from = await source()
    const first = await openFrom(from.componentId, address(CODE, 'a.ts'))
    const second = await openFrom(from.componentId, address(WEB, 'https://example.com'))
    expect(second.cardId).toBe(first.cardId)
    expect(tabsOf(first.cardId).map(tab => tab.state)).toEqual([{ note: 'a.ts' }, { note: 'https://example.com' }])
    const again = await openFrom(from.componentId, address(CODE, 'a.ts'))
    expect(again).toEqual({ cardId: first.cardId, componentId: first.componentId, status: 'revealed' })
    expect(tabsOf(first.cardId)).toHaveLength(2)
  })

  it('looks for the same content only in the linked card: shown in another card, it still opens there', async () => {
    const { harness, tabsOf, source, openFrom } = linkingHarness()
    const elsewhere = opened(await harness.model.open(address(CODE, 'a.ts'), { userInitiated: true }))
    const from = await source()
    const linked = await openFrom(from.componentId, address(CODE, 'a.ts'))
    expect(linked.cardId).not.toBe(elsewhere.cardId)
    expect(tabsOf(elsewhere.cardId)).toHaveLength(1)
  })

  it('gives each tab its own card: two conversations in one card open into two cards', async () => {
    const { harness, source, openFrom } = linkingHarness()
    const first = await source('one')
    const second = await source('two')
    await harness.model.mergeCard(second.cardId, first.cardId)
    const fromFirst = await openFrom(first.componentId, address(CODE, 'a.ts'))
    const fromSecond = await openFrom(second.componentId, address(CODE, 'b.ts'))
    expect(fromSecond.cardId).not.toBe(fromFirst.cardId)
  })

  it('opens a new card each time for a scene the kind does not pin, and stores nothing for it', async () => {
    const { cardOf, rulesOf, source, openFrom } = linkingHarness()
    const from = await source()
    const first = await openFrom(from.componentId, address(DOCUMENT, 'a.md'))
    const second = await openFrom(from.componentId, address(DOCUMENT, 'b.md'))
    expect(second.cardId).not.toBe(first.cardId)
    expect(cardOf(first.cardId)).not.toHaveProperty('linkGroups')
    expect(rulesOf(from.componentId)).toBeUndefined()
  })

  it('slides a new card further right past what already stands beside the source, top edges still aligned (K10)', async () => {
    const { cardOf, source, openFrom } = linkingHarness()
    const from = await source()
    const first = await openFrom(from.componentId, address(DOCUMENT, 'a.md'))
    const second = await openFrom(from.componentId, address(DOCUMENT, 'b.md'))
    const sourceCard = cardOf(from.cardId)
    const firstCard = cardOf(first.cardId)
    expect(firstCard).toMatchObject({ x: (sourceCard?.x ?? 0) + (sourceCard?.w ?? 0) + CARD_GAP, y: sourceCard?.y })
    expect(cardOf(second.cardId)).toMatchObject({ x: (firstCard?.x ?? 0) + (firstCard?.w ?? 0) + CARD_GAP, y: sourceCard?.y })
  })

  it('treats a closed group card as not wanted: a new card beside the source takes the group, the closed one keeps it', async () => {
    const { harness, cardOf, source, openFrom } = linkingHarness()
    const from = await source()
    const first = await openFrom(from.componentId, address(CODE, 'a.ts'))
    await harness.model.close(first.cardId)
    const next = await openFrom(from.componentId, address(CODE, 'b.ts'))
    expect(next.cardId).not.toBe(first.cardId)
    expect(cardOf(first.cardId)).toMatchObject({ status: 'closed', linkGroups: [`${from.componentId}#all`] })
    const sourceCard = cardOf(from.cardId)
    expect(cardOf(next.cardId)).toMatchObject({ x: (sourceCard?.x ?? 0) + (sourceCard?.w ?? 0) + CARD_GAP, y: sourceCard?.y })
  })

  it('hands a group to the card its card was merged into, and opens beside the source when that is the source itself', async () => {
    const { harness, cardOf, source, openFrom } = linkingHarness()
    const from = await source()
    const other = await source('other')
    const first = await openFrom(from.componentId, address(CODE, 'a.ts'))
    await harness.model.mergeTab(first.componentId, other.cardId)
    await settle()
    expect(cardOf(first.cardId)).toBeUndefined()
    expect(cardOf(other.cardId)?.linkGroups).toEqual([`${from.componentId}#all`])
    expect((await openFrom(from.componentId, address(CODE, 'b.ts'))).cardId).toBe(other.cardId)
    await harness.model.mergeCard(other.cardId, from.cardId)
    await settle()
    const next = await openFrom(from.componentId, address(CODE, 'c.ts'))
    expect(next.cardId).not.toBe(from.cardId)
  })

  it('opens in a new card when asked to this once (⇧ 点), leaving the rule as it was', async () => {
    const { rulesOf, source, openFrom } = linkingHarness()
    const from = await source()
    const pinned = await openFrom(from.componentId, address(CODE, 'a.ts'))
    const once = await openFrom(from.componentId, address(CODE, 'b.ts'), { alwaysNew: true })
    expect(once.cardId).not.toBe(pinned.cardId)
    expect((await openFrom(from.componentId, address(CODE, 'c.ts'))).cardId).toBe(pinned.cardId)
    expect(rulesOf(from.componentId)).toBeUndefined()
  })

  it('opens in a new card on ⇧ 点 even when several cards show it already, asking nothing (S9 规则表「新卡开在哪」)', async () => {
    const { harness, source, openFrom } = linkingHarness()
    const from = await source()
    const shownTwice = [
      opened(await harness.model.open(address(CODE, 'b.ts'), { userInitiated: true, inNewCard: true })),
      opened(await harness.model.open(address(CODE, 'b.ts'), { userInitiated: true, inNewCard: true })),
    ]
    // A plain click asks which of the two.
    expect(await harness.model.open(address(CODE, 'b.ts'), { from: from.componentId, userInitiated: true })).toMatchObject({ status: 'choosing' })
    const once = await openFrom(from.componentId, address(CODE, 'b.ts'), { alwaysNew: true })
    expect(shownTwice.map(shown => shown.cardId)).not.toContain(once.cardId)
    expect(harness.model.openChoice.getSnapshot()).toBeUndefined()
  })

  it('opens in a new card on ⇧ 点 what no rule links, rather than showing the card that has it', async () => {
    const { harness } = linkingHarness()
    const shown = opened(await harness.model.open(address(CODE, 'a.ts'), { userInitiated: true }))
    const again = await harness.model.open(address(CODE, 'a.ts'), { userInitiated: true, alwaysNew: true })
    expect(again.status).toBe('opened')
    expect(opened(again).cardId).not.toBe(shown.cardId)
  })

  it('opens a new card each time under 「每次新增」, even for what one already shows, as the rule says (S9)', async () => {
    const { tabsOf, source, openFrom } = linkingHarness()
    const from = await source()
    const first = await openFrom(from.componentId, address(DOCUMENT, 'notes.md'))
    const second = await openFrom(from.componentId, address(DOCUMENT, 'notes.md'))
    expect(second.cardId).not.toBe(first.cardId)
    expect([tabsOf(first.cardId), tabsOf(second.cardId)].map(tabs => tabs.map(tab => tab.state))).toEqual([[{ note: 'notes.md' }], [{ note: 'notes.md' }]])
  })

  it('lights up where the user\'s link open went, says when it was there already, and lights nothing for an agent (S9, A3)', async () => {
    const { harness, links, source, openFrom } = linkingHarness()
    const from = await source()
    const first = await openFrom(from.componentId, address(CODE, 'a.ts'))
    expect(links.arrival.getSnapshot()).toMatchObject({ cardId: first.cardId, scene: CODE, wasOpen: false, count: 1 })
    const again = await openFrom(from.componentId, address(CODE, 'a.ts'))
    expect(again.cardId).toBe(first.cardId)
    expect(links.arrival.getSnapshot()).toMatchObject({ cardId: first.cardId, scene: CODE, wasOpen: true, count: 2 })
    await harness.model.open(address(WEB, 'https://example.com'), { from: from.componentId, userInitiated: false })
    expect(links.arrival.getSnapshot()?.count).toBe(2)
  })

  it('switches by a link to a card in the window without moving the camera, and puts one out of sight in the middle (镜头过渡规格 8)', async () => {
    const { harness, cardOf, source, openFrom } = linkingHarness()
    const from = await source()
    const first = await openFrom(from.componentId, address(CODE, 'a.ts'))
    await settle()
    const seenWhole = harness.camera.getSnapshot()
    expect((await openFrom(from.componentId, address(CODE, 'a.ts'))).cardId).toBe(first.cardId)
    expect(harness.camera.getSnapshot()).toBe(seenWhole)
    harness.camera.set({ ...seenWhole, x: seenWhole.x + 5000 })
    await openFrom(from.componentId, address(CODE, 'a.ts'))
    const moved = harness.camera.getSnapshot()
    expect(moved.x).not.toBe(seenWhole.x + 5000)
    const card = cardOf(first.cardId)
    const area = harness.area.getSnapshot()
    const middleOfView = moved.x + area.width / 2 / moved.zoom
    expect((card?.x ?? 0) + (card?.w ?? 0) / 2).toBeCloseTo(middleOfView)
  })

  it('says 「已开着 · 切过来了」 on the bottom bar only when the open showed again what a card had (S9, A3)', async () => {
    const { links, source, openFrom } = linkingHarness()
    const shown: ToastRequest[] = []
    const toasts: ToastService = {
      show: (toast) => {
        shown.push(toast)
        return { dismiss: () => {}, nudge: () => {} }
      },
    }
    const release = followLinkArrivalHint(links, toasts, key => key)
    const from = await source()
    await openFrom(from.componentId, address(CODE, 'a.ts'))
    expect(shown).toEqual([])
    await openFrom(from.componentId, address(CODE, 'a.ts'))
    expect(shown).toEqual([{ kind: 'hint', icon: 'link', text: 'link.alreadyOpen', ms: 2200 }])
    release()
  })

  it('leaves opens that are not linked as they were: no source, a scene the kind does not open, or a card named', async () => {
    const { harness, cardOf, source, openFrom } = linkingHarness()
    const shown = opened(await harness.model.open(address(CODE, 'a.ts'), { userInitiated: true }))
    const from = await source()
    const conversationAgain = await harness.model.open(conversation('source'), { from: from.componentId, userInitiated: true })
    expect(conversationAgain).toEqual({ status: 'revealed', cardId: from.cardId, componentId: from.componentId })
    const named = opened(await harness.model.open(address(CODE, 'b.ts'), { from: from.componentId, card: shown.cardId, userInitiated: true }))
    expect(named.cardId).toBe(shown.cardId)
    expect(cardOf(shown.cardId)).not.toHaveProperty('linkGroups')
    expect(harness.model.links.edges.getSnapshot()).toEqual([])
    await openFrom(from.componentId, address(CODE, 'c.ts'))
  })
})

describe('linkage rules a tab changes (S9 面板)', () => {
  it('reads what applies to each scene: choice, out of the box, group mates, receivers', async () => {
    const { featureOf, source } = linkingHarness()
    const from = await source()
    const group = `${from.componentId}#all`
    expect(featureOf(from.componentId, CODE)).toMatchObject({ choice: 'pin', factory: 'pin', isChanged: false, group, hasReceiver: true })
    expect(featureOf(from.componentId, CODE)?.mates).toEqual([
      { componentId: from.componentId, scene: WEB },
      { componentId: from.componentId, scene: IMAGE },
    ])
    expect(featureOf(from.componentId, DOCUMENT)).toMatchObject({ choice: 'new', factory: 'new', group: undefined, mates: [] })
    expect(featureOf(from.componentId, IMAGE)?.hasReceiver).toBe(false)
  })

  it('stores only what differs from the kind: back to the kind\'s choice, the rule goes', async () => {
    const { links, rulesOf, featureOf, source } = linkingHarness()
    const from = await source()
    const code = { componentId: from.componentId, scene: CODE }
    await links.choose(code, 'new')
    expect(rulesOf(from.componentId)).toEqual({ [CODE]: { choice: 'new' } })
    expect(featureOf(from.componentId, CODE)).toMatchObject({ choice: 'new', isChanged: true })
    await links.choose(code, 'pin')
    expect(rulesOf(from.componentId)).toBeUndefined()
  })

  it('takes a scene out of the tab group into a card of its own, and puts it back', async () => {
    const { links, source, openFrom } = linkingHarness()
    const from = await source()
    const code = { componentId: from.componentId, scene: CODE }
    const web = { componentId: from.componentId, scene: WEB }
    await links.setTogether(code, web, false)
    const codeCard = await openFrom(from.componentId, address(CODE, 'a.ts'))
    const webCard = await openFrom(from.componentId, address(WEB, 'https://example.com'))
    expect(webCard.cardId).not.toBe(codeCard.cardId)
    await links.setTogether(code, web, true)
    expect((await openFrom(from.componentId, address(WEB, 'https://example.org'))).cardId).toBe(codeCard.cardId)
  })

  it('joins a scene of another card\'s tab into a group (别的卡 n 项), so both open into one card', async () => {
    const { links, source, openFrom } = linkingHarness()
    const first = await source('one')
    const second = await source('two')
    await links.setTogether({ componentId: first.componentId, scene: CODE }, { componentId: second.componentId, scene: CODE }, true)
    const fromFirst = await openFrom(first.componentId, address(CODE, 'a.ts'))
    const fromSecond = await openFrom(second.componentId, address(CODE, 'b.ts'))
    expect(fromSecond.cardId).toBe(fromFirst.cardId)
  })

  it('opens into a picked card; once it is closed, opens pinned alone and says so until acknowledged', async () => {
    const { harness, links, rulesOf, featureOf, source, openFrom } = linkingHarness()
    const from = await source()
    const picked = await source('picked')
    const code = { componentId: from.componentId, scene: CODE }
    await links.pickCard(code, picked.cardId)
    expect(featureOf(from.componentId, CODE)).toMatchObject({ choice: 'existing', targetCardId: picked.cardId })
    expect((await openFrom(from.componentId, address(CODE, 'a.ts'))).cardId).toBe(picked.cardId)
    await harness.model.close(picked.cardId)
    expect(featureOf(from.componentId, CODE)).toMatchObject({ choice: 'pin', closedPick: picked.cardId, targetCardId: undefined })
    const alone = await openFrom(from.componentId, address(CODE, 'b.ts'))
    expect(alone.cardId).not.toBe(picked.cardId)
    expect((await openFrom(from.componentId, address(WEB, 'https://example.com'))).cardId).not.toBe(alone.cardId)
    await links.acknowledgeClosedPick(code)
    expect(rulesOf(from.componentId)).toEqual({ [CODE]: { choice: 'pin', group: `${from.componentId}#${CODE}` } })
    expect(featureOf(from.componentId, CODE)).toMatchObject({ closedPick: undefined, targetCardId: alone.cardId })
  })

  it('takes every scene of one tab back to its kind\'s (恢复默认), leaving other tabs alone', async () => {
    const { links, rulesOf, source } = linkingHarness()
    const first = await source('one')
    const second = await source('two')
    await links.choose({ componentId: first.componentId, scene: CODE }, 'new')
    await links.choose({ componentId: first.componentId, scene: DOCUMENT }, 'pin')
    await links.choose({ componentId: second.componentId, scene: CODE }, 'new')
    await links.resetTab(first.componentId)
    expect(rulesOf(first.componentId)).toBeUndefined()
    expect(rulesOf(second.componentId)).toEqual({ [CODE]: { choice: 'new' } })
  })

  it('keeps a tab\'s rules and group card when the tab goes to another card', async () => {
    const { harness, links, source, openFrom } = linkingHarness()
    const from = await source()
    const host = await source('host')
    await links.choose({ componentId: from.componentId, scene: CODE }, 'new')
    const first = await openFrom(from.componentId, address(WEB, 'https://example.com'))
    await harness.model.mergeTab(from.componentId, host.cardId)
    await settle()
    expect((await openFrom(from.componentId, address(WEB, 'https://example.org'))).cardId).toBe(first.cardId)
    const code = await openFrom(from.componentId, address(CODE, 'a.ts'))
    expect(code.cardId).not.toBe(first.cardId)
  })

  it('refuses a pick of a card on another canvas: linkage stays inside one canvas', async () => {
    const { harness, rulesOf, source } = linkingHarness()
    const from = await source()
    const write = harness.records.write([{
      type: 'component-links', id: from.componentId, rules: { [CODE]: { choice: 'existing', cardId: brandString<CardId>('elsewhere') } },
    }])
    await expect(write).rejects.toThrow(/not a card of its canvas/u)
    expect(rulesOf(from.componentId)).toBeUndefined()
  })
})

describe('link items belong to the source kind', () => {
  it('rejects two entries for the same scene without installing the kind', () => {
    const { model } = canvasHarness()
    const repeated = testNoteType({ opens: [codeItem, { ...codeItem, look: { icon: 'fileTypes/typeScript', color: 'orchid' } }] })
    expect(() => model.registerType(repeated)).toThrow(/opens scene .* twice/u)
    expect(() => model.registerType(linkingNote)).not.toThrow()
  })

  it('uses each source’s code colour and keeps its order when two scenes share a line', async () => {
    const { harness, links, source, openFrom, featureOf } = linkingHarness()
    const otherCode: LinkItem = { ...codeItem, look: { icon: 'fileTypes/typeScript', color: 'orchid' }, label: () => 'Other code' }
    harness.model.registerType({
      kind: 'fixture.other', implementation: '@fixture/other', label: () => 'Other',
      plugin: linkingNote.plugin, defaultSize: linkingNote.defaultSize,
      host: 'client', multiple: true, state: linkingNote.state, accepts: {}, opens: [webItem, otherCode],
    })
    const first = await source()
    const second = opened(await harness.model.createCard({
      first: { kind: 'fixture.other', mode: 'state', state: { note: 'other' } }, userInitiated: true,
    }))
    await openFrom(first.componentId, address(CODE, 'first.ts'))
    const target = await openFrom(second.componentId, address(CODE, 'second.ts'))
    expect(featureOf(first.componentId, CODE)?.item).toEqual(shownOf(codeItem))
    expect(featureOf(second.componentId, CODE)?.item).toEqual(shownOf(otherCode))
    expect(links.arrival.getSnapshot()?.item).toEqual(shownOf(otherCode))
    const itemList = (id: ComponentId) => links.edges.getSnapshot().find(edge => edge.fromComponent === id)?.items
    expect(itemList(first.componentId)?.[0].color).toBe('lime')
    expect(itemList(second.componentId)).toEqual([webItem, otherCode].map(shownOf))
    const mark = links.cardMark(target.cardId)
    links.showPanel({ cardId: second.cardId })
    expect(mark.getSnapshot()).toEqual({ kind: 'panel-target', item: shownOf(webItem) })
    await links.choose({ componentId: second.componentId, scene: WEB }, 'new')
    expect(itemList(second.componentId)?.[0]).toEqual(shownOf(otherCode))
    expect(mark.getSnapshot()).toEqual({ kind: 'panel-target', item: shownOf(otherCode) })
    links.startPicking({ componentId: second.componentId, scene: CODE })
    links.pointPick(target.cardId)
    expect(mark.getSnapshot()).toEqual({ kind: 'pick-target', item: shownOf(otherCode) })
    harness.model.maximize(second.cardId)
    expect(mark.getSnapshot()).toBeUndefined()
    harness.model.restore()
    expect(mark.getSnapshot()).toEqual({ kind: 'pick-target', item: shownOf(otherCode) })
    links.cancelPicking()
    expect(links.pickPointed.getSnapshot()).toBeUndefined()
    expect(mark.getSnapshot()).toBeUndefined()
  })
})

describe('what the button, the lines and the close confirmation read', () => {
  it('lists each tab-to-card link once with its scenes in registration order, and counts the cards a card is linked with', async () => {
    const { links, source, openFrom } = linkingHarness()
    const from = await source()
    const other = await source('other')
    const target = await openFrom(from.componentId, address(WEB, 'https://example.com'))
    await openFrom(from.componentId, address(CODE, 'a.ts'))
    expect(links.edges.getSnapshot()).toEqual([
      {
        fromComponent: from.componentId, fromCard: from.cardId, toCard: target.cardId,
        scenes: [CODE, WEB], items: [codeItem, webItem].map(shownOf),
      },
    ])
    await links.setTogether({ componentId: other.componentId, scene: CODE }, { componentId: other.componentId, scene: WEB }, false)
    await openFrom(other.componentId, address(WEB, 'https://example.org'))
    expect(links.linkedCardCount(from.cardId).getSnapshot()).toBe(1)
    expect(links.linkedCardCount(target.cardId).getSnapshot()).toBe(1)
    expect(links.linkedCardCount(other.cardId).getSnapshot()).toBe(1)
  })

  it('asks before closing a linked card: a line per card it opens into or that opens into it, no warning; undone, the lines come back (S9 五, 审查 1.1)', async () => {
    const { harness, links, source, openFrom } = linkingHarness()
    const closing = recordingShell(true)
    const menus = { open: () => {}, close: () => {}, opener: new ValueSource<string | null>(null) }
    const isShown = new ValueSource(true)
    const stage = new StageController(harness.model, harness.registry, harness.cameraControl, isShown, menus, closing.services)
    const from = await source()
    const target = await openFrom(from.componentId, address(WEB, 'https://example.com'))
    await openFrom(from.componentId, address(CODE, 'a.ts'))
    const nameOf = (cardId: CardId) => harness.model.cardNameOf(cardId)?.name
    stage.closeCard(from.cardId)
    await settle()
    expect(closing.asked).toHaveLength(1)
    expect(closing.asked[0]).toMatchObject({
      title: `close card ${String(nameOf(from.cardId))}?`, warning: false, body: 'linked with 1:', danger: true,
      lines: [{ color: paletteVar('lime'), text: `Code+Web → ${String(nameOf(target.cardId))}` }],
    })
    expect(closing.asked[0]?.itemsTitle).toBeUndefined()
    expect(links.edges.getSnapshot()).toEqual([])
    closing.shown[0]?.onUndo?.()
    await settle()
    expect(links.edges.getSnapshot()).toHaveLength(1)
    stage.closeCard(target.cardId)
    await settle()
    expect(closing.asked[1]?.lines).toEqual([{ color: paletteVar('lime'), text: `${String(nameOf(from.cardId))} → Code+Web` }])
  })

  it('asks before closing a tab of a card with others that sends a line out, listing only its own lines; kept on No, no undo bar after (S9, 主人 12-19)', async () => {
    const { harness, links, source, openFrom } = linkingHarness()
    const declining = recordingShell(false)
    const menus = { open: () => {}, close: () => {}, opener: new ValueSource<string | null>(null) }
    const isShown = new ValueSource(true)
    const stage = new StageController(harness.model, harness.registry, harness.cameraControl, isShown, menus, declining.services)
    const host = await source('host')
    const from = await source()
    await harness.model.mergeTab(from.componentId, host.cardId)
    const target = await openFrom(from.componentId, address(WEB, 'https://example.com'))
    // Another card opens into the host card: that line goes to the card, which stays, so closing the tab does not list it.
    const other = await source('other')
    links.startPicking({ componentId: other.componentId, scene: WEB })
    await links.finishPicking(host.cardId)
    await openFrom(other.componentId, address(WEB, 'https://example.org'))
    expect(links.edges.getSnapshot().some(edge => edge.fromComponent === other.componentId && edge.toCard === host.cardId)).toBe(true)
    const nameOf = (cardId: CardId) => harness.model.cardNameOf(cardId)?.name
    stage.closeTab(from.componentId)
    await settle()
    expect(declining.asked).toHaveLength(1)
    expect(declining.asked[0]).toMatchObject({
      title: `close tab ${stage.tabNameOf(from.componentId)}?`, warning: false, body: 'linked with 1:', danger: true,
      lines: [{ color: paletteVar('lime'), text: `Code+Web → ${String(nameOf(target.cardId))}` }],
    })
    // No (Esc): the tab and its line stay.
    expect(harness.model.component(from.componentId)).toBeDefined()
    expect(links.edges.getSnapshot().some(edge => edge.fromComponent === from.componentId)).toBe(true)
    const closing = recordingShell(true)
    const sure = new StageController(harness.model, harness.registry, harness.cameraControl, isShown, menus, closing.services)
    sure.closeTab(from.componentId)
    await settle()
    expect(harness.model.component(from.componentId)).toBeUndefined()
    expect(links.edges.getSnapshot().some(edge => edge.fromComponent === from.componentId)).toBe(false)
    // Closing one tab offers no undo (卡片实现规格 8.2); only closing a card does.
    expect(closing.shown).toEqual([])
  })

  it('closes a tab that sends no line out without asking, and the only tab of a linked card the way the card closes, with its undo', async () => {
    const { harness, links, source, openFrom } = linkingHarness()
    const closing = recordingShell(true)
    const menus = { open: () => {}, close: () => {}, opener: new ValueSource<string | null>(null) }
    const isShown = new ValueSource(true)
    const stage = new StageController(harness.model, harness.registry, harness.cameraControl, isShown, menus, closing.services)
    const host = await source('host')
    const quiet = await source()
    await harness.model.mergeTab(quiet.componentId, host.cardId)
    stage.closeTab(quiet.componentId)
    await settle()
    expect(closing.asked).toEqual([])
    expect(harness.model.component(quiet.componentId)).toBeUndefined()
    const single = await source()
    await openFrom(single.componentId, address(CODE, 'a.ts'))
    stage.closeTab(single.componentId)
    await settle()
    expect(closing.asked[0]?.title).toBe(`close card ${String(harness.model.cardNameOf(single.cardId)?.name)}?`)
    expect(links.edges.getSnapshot()).toEqual([])
    closing.shown[0]?.onUndo?.()
    await settle()
    expect(links.edges.getSnapshot()).toHaveLength(1)
  })

  it('closes a card linked with nothing without asking', async () => {
    const { harness, source } = linkingHarness()
    const closing = recordingShell(true)
    const menus = { open: () => {}, close: () => {}, opener: new ValueSource<string | null>(null) }
    const isShown = new ValueSource(true)
    const stage = new StageController(harness.model, harness.registry, harness.cameraControl, isShown, menus, closing.services)
    const alone = await source()
    stage.closeCard(alone.cardId)
    await settle()
    expect(closing.asked).toEqual([])
    expect(harness.records.getSnapshot().cards.get(alone.cardId)?.status).toBe('closed')
  })

  it.each(['unregister', 'close tab', 'close card', 'switch canvas'])('ends a pick immediately on %s and never revives it', async (cause) => {
    const { model, shownCanvas, externalWrite, sent } = canvasHarness()
    const unregister = model.registerType(linkingNote)
    const from = opened(await model.open(conversation('source'), { userInitiated: true }))
    const target = opened(await model.open(conversation('target'), { userInitiated: true }))
    const { links } = model
    const mark = links.cardMark(target.cardId)
    links.startPicking({ componentId: from.componentId, scene: CODE })
    links.pointPick(target.cardId)
    expect(mark.getSnapshot()?.kind).toBe('pick-target')
    const previous = shownCanvas.getSnapshot()
    const writes = sent.length
    if (cause === 'unregister') unregister()
    if (cause === 'close tab') externalWrite([{ type: 'close-tab', id: from.componentId, keepsCard: true }])
    if (cause === 'close card') externalWrite([{ type: 'close-card', id: from.cardId }])
    if (cause === 'switch canvas') shownCanvas.set(brandString<CanvasId>('elsewhere'))
    expect(links.picking.getSnapshot()).toBeUndefined()
    expect(links.pickPointed.getSnapshot()).toBeUndefined()
    expect(mark.getSnapshot()).toBeUndefined()
    shownCanvas.set(previous)
    if (cause === 'unregister') model.registerType(linkingNote)
    await links.finishPicking(target.cardId)
    expect(links.panel.getSnapshot()).toBeUndefined()
    expect(sent).toHaveLength(writes)
  })

  it('reopens the source panel synchronously while the pick waits offline for the Host', async () => {
    const { harness, links, source, featureOf } = linkingHarness()
    const from = await source()
    const target = await source('target')
    links.showPanel({ cardId: from.cardId })
    links.startPicking({ componentId: from.componentId, scene: CODE })
    harness.failures.push(unreachable())
    const pending = links.finishPicking(target.cardId)
    expect(links.panel.getSnapshot()).toEqual({ cardId: from.cardId })
    expect(featureOf(from.componentId, CODE)?.targetCardId).toBe(target.cardId)
    await settle()
    expect(await Promise.race([pending, Promise.resolve('waiting')])).toBe('waiting')
    expect(links.panel.getSnapshot()).toEqual({ cardId: from.cardId })
  })

  it('does not reopen the source panel if registration ends during the optimistic write', async () => {
    const { model, records } = canvasHarness()
    const unregister = model.registerType(linkingNote)
    const from = opened(await model.open(conversation('source'), { userInitiated: true }))
    const target = opened(await model.open(conversation('target'), { userInitiated: true }))
    model.links.startPicking({ componentId: from.componentId, scene: CODE })
    const stop = records.subscribe(unregister)
    const pending = model.links.finishPicking(target.cardId)
    stop()
    await pending
    expect(model.links.panel.getSnapshot()).toBeUndefined()
  })

  it('keeps which panel is open and which scene is picking a card in the model, and goes back to the panel after a pick', async () => {
    const { links, featureOf, source } = linkingHarness()
    const from = await source()
    const picked = await source('picked')
    links.showPanel({ cardId: from.cardId })
    links.startPicking({ componentId: from.componentId, scene: CODE })
    expect(links.panel.getSnapshot()).toBeUndefined()
    await links.finishPicking(picked.cardId)
    expect(links.picking.getSnapshot()).toBeUndefined()
    expect(links.panel.getSnapshot()).toEqual({ cardId: from.cardId })
    expect(featureOf(from.componentId, CODE)?.targetCardId).toBe(picked.cardId)
  })

  it('disconnects a line: the tab sends that content into a new card next time, both cards stay, other tabs keep theirs', async () => {
    const { harness, links, cardOf, source, openFrom } = linkingHarness()
    const from = await source()
    const other = await source('other')
    await links.setTogether({ componentId: from.componentId, scene: CODE }, { componentId: other.componentId, scene: CODE }, true)
    const target = await openFrom(from.componentId, address(CODE, 'a.ts'))
    links.selectLine({ fromComponent: from.componentId, toCard: target.cardId })
    expect(links.selectedLine.getSnapshot()).toEqual({ fromComponent: from.componentId, toCard: target.cardId })
    await links.disconnectLine({ fromComponent: from.componentId, toCard: target.cardId })
    expect(links.selectedLine.getSnapshot()).toBeUndefined()
    expect(links.edges.getSnapshot().some(edge => edge.fromComponent === from.componentId)).toBe(false)
    expect(cardOf(target.cardId)?.status).toBe('open')
    expect((await openFrom(other.componentId, address(CODE, 'b.ts'))).cardId).toBe(target.cardId)
    const next = await openFrom(from.componentId, address(CODE, 'c.ts'))
    expect(next.cardId).not.toBe(target.cardId)
    expect((await openFrom(from.componentId, address(WEB, 'https://example.com'))).cardId).toBe(next.cardId)
    await settle()
    // Only what went along the line moves: images, which nothing shows, stay in the tab's group.
    const rules = harness.records.getSnapshot().components.get(from.componentId)?.linkRules
    expect(rules).toMatchObject({ [CODE]: { choice: 'pin' }, [WEB]: { choice: 'pin' } })
    expect(rules?.[IMAGE]).toBeUndefined()
  })

  it('counts each time lines come into sight, for the first-time hint', () => {
    const { links } = linkingHarness()
    links.noteLinesShown()
    links.noteLinesShown()
    expect(links.linesShown.getSnapshot()).toBe(2)
  })
  it('counts the user\'s opens by a rule for the ⇧ hint, but not opens asked for anew, by an agent or not linked', async () => {
    const { harness, links, source, openFrom } = linkingHarness()
    const from = await source()
    await openFrom(from.componentId, address(CODE, 'a.ts'))
    await openFrom(from.componentId, address(CODE, 'b.ts'))
    await openFrom(from.componentId, address(CODE, 'c.ts'), { alwaysNew: true })
    await harness.model.open(address(CODE, 'd.ts'), { from: from.componentId, userInitiated: false })
    await harness.model.open(address(CODE, 'e.ts'), { userInitiated: true })
    expect(links.linkedOpens.getSnapshot()).toBe(2)
  })

  it('keeps the link the pointer is on, through the canvas service, until it leaves', async () => {
    const { harness, links, source } = linkingHarness()
    const from = await source()
    const seen: unknown[] = []
    links.pointed.subscribe(() => { seen.push(links.pointed.getSnapshot()) })
    harness.model.pointLink({ from: from.componentId, scene: CODE })
    harness.model.pointLink({ from: from.componentId, scene: CODE })
    harness.model.pointLink({ from: from.componentId, scene: WEB })
    harness.model.pointLink(undefined)
    expect(seen).toEqual([{ from: from.componentId, scene: CODE }, { from: from.componentId, scene: WEB }, undefined])
  })
})
