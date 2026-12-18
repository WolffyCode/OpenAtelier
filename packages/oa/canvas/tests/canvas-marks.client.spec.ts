/** 「别的画布有新东西」(S13 十): marks from several sources, one per canvas, the canvas shown left out. */
import { describe, expect, it } from 'vitest'
import type { CanvasMark } from '../src/canvases-contract.ts'
import { CanvasMarks } from '../src/client/canvas-marks.ts'
import { ValueSource } from '../src/client/observable.ts'
import type { CanvasId } from '../src/types.ts'

const SHOWN = 'shown' as CanvasId
const OTHER = 'other' as CanvasId
const THIRD = 'third' as CanvasId

type Marks = ReadonlyMap<CanvasId, CanvasMark>
const marksOf = (entries: readonly (readonly [CanvasId, CanvasMark])[]) => new ValueSource<Marks>(new Map(entries))

describe('canvas marks', () => {
  it('keeps the highest level per canvas with that source\'s word, and at the same level the first source\'s', () => {
    const marks = new CanvasMarks(new ValueSource(SHOWN))
    marks.register(marksOf([[OTHER, { level: 'info', word: '回了话' }], [THIRD, { level: 'info', word: '新开了' }]]))
    marks.register(marksOf([[OTHER, { level: 'action', word: '等你批准' }], [THIRD, { level: 'info', word: '跑完了' }]]))
    expect(Object.fromEntries(marks.elsewhere.getSnapshot())).toEqual({
      other: { level: 'action', word: '等你批准' },
      third: { level: 'info', word: '新开了' },
    })
    expect(marks.highestElsewhere.getSnapshot()).toBe('action')
  })

  it('draws no mark on the canvas shown, and follows the window to another canvas', () => {
    const shown = new ValueSource(SHOWN)
    const marks = new CanvasMarks(shown)
    marks.register(marksOf([[SHOWN, { level: 'action', word: '等你批准' }], [OTHER, { level: 'info', word: '回了话' }]]))
    expect([...marks.elsewhere.getSnapshot().keys()]).toEqual([OTHER])
    expect(marks.highestElsewhere.getSnapshot()).toBe('info')
    shown.set(OTHER)
    expect([...marks.elsewhere.getSnapshot().keys()]).toEqual([SHOWN])
    expect(marks.highestElsewhere.getSnapshot()).toBe('action')
  })

  it('takes away only the released source\'s marks; with none left the menu goes back to the mode', () => {
    const marks = new CanvasMarks(new ValueSource(SHOWN))
    const releaseFirst = marks.register(marksOf([[OTHER, { level: 'action', word: '等你批准' }]]))
    const releaseSecond = marks.register(marksOf([[OTHER, { level: 'info', word: '回了话' }]]))
    releaseFirst()
    expect(marks.elsewhere.getSnapshot().get(OTHER)).toEqual({ level: 'info', word: '回了话' })
    releaseSecond()
    expect(marks.elsewhere.getSnapshot().size).toBe(0)
    expect(marks.highestElsewhere.getSnapshot()).toBeUndefined()
  })

  it('tells its listeners when a source changes, and stops listening to a released one', () => {
    const marks = new CanvasMarks(new ValueSource(SHOWN))
    const source = marksOf([])
    const release = marks.register(source)
    const heard: (string | undefined)[] = []
    const stop = marks.highestElsewhere.subscribe(() => { heard.push(marks.highestElsewhere.getSnapshot()) })
    source.set(new Map([[OTHER, { level: 'info', word: '回了话' }]]))
    source.set(new Map([[OTHER, { level: 'action', word: '等你批准' }]]))
    release()
    source.set(new Map([[OTHER, { level: 'info', word: '回了话' }]]))
    expect(heard).toEqual(['info', 'action', undefined])
    stop()
  })
})
