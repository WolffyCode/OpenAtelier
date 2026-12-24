// @vitest-environment jsdom
/**
 * The plugin as the application loads it, and its tab's body: the empty tab, choosing and changing the directory, the
 * search control, and files opened through whatever provides `ctx.editor`. The tree's drawing is DSH's, tested with it.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ShortcutCommand } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { MenuAction, MenuContribution } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { FileBrowserControls, FileBrowserEntry, FileBrowserInput } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { ConfirmService } from '@openatelier/shell/client/contract'
import { CANVAS_TAB_MENU_TARGET, type CanvasComponentType, type CardId, type ComponentId } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { EditorService, EditorSnapshot } from '@openatelier/component-editor/client/contract'
import type { TerminalService } from '@openatelier/component-terminal/client/contract'
import type { FilePickerService, PickResult } from '@openatelier/file-picker/client/contract'
import type { HostId } from '@openatelier/hosts/client/contract'
import type { FileIconThemeName } from '@openatelier/ui-brand/client/file-icons'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { componentContractProblems } from '../../canvas/tests/support/component-contract.client.ts'
import { FILES_IMPLEMENTATION, FILES_KIND, FILES_SERVICE, type FilesKind, type FilesTabState } from '../src/contract.ts'
import { FILES_MENU_TARGET } from '../src/client/menu.ts'
import { apply, inject } from '../src/client/index.ts'
import { dictionaries, type FilesLocaleKey } from '../src/client/locales.ts'
import { TreeDrag } from '../src/client/dragging.ts'
import { EmptyTab } from '../src/client/view/EmptyTab.tsx'
import { FilesTab, type FilesInjected } from '../src/client/view/FilesTab.tsx'
import { TreeCanvas } from './support/fake-canvas.client.ts'
import { listed, realChanges } from './support/real-changes.client.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const { zh } = dictionaries
const t = (key: FilesLocaleKey, params: Record<string, string> = {}): string => zh[key].replace(/\{(\w+)\}/gu, (_all, name: string) => params[name] ?? '')

/** A file picker whose questions the test answers. */
function folderQuestion() {
  let waiting: PromiseWithResolvers<PickResult | undefined> | undefined
  const answer = async (result: PickResult | undefined): Promise<void> => {
    if (waiting === undefined) throw new Error('no folder is being asked for')
    const question = waiting
    waiting = undefined
    await act(async () => { question.resolve(result); await Promise.resolve() })
  }
  return {
    pick: vi.fn<FilePickerService['pick']>(() => {
      waiting = Promise.withResolvers()
      return waiting.promise
    }),
    isOpen: () => waiting !== undefined,
    choose: (path: string) => answer({ hostId: brandString<HostId>('local'), paths: [path], files: [] }),
    cancel: () => answer(undefined),
  }
}

async function start() {
  const canvas = new TreeCanvas()
  const ctx = new Context()
  const kinds: CanvasComponentType<FilesKind>[] = []
  const bodies: { readonly definition: { readonly key: string; readonly inject: () => FilesInjected }; readonly component: unknown }[] = []
  ctx.provide('canvas', Object.assign(canvas, { registerType: (type: CanvasComponentType<FilesKind>) => {
    kinds.push(type)
    return () => { kinds.splice(kinds.indexOf(type), 1) }
  } }) as never)
  ctx.provide('canvases', { trash: new ValueSource([]) } as never)
  const menus: MenuContribution<typeof FILES_MENU_TARGET>[] = []
  const notify = vi.fn()
  ctx.provide('contextMenus', { notify, register: (menu: MenuContribution<typeof FILES_MENU_TARGET>) => {
    menus.push(menu)
    return () => { menus.splice(menus.indexOf(menu), 1) }
  } } as never)
  const commands: ShortcutCommand[] = []
  ctx.provide('shortcuts', { register: (command: ShortcutCommand) => {
    commands.push(command)
    return () => { commands.splice(commands.indexOf(command), 1) }
  } } as never)
  const ask = vi.fn<ConfirmService['ask']>(() => Promise.resolve(false))
  ctx.provide('confirm', { ask })
  // The system's file manager is never asked for in these suites.
  const reveal = vi.fn((_request: { readonly path: string }, _signal: AbortSignal) =>
    Promise.resolve({ ok: true, value: { opened: true } }))
  const unmount = vi.fn(() => Promise.resolve())
  const trash = join(tmpdir(), `oa-files-tab-trash-${randomUUID()}`)
  onTestFinished(() => { rmSync(trash, { recursive: true, force: true }) })
  const changes = realChanges(trash)
  const mount = vi.fn(() => Promise.resolve(unmount))
  ctx.provide('remote', { desktopFiles: { open: reveal }, fileChanges: changes, $mount: mount, $host: { home: '/Users/me' } } as never)
  ctx.provide('remote.desktopFiles' as never, {} as never)
  ctx.provide('remote.fileChanges' as never, {} as never)
  ctx.provide('locale', { register: () => () => {}, bind: () => t, getSnapshot: () => 0, subscribe: () => () => {} } as never)
  ctx.provide('slots', {
    inject: (_slot: string, registerBody: () => () => void) => registerBody(),
    register: (definition: (typeof bodies)[number]['definition'], component: unknown) => {
      // The icons of the menus are drawn by the menus.
      if (definition.key !== FILES_IMPLEMENTATION) return () => {}
      const body = { definition, component }
      bodies.push(body)
      return () => { bodies.splice(bodies.indexOf(body), 1) }
    },
  } as never)
  const question = folderQuestion()
  ctx.provide('filePicker', { pick: question.pick })
  const plugin = ctx.plugin({ inject, apply })
  await plugin.await()
  return { ctx, plugin, canvas, kinds, bodies, menus, notify, reveal, commands, ask, changes, unmount, question }
}

