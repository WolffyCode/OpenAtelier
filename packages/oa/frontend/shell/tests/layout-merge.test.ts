import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CardRecord, TabRecord } from '@openatelier/frontend-canvas'
import { isSame, mergeLayout } from '../src/layout-merge.ts'
import { factory, removeBoard, updateBoard, validateLayout, type Board, type Layout } from '../src/layout.ts'

const tab = (id: string, fields: Partial<TabRecord> = {}): TabRecord => ({ id, kind: 'oa:chat', ...fields })
const card = (id: string, tabs: TabRecord[], fields: Partial<CardRecord> = {}): CardRecord =>
  ({ id, x: 0, y: 0, w: 440, h: 360, z: 1, selected: tabs[0]!.id, tabs, ...fields })
const board = (id: string, cards: CardRecord[] = []): Board => ({
  hidden: false,
  canvas: { id, name: id, color: 'blue', mode: 'free', camera: { x: 0, y: 0, zoom: 1 }, cards, closed: [] },
})

/** Canvas one holds card a with a1 and a2, and card b with b1. Canvas two is empty. */
const base: Layout = {
  version: 1, selected: 'one', primary: 'one', deleted: [],
  boards: [board('one', [card('a', [tab('a1'), tab('a2')]), card('b', [tab('b1')], { z: 2 })]), board('two')],
}

type Change = (doc: Layout) => Layout
const copy = (doc: Layout): Layout => JSON.parse(JSON.stringify(doc))
const onBoard = (id: string, change: (canvas: Board['canvas']) => Partial<Board['canvas']>): Change => doc =>
  updateBoard(doc, id, item => ({ ...item, canvas: { ...item.canvas, ...change(item.canvas) } }))
const onCard = (id: string, change: (card: CardRecord) => Partial<CardRecord>): Change => onBoard('one', ({ cards }) =>
  ({ cards: cards.map(item => item.id === id ? { ...item, ...change(item) } : item) }))
const onTab = (id: string, fields: Partial<TabRecord>): Change => onBoard('one', ({ cards }) =>
  ({ cards: cards.map(item => ({ ...item, tabs: item.tabs.map(tab => tab.id === id ? { ...tab, ...fields } : tab) })) }))
const removeTab = (id: string): Change => onBoard('one', ({ cards }) => ({
  cards: cards.map(item => ({ ...item, tabs: item.tabs.filter(tab => tab.id !== id) })).filter(item => item.tabs.length)
    .map(item => ({ ...item, selected: item.tabs.some(tab => tab.id === item.selected) ? item.selected : item.tabs[0]!.id })),
}))
const closeCard = (id: string): Change => onBoard('one', ({ cards, closed, focus }) => ({
  cards: cards.filter(item => item.id !== id), closed: [...closed, ...cards.filter(item => item.id === id)],
  ...(focus === id && { focus: undefined }),
}))

/** Merge what this window did with what another window stored. Stored documents went through JSON. */
function merge(mine: Change, theirs: Change, from = base) {
  const present = mine(from)
  return { present, merged: validateLayout(mergeLayout(copy(from), present, copy(theirs(from)))) }
}
const same: Change = doc => doc
const canvas = (doc: Layout, id = 'one') => doc.boards.find(item => item.canvas.id === id)!.canvas
const shape = (doc: Layout, id = 'one') => canvas(doc, id).cards.map(item => [item.id, item.tabs.map(tab => tab.id)])
const cardIn = (doc: Layout, id: string) => canvas(doc).cards.find(item => item.id === id)!
const tabIn = (doc: Layout, id: string) => canvas(doc).cards.flatMap(item => item.tabs).find(item => item.id === id)

test('a window without changes takes the other\'s, and one with the only changes stays the same object', () => {
  const change = onCard('a', () => ({ x: 90, name: '改名' }))
  assert.deepEqual(merge(same, change).merged, copy(change(base)))
  const { present, merged } = merge(change, same)
  assert.equal(merged, present)
})

test('changes of different things are both kept, and of the same thing this window\'s is', () => {
  const { merged } = merge(
    doc => onTab('a1', { state: { text: '我的' } })(onCard('a', () => ({ x: 10, y: 0 }))(doc)),
    doc => onTab('a1', { state: { text: '别人的' }, name: '新名字' })(onCard('a', () => ({ x: 70, y: 80, name: '卡名' }))(doc)),
  )
  assert.deepEqual(tabIn(merged, 'a1'), tab('a1', { state: { text: '我的' }, name: '新名字' }))
  // A card's place is one thing: half of each move would put it where nobody did.
  assert.deepEqual([cardIn(merged, 'a').x, cardIn(merged, 'a').y, cardIn(merged, 'a').name], [10, 0, '卡名'])
})

