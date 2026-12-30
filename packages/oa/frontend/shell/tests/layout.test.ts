import { boardMark } from '../src/boards.ts'
import { restoreTabStatus } from '../src/index.ts'
import { appearance, arrange } from '../src/design.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseLayoutFeed, parseLayoutView } from '@openatelier/contracts-backend'
import { fresh, reload, saved } from './layout-fixture.ts'
import { viewOf } from '../src/compose.ts'
import { active, freshBoard, openTabs, patchTabs, removeBoard, restoreBoard } from '../src/layout.ts'
import { matchItems } from '@openatelier/frontend-ui-base'
import { BAR_BUTTON_IDS, DEFAULT_BAR_LAYOUT, layoutOf, spotOf, withButtonAt } from '../src/bar-layout.ts'
import { folded } from '../src/bars.ts'

function fixture() {
  const doc = fresh()
  const second = freshBoard(doc.boards)
  doc.boards.push(second)
  const target = { workspaceId: 'work', agentId: 'old' }
  second.canvas.cards.push({
    id: 'c', x: 3, y: 5, w: 440, h: 360, z: 1, selected: 'first',
    tabs: [{ id: 'first', kind: 'oa:chat', hostId: doc.hostId, target, reading: { row: 'e/2', offset: -4 } },
      { id: 'copy', kind: 'oa:chat', hostId: doc.hostId, target, reading: { row: 'e/8', offset: 3 } }],
  })
  return { doc, second }
}

test('default identity survives reordering, deletion, persistence and restoration of the neighbouring board', () => {
  const { doc, second } = fixture()
  assert.equal(active(doc).canvas.name, '画布 1')
  assert.equal(second.canvas.name, '画布 2')
  assert.equal(second.canvas.color, 'blue')
  doc.boards.reverse()
  doc.selected = second.canvas.id
  assert.equal(removeBoard(doc, doc.primary), doc)
  const removed = removeBoard(doc, second.canvas.id)
  assert.equal(removed.primary, removed.selected)
  assert.equal(openTabs(removed).length, 0)
  const loaded = reload(removed)
  assert.deepEqual(restoreBoard(loaded, second.canvas.id), doc)
})

test('one shared update preserves independent reading positions, closed tabs do not revive', () => {
  const { doc } = fixture()
  const next = patchTabs(doc, new Set(['first', 'copy']), { state: { draft: 'type once' } })
  assert.deepEqual(openTabs(next).map(tab => [tab.state?.draft, tab.reading]), [
    ['type once', { row: 'e/2', offset: -4 }], ['type once', { row: 'e/8', offset: 3 }],
  ])
  assert.equal(patchTabs(next, new Set(['removed']), { state: { draft: 'stale' } }), next)
  assert.equal(patchTabs(next, new Set(['first']), { state: { draft: 'type once' } }), next)
})

test('preserve targets from other workspaces but reject inconsistent boards and malformed or duplicate bar controls', () => {
  const { doc, second } = fixture()
  const read = () => reload(doc)
  assert.deepEqual(read(), doc)
  second.canvas.cards[0]!.tabs[0]!.hostId = 'other'
  assert.deepEqual(read(), doc)
  second.canvas.cards[0]!.tabs[0]!.target!.workspaceId = 'elsewhere'
  assert.deepEqual(read(), doc)
  second.canvas.cards[0]!.tabs[0]!.hostId = doc.hostId
  assert.deepEqual(read(), doc)
  const feed = saved(doc)
  assert.throws(() => parseLayoutFeed({ ...feed, records: [...feed.records, feed.records[1]] }), { code: 'oa:error.invalid' })
  assert.equal(layoutOf({ ...DEFAULT_BAR_LAYOUT, top: { start: [BAR_BUTTON_IDS.settings], end: [] } }), undefined)
  assert.equal(layoutOf({ ...DEFAULT_BAR_LAYOUT, top: { start: ['legacy'], end: [] } }), undefined)
})

test('bar placements use the following button or append, and narrow windows fold settings first', () => {
  const { settings, notifications, zoom } = BAR_BUTTON_IDS
  const place = { edge: 'right', segment: 'start', before: notifications } as const
  const moved = withButtonAt(DEFAULT_BAR_LAYOUT, zoom, place)
  assert.deepEqual(spotOf(moved, zoom), place)
  assert.deepEqual(moved.right.start, [settings, zoom, notifications])
  const last = { edge: 'right', segment: 'start' } as const
  const appended = withButtonAt(moved, settings, last)
  assert.deepEqual(spotOf(appended, settings), last)
  assert.deepEqual(appended.right.start, [zoom, notifications, settings])
  assert.deepEqual([...folded([BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.zoom, BAR_BUTTON_IDS.notifications], 64)],
    [BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.notifications])
  assert.notEqual(layoutOf(moved), undefined)
})

