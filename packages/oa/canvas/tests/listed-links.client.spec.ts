/** Links of a kind that lists content for the user to go through: a directory whose rows open into cards. */
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { z } from 'zod'
import type { CanvasComponentType, LinkItem, OpenOptions, OpenResult, SceneKind, SceneRequest } from '../src/contract.ts'
import { StageController } from '../src/client/stage.ts'
import { ValueSource } from '../src/client/observable.ts'
import { CARD_GAP } from '../src/layout/world.ts'
import type { CardId, ComponentId } from '../src/types.ts'
import { canvasHarness } from './support/canvas-harness.client.ts'
import { recordingShell } from './support/stage-services.client.ts'
import { testNoteType } from './support/test-note.client.ts'

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    'fixture.list': { readonly name: string }
    'fixture.plain': { readonly name: string }
  }
}

const SCENE: SceneKind = CHAT_SCENES.conversation
const LOOK = { icon: 'g-chat', color: 'sky' } as const
const item = { scene: SCENE, label: () => 'Conversations', rule: 'pin', listing: { pickHint: () => 'click a card' } } as const
const linkItem: LinkItem = { ...item, look: LOOK }
const shownItem = { ...item, ...LOOK }

function plainType<K extends 'fixture.list' | 'fixture.plain'>(kind: K, opens: readonly LinkItem[]): CanvasComponentType<K> {
  return {
    kind, implementation: `@fixture#${kind}`, label: () => kind, glyph: 'g-list', plugin: '@fixture/lists',
    defaultSize: { w: 200, h: 200 }, host: 'client', multiple: true, state: z.object({ name: z.string() }), opens,
  }
}

function conversation(session: string): SceneRequest {
  return { scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session: brandString<OaSessionId>(session) } } }
}

function opened(result: OpenResult): { readonly cardId: CardId; readonly componentId: ComponentId } {
  if (result.status !== 'opened' && result.status !== 'revealed') throw new Error(`not opened: ${result.status}`)
  return result
}

async function listing() {
  const harness = canvasHarness({ area: { width: 4000, height: 2000 } })
  const { model, records } = harness
  model.registerType(testNoteType({ mergeSame: present => present, title: ({ state }) => new ValueSource(state.note) }))
  model.registerType(plainType('fixture.list', [linkItem]))
  model.registerType(plainType('fixture.plain', []))
  const addCard = async (kind: 'fixture.list' | 'fixture.plain') => opened(await model.createCard({
    first: { kind, mode: 'state', state: { name: kind } }, userInitiated: true,
  }))
  const list = await addCard('fixture.list')
  const open = (session: string, extra: Partial<OpenOptions> = {}) =>
    model.open(conversation(session), { from: list.componentId, userInitiated: true, ...extra })
  const tabsOf = (cardId: CardId) => [...records.getSnapshot().components.values()]
    .filter(tab => tab.cardId === cardId)
    .toSorted((left, right) => left.order - right.order)
    .map(tab => (tab.state as { note: string }).note)
  const destination = (session?: string, into?: CardId | 'new-card') => model.linkDestination({
    from: list.componentId, scene: SCENE,
    open: { ...session === undefined ? {} : { request: conversation(session) }, ...into === undefined ? {} : { into } },
  })
  const ref = { componentId: list.componentId, scene: SCENE }
  return { harness, model, records, links: model.links, list, addCard, open, tabsOf, destination, ref }
}

describe('opening from a list', () => {
  it('makes one card beside the list and puts each later tab right of the current one', async () => {
    const { model, records, list, open, tabsOf } = await listing()
    const first = opened(await open('a'))
    const source = records.getSnapshot().cards.get(list.cardId)
    expect(records.getSnapshot().cards.get(first.cardId)).toMatchObject({ x: (source?.x ?? 0) + (source?.w ?? 0) + CARD_GAP, y: source?.y })
    expect(opened(await open('b')).cardId).toBe(first.cardId)
    await model.selectTab(first.cardId, first.componentId)
    const third = opened(await open('c'))
    expect(tabsOf(first.cardId)).toEqual(['a', 'c', 'b'])
    expect(model.focused.getSnapshot()).toEqual({ cardId: first.cardId, componentId: third.componentId })
  })

  it('goes to what any open card shows, asks when several do, and leaves other cards alone', async () => {
    const { model, open, tabsOf, destination } = await listing()
    const elsewhere = opened(await model.open(conversation('a'), { userInitiated: true }))
    expect(destination('a')).toEqual({ kind: 'switch', place: { cardId: elsewhere.cardId, componentId: elsewhere.componentId }, cardName: 'a' })
    expect(await open('a')).toMatchObject({ status: 'revealed', cardId: elsewhere.cardId })
    expect(destination('b')).toEqual({ kind: 'new-card' })
    const own = opened(await open('b'))
    expect(own.cardId).not.toBe(elsewhere.cardId)
    expect(tabsOf(elsewhere.cardId)).toEqual(['a'])
    await open('a', { alwaysNew: true })
    expect(destination('a')).toMatchObject({ kind: 'choose', places: [{}, {}] })
    expect((await open('a')).status).toBe('choosing')
  })

  it('opens a new card, or into a named one, this once without changing the rule', async () => {
    const { open, tabsOf, destination, links } = await listing()
    const pinned = opened(await open('a'))
    const other = opened(await open('b', { alwaysNew: true }))
    expect(other.cardId).not.toBe(pinned.cardId)
    expect(opened(await open('a', { card: other.cardId, alwaysNew: true })).cardId).toBe(other.cardId)
    expect(tabsOf(other.cardId)).toEqual(['b', 'a'])
    expect(destination('a', other.cardId)).toMatchObject({ kind: 'switch' })
    expect(destination('c', other.cardId)).toEqual({ kind: 'into', cardId: other.cardId, cardName: 'a' })
    expect(destination('c', 'new-card')).toEqual({ kind: 'new-card' })
    expect(opened(await open('c')).cardId).toBe(pinned.cardId)
    expect(links.features.getSnapshot().map(feature => feature.isChanged)).toEqual([false])
  })

  it('makes a card again once the pinned one is closed', async () => {
    const { model, open, destination } = await listing()
    const first = opened(await open('a'))
    await model.close(first.cardId)
    expect(destination()).toEqual({ kind: 'new-card' })
    expect(opened(await open('b')).cardId).not.toBe(first.cardId)
  })
})

