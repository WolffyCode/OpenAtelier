import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCanvas } from '@openatelier/frontend-canvas'
import { BUILTIN_BUTTONS, DEFAULT_BAR_LAYOUT, EMPTY_ROW, spotOf, withButtonAt, type BarLabel } from '../src/bar-layout.ts'
import { appearance } from '../src/design.ts'
import { BarEditorModel, cellToward, type FocusBox } from '../src/design/bar-editor-model.ts'
import { DesignPageModel, listedButtons } from '../src/design/page-model.ts'
import { active, type Layout } from '../src/layout.ts'
import { fresh } from './layout-fixture.ts'

const own = { ...DEFAULT_BAR_LAYOUT, right: EMPTY_ROW }
const none = { top: new Set<string>(), left: new Set<string>(), right: new Set<string>(), bottom: new Set<string>() }

/** @param count - How many canvases there are. The first is the one shown and picked. */
function open(count = 3, change: (doc: Layout) => Layout = doc => doc) {
  const start = fresh()
  const others = Array.from({ length: count - 1 }, (_, index) => ({ canvas: createCanvas('画布 ' + (index + 2), 'green'), hidden: false }))
  let doc = change({ ...start, boards: [...start.boards, ...others] })
  const choice = { canvas: doc.selected as string | undefined }
  const model = new DesignPageModel({
    get: () => doc, set(next) { doc = next }, area: () => ({ width: 1280, height: 800 }), openMarket() {}, kinds: () => [],
    bars: { labels: BUILTIN_BUTTONS, layoutOf: board => appearance(board, doc), foldedIn: () => none },
  }, choice)
  return { model, choice, get: () => doc, set(next: Layout) { doc = next; model.refresh() }, view: () => model.getView() }
}
const withOwnBars = (doc: Layout): Layout => ({ ...doc, boards: doc.boards.map((board, index) => index ? board : { ...board, bars: own }) })

test('making a canvas the default says how many others change with it, and can be taken back', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { model, get, view } = open(3, withOwnBars)
  const before = get()
  assert.deepEqual([view().canMakeDefault, view().picked.hasOwnBars, view().followers], [true, true, 2])
  model.makeDefault()
  assert.equal(view().done, '设成默认了，另外 2 张的边栏跟着变')
  assert.deepEqual([get().defaultBars, view().followers, view().canMakeDefault], [own, 3, false])
  model.undo()
  assert.deepEqual([get().defaultBars, active(get()).bars, view().done], [before.defaultBars, own, undefined])
  model.makeDefault()
  t.mock.timers.tick(6000)
  assert.equal(view().done, undefined)
  model.undo()
  assert.deepEqual(get().defaultBars, own)
})

test('taking back leaves alone what another window has changed since', () => {
  const { model, get, set, choice } = open(2, withOwnBars)
  model.makeDefault()
  const elsewhere = { ...DEFAULT_BAR_LAYOUT, bottom: EMPTY_ROW }
  set({ ...get(), defaultBars: elsewhere })
  model.undo()
  assert.deepEqual(get().defaultBars, elsewhere)
  model.pick(undefined)
  assert.equal(choice.canvas, undefined)
  assert.equal(model.getView().canRestoreDefault, true)
  model.restoreDefault()
  assert.deepEqual([get().defaultBars, model.getView().done], [undefined, '默认恢复成软件自带的了'])
  model.undo()
  assert.deepEqual(get().defaultBars, elsewhere)
  model.leave()
})

test('a canvas that follows the default again can have its own bars back', () => {
  const { model, get } = open(1, withOwnBars)
  model.followDefault()
  assert.deepEqual([active(get()).bars, model.getView().done], [undefined, '边栏恢复成默认了'])
  model.undo()
  assert.deepEqual(active(get()).bars, own)
})

test('more than eight canvases can be searched, whatever the case', () => {
  assert.equal(open(8).view().canSearch, false)
  const { model, view } = open(9)
  assert.equal(view().canSearch, true)
  model.search(' 画布 9 ')
  assert.deepEqual(view().rows.map(row => row.name), ['画布 9'])
  model.search('没有')
  assert.deepEqual([view().rows.length, view().picked.name], [0, '画布 1'])
})

test('the software lists its buttons in one order, and the plugins of the user by name', () => {
  const plugins: [string, BarLabel][] = [['oa:user.b.x', ['b', 'g']], ['oa:user.a.x', ['a', 'g']]]
  const labels = new Map([['oa:chat', ['对话', 'g-chat']] as const, ...BUILTIN_BUTTONS, ...plugins])
  const { system, user } = listedButtons(labels)
  assert.deepEqual(system.map(id => labels.get(id)![0]), ['对话', '会话', '搜索', '小地图', '设置', '通知', '缩放', '画布', '新会话'])
  assert.deepEqual(user, ['oa:user.a.x', 'oa:user.b.x'])
})

test('an icon is put, moved and taken off, and putting it where it is changes nothing', () => {
  let layout = DEFAULT_BAR_LAYOUT
  let edits = 0
  const model = new BarEditorModel({ layout: () => layout, edit(change) { layout = change(layout); edits++ } })
  const zoom = 'oa:canvas.zoom'
  model.pick(zoom)
  model.placePicked({ edge: 'bottom', segment: 'end' })
  assert.deepEqual([edits, model.getGesture().kind], [0, 'idle'])
  model.pick(zoom)
  model.placePicked({ edge: 'right', segment: 'start', before: 'oa:app.notifications' })
  assert.deepEqual(layout.right.start, ['oa:app.settings', zoom, 'oa:app.notifications'])
  model.begin(zoom, 1)
  model.over(2, { edge: 'left', segment: 'start' })
  model.drop(2)
  assert.equal(edits, 1)
  model.over(1, { edge: 'left', segment: 'start' })
  model.drop(1)
  assert.deepEqual(spotOf(layout, zoom), { edge: 'left', segment: 'start' })
  model.begin(zoom, 1)
  model.drop(1)
  assert.equal(spotOf(layout, zoom), undefined)
  model.remove(zoom)
  assert.equal(edits, 3)
  assert.deepEqual(withButtonAt(layout, zoom, { edge: 'bottom', segment: 'end' }).bottom.end, [zoom])
})

test('an arrow key goes to the nearest cell that way', () => {
  const box = (id: string, x: number, y: number): FocusBox => ({ cell: { type: 'tray', id }, x, y })
  const boxes = [box('a', 0, 0), box('b', 50, 0), box('c', 10, 40), box('d', 100, 0)]
  assert.equal(cellToward({ type: 'tray', id: 'a' }, 'ArrowRight', boxes), boxes[1])
  assert.equal(cellToward({ type: 'tray', id: 'a' }, 'ArrowDown', boxes), boxes[2])
  assert.equal(cellToward({ type: 'tray', id: 'a' }, 'ArrowLeft', boxes), undefined)
})