/** A tab's body over the started plugin, with stand-ins for DSH's file browser and the file picker. */
async function draw(state: FilesTabState, { hasBrowser = true } = {}) {
  const started = await start()
  const { canvas, bodies } = started
  const tabId = canvas.addTree(canvas.addCard(), state)
  const browsers: FileBrowserInput[] = []
  const controls = {
    isSearchOpen: false, toggleSearch: vi.fn(), isShowingHidden: true, showHidden: vi.fn(), refresh: vi.fn(), collapseAll: vi.fn(),
    commandEntries: vi.fn((): readonly FileBrowserEntry[] => []), entryAfter: vi.fn(), searchChanged: vi.fn(), select: vi.fn(),
    openDirectory: vi.fn(), endSearch: vi.fn(), showEntry: vi.fn<FileBrowserControls['showEntry']>(() => true),
    expandAll: vi.fn<FileBrowserControls['expandAll']>(() => Promise.resolve('whole')), listedIn: vi.fn<FileBrowserControls['listedIn']>(() => []),
  } satisfies FileBrowserControls
  const renderFactorySlot = (_name: string, props: never, options?: { readonly fallback?: ReactNode }): ReactNode => {
    if (!hasBrowser) return options?.fallback
    const input: FileBrowserInput = props
    browsers.push(input)
    return <div data-testid="tree"><b title={input.root.title}>{input.root.name}</b>{input.root.end(controls)}{input.root.below}</div>
  }
  const opened: unknown[] = []
  const injected = bodies[0]!.definition.inject()
  const body = (): ReactNode => {
    const tab = canvas.components.getSnapshot().find(item => item.id === tabId)
    const info = { component: { id: tabId, state: tab?.state ?? {} } }
    const useContextMenu = () => ({ getTriggerProps: (target: unknown) => ({ onContextMenu: () => { opened.push(target) } }) })
    return <FilesTab {...injected} useComponentInfo={(() => info) as never} useContextMenu={useContextMenu}
      renderFactorySlot={renderFactorySlot as never} t={t as never} />
  }
  const view = render(body())
  return {
    ...started, tabId, view, browsers, controls, opened, redraw: () => { view.rerender(body()) },
    folder: () => view.container.querySelector<HTMLElement>('[data-oa-files-choose]')!,
    askForAnother: () => {
      fireEvent.click(screen.getByRole('button', { name: zh.change }))
      const other = screen.queryByRole('menuitem', { name: zh['change.other'] })
      if (other !== null) fireEvent.click(other)
    },
    search: () => screen.getByRole<HTMLButtonElement>('button', { name: zh.search }),
  }
}

/** The file plugin's service as another package would provide it. */
function fakeEditor() {
  const current = new ValueSource<EditorSnapshot | undefined>(undefined)
  const open = vi.fn<EditorService['open']>(async () => {
    await Promise.resolve()
    return { status: 'opened', tabId: brandString<ComponentId>('file'), cardId: brandString<CardId>('card') }
  })
  const service = { open, current, goTo: vi.fn(), getSnapshot: () => undefined, subscribe: () => () => {} } satisfies EditorService
  return { service, open, current }
}

it('offers one kind in the grid, which begins empty, and takes everything back', async () => {
  const { ctx, plugin, canvas, kinds, bodies, menus, commands, unmount } = await start()
  const [kind] = kinds
  expect(kind).toMatchObject({
    kind: FILES_KIND, implementation: FILES_IMPLEMENTATION, plugin: '@openatelier/component-files', host: 'per-host', multiple: true,
  })
  expect(kind?.inGrid).toBeUndefined()
  expect(kind?.start?.({ near: undefined } as never)).toStrictEqual({})
  const tree = canvas.addTree(canvas.addCard(), { directory: '/work' })
  expect(kind?.start?.({ near: tree } as never)).toStrictEqual({ directory: '/work' })
  const titleOf = (state: FilesTabState) => kind?.title?.({ id: tree, cardId: brandString<CardId>('card'), hostId: undefined, state }).getSnapshot()
  expect([titleOf({}), titleOf({ directory: '/work/app' }), titleOf({ directory: '/' })]).toEqual(['目录树', 'app', '/'])
  expect(componentContractProblems(kind as never, { states: [{}, { directory: '/work/工作 目录' }, {
    directory: '/work', view: { sortBy: 'modified', isReversed: true, foldersFirst: false, letterCase: 'upper', isCompact: false }, expanded: ['/work/src'], isRootClosed: true, scrollTop: 40,
  }] })).toEqual([])
  expect(bodies.map(body => [body.definition.key, body.component])).toEqual([[FILES_IMPLEMENTATION, FilesTab]])
  await plugin.dispose()
  expect(ctx.get(FILES_SERVICE)).toBeUndefined()
  expect([kinds, bodies, menus, commands]).toEqual([[], [], [], []])
  expect(unmount).toHaveBeenCalledOnce()
})

it('asks for a directory first, and lists none before any was opened', async () => {
  const { folder, browsers, question } = await draw({})
  expect(screen.getByRole('heading', { name: zh.empty })).toBeTruthy()
  expect(folder().textContent).toBe(zh.choose)
  expect(screen.queryByText(zh.recent)).toBeNull()
  expect(browsers).toEqual([])
  fireEvent.click(folder())
  expect(question.pick).toHaveBeenCalledExactlyOnceWith({
    mode: 'directory', title: zh['picker.title'], confirmLabel: zh['picker.confirm'], rememberKey: 'files',
  })
})

