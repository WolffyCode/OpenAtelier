/**
 * Merge the document of this window with the one another window stored. Canvases, cards and tabs are matched by their ids
 * and compared field by field with the last document both agreed on:
 * - A field only one window changed keeps that change. If both changed it, this window's value is used.
 * - What either window removed stays removed. What either closed stays in the undo list, even if the other moved it.
 * - Where this window looks belongs to it: the canvas it shows, its cameras, focus, stacking and reading positions.
 */
import type { CanvasRecord, CardRecord, TabRecord } from '@openatelier/frontend-canvas'
import type { Board, Deleted, Layout } from './layout.ts'

/** Where a record is kept: in a canvas or a card, and whether in its undo list. */
interface Spot<T> {
  value: T
  owner: string
  isClosed: boolean
  /** Neither the record nor anything around it is closed. */
  isLive: boolean
}
interface BoardSpot extends Spot<Board> { deletion?: Pick<Deleted, 'index' | 'time'> }
interface Records {
  boards: Map<string, BoardSpot>
  cards: Map<string, Spot<CardRecord>>
  tabs: Map<string, Spot<TabRecord>>
}
type Versions<T> = { base?: T | undefined; mine?: T | undefined; theirs?: T | undefined }
type Fields = Record<string, unknown>

/** Assembled from the merged records below them, not merged as fields. */
const CHILDREN = ['canvas', 'boards', 'deleted', 'cards', 'closed', 'tabs']
const OWN = {
  layout: ['selected'], board: ['hidden'], canvas: ['camera', 'focus'], card: ['selected', 'maximized', 'z'], tab: ['scroll'],
}
/** The settings of a document before it is stored for the first time. */
const UNSTORED = { muted: false, defaults: undefined }
/** Fields that only make sense together. */
const TOGETHER = [['x', 'y', 'w', 'h'], ['mode', 'extent']]

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null

/** A field set to undefined is not stored, so it equals a missing one. */
export function isSame(one: unknown, other: unknown): boolean {
  if (one === other) return true
  if (!isObject(one) || !isObject(other) || Array.isArray(one) !== Array.isArray(other)) return false
  const names = new Set([...Object.keys(one), ...Object.keys(other)])
  return [...names].every(name => isSame(one[name], other[name]))
}

function recordsOf(doc: Layout | undefined): Records {
  const records: Records = { boards: new Map(), cards: new Map(), tabs: new Map() }
  function addCard(card: CardRecord, owner: string, isClosed: boolean, isLive: boolean) {
    records.cards.set(card.id, { value: card, owner, isClosed, isLive })
    for (const tab of card.tabs) records.tabs.set(tab.id, { value: tab, owner: card.id, isClosed: false, isLive })
  }
  function addBoard(board: Board, deletion?: Deleted) {
    const { id, cards, closed } = board.canvas
    const isLive = !deletion
    records.boards.set(id, { value: board, owner: '', isClosed: !isLive, isLive, ...(deletion && { deletion: { index: deletion.index, time: deletion.time } }) })
    for (const card of cards) addCard(card, id, false, isLive)
    for (const card of closed) addCard(card, id, true, false)
  }
  for (const board of doc?.boards ?? []) addBoard(board)
  for (const item of doc?.deleted ?? []) addBoard(item.board, item)
  return records
}

function versionsOf<T>(id: string, sides: { base: Map<string, T>; mine: Map<string, T>; theirs: Map<string, T> }): Versions<T> {
  return { base: sides.base.get(id), mine: sides.mine.get(id), theirs: sides.theirs.get(id) }
}

/** A record the last common document had is gone once either window removed it. */
function isRemoved({ base, mine, theirs }: Versions<unknown>) {
  return base !== undefined && (mine === undefined || theirs === undefined)
}

function chooseSpot<S extends Spot<unknown>>({ base, mine, theirs }: Versions<S>): S {
  if (!mine || !theirs) return (mine ?? theirs)!
  if (!base) return mine
  // Closing wins over a move in the other window.
  if (base.isLive && !mine.isLive) return mine
  if (base.isLive && !theirs.isLive) return theirs
  const hasMoved = mine.owner !== base.owner || mine.isClosed !== base.isClosed
  return hasMoved ? mine : theirs
}

