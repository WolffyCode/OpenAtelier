// @vitest-environment jsdom
/** What letting go of files over a folder would do, and what is kept from one start to the next. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dropVerdict, followDrag, TreeDrag, UNTOLD, type Dragged } from '../src/client/dragging.ts'
import { KeptThings, type KeepingWindow } from '../src/client/kept.ts'
import { haveSamePaths } from '../src/client/paths.ts'

const item = (path: string, isFolder = false) => ({ path, name: path.slice(path.lastIndexOf('/') + 1), isFolder })
const folder = (path: string, isReadOnly = false) => ({ path, isReadOnly })
const own: Dragged = { root: '/w', items: [item('/w/a'), item('/w/src', true)] }

it('moves within the window, copies with the key and from other programs, and says why it does neither', () => {
  expect(dropVerdict(own, folder('/w/lib'), false)).toEqual({ type: 'move' })
  expect(dropVerdict(own, folder('/other'), true)).toEqual({ type: 'copy' })
  expect(dropVerdict({ ...own, root: undefined }, folder('/other'), false)).toEqual({ type: 'copy' })
  for (const inside of ['/w/src', '/w/src/deep'])
    expect(dropVerdict(own, folder(inside), true)).toEqual({ type: 'refused', reason: 'into-itself' })
  // A name that begins alike is another folder.
  expect(dropVerdict(own, folder('/w/src2'), false)).toEqual({ type: 'move' })
  expect(dropVerdict(own, folder('/w'), false)).toEqual({ type: 'refused', reason: 'already-here' })
  expect(dropVerdict(own, folder('/w'), true)).toEqual({ type: 'copy' })
  expect(dropVerdict(own, folder('/w/lib', true), false)).toEqual({ type: 'refused', reason: 'read-only' })
  expect(dropVerdict(undefined, folder('/w/lib'), false)).toEqual({ type: 'refused', reason: 'no-path' })
  // What it is is told once it is let go; what the folder and the key say holds for anything.
  expect(dropVerdict(UNTOLD, folder('/w/src'), false)).toEqual({ type: 'put' })
  expect(dropVerdict(UNTOLD, folder('/w/src'), true)).toEqual({ type: 'copy' })
  expect(dropVerdict(UNTOLD, folder('/w/lib', true), false)).toEqual({ type: 'refused', reason: 'read-only' })
})

function keepingWindow(stored: Record<string, string> = {}) {
  const listeners = new Set<(event: Event) => void>()
  const window = {
    localStorage: {
      getItem: (key: string) => stored[key] ?? null, setItem: vi.fn((key: string, value: string) => { stored[key] = value }),
    },
    addEventListener: (_type: string, listener: (event: Event) => void) => { listeners.add(listener) },
    removeEventListener: (_type: string, listener: (event: Event) => void) => { listeners.delete(listener) },
  }
  return { stored, listeners, setItem: window.localStorage.setItem, window: Object.assign({} as KeepingWindow, window) }
}

it('keeps the colors of folders, which go where the folders go', () => {
  const { window, stored, listeners } = keepingWindow()
  const kept = new KeptThings(window)
  kept.setColor(['/w/src', '/w/src/deep', '/w/src2'], 'red')
  kept.setColor(['/w/src2'], 'blue')
  const at = (path: string) => ({ root: '/w', path })
  kept.follow([{ type: 'added', at: at('src'), mark: '' }, { type: 'moved', from: at('src'), to: { root: '/o', path: 'lib' }, mark: '' }])
  expect(kept.colors.getSnapshot()).toEqual({ '/o/lib': 'red', '/o/lib/deep': 'red', '/w/src2': 'blue' })
  kept.setColor(['/w/src2'], undefined)
  // The next start, and another window that changes it.
  const next = new KeptThings(window)
  expect(next.colors.getSnapshot()).toEqual({ '/o/lib': 'red', '/o/lib/deep': 'red' })
  const [key = ''] = Object.keys(stored)
  stored[key] = '{"/x":"green"}'
  for (const hear of listeners) hear({ key } as StorageEvent)
  expect(next.colors.getSnapshot()).toEqual({ '/x': 'green' })
  next.dispose()
  kept.dispose()
  expect(listeners.size).toBe(0)
})

it('keeps the five directories opened last, and starts empty from what it cannot read', () => {
  const { window, setItem } = keepingWindow({ 'openatelier.files.folder-colors': '{"/x":"pink"}', 'openatelier.files.recent-directories': '{' })
  const kept = new KeptThings(window)
  expect([kept.colors.getSnapshot(), kept.recent.getSnapshot()]).toEqual([{}, []])
  for (let index = 0; index < 7; index += 1) kept.opened(`/${String(index)}`, index)
  kept.opened('/4', 9)
  kept.forget('/3')
  expect(kept.recent.getSnapshot().map(({ path }) => path)).toEqual(['/4', '/6', '/5', '/2'])
  const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {})
  setItem.mockImplementation(() => { throw new Error('full') })
  kept.opened('/8', 10)
  expect(kept.recent.getSnapshot()[0]?.path).toBe('/8')
  quiet.mockRestore()
})

it('knows the same paths in another order, and with their letters taken apart as the system does', () => {
  const [accented, plain] = [{ path: '/项目/café'.normalize('NFC') }, { path: '/a' }]
  expect(haveSamePaths([accented, plain], [plain, { path: accented.path.normalize('NFD') }])).toBe(true)
  expect(haveSamePaths([accented], [accented, plain])).toBe(false)
  expect(haveSamePaths([accented, plain], [accented, { path: '/b' }])).toBe(false)
})

it.each([['\u{fa19}', '\u{795e}'], ['\u{212b}', '\u{c5}'], ['\u{2260}', '=\u{338}']])('takes %s and %s, which look the same, for two', (one, other) => {
  expect(one.normalize('NFC')).toBe(other.normalize('NFC'))
  expect(haveSamePaths([{ path: `/w/${one}` }], [{ path: `/w/${other}` }])).toBe(false)
})

it('lets a color go where its folder went, though the system takes the letters of the way there apart', () => {
  const kept = new KeptThings(keepingWindow().window)
  const home = '/w/caf\u{e9}'
  kept.setColor([`${home}/src`, `${home}/src/d\u{e9}j\u{e0}`, `${home}/src2`], 'red')
  kept.follow([{ type: 'moved', from: { root: home.normalize('NFD'), path: 'src' }, to: { root: '/o', path: 'lib' }, mark: '' }])
  expect(kept.colors.getSnapshot()).toEqual({ '/o/lib': 'red', '/o/lib/d\u{e9}j\u{e0}': 'red', [`${home}/src2`]: 'red' })
})

describe('what the window can tell of a drag the system took over', () => {
  const drag = new TreeDrag()
  let stop = (): void => {}
  beforeEach(() => { stop = followDrag(drag) })
  afterEach(() => {
    stop()
    drag.end()
    document.body.innerHTML = ''
  })
  const hear = (kind: 'dragenter' | 'dragleave' | 'mousemove' | 'drop', init: MouseEventInit = {}): void => {
    document.body.dispatchEvent(new MouseEvent(kind, { bubbles: true, ...init }))
  }
  const seen = () => [drag.current === own, drag.isSure]

  it('is sure of it until it leaves the window, and still knows it when it comes back', () => {
    const within = document.body.appendChild(document.createElement('div'))
    drag.start(own, true)
    hear('dragenter')
    hear('dragleave', { relatedTarget: within })
    hear('mousemove', { buttons: 1 })
    expect(seen()).toEqual([true, true])
    hear('dragleave')
    expect(seen()).toEqual([true, false])
    hear('dragenter')
    expect(seen()).toEqual([true, false])
    hear('drop')
    expect(seen()).toEqual([false, false])
  })

  it('takes another page inside the window for the outside, as a drag may leave from there unseen', () => {
    const frame = document.body.appendChild(document.createElement('iframe'))
    drag.start(own, true)
    hear('dragleave', { relatedTarget: frame })
    expect(seen()).toEqual([true, false])
  })

  it('forgets it once the pointer moves with no button held, or another window is turned to', () => {
    drag.start(own, true)
    hear('dragleave')
    hear('mousemove')
    expect(seen()).toEqual([false, false])
    drag.start(own, true)
    window.dispatchEvent(new Event('blur'))
    expect(seen()).toEqual([false, false])
  })

  it.each(['dragenter', 'dragleave'] as const)('lets the drop come after the pointer moved on, and forgets it at a %s', (next) => {
    drag.start(own, true)
    hear('mousemove')
    expect(seen()).toEqual([true, false])
    hear(next)
    expect(seen()).toEqual([false, false])
  })

  it('leaves a drag of the page\'s own to its end', () => {
    drag.start(own, false)
    hear('dragleave')
    window.dispatchEvent(new Event('blur'))
    expect(drag.current).toBe(own)
    drag.end()
    expect(drag.current).toBeUndefined()
  })
})