it('lists the directories opened last with where they are and when, opens one and forgets one', () => {
  // At noon: ten minutes before is the day before when it runs just after midnight.
  const now = new Date(2026, 5, 1, 12).getTime()
  vi.useFakeTimers({ toFake: ['Date'], now })
  onTestFinished(() => { vi.useRealTimers() })
  const open = vi.fn()
  const forget = vi.fn()
  render(<EmptyTab home="/Users/me" drag={new TreeDrag()} choose={vi.fn()} open={open} forget={forget} refuse={vi.fn()} t={t as never}
    recent={[{ path: '/Users/me/work/shop', openedAt: now }, { path: '/Users/me/notes', openedAt: now - 600_000 }, { path: '/srv', openedAt: now }]} />)
  const rows = screen.getAllByRole('listitem')
  expect(rows.map(row => [...row.querySelector('button')!.children].map(part => part.textContent).filter(Boolean))).toEqual([
    ['shop', '~/work', '刚刚'], ['notes', '~', '10 分钟前'], ['srv', '/', '刚刚'],
  ])
  fireEvent.click(screen.getByTitle('/Users/me/notes'))
  expect(open).toHaveBeenCalledExactlyOnceWith('/Users/me/notes')
  fireEvent.click(screen.getAllByRole('button', { name: zh['recent.forget'] })[0]!)
  expect(forget).toHaveBeenCalledExactlyOnceWith('/Users/me/work/shop')
})

it('shows the directory picked, and moves to another from the button beside it', async () => {
  const { canvas, tabId, folder, askForAnother, search, question, browsers, redraw } = await draw({})
  expect(question.isOpen()).toBe(false)
  fireEvent.click(folder())
  expect(question.isOpen()).toBe(true)
  await question.choose('/work/app')
  redraw()
  expect(canvas.setState).toHaveBeenLastCalledWith(tabId, { directory: '/work/app' })
  expect(browsers.at(-1)).toMatchObject({ id: tabId, directory: '/work/app' })
  expect(browsers.at(-1)?.root).toMatchObject({ name: 'app', title: '/work/app' })
  expect(search().disabled).toBe(false)
  askForAnother()
  await question.choose('/work/other')
  redraw()
  expect(browsers.at(-1)?.directory).toBe('/work/other')
})

it('changes to a directory opened before from its menu, and asks for one at once while there is none', async () => {
  localStorage.clear()
  const { ctx, canvas, tabId, browsers, question, redraw } = await draw({ directory: '/work/app' })
  const button = () => screen.getByRole('button', { name: zh.change })
  expect(button().getAttribute('aria-haspopup')).toBe('dialog')
  fireEvent.click(button())
  expect([question.isOpen(), screen.queryByRole('menu')]).toEqual([true, null])
  await question.choose('/work/other')
  redraw()
  await act(async () => { await ctx.files.setDirectory(tabId, '/work/app') })
  redraw()
  fireEvent.click(button())
  // The one that is shown is not offered.
  expect(screen.getAllByRole('menuitem').map(row => row.textContent)).toEqual(['otherwork', zh['change.other']])
  await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: /^other/ })); await Promise.resolve() })
  redraw()
  expect(canvas.setState).toHaveBeenLastCalledWith(tabId, { directory: '/work/other' })
  expect(browsers.at(-1)?.root.name).toBe('other')
  expect(screen.queryByRole('menu')).toBeNull()
})

it('tells directories of one name apart by the folder they are in, or by all of their path', async () => {
  localStorage.clear()
  const { ctx } = await draw({ directory: '/work/app' })
  for (const directory of ['/x/one/foo', '/y/one/foo', '/y/two/foo']) await act(async () => { await ctx.files.open({ directory }) })
  fireEvent.click(screen.getByRole('button', { name: zh.change }))
  expect(screen.getAllByRole('menuitem').map(row => row.textContent)).toEqual(['footwo', 'foo/y/one/foo', 'foo/x/one/foo', zh['change.other']])
})

it('stays where it is when nothing, or the same directory, is picked', async () => {
  const { canvas, askForAnother, question } = await draw({ directory: '/work/app' })
  askForAnother()
  expect(question.pick.mock.lastCall?.[0].startPath).toBe('/work/app')
  await question.cancel()
  askForAnother()
  await question.choose('/work/app')
  expect(canvas.setState).not.toHaveBeenCalled()
})