test('a cleared field stays cleared', () => {
  const edited = onTab('a1', { state: { text: '草稿' }, name: '名字' })(base)
  assert.equal(tabIn(merge(onTab('a1', { state: undefined }), same, edited).merged, 'a1')!.state, undefined)
  const { merged } = merge(same, onTab('a1', { state: undefined, name: undefined }), edited)
  assert.deepEqual(tabIn(merged, 'a1'), tab('a1'))
})

test('a removed tab stays removed whatever the other window changed in it, on either side', () => {
  const touch = onTab('a2', { state: { directory: '/new' } })
  for (const { merged } of [merge(removeTab('a2'), touch), merge(touch, removeTab('a2'))]) {
    assert.deepEqual(shape(merged), [['a', ['a1']], ['b', ['b1']]])
  }
  // The last tab takes its card with it.
  assert.deepEqual(shape(merge(onCard('b', () => ({ x: 50 })), removeTab('b1')).merged), [['a', ['a1', 'a2']]])
})

test('a closed card stays in the undo list though the other window moved it', () => {
  const move: Change = doc => onBoard('two', () => ({ cards: [cardIn(doc, 'b')] }))(onBoard('one', ({ cards }) => ({ cards: cards.slice(0, 1) }))(doc))
  for (const { merged } of [merge(closeCard('b'), move), merge(move, closeCard('b'))]) {
    assert.deepEqual(shape(merged), [['a', ['a1', 'a2']]])
    assert.deepEqual(canvas(merged).closed.map(item => item.id), ['b'])
    assert.deepEqual(shape(merged, 'two'), [])
  }
})

test('what was closed with its card or canvas stays closed though the other window moved it out', () => {
  const tearOff: Change = doc => onBoard('one', ({ cards }) => ({ cards: [...cards, card('c', [tab('a1')])] }))(removeTab('a1')(doc))
  for (const { merged } of [merge(closeCard('a'), tearOff), merge(tearOff, closeCard('a'))]) {
    assert.deepEqual(shape(merged), [['b', ['b1']]])
    assert.deepEqual(canvas(merged).closed.map(item => item.tabs.map(tab => tab.id)), [['a1', 'a2']])
  }
  const from = onBoard('two', () => ({ cards: [card('d', [tab('d1')])] }))(base)
  const moveOut: Change = doc => onBoard('one', ({ cards }) => ({ cards: [...cards, card('d', [tab('d1')])] }))(onBoard('two', () => ({ cards: [] }))(doc))
  const remove: Change = doc => removeBoard(doc, 'two', 5)
  for (const { merged } of [merge(remove, moveOut, from), merge(moveOut, remove, from)]) {
    assert.deepEqual(shape(merged), shape(base))
    assert.deepEqual(merged.deleted[0]!.board.canvas.cards.map(item => item.id), ['d'])
  }
})

test('a card reopened here comes back', () => {
  const closed = closeCard('b')(base)
  const reopen = onBoard('one', ({ cards, closed }) => ({ cards: [...cards, ...closed], closed: [] }))
  for (const { merged } of [merge(reopen, onTab('b1', { state: { text: 'x' } }), closed), merge(same, reopen, closed)]) {
    assert.deepEqual(shape(merged), [['a', ['a1', 'a2']], ['b', ['b1']]])
    assert.deepEqual(canvas(merged).closed, [])
  }
})

test('tabs opened in both windows are both there, even in a card the other window emptied', () => {
  const open = (id: string, at: string) => onCard(at, item => ({ tabs: [...item.tabs, tab(id)] }))
  assert.deepEqual(shape(merge(open('mine', 'a'), open('theirs', 'a')).merged), [['a', ['a1', 'a2', 'mine', 'theirs']], ['b', ['b1']]])
  const joinB: Change = doc => onCard('a', item => ({ tabs: [...item.tabs, tab('b1')] }))(removeTab('b1')(doc))
  assert.deepEqual(shape(merge(joinB, open('theirs', 'b')).merged), [['a', ['a1', 'a2', 'b1']], ['b', ['theirs']]])
})