/** @param own - fields that always keep this window's value. */
function mergeFields<T extends object>({ base, mine, theirs }: Versions<T>, own: readonly string[]): T {
  if (!mine || !theirs) return (mine ?? theirs)!
  const [before, here] = [(base ?? {}) as Fields, mine as Fields]
  const merged = { ...theirs } as Fields
  function keepMine(names: readonly string[]) {
    for (const name of names) {
      if (here[name] === undefined) delete merged[name]
      else merged[name] = here[name]
    }
  }
  const names = new Set([...Object.keys(before), ...Object.keys(here), ...Object.keys(theirs)])
  for (const name of [...own, ...CHILDREN]) names.delete(name)
  for (const name of names) {
    const group = TOGETHER.find(together => together.includes(name)) ?? [name]
    if (!base || !group.every(member => isSame(before[member], here[member]))) keepMine(group)
  }
  keepMine(own)
  return merged as T
}

/** A tab whose kind changed shows another component. None of the old one's fields apply to it. */
function mergeTab(versions: Versions<TabRecord>): TabRecord {
  const { base, mine, theirs } = versions
  if (!mine || !theirs || mine.kind === theirs.kind) return mergeFields(versions, OWN.tab)
  return base?.kind === mine.kind ? theirs : mine
}

/** This window's order if it changed the order, otherwise the other's. Records only the unused order has go beside their neighbour. */
function mergeOrder(members: ReadonlySet<string>, base: string[], mine: string[], theirs: string[]): string[] {
  const isShared = (id: string) => base.includes(id) && mine.includes(id)
  const hasReordered = !isSame(base.filter(isShared), mine.filter(isShared))
  const [chosen, other] = hasReordered ? [mine, theirs] : [theirs, mine]
  const order = chosen.filter(id => members.has(id))
  let previous: string | undefined
  for (const id of other) {
    if (!members.has(id)) continue
    if (!order.includes(id)) order.splice(previous === undefined ? 0 : order.indexOf(previous) + 1, 0, id)
    previous = id
  }
  return order
}

/** The nearest one before a removed record that is still there, or else the first. */
function neighbourOf(removed: string, before: string[], present: string[]): string | undefined {
  const earlier = before.slice(0, Math.max(0, before.indexOf(removed)))
  return earlier.findLast(id => present.includes(id)) ?? present[0]
}

/** The tab this window shows in a card, or the one that took its place as if it had been closed here. */
function selectedTab(tabs: TabRecord[], card: CardRecord, before: CardRecord | undefined): string {
  const isPresent = (id: string) => tabs.some(tab => tab.id === id)
  if (isPresent(card.selected)) return card.selected
  const index = before?.tabs.findIndex(tab => tab.id === card.selected) ?? 0
  return tabs[Math.min(Math.max(0, index), tabs.length - 1)]!.id
}

function focusedCard(cards: CardRecord[], focus: string | undefined): string | undefined {
  if (focus === undefined || cards.some(card => card.id === focus)) return focus
  return cards.toSorted((one, other) => other.z - one.z)[0]?.id
}

/** Two windows that open an empty store each make a first canvas. This one is dropped unless something was put in it. */
function withoutUnusedBoards(doc: Layout): Layout {
  return { ...doc, boards: doc.boards.filter(({ canvas }) => canvas.cards.length > 0 || canvas.closed.length > 0) }
}

/**
 * @param base - the last document this window and the store agreed on; undefined if nothing was stored yet.
 * @param mine - this window's document.
 * @param theirs - the stored document.
 * @returns the merged document. Every part that did not change for this window is the same object as in `mine`.
 */