it('says that a directory was not changed, until the next try', async () => {
  const { canvas, askForAnother, question } = await draw({ directory: '/work/app' })
  askForAnother()
  canvas.setState.mockResolvedValueOnce({ status: 'rejected', reason: 'refused' })
  await question.choose('/work/other')
  expect(screen.getByRole('alert').textContent).toBe(zh.changeFailed)
  canvas.setState.mockRejectedValueOnce(new Error('away'))
  askForAnother()
  await question.choose('/work/other')
  expect(screen.getByRole('alert').textContent).toBe(zh.changeFailed)
  askForAnother()
  expect(screen.queryByRole('alert')).toBeNull()
  await question.choose('/work/other')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('puts away why a directory was not changed when it is told to, and once the tab shows another', async () => {
  const { canvas, askForAnother, question, tabId, redraw } = await draw({ directory: '/work/app' })
  const fail = async (): Promise<void> => {
    canvas.setState.mockResolvedValueOnce({ status: 'rejected', reason: 'refused' })
    askForAnother()
    await question.choose('/work/other')
    expect(screen.getByRole('alert').textContent).toBe(zh.changeFailed)
  }
  await fail()
  fireEvent.click(screen.getByRole('button', { name: zh['notice.close'] }))
  expect(screen.queryByRole('alert')).toBeNull()
  await fail()
  await act(async () => { await canvas.setState(tabId, { directory: '/work/lib' }) })
  redraw()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('opens files through ctx.editor and marks the file in front, only while something provides it', async () => {
  const { ctx, browsers } = await draw({ directory: '/work' })
  expect(browsers.at(-1)?.onOpen).toBeUndefined()
  const editor = fakeEditor()
  let provider: ReturnType<Context['plugin']> | undefined
  await act(async () => {
    provider = ctx.plugin({ apply: (scope: Context) => { scope.effect(() => scope.reflect.provide('editor', editor.service)) } })
    await provider.await()
    await Promise.resolve()
  })
  await vi.waitFor(() => { expect(browsers.at(-1)?.onOpen).toBeDefined() })
  browsers.at(-1)?.onOpen?.(['/work/readme.md'])
  expect(editor.open).toHaveBeenCalledExactlyOnceWith({ path: '/work/readme.md' })
  act(() => {
    editor.current.set({ tabId: brandString<ComponentId>('file'), path: '/work/readme.md', title: 'readme.md', type: 'markdown', status: 'ready' })
  })
  expect(browsers.at(-1)?.current).toBe('/work/readme.md')
  await act(async () => { await provider?.dispose(); await Promise.resolve() })
  await vi.waitFor(() => { expect(browsers.at(-1)?.onOpen).toBeUndefined() })
  expect(browsers.at(-1)?.current).toBeUndefined()
})

it('leaves a trace of a file that did not open', async () => {
  const { ctx, browsers } = await draw({ directory: '/work' })
  const editor = fakeEditor()
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const failed = vi.spyOn(console, 'error').mockImplementation(() => {})
  await act(async () => { ctx.provide('editor', editor.service); await Promise.resolve() })
  await vi.waitFor(() => { expect(browsers.at(-1)?.onOpen).toBeDefined() })
  editor.open.mockResolvedValueOnce({ status: 'rejected', reason: 'no-card' })
  browsers.at(-1)?.onOpen?.(['/work/a'])
  await vi.waitFor(() => { expect(warned).toHaveBeenCalledOnce() })
  editor.open.mockRejectedValueOnce(new Error('away'))
  browsers.at(-1)?.onOpen?.(['/work/a'])
  await vi.waitFor(() => { expect(failed).toHaveBeenCalledOnce() })
})

it('keeps the tree over a body that comes back, and ends it with the tab', async () => {
  const { canvas, tabId, browsers, view, redraw } = await draw({ directory: '/work' })
  const { signal } = browsers.at(-1)!
  redraw()
  expect(browsers.at(-1)?.signal).toBe(signal)
  expect(signal.aborted).toBe(false)
  act(() => { canvas.removeTab(tabId) })
  expect(signal.aborted).toBe(true)
  redraw()
  expect(view.container.textContent).toBe('')
})

it('says so when this build has no file browser, and still lets the directory be changed', async () => {
  const { folder } = await draw({ directory: '/work/app' }, { hasBrowser: false })
  expect(screen.getByRole('alert').textContent).toBe(zh.unavailable)
  expect(folder().textContent).toBe('app')
})

/** A menu's rows by their ids, submenus included, each once. */
function byId(rows: readonly MenuAction[]): Map<string, MenuAction> {
  return new Map(rows.flatMap(row => [[row.id, row] as const, ...byId(row.children ?? [])]))
}

const entry = (path: string, type: FileBrowserEntry['type'] = 'file'): FileBrowserEntry =>
  ({ path, name: path.slice(path.lastIndexOf('/') + 1), type, isReadOnly: false })

/** The menu of some entries, as the menu plugin asks for it. */
async function menuOf(
  { menus, tabId }: Awaited<ReturnType<typeof draw>>, entries: readonly FileBrowserEntry[],
): Promise<Map<string, MenuAction>> {
  return byId(await menus[0]!.resolve({ tabId, entries }, new AbortController().signal))
}

it('puts what a row says on the clipboard, and shows an entry in the file manager', async () => {
  const drawn = await draw({ directory: '/work' })
  const written: string[] = []
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent, platform: navigator.platform, clipboard: { writeText: (text: string) => { written.push(text); return Promise.resolve() } } })
  const one = await menuOf(drawn, [entry('/work/src/a.ts')])
  await one.get('copy-path')?.run?.()
  await one.get('copy-relative-path')?.run?.()
  await one.get('copy-name')?.run?.()
  expect(written).toEqual(['/work/src/a.ts', 'src/a.ts', 'a.ts'])
  expect(drawn.notify).toHaveBeenLastCalledWith('已拷贝 a.ts', true)
  await one.get('reveal')?.run?.()
  expect(drawn.reveal).toHaveBeenCalledExactlyOnceWith({ path: '/work/src/a.ts', action: 'reveal' }, expect.any(AbortSignal))
  const several = await menuOf(drawn, [entry('/work/a'), entry('/work/b', 'directory')])
  expect(several.get('copy-path')?.label).toBe('拷贝 2 个路径')
  expect(several.has('open')).toBe(false)
  await several.get('copy-path')?.run?.()
  expect(written.at(-1)).toBe('/work/a\n/work/b')
  expect(drawn.notify).toHaveBeenLastCalledWith('已拷贝 2 个路径', true)
  vi.unstubAllGlobals()
})

it('rejects when nothing could be copied or shown, for the menu to say so', async () => {
  const drawn = await draw({ directory: '/work' })
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent, platform: navigator.platform, clipboard: { writeText: () => Promise.reject(new Error('refused')) } })
  const menu = await menuOf(drawn, [entry('/work/a')])
  await expect(menu.get('copy-path')?.run?.()).rejects.toThrow(zh['menu.copyFailed'])
  drawn.reveal.mockResolvedValueOnce({ ok: false, error: new Error('gone') } as never)
  await expect(menu.get('reveal')?.run?.()).rejects.toThrow('gone')
  expect(drawn.notify).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

it('opens what is selected from the menu, in order, and beside what is open in one new card', async () => {
  const drawn = await draw({ directory: '/work' })
  expect((await menuOf(drawn, [entry('/work/a')])).get('open')).toMatchObject({ disabled: true, disabledReason: zh['menu.noEditor'] })
  const editor = fakeEditor()
  await act(async () => { drawn.ctx.provide('editor', editor.service); await Promise.resolve() })
  await vi.waitFor(() => { expect(drawn.browsers.at(-1)?.onOpen).toBeDefined() })
  const menu = await menuOf(drawn, [entry('/work/a'), entry('/work/b')])
  expect(menu.get('open')?.label).toBe('打开 2 项')
  await menu.get('open')?.run?.()
  await vi.waitFor(() => { expect(editor.open.mock.calls).toEqual([[{ path: '/work/a' }], [{ path: '/work/b' }]]) })
  editor.open.mockClear()
  await menu.get('open-beside')?.run?.()
  await vi.waitFor(() => { expect(editor.open.mock.calls).toEqual([[{ path: '/work/a', inNewCard: true }], [{ path: '/work/b', cardId: 'card' }]]) })
})

it('asks before it opens more than ten files, wherever that was asked for, and opens none on no', async () => {
  const drawn = await draw({ directory: '/work' })
  const editor = fakeEditor()
  await act(async () => { drawn.ctx.provide('editor', editor.service); await Promise.resolve() })
  await vi.waitFor(() => { expect(drawn.browsers.at(-1)?.onOpen).toBeDefined() })
  const files = Array.from({ length: 11 }, (_, index) => entry(`/work/${String(index)}`))
  await (await menuOf(drawn, files.slice(1))).get('open')?.run?.()
  await vi.waitFor(() => { expect(editor.open).toHaveBeenCalledTimes(10) })
  expect(drawn.ask).not.toHaveBeenCalled()
  editor.open.mockClear()
  await (await menuOf(drawn, files)).get('open')?.run?.()
  await (await menuOf(drawn, files)).get('open-beside')?.run?.()
  await vi.waitFor(() => { expect(drawn.ask).toHaveBeenCalledTimes(2) })
  expect(drawn.ask).toHaveBeenLastCalledWith(expect.objectContaining({ title: '打开 11 个文件？', danger: false }))
  await Promise.resolve()
  expect(editor.open).not.toHaveBeenCalled()
  drawn.ask.mockResolvedValueOnce(true)
  await (await menuOf(drawn, files)).get('open')?.run?.()
  await vi.waitFor(() => { expect(editor.open).toHaveBeenCalledTimes(11) })
})

it('takes its keys while a tree is the focused tab, for what is selected and else for the directory', async () => {
  const drawn = await draw({ directory: '/work' })
  const { canvas, commands, controls, reveal, tabId, notify } = drawn
  const press = (id: string) => commands.find(command => command.id === `openatelier.files.${id}`)?.resolve({} as never)
  const run = async (id: string): Promise<void> => {
    const pressed = press(id)
    if (pressed?.status === 'handled') await act(async () => { pressed.run(); await Promise.resolve() })
  }
  expect(press('reveal')).toEqual({ status: 'pass' })
  canvas.select(tabId)
  await run('reveal')
  expect(reveal).toHaveBeenLastCalledWith({ path: '/work', action: 'reveal' }, expect.any(AbortSignal))
  expect(press('copyRelativePath')).toEqual({ status: 'blocked', reason: zh['menu.nothingPicked'] })
  controls.commandEntries.mockReturnValue([entry('/work/src/a.ts')])
  await run('reveal')
  expect(reveal).toHaveBeenLastCalledWith({ path: '/work/src/a.ts', action: 'reveal' }, expect.any(AbortSignal))
  reveal.mockResolvedValueOnce({ ok: false, error: new Error('gone') } as never)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await run('reveal')
  await vi.waitFor(() => { expect(notify).toHaveBeenLastCalledWith(zh['menu.revealFailed'], false) })
  await run('chooseFolder')
  expect(drawn.question.isOpen()).toBe(true)
  // Every key a menu shows is one that is there.
  const shown = [...(await menuOf(drawn, [entry('/work/a')])).values(), ...(await menuOf(drawn, [])).values()].flatMap(row => row.commandId ?? [])
  expect(new Set(shown)).toEqual(new Set([...commands.map(command => command.id), 'search.findInTab']))
})

it('gives the keyboard back to the tree after a file was opened with Space', async () => {
  const drawn = await draw({ directory: '/work' })
  const editor = fakeEditor()
  await act(async () => { drawn.ctx.provide('editor', editor.service); await Promise.resolve() })
  await vi.waitFor(() => { expect(drawn.browsers.at(-1)?.onOpen).toBeDefined() })
  drawn.search().focus()
  editor.open.mockImplementationOnce(async () => {
    drawn.search().blur()
    await Promise.resolve()
    return { status: 'opened', tabId: brandString<ComponentId>('file'), cardId: brandString<CardId>('card') }
  })
  drawn.browsers.at(-1)?.onOpen?.(['/work/a'], 'keep')
  await vi.waitFor(() => { expect(document.activeElement).toBe(drawn.search()) })
})

it('stands for its directory on the first row and below the rows, and in the tab\'s menu', async () => {
  const drawn = await draw({ directory: '/work' })
  const { controls, kinds, tabId } = drawn
  const target = { kind: FILES_MENU_TARGET, value: { tabId, entries: [] } }
  fireEvent.contextMenu(screen.getByTestId('tree'))
  expect(drawn.opened[0]).toEqual(target)
  expect(drawn.browsers.at(-1)?.menuTarget?.([entry('/work/a')])).toEqual({ kind: FILES_MENU_TARGET, value: { tabId, entries: [entry('/work/a')] } })
  const menu = await menuOf(drawn, [])
  await menu.get('collapse-all')?.run?.()
  await menu.get('refresh')?.run?.()
  await menu.get('find')?.run?.()
  await menu.get('hidden')?.run?.()
  expect([controls.collapseAll, controls.refresh, controls.toggleSearch].map(control => control.mock.calls.length)).toEqual([1, 1, 1])
  expect(controls.showHidden).toHaveBeenCalledExactlyOnceWith(false)
  act(() => { void menu.get('change')?.run?.() })
  expect(drawn.question.isOpen()).toBe(true)
  const tabMenu = await kinds[0]!.tabMenu?.({ id: tabId } as never)
  expect(tabMenu?.map(item => item.id)).toEqual(['find', 'new-file', 'new-folder', 'undo', 'redo', 'collapse-all', 'refresh', 'sort', 'view'])
  expect(tabMenu?.at(-1)?.children?.map(item => [item.id, item.checked])).toEqual([['hidden', true], ['compact', true], ['nested', false], ['follow', true]])
  // Menus open one level deep, so nothing in a submenu may have one of its own.
  const inSubmenus = [...menu.values()].flatMap(row => row.children ?? [])
  expect(inSubmenus.filter(row => row.children !== undefined)).toEqual([])
  const empty = await draw({})
  expect(await empty.kinds[0]!.tabMenu?.({ id: empty.tabId } as never)).toEqual([])
})

it('opens a terminal in the folder a right click is about, says why it did not, and offers none without terminals', async () => {
  const drawn = await draw({ directory: '/work' })
  expect((await menuOf(drawn, [])).has('terminal')).toBe(false)
  const open = vi.fn<TerminalService['open']>(() => Promise.resolve({ status: 'opened', componentId: drawn.tabId } as never))
  drawn.ctx.provide('terminal', { open } as never)
  await vi.waitFor(async () => { expect((await menuOf(drawn, [])).has('terminal')).toBe(true) })
  const folder: FileBrowserEntry = { ...entry('/work/src'), type: 'directory' }
  for (const entries of [[], [entry('/work/src/a.ts')], [folder]]) await (await menuOf(drawn, entries)).get('terminal')?.run?.()
  expect(open.mock.calls).toEqual([[{ cwd: '/work' }], [{ cwd: '/work/src' }], [{ cwd: '/work/src' }]])
  expect((await menuOf(drawn, [entry('/work/a'), entry('/work/b')])).has('terminal')).toBe(false)
  open.mockResolvedValueOnce({ status: 'rejected', message: 'No such folder' } as never)
  await expect((await menuOf(drawn, [])).get('terminal')?.run?.()).rejects.toThrow('No such folder')
})

it('says where a file is from its tab, and has nothing to say of other tabs', async () => {
  const drawn = await draw({ directory: '/work' })
  const editor = fakeEditor()
  const file = drawn.canvas.addTab(drawn.canvas.addCard(), { kind: 'openatelier.test-file', state: {} })
  const getSnapshot = (tabId: ComponentId) => tabId === file ? { tabId, path: '/work/src/a.ts' } as EditorSnapshot : undefined
  await act(async () => { drawn.ctx.provide('editor', { ...editor.service, getSnapshot }); await Promise.resolve() })
  const menu = drawn.menus.find(each => (each.target as string) === CANVAS_TAB_MENU_TARGET)
  const rowsOf = async (tabId: ComponentId) => menu?.resolve({ tabId } as never, new AbortController().signal)
  await vi.waitFor(async () => { expect((await rowsOf(file))?.map(row => row.label)).toEqual([zh['menu.locate']]) })
  expect(await rowsOf(drawn.tabId)).toEqual([])
  await act(async () => { await (await rowsOf(file))?.[0]?.run?.() })
  expect(drawn.controls.showEntry).toHaveBeenCalledExactlyOnceWith('/work/src/a.ts', true)
  expect(drawn.canvas.focused.getSnapshot()?.componentId).toBe(drawn.tabId)
})

it('offers the file icon themes once there is more than one', async () => {
  const drawn = await draw({ directory: '/work' })
  expect((await menuOf(drawn, [])).has('icons')).toBe(false)
  const themes = new ValueSource<readonly FileIconThemeName[]>([{ id: 'material', label: 'Material' }])
  const choose = vi.fn()
  drawn.ctx.provide('fileIcons', { themes, current: new ValueSource('material'), choose, register: () => () => {} })
  await vi.waitFor(() => { expect(drawn.ctx.get('fileIcons')).toBeDefined() })
  expect((await menuOf(drawn, [])).has('icons')).toBe(false)
  themes.set([{ id: 'material', label: 'Material' }, { id: 'plain', label: 'Plain' }])
  await vi.waitFor(async () => { expect((await menuOf(drawn, [])).has('icons')).toBe(true) })
  const menu = await menuOf(drawn, [])
  expect(menu.get('icons')?.children?.map(row => [row.label, row.checked])).toEqual([['Material', true], ['Plain', false]])
  await menu.get('icons-plain')?.run?.()
  expect(choose).toHaveBeenCalledExactlyOnceWith('plain')
})

it('orders and joins folders as the tab\'s view options say, and keeps only what differs from the defaults', async () => {
  const drawn = await draw({ directory: '/work' })
  const { canvas, tabId, browsers, redraw } = drawn
  expect(browsers.at(-1)).toMatchObject({ isCompact: true, order: { by: 'name', isReversed: false, directoriesFirst: true, letterCase: 'mixed' } })
  const pick = async (id: string): Promise<void> => {
    await act(async () => { await (await menuOf(drawn, [])).get(id)?.run?.() })
    redraw()
  }
  await pick('sort-modified')
  await pick('reversed')
  await pick('compact')
  expect(canvas.setState).toHaveBeenLastCalledWith(tabId, { directory: '/work', view: { sortBy: 'modified', isReversed: true, isCompact: false } })
  expect(browsers.at(-1)).toMatchObject({ isCompact: false, order: { by: 'modified', isReversed: true, directoriesFirst: true, letterCase: 'mixed' } })
  expect((await menuOf(drawn, [])).get('sort-modified')?.checked).toBe(true)
  await pick('sort-name')
  await pick('reversed')
  await pick('compact')
  expect(canvas.setState).toHaveBeenLastCalledWith(tabId, { directory: '/work' })
})

it('starts the tree where the tab left it, and records where it is once it rests or is no longer drawn', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const { canvas, tabId, browsers, view } = await draw({ directory: '/work', expanded: ['/work/src'], scrollTop: 40 })
    expect(browsers.at(-1)?.startAt).toEqual({ expanded: ['/work/src'], scrollTop: 40 })
    browsers.at(-1)?.onPlace?.({ expanded: ['/work/src'], scrollTop: 60 })
    browsers.at(-1)?.onPlace?.({ expanded: ['/work/src', '/work/lib'], scrollTop: 90.4 })
    expect(canvas.setState).not.toHaveBeenCalled()
    vi.advanceTimersByTime(600)
    expect(canvas.setState).toHaveBeenCalledExactlyOnceWith(tabId, { directory: '/work', expanded: ['/work/src', '/work/lib'], scrollTop: 90 })
    browsers.at(-1)?.onPlace?.({ expanded: [], scrollTop: 0, isRootClosed: true })
    view.unmount()
    expect(canvas.setState).toHaveBeenLastCalledWith(tabId, { directory: '/work', isRootClosed: true })
    canvas.setState.mockClear()
    vi.advanceTimersByTime(600)
    expect(canvas.setState).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

/** A real directory for the tab to change, and a tab on it. */
async function drawOnDisk() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'oa-files-tab-')))
  onTestFinished(() => { rmSync(directory, { recursive: true, force: true }) })
  const drawn = await draw({ directory })
  drawn.controls.listedIn.mockImplementation(path => listed(path))
  const tree = drawn.view.container.querySelector<HTMLElement>('[data-testid="tree"]')!
  const press = (init: KeyboardEventInit): boolean => fireEvent.keyDown(tree, { metaKey: true, ...init })
  const paste = (): void => { fireEvent.paste(tree) }
  return { ...drawn, directory, press, paste, notice: () => drawn.view.container.querySelector('[data-oa-files-notice]')?.textContent }
}

