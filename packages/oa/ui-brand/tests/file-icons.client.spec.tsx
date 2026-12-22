// @vitest-environment jsdom
/** File icon themes: Material's lookups, a theme another plugin adds and takes back, and the choice between them. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { FileTypeIcon, provideFileIcons } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createElement, useSyncExternalStore } from 'react'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { FileIconsService, FileIconTheme } from '../src/client/file-icons/contract.ts'
import { FileIconsRow } from '../src/client/file-icons/FileIconsRow.tsx'
import { finderOf } from '../src/client/file-icons/lookup.ts'
import { MATERIAL_ICONS } from '../src/client/file-icons/material-icons.ts'
import { createFileIcons } from '../src/client/file-icons/service.ts'

const releases: (() => void)[] = []

afterEach(() => {
  cleanup()
  for (const release of releases.splice(0)) release()
})

const picture = (name: string): string => `<svg xmlns="http://www.w3.org/2000/svg"><title>${name}</title></svg>`

/** A theme only this suite has, as a plugin would bring one. */
const PLAIN: FileIconTheme = {
  id: 'plain', label: 'Plain', file: 'any', folder: 'shut', folderOpen: 'open',
  fileNames: { 'package.json': 'pack' }, fileExtensions: { 'ts': 'code', 'test.ts': 'test' },
  folderNames: { src: 'source' }, folderNamesOpen: {},
  icons: Object.fromEntries(['any', 'shut', 'open', 'pack', 'code', 'test', 'source'].map(name => [name, picture(name)])),
}

/** The title of the picture an icon's image is, which names it. */
function titleOf(image: string | null | undefined): string | undefined {
  return image === null || image === undefined ? undefined : /<title>(.*)<\/title>/.exec(decodeURIComponent(image))?.[1]
}

async function startIcons(chosen: unknown = 'material') {
  const choice = createSnapshotStore<unknown>(chosen)
  const icons = createFileIcons(choice)
  releases.push(provideFileIcons(icons.source))
  await icons.loadMaterial()
  return { ...icons, choice }
}

function shownBy(container: HTMLElement): string | null | undefined {
  return container.querySelector('img')?.getAttribute('src')
}

describe('looking up an icon', () => {
  const find = finderOf(PLAIN)
  const nameOf = (name: string, folder?: 'closed' | 'open'): string | undefined =>
    titleOf(find({ name, isFolder: folder !== undefined, isOpen: folder === 'open' }))

  it('takes the whole name first, then the longest extension, then the default', () => {
    expect(nameOf('Package.JSON')).toBe('pack')
    expect(nameOf('a.test.ts')).toBe('test')
    expect(nameOf('a.b.ts')).toBe('code')
    expect(nameOf('.ts')).toBe('code')
    expect(nameOf('notes')).toBe('any')
    // Names every object has a member of.
    expect(nameOf('constructor')).toBe('any')
    expect(nameOf('a.__proto__')).toBe('any')
  })

  it('takes a name with its folder before the name alone, and does without either', () => {
    const placed = finderOf({
      ...PLAIN, fileNames: { 'a.ts': 'pack', '.config/a.ts': 'test' },
      folderNames: { src: 'source', 'app/src': 'pack', 'lib/src': 'pack' }, folderNamesOpen: { 'src': 'code', 'app/src': 'test' },
    })
    const icon = (name: string, parent?: string, folder?: 'closed' | 'open'): string | undefined =>
      titleOf(placed({ name, isFolder: folder !== undefined, isOpen: folder === 'open', ...parent === undefined ? {} : { parent } }))
    expect([icon('A.ts', '.Config'), icon('a.ts', 'src'), icon('a.ts')]).toEqual(['test', 'pack', 'pack'])
    expect([icon('src', 'App', 'closed'), icon('src', 'app', 'open')]).toEqual(['pack', 'test'])
    // Without an open one of its own, the folder's own closed icon goes before the name's open one.
    expect([icon('src', 'lib', 'open'), icon('src', 'x', 'open'), icon('src', undefined, 'closed')]).toEqual(['pack', 'code', 'source'])
  })

  it('draws a folder by its name, open or closed, and keeps the closed icon where there is no open one', () => {
    expect(nameOf('SRC', 'closed')).toBe('source')
    expect(nameOf('src', 'open')).toBe('source')
    expect(nameOf('lib', 'closed')).toBe('shut')
    expect(nameOf('lib', 'open')).toBe('open')
  })
})