test('search combines Chinese initials, NFKC width normalization and secondary fields', () => {
  const choices = [{ keys: { title: '重命名', subtitle: '画布' } }, { keys: { title: 'Ｄｅｐｌｏｙ' } }]
  assert.equal(matchItems(choices, 'cmm 画布')[0]?.item, choices[0])
  assert.equal(matchItems(choices, 'deploy')[0]?.item, choices[1])
  assert.equal(matchItems(choices, 'cmm deploy').length, 0)
})

test('design followers receive new default bars and independent boards keep custom placements', () => {
  const { doc, second } = fixture()
  const custom = withButtonAt(DEFAULT_BAR_LAYOUT, BAR_BUTTON_IDS.search, { edge: 'left', segment: 'start' })
  const pinned = arrange(doc, second.canvas.id, custom)
  const shared = withButtonAt(DEFAULT_BAR_LAYOUT, BAR_BUTTON_IDS.sessions, { edge: 'right', segment: 'end' })
  const next = arrange(pinned, undefined, shared)
  assert.deepEqual(appearance(active(next), next), shared)
  assert.deepEqual(appearance(next.boards[1]!, next), custom)
  const restored = arrange(next, second.canvas.id, shared)
  assert.equal(restored.boards[1]?.bars, undefined)
  const saved = reload(restored)
  assert.deepEqual(appearance(saved.boards[1]!, saved), shared)
})

test('board indicators follow only current approval or error states without persisting any notifications', () => {
  const { doc, second } = fixture()
  const states = new Map([['first', '执行中'], ['copy', '已完成'], ['missing', '等你批准']])
  assert.equal(boardMark(doc.boards, states), undefined)
  states.set('first', '出错')
  assert.equal(boardMark([second], states), 'info')
  states.set('copy', '等你批准')
  assert.equal(boardMark([second], states), 'action')
  assert.equal(boardMark(removeBoard(doc, second.canvas.id).boards, states), undefined)
  states.clear()
  assert.equal(boardMark([second], states), undefined)
})

test('an agent without a workspace round-trips without a synthetic directory; malformed IDs are rejected', () => {
  const { doc } = fixture()
  const identity = { agentId: 'solo' }
  const stored = (target: unknown) => {
    Object.assign(openTabs(doc)[0]!, { target })
    return reload(doc)
  }
  assert.deepEqual(openTabs(stored(identity))[0]?.target, identity)
  for (const workspaceId of [null, '', 0, 'x'.repeat(513)]) {
    assert.throws(() => stored({ ...identity, workspaceId }), { code: 'oa:error.invalid' })
  }
  for (const target of [{ agentId: 'solo', instanceId: 'local' }, { workspaceId: 'only' }]) {
    assert.throws(() => stored(target), { code: 'oa:error.invalid' })
  }
})

test('a new canvas receives cached titles and states for all its tabs, not other boards or closed cards', () => {
  const { doc, second } = fixture()
  const card = second.canvas.cards[0]!
  card.tabs.push({ id: 'fresh', kind: 'oa:grid' })
  second.canvas.closed.push({ ...card, id: 'old', tabs: [{ id: 'closed', kind: 'oa:grid' }], selected: 'closed' })
  const titles = new Map([['first', 'build'], ['copy', 'shell'], ['closed', 'old']])
  const states = new Map([['first', ''], ['copy', '回了话'], ['closed', '出错']])
  const calls: unknown[] = []
  const status = (ids: ReadonlySet<string>, title: string, state: string) => calls.push([[...ids], title, state])
  restoreTabStatus(active(doc), { status }, titles, states)
  assert.deepEqual(calls, [])
  restoreTabStatus(second, { status }, titles, states)
  assert.deepEqual(calls, [[['first'], 'build', ''], [['copy'], 'shell', '回了话']])
})

test('an unreadable view never invalidates stored data and a bad tab cannot replace the saved feed', () => {
  const { doc, second } = fixture()
  const original = saved(doc)
  const before = structuredClone(original)
  const view = viewOf(removeBoard(doc, second.canvas.id, 9))
  view.canvases[second.canvas.id]!.camera.zoom = 0
  assert.throws(() => parseLayoutView(view), { code: 'oa:error.invalid' })
  assert.deepEqual(parseLayoutFeed(original), before)
  const duplicate = original.records.map(item => item.type === 'tab' ? { ...item, id: doc.primary } : item)
  assert.throws(() => parseLayoutFeed({ ...original, records: duplicate }), { code: 'oa:error.invalid' })
  assert.deepEqual(original, before)
})
