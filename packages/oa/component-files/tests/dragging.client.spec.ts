/** What letting go of files over a folder would do, and what is kept from one start to the next. */
import { expect, it, vi } from 'vitest'
import { dropVerdict, type Dragged } from '../src/client/dragging.ts'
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