describe('Material', () => {
  it('has every icon its tables name', () => {
    const { icons, ...tables } = JSON.parse(MATERIAL_ICONS) as FileIconTheme
    const named = [
      tables.file, tables.folder, tables.folderOpen,
      ...[tables.fileNames, tables.fileExtensions, tables.folderNames, tables.folderNamesOpen].flatMap(table => Object.values(table ?? {})),
    ]
    expect(named.filter(icon => !Object.hasOwn(icons, icon))).toEqual([])
  })

  it('tells the common files and folders apart', () => {
    const theme = JSON.parse(MATERIAL_ICONS) as FileIconTheme
    const find = finderOf(theme)
    const plainFile = find({ name: 'nothing-known', isFolder: false, isOpen: false })
    const names = [
      'a.ts', 'a.tsx', 'a.js', 'a.jsx', 'a.json', 'a.css', 'a.html', 'a.md', 'a.py', 'a.rs', 'a.go', 'a.java', 'a.yml', 'a.sh',
      'a.sql', 'a.pdf', 'a.docx', 'a.xlsx', 'a.pptx', 'a.png', 'a.mp4', 'a.zip', 'a.test.ts', 'a.d.ts', 'Dockerfile', 'Makefile',
      '.gitignore', '.env', 'README.md', 'package.json', 'pnpm-lock.yaml', 'a.pages', 'a.numbers',
      'a.tex', 'a.m', 'a.service', 'a.timer', 'a.ahk2', 'a.trigger', 'a.mxx',
    ]
    expect(names.filter(name => find({ name, isFolder: false, isOpen: false }) === plainFile)).toEqual([])
    const closed = find({ name: 'src', isFolder: true, isOpen: false })
    expect(closed).not.toBe(find({ name: 'src', isFolder: true, isOpen: true }))
    expect(closed).not.toBe(find({ name: 'nothing-known', isFolder: true, isOpen: false }))
    for (const isOpen of [false, true]) {
      const workflows = { name: 'workflows', isFolder: true, isOpen }
      expect(find({ ...workflows, parent: '.github' })).not.toBe(find(workflows))
    }
    expect(find({ name: 'graphqlrc', parent: '.config', isFolder: false, isOpen: false })).not.toBe(plainFile)
  })
})

describe('what FileTypeIcon asks for', () => {
  it.each([
    ['/w/.github/workflows', 'workflows', '.github'], ['C:\\w\\src', 'src', 'w'], ['src', 'src', undefined], ['/src', 'src', undefined],
  ])('takes %s apart', (path, name, parent) => {
    const find = vi.fn((): undefined => undefined)
    releases.push(provideFileIcons({ getSnapshot: () => find, subscribe: () => () => {} }))
    render(<><FileTypeIcon folder={path} isOpen /><FileTypeIcon path={path} /></>)
    const place = parent === undefined ? { name } : { name, parent }
    expect(find.mock.calls).toEqual([[{ ...place, isFolder: true, isOpen: true }], [{ ...place, isFolder: false, isOpen: false }]])
  })
})

