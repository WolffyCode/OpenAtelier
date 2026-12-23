/** What the Host tells beside listings, over a home folder made for the test. */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { fileTargetOf } from '../src/host/file-target.ts'
import { sidebarIn } from '../src/host/finder-sidebar.ts'
import { placesOf } from '../src/host/places.ts'
import { FolderFinder } from '../src/host/suggest.ts'
import { taggedItems, TAGGED_LISTED } from '../src/host/tagged.ts'

function homeWith(...folders: readonly string[]): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'oa-picker-home-')))
  onTestFinished(() => { rmSync(home, { recursive: true, force: true }) })
  for (const folder of folders) mkdirSync(join(home, folder), { recursive: true })
  return home
}

it('offers the favorites of the Finder that are still there, with its tags', async () => {
  const home = homeWith('Desktop', 'work')
  const readSidebar = () => Promise.resolve({
    favorites: [{ name: '桌面', path: join(home, 'Desktop') }, { name: 'gone', path: join(home, 'gone') }, { name: '', path: join(home, 'work') }],
    specials: [], tags: [{ name: '重要', label: 6 }, { name: 'mine', label: 0 }],
  })
  const { favorites, locations, tags, known } = await placesOf({ platform: 'darwin', home, readSidebar })
  expect(favorites.map(({ label, kind }) => [label, kind])).toEqual([['桌面', 'desktop'], ['work', 'folder']])
  expect(locations.some(({ path }) => path === '/')).toBe(true)
  expect(tags).toEqual([{ name: '重要', color: 'red' }, { name: 'mine', color: 'none' }])
  expect(known).toEqual({ home, desktop: join(home, 'Desktop') })
})

it('offers the usual folders where the system does not tell', async () => {
  const home = homeWith('Documents', 'Projects')
  const places = await placesOf({ platform: 'linux', home, readSidebar: () => Promise.reject(new Error('asked')) })
  expect(places.favorites.map(({ path, kind }) => [path, kind]))
    .toEqual([[home, 'home'], [join(home, 'Documents'), 'documents'], [join(home, 'Projects'), 'folder']])
  expect(places.tags).toEqual([])
  expect([sidebarIn('nothing'), sidebarIn('{"favorites":[]}')]).toEqual([undefined, undefined])
})

it('finds folders by the beginnings of their words and by pinyin, but none that programs keep', async () => {
  const home = homeWith('work/file-picker', 'work/node_modules/file-picker-lib', '.cache/file-picker', '文件选择器', 'Library/file-picker')
  const finder = new FolderFinder(home)
  onTestFinished(() => { finder.dispose() })
  expect((await finder.find('fp')).map(({ path }) => path)).toEqual([join(home, 'work/file-picker')])
  expect((await finder.find('wjxzq')).map(({ name }) => name)).toEqual(['文件选择器'])
  expect(await finder.find('  ')).toEqual([])
})

it('lists what has a tag, without what is gone since, and says when there is more', async () => {
  const home = homeWith('b', 'a 10')
  writeFileSync(join(home, 'a 2'), '')
  const asked: string[] = []
  const found = [join(home, 'a 2'), join(home, 'gone'), join(home, 'b'), join(home, 'a 10')]
  const tagged = await taggedItems('say "hi"', (query) => {
    asked.push(query)
    return Promise.resolve(found)
  })
  expect(asked).toEqual([String.raw`kMDItemUserTags == "say \"hi\""`])
  expect(tagged).toMatchObject({ isCut: false, items: [{ name: 'a 10' }, { name: 'b' }, { name: 'a 2', isFolder: false }] })
  const many = Array.from({ length: TAGGED_LISTED + 1 }, () => join(home, 'b'))
  expect((await taggedItems('x', () => Promise.resolve(many))).isCut).toBe(true)
})

it('follows a link to the file it leads to, and has none for a folder, what is gone and what is closed', async () => {
  const home = homeWith('folder')
  const file = join(home, 'photo.png')
  writeFileSync(file, 'four')
  symlinkSync(file, join(home, 'link.png'))
  expect(await fileTargetOf(join(home, 'link.png'))).toEqual({ path: file, size: 4 })
  expect(await fileTargetOf(join(home, 'folder'))).toBeUndefined()
  await expect(fileTargetOf(join(home, 'gone'))).rejects.toMatchObject({ code: 'ENOENT' })
  chmodSync(file, 0o000)
  await expect(fileTargetOf(file)).rejects.toMatchObject({ code: 'EACCES' })
})