it('opens everything in a folder until it is too much or Escape is pressed, and says so', async () => {
  const { browsers, controls } = await draw({ directory: '/work' })
  controls.expandAll.mockResolvedValueOnce('cut')
  await act(async () => {
    browsers.at(-1)?.onExpandAll?.('/work/src')
    await Promise.resolve()
  })
  expect(screen.getByText(zh['expand.cut'])).toBeTruthy()
  controls.expandAll.mockImplementationOnce((_path, _skips, signal) => new Promise((resolve) => {
    signal.addEventListener('abort', () => { resolve('stopped') })
  }))
  act(() => { browsers.at(-1)?.onExpandAll?.('/work/src') })
  await screen.findByText(zh['expand.running'])
  await act(async () => {
    fireEvent.keyDown(screen.getByTestId('tree'), { key: 'Escape' })
    await Promise.resolve()
  })
  expect(screen.getByText(zh['expand.stopped'])).toBeTruthy()
  // The key is the tree's again.
  expect(fireEvent.keyDown(screen.getByTestId('tree'), { key: 'Escape' })).toBe(true)
})

it('hands the tree a field to name a new file in, and makes and opens the file', async () => {
  const { ctx, directory, browsers, controls, menus, tabId, changes } = await drawOnDisk()
  const editor = fakeEditor()
  await act(async () => { ctx.provide('editor', editor.service); await Promise.resolve() })
  const menu = byId(await menus[0]!.resolve({ tabId, entries: [] }, new AbortController().signal))
  act(() => { void menu.get('new-file')?.run?.() })
  expect(controls.endSearch).toHaveBeenCalledOnce()
  expect(browsers.at(-1)?.naming).toMatchObject({ type: 'create', path: directory })
  render(browsers.at(-1)?.naming?.field)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'new.ts' } })
  await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); await Promise.resolve() })
  expect(browsers.at(-1)?.naming).toBeUndefined()
  await vi.waitFor(() => { expect(editor.open).toHaveBeenCalledExactlyOnceWith({ path: join(directory, 'new.ts') }) })
  expect(changes.create).toHaveBeenCalledExactlyOnceWith({ folder: { root: directory, path: '' }, path: 'new.ts', isFolder: false })
})