export function mergeLayout(base: Layout | undefined, mine: Layout, theirs: Layout): Layout {
  const [before, here, there] = [recordsOf(base), recordsOf(base ? mine : withoutUnusedBoards(mine)), recordsOf(theirs)]
  const boardSides = { base: before.boards, mine: here.boards, theirs: there.boards }
  const cardSides = { base: before.cards, mine: here.cards, theirs: there.cards }
  const tabSides = { base: before.tabs, mine: here.tabs, theirs: there.tabs }

  function group<T>(ids: Iterable<string>, spotOf: (id: string) => Spot<T>) {
    const groups = new Map<string, Set<string>>()
    for (const id of ids) {
      const { owner, isClosed } = spotOf(id)
      const key = owner + (isClosed ? '/closed' : '')
      groups.set(key, (groups.get(key) ?? new Set()).add(id))
    }
    return groups
  }
  const tabIds = [...new Set([...here.tabs.keys(), ...there.tabs.keys()])].filter(id => !isRemoved(versionsOf(id, tabSides)))
  const tabsByCard = group(tabIds, id => chooseSpot(versionsOf(id, tabSides)))
  // A card lives as long as a tab is left in it, so a tab one window opened survives when the other emptied the card.
  const cardsByList = group(tabsByCard.keys(), id => chooseSpot(versionsOf(id, cardSides)))

  function tabsOf(cardId: string): TabRecord[] {
    const { base, mine, theirs } = versionsOf(cardId, cardSides)
    const idsIn = (card?: Spot<CardRecord>) => card?.value.tabs.map(tab => tab.id) ?? []
    return mergeOrder(tabsByCard.get(cardId)!, idsIn(base), idsIn(mine), idsIn(theirs)).map((id) => {
      const { base, mine, theirs } = versionsOf(id, tabSides)
      return reuse(mergeTab({ base: base?.value, mine: mine?.value, theirs: theirs?.value }), mine?.value)
    })
  }
  function cardOf(id: string): CardRecord {
    const { base, mine, theirs } = versionsOf(id, cardSides)
    const card = mergeFields({ base: base?.value, mine: mine?.value, theirs: theirs?.value }, OWN.card)
    const tabs = tabsOf(id)
    const spot = chooseSpot({ base, mine, theirs })
    // A card fills this window only where this window maximized it.
    const canFill = mine?.owner === spot.owner && !spot.isClosed
    const maximized = card.maximized && !canFill ? false : card.maximized
    return reuse({
      ...card, ...(maximized !== card.maximized && { maximized }), tabs, selected: selectedTab(tabs, card, mine?.value),
    }, mine?.value)
  }
  function cardsOf(boardId: string, list: 'cards' | 'closed'): CardRecord[] {
    const { base, mine, theirs } = versionsOf(boardId, boardSides)
    const idsIn = (board?: BoardSpot) => board?.value.canvas[list].map(card => card.id) ?? []
    const members = cardsByList.get(boardId + (list === 'closed' ? '/closed' : '')) ?? new Set()
    return mergeOrder(members, idsIn(base), idsIn(mine), idsIn(theirs)).map(cardOf)
  }
  function canvasOf(id: string, versions: Versions<Board>): CanvasRecord {
    const { base, mine, theirs } = versions
    const canvas = mergeFields({ base: base?.canvas, mine: mine?.canvas, theirs: theirs?.canvas }, OWN.canvas)
    const cards = cardsOf(id, 'cards')
    const { focus: focused, ...rest } = canvas
    const focus = focusedCard(cards, focused)
    return reuse({ ...rest, ...(focus !== undefined && { focus }), cards, closed: cardsOf(id, 'closed') }, mine?.canvas)
  }
  function boardOf(id: string): Board {
    const { base, mine, theirs } = versionsOf(id, boardSides)
    const versions = { base: base?.value, mine: mine?.value, theirs: theirs?.value }
    return reuse({ ...mergeFields(versions, OWN.board), canvas: canvasOf(id, versions) }, mine?.value)
  }

  const boardIds = new Set([...here.boards.keys(), ...there.boards.keys()].filter(id => !isRemoved(versionsOf(id, boardSides))))
  const spotOfBoard = (id: string) => chooseSpot(versionsOf(id, boardSides))
  const liveIn = (doc?: Layout) => doc?.boards.map(board => board.canvas.id) ?? []
  const deletedIn = (doc?: Layout) => doc?.deleted.map(item => item.board.canvas.id) ?? []
  const live = new Set([...boardIds].filter(id => spotOfBoard(id).isLive))
  const deleted = new Set([...boardIds].filter(id => !live.has(id)))
  const liveOrder = mergeOrder(live, liveIn(base), liveIn(mine), liveIn(theirs))
  const fallback = base ? neighbourOf(mine.selected, liveIn(mine), liveOrder)! : theirs.selected
  const selected = live.has(mine.selected) ? mine.selected : fallback
  const boards = liveOrder.map(boardOf)
  const trash = mergeOrder(deleted, deletedIn(base), deletedIn(mine), deletedIn(theirs)).map((id): Deleted =>
    reuse({ ...spotOfBoard(id).deletion!, board: boardOf(id) }, mine.deleted.find(item => item.board.canvas.id === id)))
  return reuse({
    ...mergeFields({ base: base ?? { ...mine, ...UNSTORED }, mine, theirs }, OWN.layout), selected, boards, deleted: trash,
  }, mine)
}

/** Keep the object the window already draws if the merge left it as it was. */
function reuse<T extends object>(merged: T, present: T | undefined): T {
  if (!present) return merged
  const kept: Fields = {}
  for (const [name, value] of Object.entries(merged)) {
    const old = (present as Fields)[name]
    kept[name] = value !== old && isSame(value, old) ? old : value
  }
  return isSame(kept, present) ? present : kept as T
}