describe('ctx.fileIcons', () => {
  it('starts with Material alone, which draws every file icon of the application', async () => {
    const { service } = await startIcons()
    expect(service.themes.getSnapshot()).toEqual([{ id: 'material', label: 'Material' }])
    expect(service.current.getSnapshot()).toBe('material')
    const { container } = render(<><FileTypeIcon path="/a/b.ts" /><FileTypeIcon folder="src" isOpen /><FileTypeIcon kind="markdown" size={16} /></>)
    const images = [...container.querySelectorAll('img')]
    expect(images).toHaveLength(3)
    expect(container.querySelector('svg')).toBeNull()
    expect(new Set(images.map(image => image.src)).size).toBe(3)
    expect(images.map(image => image.width)).toEqual([28, 28, 16])
  })

  it('draws a chosen theme at once, and Material again when its plugin goes', async () => {
    const { service } = await startIcons()
    const { container } = render(<FileTypeIcon path="a.test.ts" />)
    const material = shownBy(container)
    let withdraw = (): void => {}
    act(() => { withdraw = service.register(PLAIN) })
    expect(service.themes.getSnapshot()).toEqual([{ id: 'material', label: 'Material' }, { id: 'plain', label: 'Plain' }])
    // Coming is not being chosen.
    expect(shownBy(container)).toBe(material)
    act(() => { service.choose('plain') })
    expect(service.current.getSnapshot()).toBe('plain')
    expect(titleOf(shownBy(container))).toBe('test')
    act(() => { withdraw() })
    expect(service.current.getSnapshot()).toBe('material')
    expect(shownBy(container)).toBe(material)
    expect(service.themes.getSnapshot()).toHaveLength(1)
    // The choice is kept for when the plugin is back.
    act(() => { service.register(PLAIN) })
    expect(titleOf(shownBy(container))).toBe('test')
  })

  it('refuses a second theme of the same id, and reads any stored choice', async () => {
    const { service } = await startIcons({ broken: true })
    expect(service.current.getSnapshot()).toBe('material')
    expect(() => service.register({ ...PLAIN, id: 'material' })).toThrow('there already')
  })

  it('fetches Material with the first icon it draws, and not while another theme is in force', async () => {
    const fetchTheme = vi.fn(() => Promise.resolve({ id: 'material', label: 'Material', find: finderOf(PLAIN) }))
    const { source, service } = createFileIcons(createSnapshotStore<unknown>('plain'), fetchTheme)
    service.register(PLAIN)
    releases.push(provideFileIcons(source))
    const { container } = render(<FileTypeIcon path="a.ts" />)
    expect(titleOf(shownBy(container))).toBe('code')
    expect(fetchTheme).not.toHaveBeenCalled()
    act(() => { service.choose('material') })
    expect(titleOf(shownBy(container))).toBeUndefined()
    await act(async () => { await Promise.resolve() })
    expect(titleOf(shownBy(container))).toBe('code')
    expect(fetchTheme).toHaveBeenCalledOnce()
  })

  it('goes back to the package\'s own glyphs when Material cannot be fetched', async () => {
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { source } = createFileIcons(createSnapshotStore<unknown>('material'), () => Promise.reject(new Error('gone')))
    releases.push(provideFileIcons(source))
    const { container } = render(<FileTypeIcon path="a.pdf" />)
    expect(shownBy(container)).toBeDefined()
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('svg')).not.toBeNull()
    expect(failed).toHaveBeenCalledOnce()
    failed.mockRestore()
  })

  it('leaves the package\'s own glyphs once nothing provides icons', async () => {
    const { container } = render(<><FileTypeIcon path="a.pdf" /><FileTypeIcon folder="src" /><FileTypeIcon folder="src" isOpen /></>)
    expect(container.querySelectorAll('svg')).toHaveLength(3)
    let withdraw = (): void => {}
    const { source, loadMaterial } = createFileIcons(createSnapshotStore<unknown>('material'))
    await loadMaterial()
    act(() => { withdraw = provideFileIcons(source) })
    expect(container.querySelectorAll('img')).toHaveLength(3)
    act(() => { withdraw() })
    expect(container.querySelectorAll('svg')).toHaveLength(3)
  })
})

function useSnapshot<Value>(source: HostObservable<Value>): Value {
  return useSyncExternalStore(listener => source.subscribe(listener), () => source.getSnapshot())
}

describe('the row of the general settings', () => {
  /** The row as the settings page draws it over a service. */
  function Row({ service }: { readonly service: FileIconsService }) {
    const themes = useSnapshot(service.themes)
    const current = useSnapshot(service.current)
    const props = {
      useThemes: (select: (value: unknown) => unknown) => select(themes),
      useCurrent: (select: (value: unknown) => unknown) => select(current),
      choose: (id: string) => { service.choose(id) }, t: () => '文件图标',
    }
    return createElement(FileIconsRow, props as never)
  }

  it('is there only while a plugin adds a theme, and chooses among them', async () => {
    const { service } = await startIcons()
    const { container } = render(<Row service={service} />)
    expect(container.innerHTML).toBe('')
    let withdraw = (): void => {}
    act(() => { withdraw = service.register(PLAIN) })
    fireEvent.click(screen.getByRole('button', { name: 'Material' }))
    fireEvent.click(screen.getByText('Plain'))
    expect(service.current.getSnapshot()).toBe('plain')
    expect(screen.getByRole('button', { name: 'Plain' })).toBeTruthy()
    act(() => { withdraw() })
    expect(container.innerHTML).toBe('')
  })
})