it('leaves the files alone for what is pressed in the menu beside its name, or in a card over it', async () => {
  localStorage.clear()
  const drawn = await drawOnDisk()
  const { directory, controls, changes, ctx, opened, press } = drawn
  writeFileSync(join(directory, 'a.ts'), '')
  controls.commandEntries.mockReturnValue([entry(join(directory, 'a.ts'))])
  await act(async () => { await ctx.files.open({ directory: '/work/other' }) })
  fireEvent.click(screen.getByRole('button', { name: zh.change }))
  const item = screen.getByRole('menuitem', { name: zh['change.other'] })
  const over = document.createElement('div')
  over.setAttribute('role', 'dialog')
  screen.getByTestId('tree').append(over)
  for (const place of [item, over]) {
    for (const code of ['Backspace', 'KeyX', 'KeyZ']) expect(fireEvent.keyDown(place, { code, key: code, metaKey: true })).toBe(true)
    expect(fireEvent.paste(place)).toBe(true)
    fireEvent.contextMenu(place)
  }
  await act(async () => { await Promise.resolve() })
  expect([changes.trash.mock.calls.length, opened, drawn.notice()]).toEqual([0, [], undefined])
  expect(existsSync(join(directory, 'a.ts'))).toBe(true)
  // The same key on the tree is the tree's.
  expect(press({ code: 'Backspace', key: 'Backspace' })).toBe(false)
  await vi.waitFor(() => { expect(existsSync(join(directory, 'a.ts'))).toBe(false) })
})