test('a new order is kept and new tabs go beside their neighbour', () => {
  const reverse = onCard('a', ({ tabs }) => ({ tabs: tabs.toReversed() }))
  const insert = onCard('a', ({ tabs }) => ({ tabs: [tabs[0]!, tab('new'), tabs[1]!] }))
  assert.deepEqual(shape(merge(reverse, insert).merged)[0], ['a', ['a2', 'a1', 'new']])
  assert.deepEqual(shape(merge(insert, reverse).merged)[0], ['a', ['a2', 'a1', 'new']])
})

test('where a window looks stays its own', () => {
  const look = (index: number, selected: string, tabId: string): Change => doc => ({
    ...onTab('a1', { scroll: index })(onCard('a', () => ({ selected: tabId, maximized: index === 2, z: index }))(
      onBoard('one', () => ({ camera: { x: index, y: 0, zoom: 1 }, focus: index === 2 ? 'a' : 'b' }))(doc))),
    selected,
  })
  const mine = look(1, 'one', 'a1')
  const { present, merged } = merge(mine, look(2, 'two', 'a2'))
  assert.equal(merged, present)
  const { merged: named } = merge(mine, doc => onCard('a', () => ({ name: '卡名' }))(look(2, 'two', 'a2')(doc)))
  assert.deepEqual(named, onCard('a', () => ({ name: '卡名' }))(present))
  // Also when this window has not looked anywhere else since.
  assert.equal(merge(same, look(2, 'two', 'a2')).merged, base)
})

test('a card the other window opened maximized does not fill this one', () => {
  const add = onBoard('one', ({ cards }) => ({ cards: [...cards, card('c', [tab('c1')], { maximized: true })], focus: 'c' }))
  const { merged } = merge(onCard('a', () => ({ maximized: true })), add)
  assert.deepEqual(canvas(merged).cards.map(item => !!item.maximized), [true, false, false])
})

test('what this window looked at goes over to a neighbour when the other window took it away', () => {
  const looking: Change = doc => onCard('a', () => ({ selected: 'a2' }))(onBoard('one', () => ({ focus: 'b' }))(doc))
  assert.equal(cardIn(merge(looking, removeTab('a2')).merged, 'a').selected, 'a1')
  assert.equal(canvas(merge(looking, closeCard('b')).merged).focus, 'a')
  const onTwo: Change = doc => ({ ...doc, selected: 'two' })
  const { merged } = merge(onTwo, doc => removeBoard(doc, 'two', 5))
  assert.equal(merged.selected, 'one')
  assert.deepEqual(merged.deleted.map(item => [item.board.canvas.id, item.index, item.time]), [['two', 1, 5]])
})

test('a tab that became another component takes no fields of the old one', () => {
  const grid = onTab('b1', { kind: 'oa:grid' })(base)
  const chat = onTab('b1', { kind: 'oa:chat', state: { text: '你好' } })
  const terminal = onTab('b1', { kind: 'oa:terminal', state: { directory: '/' } })
  assert.deepEqual(tabIn(merge(chat, terminal, grid).merged, 'b1'), tab('b1', { state: { text: '你好' } }))
  assert.deepEqual(tabIn(merge(onTab('b1', { name: '名' }), terminal, grid).merged, 'b1'), { id: 'b1', kind: 'oa:terminal', state: { directory: '/' } })
})

test('parts the merge left alone are the objects this window already draws', () => {
  const { present, merged } = merge(onCard('b', () => ({ x: 7 })), onTab('a1', { name: '新' }))
  assert.equal(cardIn(merged, 'b'), cardIn(present, 'b'))
  assert.equal(tabIn(merged, 'a2'), tabIn(present, 'a2'))
  assert.equal(merged.boards[1], present.boards[1])
  assert.notEqual(tabIn(merged, 'a1'), tabIn(present, 'a1'))
})

test('of two first documents the stored one is used, with what this window already put in its own', () => {
  const stored: Layout = { ...base, defaults: factory }
  const fresh: Layout = { version: 1, selected: 'x', primary: 'x', deleted: [], boards: [board('x')] }
  assert.deepEqual(mergeLayout(undefined, fresh, stored), stored)
  const used = { ...fresh, boards: [board('x', [card('c', [tab('c1')])])] }
  const merged = validateLayout(mergeLayout(undefined, used, stored))
  assert.deepEqual(merged.boards.map(item => item.canvas.id).sort(), ['one', 'two', 'x'])
  assert.deepEqual([merged.primary, merged.selected, merged.defaults], ['one', 'x', factory])
})

