import { boardMark } from '../src/boards.ts'
import { restoreTabStatus } from '../src/index.ts'
import { appearance, arrange } from '../src/design.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackendError, methods, openTabs, type LayoutSnapshot, type LayoutWrite } from '@openatelier/contracts-backend'
import { active, freshBoard, LayoutWriter, parseLayout, patchTabs, removeBoard, restoreBoard } from '../src/layout.ts'
import { matchItems } from '../src/matching.ts'
import { BAR_BUTTON_IDS, DEFAULT_BAR_LAYOUT, layoutOf, spotOf, withButtonAt } from '../src/bar-layout.ts'
import { folded } from '../src/bars.ts'

const empty = { revision: 0, layout: null }
function fixture() {
  const doc = parseLayout(empty)
  const second = freshBoard(doc.boards)
  doc.boards.push(second)
  const target = { workspaceId: 'work', instanceId: 'instance', agentId: 'old' }
  second.canvas.cards.push({
    id: 'c', x: 3, y: 5, w: 440, h: 360, z: 1, selected: 'first',
    tabs: [{ id: 'first', kind: 'oa:chat', target, scroll: 200 }, { id: 'copy', kind: 'oa:chat', target, scroll: 80 }],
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
  const loaded = parseLayout({ ...empty, revision: 1, layout: JSON.stringify(removed) })
  assert.deepEqual(restoreBoard(loaded, second.canvas.id), doc)
})

test('one shared update preserves independent reading positions, closed tabs do not revive', () => {
  const { doc } = fixture()
  const next = patchTabs(doc, new Set(['first', 'copy']), { state: 'type once' })
  assert.deepEqual(openTabs(next).map(tab => [tab.state, tab.scroll]), [['type once', 200], ['type once', 80]])
  assert.equal(patchTabs(next, new Set(['removed']), { state: 'stale' }), next)
  assert.equal(patchTabs(next, new Set(['first']), { state: 'type once' }), next)
})

test('preserve targets from other workspaces but reject inconsistent boards and malformed or duplicate bar controls', () => {
  const { doc, second } = fixture()
  const read = () => parseLayout({ ...empty, revision: 1, layout: JSON.stringify(doc) })
  assert.deepEqual(read(), doc)
  second.canvas.cards[0]!.tabs[0]!.target!.instanceId = 'other'
  assert.deepEqual(read(), doc)
  second.canvas.cards[0]!.tabs[0]!.target!.workspaceId = 'elsewhere'
  assert.deepEqual(read(), doc)
  second.canvas.cards[0]!.tabs[0]!.target!.instanceId = 'instance'
  assert.deepEqual(read(), doc)
  second.canvas.id = doc.primary
  assert.throws(read, new BackendError('oa:error.invalid'))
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

test('serialize writes and coalesce intervening edits without moving the revision early', async () => {
  const { doc } = fixture()
  const calls: LayoutWrite[] = []
  const pending = Promise.withResolvers<LayoutSnapshot>()
  const backend = {
    [methods.saveLayout]: async (input: LayoutWrite) => {
      calls.push(input)
      if (calls.length === 1) return pending.promise
      return { ...input, revision: input.revision + 1 }
    },
  }
  const writer = new LayoutWriter(empty, backend, error => assert.fail(String(error)))
  writer.enqueue(doc)
  const first = writer.flush()
  writer.enqueue({ ...doc, primary: doc.boards[1]!.canvas.id })
  writer.enqueue({ ...doc, primary: doc.boards[1]!.canvas.id, selected: doc.boards[1]!.canvas.id })
  await writer.flush()
  assert.equal(calls.length, 1)
  pending.resolve({ ...calls[0]!, revision: 1 })
  await first
  assert.deepEqual(calls.map(item => item.revision), [0, 1])
  assert.equal(parseLayout(calls[1]!).selected, doc.boards[1]!.canvas.id)
  assert.equal(writer.dirty, false)
})

test('a conflicting writer preserves local edits, stops automatic replay and checks the saved revision', async () => {
  const { doc } = fixture()
  const errors: unknown[] = []
  const conflict = new BackendError('oa:error.conflict')
  const backend = { [methods.saveLayout]: async () => { throw conflict } }
  const writer = new LayoutWriter(empty, backend, error => errors.push(error))
  writer.enqueue(doc)
  await writer.flush()
  writer.enqueue({ ...doc, primary: doc.boards[1]!.canvas.id })
  await writer.flush()
  assert.deepEqual(errors, [conflict])
  assert.equal(writer.dirty, true)
  assert.throws(() => writer.resume(backend, { ...empty, revision: 2 }), conflict)
  assert.throws(() => writer.resume(backend, { ...empty, layout: JSON.stringify(doc) }), new BackendError('oa:error.conflict'))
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
  const saved = parseLayout({ ...empty, revision: 1, layout: JSON.stringify(restored) })
  assert.deepEqual(appearance(saved.boards[1]!, saved), shared)
})

test('a late receipt cannot replace newer edits after a verified reconnect', async () => {
  const { doc } = fixture()
  const first = Promise.withResolvers<LayoutSnapshot>()
  const writes: LayoutWrite[] = []
  const failures: unknown[] = []
  const live = {
    [methods.saveLayout]: async (request: LayoutWrite) => {
      writes.push(request)
      return { ...request, revision: request.revision + 1 }
    },
  }
  const stale = { [methods.saveLayout]: () => first.promise }
  const writer = new LayoutWriter(empty, stale, error => failures.push(error))
  writer.enqueue(doc)
  const pending = writer.flush()
  writer.enqueue({ ...doc, primary: doc.boards[1]!.canvas.id })
  writer.suspend()
  const stored = { ...empty, layout: JSON.stringify(doc), revision: 1 }
  writer.resume(live, stored)
  first.reject(new BackendError('oa:error.unconfirmed'))
  await pending
  assert.equal(writes.length, 1)
  assert.equal(writes[0]?.revision, 1)
  assert.equal(parseLayout(writes[0]!).primary, doc.boards[1]!.canvas.id)
  assert.equal(writer.dirty, false)
  assert.deepEqual(failures, [])
  assert.throws(() => writer.resume(live, stored), { code: 'oa:error.conflict' })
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
  assert.equal('muted' in doc, false)
})

async function rejectEdit(change: (doc: ReturnType<typeof parseLayout>) => void) {
  const { doc } = fixture()
  const saved = { revision: 1, layout: JSON.stringify(doc) }
  const pending = parseLayout(saved)
  change(pending)
  assert.throws(() => parseLayout({ ...saved, layout: JSON.stringify(pending) }), { code: 'oa:error.invalid' })
  const errors: unknown[] = []
  const calls: LayoutWrite[] = []
  const writer = new LayoutWriter(saved, {
    async [methods.saveLayout](input) {
      calls.push(input)
      return { ...input, revision: input.revision + 1 }
    },
  }, error => errors.push(error))
  writer.enqueue(pending)
  await writer.flush()
  assert.deepEqual(calls, [])
  assert.deepEqual(errors, [new BackendError('oa:error.invalid')])
  assert.equal(writer.dirty, true)
  assert.deepEqual(parseLayout(saved), doc)
}

test('an unreadable edit stays dirty and never replaces the last saved layout', () => rejectEdit((pending) => {
  const card = pending.boards[1]!.canvas.cards[0]!
  card.tabs[0]!.id = pending.primary
  card.selected = pending.primary
}))

test('visual corruption in a deleted board blocks saving even when every tab is valid', () => rejectEdit((pending) => {
  const board = pending.boards.pop()!
  board.canvas.camera.zoom = 0
  pending.deleted.push({ board, index: 1, time: 0 })
}))

test('an agent without a workspace round-trips without a synthetic directory; malformed IDs are rejected', () => {
  const { doc } = fixture()
  const identity = { instanceId: 'local', agentId: 'solo' }
  const stored = (target: unknown) => {
    Object.assign(openTabs(doc)[0]!, { target })
    return parseLayout({ revision: 1, layout: JSON.stringify(doc) })
  }
  assert.deepEqual(openTabs(stored(identity))[0]?.target, identity)
  for (const workspaceId of [null, '', 0, 'x'.repeat(513)]) {
    assert.throws(() => stored({ ...identity, workspaceId }), { code: 'oa:error.invalid' })
  }
  for (const target of [{ agentId: 'solo' }, { instanceId: 'local' }]) {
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

test('an explicit save joins an in-flight write and persists the last card move before returning', async () => {
  const { doc, second } = fixture()
  const first = Promise.withResolvers<LayoutSnapshot>()
  const writes: LayoutWrite[] = []
  const writer = new LayoutWriter(empty, { async [methods.saveLayout](input) {
    writes.push(input)
    if (writes.length === 1) return first.promise
    return { ...input, revision: input.revision + 1 }
  } }, error => assert.fail(String(error)))
  writer.enqueue(doc)
  const automatic = writer.flush()
  const moved = structuredClone(doc)
  moved.boards[1]!.canvas.cards[0]!.x = 220
  writer.enqueue(moved)
  let saved = false
  const saving = writer.save().then(() => { saved = true })
  await Promise.resolve()
  assert.equal(saved, false)
  assert.equal(writes.length, 1)
  first.resolve({ ...writes[0]!, revision: 1 })
  await saving
  assert.equal(writer.dirty, false)
  assert.equal(writes.length, 2)
  const restored = parseLayout({ ...writes[1]!, revision: 2 }).boards[1]!.canvas
  assert.deepEqual(restored.cards, [{ ...second.canvas.cards[0], x: 220 }])
  await automatic
})

test('a refused explicit save rejects, keeps the layout and retries at the same revision', async () => {
  const writes: LayoutWrite[] = []
  const writer = new LayoutWriter(empty, { async [methods.saveLayout](input) {
    writes.push(input)
    if (writes.length === 1) throw new BackendError('oa:error.conflict')
    return { ...input, revision: 1 }
  } }, error => assert.fail(String(error)))
  writer.enqueue(fixture().doc)
  await assert.rejects(writer.save(), { code: 'oa:error.conflict' })
  assert.equal(writer.dirty, true)
  await writer.flush()
  assert.equal(writes.length, 1)
  await writer.save()
  assert.deepEqual(writes[1], writes[0])
  assert.equal(writer.dirty, false)
})

for (const reconnects of [false, true]) {
  test(`a save cut off by a lost connection fails${reconnects ? ' even after reconnecting' : ''} and is not reported twice`, async () => {
    const write = Promise.withResolvers<LayoutSnapshot>()
    const writes: LayoutWrite[] = []
    const reported: unknown[] = []
    const writer = new LayoutWriter(empty, { async [methods.saveLayout](input) {
      writes.push(input)
      return write.promise
    } }, error => reported.push(error))
    writer.enqueue(fixture().doc)
    const automatic = writer.flush()
    const saving = assert.rejects(writer.save(), { code: 'oa:error.offline' })
    writer.suspend()
    if (reconnects) {
      writer.resume({ async [methods.saveLayout](input) {
        writes.push(input)
        return { ...input, revision: input.revision + 1 }
      } }, empty)
    }
    write.resolve({ ...writes[0]!, revision: 1 })
    await Promise.all([saving, automatic])
    assert.deepEqual(reported, [])
    if (!reconnects) return assert.equal(writer.dirty, true)
    await writer.save()
    assert.equal(writes.length, 2)
    assert.equal(writer.dirty, false)
  })
}