it('takes what is dropped on the row of the whole disk into the disk', async () => {
  const { browsers, redraw } = await draw({ directory: '/' })
  Object.assign(window, { __DSH_HOST_PATHS__: { pathFor: () => '' } })
  onTestFinished(() => { Reflect.deleteProperty(window, '__DSH_HOST_PATHS__') })
  const row = document.createElement('div')
  Object.assign(row.dataset, { filesPath: '', filesEntry: 'directory' })
  screen.getByTestId('tree').append(row)
  fireEvent.dragOver(row, { dataTransfer: { types: ['Files'], items: [{}] } })
  redraw()
  expect(browsers.at(-1)?.dropInto).toBe('/')
})

it('takes the keys for files while the keyboard is in the tree, for what is selected', async () => {
  const drawn = await drawOnDisk()
  const { directory, press, paste, controls, browsers, notice, changes } = drawn
  writeFileSync(join(directory, 'a.ts'), '')
  mkdirSync(join(directory, 'src'))
  controls.commandEntries.mockReturnValue([entry(join(directory, 'a.ts'))])
  expect(press({ code: 'KeyX' })).toBe(false)
  expect(notice()).toContain('已剪切「a.ts」')
  expect(browsers.at(-1)?.dimmed).toEqual(new Set([join(directory, 'a.ts')]))
  controls.commandEntries.mockReturnValue([entry(join(directory, 'src'), 'directory')])
  paste()
  await vi.waitFor(() => { expect(notice()).toContain('已移动「a.ts」到「src」') })
  expect(existsSync(join(directory, 'src/a.ts'))).toBe(true)
  expect(browsers.at(-1)?.dimmed).toBeUndefined()
  press({ code: 'KeyZ' })
  await vi.waitFor(() => { expect(existsSync(join(directory, 'a.ts'))).toBe(true) })
  // A key that is none of them, and one typed in a field, go on as they were.
  expect(press({ code: 'KeyB' })).toBe(true)
  const field = document.createElement('input')
  drawn.view.container.querySelector('[data-testid="tree"]')!.append(field)
  expect(fireEvent.keyDown(field, { code: 'Backspace', metaKey: true })).toBe(true)
  expect(changes.trash).not.toHaveBeenCalled()
})