describe('what the pointer lights', () => {
  it('marks the card and tab an open goes to, or outlines the new card where it then lands', async () => {
    const { model, records, links, list, open } = await listing()
    const point = (session: string) => {
      model.pointLink({ from: list.componentId, scene: SCENE, open: { request: conversation(session) } })
    }
    point('a')
    const landing = links.preview.getSnapshot()?.landing
    const first = opened(await open('a'))
    expect(records.getSnapshot().cards.get(first.cardId)).toMatchObject({ x: landing?.x, y: landing?.y, w: landing?.w, h: landing?.h })
    expect(links.preview.getSnapshot()).toMatchObject({ cards: [first.cardId], tabs: [first.componentId], landing: undefined })
    const mark = links.cardMark(first.cardId)
    expect(mark.getSnapshot()).toEqual({ kind: 'pointed', item: shownItem })
    point('b')
    expect(links.preview.getSnapshot()).toMatchObject({ cards: [first.cardId], tabs: [] })
    links.showPanel({ cardId: list.cardId })
    expect(links.preview.getSnapshot()).toBeUndefined()
    links.showPanel(undefined)
    model.pointLink(undefined)
    expect(mark.getSnapshot()).toBeUndefined()
  })

  it('shows what each choice of the panel would do', async () => {
    const { links, open, ref } = await listing()
    links.pointChoice(ref, 'pin')
    expect(links.preview.getSnapshot()?.landing).toBeDefined()
    const first = opened(await open('a'))
    expect(links.preview.getSnapshot()).toMatchObject({ cards: [first.cardId], landing: undefined })
    links.pointChoice(ref, 'existing')
    expect(links.preview.getSnapshot()).toMatchObject({ cards: [], landing: undefined })
    links.pointChoice(ref, 'new')
    expect(links.preview.getSnapshot()?.landing).toBeDefined()
    links.pointChoice(ref, undefined)
    expect(links.preview.getSnapshot()).toBeUndefined()
  })
})

describe('the cards to choose from', () => {
  it('lists those showing the content, last used first, telling equal names apart by place', async () => {
    const { model, addCard, open } = await listing()
    await addCard('fixture.plain')
    const first = opened(await open('a'))
    await open('b')
    const second = opened(await open('b', { alwaysNew: true }))
    model.raise(second.cardId)
    const choices = model.cardChoices(SCENE)
    expect(choices.map(({ cardId, name, tabCount }) => ({ cardId, name, tabCount }))).toEqual([
      { cardId: second.cardId, name: 'b', tabCount: 1 }, { cardId: first.cardId, name: 'b', tabCount: 2 },
    ])
    expect(choices.every(choice => choice.where !== undefined)).toBe(true)
    await model.selectTab(first.cardId, first.componentId)
    expect(model.cardChoices(SCENE).map(choice => [choice.name, choice.where])).toEqual([['b', undefined], ['a', undefined]])
  })

  it('takes a pick only of such a card, and goes back to the earlier card when the pick is closed', async () => {
    const { model, links, list, addCard, open, ref, destination } = await listing()
    expect(links.hasPickable(shownItem)).toBe(false)
    const plain = await addCard('fixture.plain')
    const pinned = opened(await open('a'))
    const other = opened(await open('b', { alwaysNew: true }))
    links.startPicking(ref)
    expect(links.cardMark(plain.cardId).getSnapshot()).toBeUndefined()
    expect(links.cardMark(other.cardId).getSnapshot()).toEqual({ kind: 'pick-dim' })
    links.pointPick(plain.cardId)
    expect(links.pickPointed.getSnapshot()).toBeUndefined()
    await links.finishPicking(plain.cardId)
    expect(links.picking.getSnapshot()).toBeDefined()
    expect(links.pickNudges.getSnapshot()).toBe(1)
    await links.finishPicking(other.cardId)
    expect(links.panel.getSnapshot()).toEqual({ cardId: list.cardId })
    expect(destination('c')).toMatchObject({ kind: 'into', cardId: other.cardId })
    await model.close(other.cardId)
    expect(destination('c')).toMatchObject({ kind: 'into', cardId: pinned.cardId })
    await links.acknowledgeClosedPick(ref)
    expect(links.features.getSnapshot()[0]).toMatchObject({ isChanged: false, closedPick: undefined, targetCardId: pinned.cardId })
  })
})

it('closes either end of a list’s line without asking', async () => {
  const { harness, model, list, open } = await listing()
  const { services, asked } = recordingShell()
  const menus = { open: () => {}, close: () => {}, opener: new ValueSource<string | null>(null) }
  const stage = new StageController(model, harness.registry, harness.cameraControl, new ValueSource(true), menus, services)
  const target = opened(await open('a'))
  expect(model.links.edges.getSnapshot()).toHaveLength(1)
  stage.closeCard(target.cardId)
  await expect.poll(() => model.cards.getSnapshot().find(card => card.id === target.cardId)?.status).toBe('closed')
  await open('b')
  stage.closeCard(list.cardId)
  await expect.poll(() => model.cards.getSnapshot().find(card => card.id === list.cardId)?.status).toBe('closed')
  expect(asked).toEqual([])
})