/** A repeatable sequence of numbers below a limit. */
function dice(seed: number) {
  let state = seed
  return (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor(state / 2 ** 32 * limit)
  }
}

/** One thing a user can do, chosen by chance. */
function act(doc: Layout, roll: (limit: number) => number, name: string): Layout {
  const { canvas: at } = doc.boards[roll(doc.boards.length)]!
  const change = (fields: Partial<Board['canvas']>) => updateBoard(doc, at.id, item => ({ ...item, canvas: { ...item.canvas, ...fields } }))
  const chosen = at.cards[roll(Math.max(1, at.cards.length))]
  if (roll(12) === 0) return { ...doc, boards: [...doc.boards, board(name)] }
  if (roll(12) === 0) return removeBoard(doc, at.id, roll(100))
  if (!chosen || roll(5) === 0) return change({ cards: [...at.cards, card(name, [tab(name + '/1'), tab(name + '/2')], { z: roll(9) })] })
  const others = at.cards.filter(item => item !== chosen)
  switch (roll(6)) {
    case 0: return change({ cards: others, closed: [...at.closed, { ...chosen, maximized: false }], focus: others[0]?.id })
    case 1: return change({ cards: at.cards.map(item => ({ ...item, maximized: item === chosen })), focus: chosen.id })
    case 2: return change({ cards: at.cards.map(item => item === chosen ? { ...item, x: roll(500), name } : item) })
    case 3: {
      const [first, ...rest] = chosen.tabs
      const left = rest.length ? [{ ...chosen, tabs: rest, selected: rest[0]!.id }] : []
      const apart = roll(2) ? [card(name, [first!])] : []
      return change({ cards: [...others, ...left, ...apart], focus: undefined })
    }
    case 4: {
      const target = others[0]
      if (!target) return doc
      return change({ cards: [...others.slice(1), { ...target, tabs: [...target.tabs, ...chosen.tabs] }], focus: target.id })
    }
    default: {
      const last = at.closed.at(-1)
      return last ? change({ cards: [...at.cards, last], closed: at.closed.slice(0, -1), focus: last.id }) : doc
    }
  }
}

/** Only what windows share. */
const shared = (doc: Layout) => JSON.parse(JSON.stringify(doc, (name, value) =>
  ['selected', 'camera', 'focus', 'hidden', 'maximized', 'z', 'scroll'].includes(name) ? undefined : value))

test('any two histories merge into a valid document, lose nothing either still has, and settle after one exchange', () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const roll = dice(seed)
    const run = (doc: Layout, name: string) => {
      let next = doc
      for (let step = roll(6); step >= 0; step--) next = act(next, roll, name + String(step))
      return next
    }
    const from = run(base, 'base')
    const [one, two] = [run(from, 'one'), run(from, 'two')]
    // Window one stores first. Window two is refused, merges and stores. Window one then hears of it.
    const second = validateLayout(mergeLayout(copy(from), two, copy(one)))
    const first = validateLayout(mergeLayout(copy(one), one, copy(second)))
    assert.deepEqual(shared(first), shared(second), 'seed ' + String(seed))
    assert.equal(mergeLayout(copy(second), first, copy(second)), first)
    const tabs = (doc: Layout) => new Set([...doc.boards, ...doc.deleted.map(item => item.board)]
      .flatMap(item => [...item.canvas.cards, ...item.canvas.closed]).flatMap(item => item.tabs.map(tab => tab.id)))
    const [before, here, there, after] = [tabs(from), tabs(two), tabs(one), tabs(second)]
    const expected = [...new Set([...here, ...there])].filter(id => !before.has(id) || (here.has(id) && there.has(id)))
    assert.deepEqual([...after].sort(), expected.sort(), 'seed ' + String(seed))
  }
})

test('a missing field equals an undefined one, and order of names does not matter', () => {
  assert.equal(isSame({ a: 1, b: undefined, c: [1, { d: 2 }] }, { c: [1, { d: 2 }], a: 1 }), true)
  assert.equal(isSame({ a: [] }, { a: {} }), false)
  assert.equal(isSame({ a: null }, {}), false)
})