it('greys what a read-only entry does not allow, and does not do it from the keyboard either', async () => {
  const drawn = await drawOnDisk()
  const { directory, press, controls, browsers, changes } = drawn
  const readOnly: FileBrowserEntry = { ...entry(join(directory, 'a.ts')), isReadOnly: true }
  const menu = await menuOf(drawn, [readOnly])
  const greyed = [...menu.values()].filter(row => row.disabledReason === zh['menu.readOnly']).map(row => row.id)
  expect(greyed).toEqual(['cut', 'rename', 'trash'])
  controls.commandEntries.mockReturnValue([readOnly])
  press({ code: 'Backspace' })
  press({ code: 'KeyX' })
  browsers.at(-1)?.onRename?.(readOnly)
  await Promise.resolve()
  expect(changes.trash).not.toHaveBeenCalled()
  expect([browsers.at(-1)?.dimmed, browsers.at(-1)?.naming]).toEqual([undefined, undefined])
})

it('counts the files put away under another in what is cut, copied and thrown away, and in nothing else', async () => {
  const { directory, controls, menus, tabId, press, notice } = await drawOnDisk()
  const names = ['a.ts', 'a.test.ts', 'a.module.css']
  for (const name of names) writeFileSync(join(directory, name), '')
  const [first, ...putAway] = names.map(name => entry(join(directory, name))) as [FileBrowserEntry, ...FileBrowserEntry[]]
  const item = { ...first, putAway }
  const menuOf = async (entries: readonly FileBrowserEntry[]) => byId(
    await menus[0]!.resolve({ tabId, entries }, new AbortController().signal),
  )
  const labels = (rows: Awaited<ReturnType<typeof menuOf>>) => ['cut', 'copy', 'duplicate', 'trash', 'rename', 'copy-path'].map(id => rows.get(id)?.label)
  expect(labels(await menuOf([item]))).toEqual(['剪切（3 项）', '拷贝（3 项）', '制作副本（3 项）', '移到废纸篓（3 项）', '重命名…', '拷贝路径'])
  expect(labels(await menuOf([first])).slice(0, 4)).toEqual(['剪切', '拷贝', '制作副本', '移到废纸篓'])
  const isLocked = { ...first, putAway: [{ ...putAway[0]!, isReadOnly: true }] }
  const locked = await menuOf([isLocked])
  expect([locked.get('trash')?.disabled, locked.get('rename')?.disabled]).toEqual([true, undefined])
  controls.commandEntries.mockReturnValue([item])
  press({ code: 'KeyC' })
  expect(notice()).toContain('3 项')
  press({ code: 'Backspace' })
  await vi.waitFor(() => { expect(names.filter(name => existsSync(join(directory, name)))).toEqual([]) })
  await vi.waitFor(() => { expect(notice()).toContain('已将 3 项移到废纸篓') })
})

it('offers to paste what is held in any tree, and what can be taken back in the tab\'s menu', async () => {
  const drawn = await drawOnDisk()
  const { directory, kinds, tabId, press, controls, notice } = drawn
  writeFileSync(join(directory, 'a.ts'), '')
  // What another program put on the clipboard is not known yet.
  expect((await menuOf(drawn, [])).get('paste')).toMatchObject({ note: '⌘V' })
  const item = entry(join(directory, 'a.ts'))
  act(() => { void menuOf(drawn, [item]).then(menu => menu.get('copy')?.run?.()) })
  controls.commandEntries.mockReturnValue([item])
  press({ code: 'Backspace' })
  await vi.waitFor(() => { expect(notice()).toContain('已将「a.ts」移到废纸篓') })
  const tabMenu = await kinds[0]!.tabMenu?.({ id: tabId } as never)
  expect(tabMenu?.find(row => row.id === 'undo')).toMatchObject({ label: '撤销：已将「a.ts」移到废纸篓', note: '⌘Z' })
  expect(tabMenu?.find(row => row.id === 'redo')?.enabled?.()).toBe('')
  await act(async () => { await tabMenu?.find(row => row.id === 'undo')?.run() })
  await vi.waitFor(() => { expect(existsSync(join(directory, 'a.ts'))).toBe(true) })
})

it('shows a linked directory as the expanded root', async () => {
  const { kinds } = await start()
  const accept = kinds[0]?.accepts?.['openatelier.chat/folder']
  expect(accept?.({ directory: '/work/src' }, undefined)).toEqual({ directory: '/work/src' })
  expect(accept?.({ directory: '../outside' }, undefined)).toBeUndefined()
})
