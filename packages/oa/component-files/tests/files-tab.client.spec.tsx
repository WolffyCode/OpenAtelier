// @vitest-environment jsdom
/**
 * The plugin as the application loads it, and its tab's body: the empty tab, choosing and changing the directory, the
 * search control, and files opened through whatever provides `ctx.editor`. The tree's drawing is DSH's, tested with it.
 */
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { FileBrowserInput } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { CanvasComponentType, CardId, ComponentId } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import type { EditorService, EditorSnapshot } from '@openatelier/component-editor/client/contract'
import { afterEach, expect, it, vi } from 'vitest'
import { componentContractProblems } from '../../canvas/tests/support/component-contract.client.ts'
import { FILES_IMPLEMENTATION, FILES_KIND, FILES_SERVICE, type FilesKind, type FilesTabState } from '../src/contract.ts'
import { apply, inject } from '../src/client/index.ts'
import { dictionaries, type FilesLocaleKey } from '../src/client/locales.ts'
import { FilesTab, type FilesInjected } from '../src/client/view/FilesTab.tsx'
import { TreeCanvas } from './support/fake-canvas.client.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const { zh } = dictionaries
const t = (key: FilesLocaleKey, params: Record<string, string> = {}): string => zh[key].replace(/\{(\w+)\}/gu, (_all, name: string) => params[name] ?? '')

/** The picker as the tab last asked for it. */
interface Picker {
  readonly open: boolean
  readonly onPicked: (path: string) => void
  readonly onCancel: () => void
  readonly onError: (reason: string) => void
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
  ctx.provide('locale', { register: () => () => {}, bind: () => t, getSnapshot: () => 0, subscribe: () => () => {} } as never)
  ctx.provide('slots', {
    inject: (_slot: string, registerBody: () => () => void) => registerBody(),
    register: (definition: (typeof bodies)[number]['definition'], component: unknown) => {
      const body = { definition, component }
      bodies.push(body)
      return () => { bodies.splice(bodies.indexOf(body), 1) }
    },
  } as never)
  const plugin = ctx.plugin({ inject, apply })
  await plugin.await()
  return { ctx, plugin, canvas, kinds, bodies }
}

/** A tab's body over the started plugin, with stand-ins for DSH's file browser and directory picker. */
async function draw(state: FilesTabState, { hasBrowser = true } = {}) {
  const started = await start()
  const { canvas, bodies } = started
  const tabId = canvas.addTree(canvas.addCard(), state)
  const browsers: FileBrowserInput[] = []
  const pickers: Picker[] = []
  const renderFactorySlot = (name: string, props: never, options?: { readonly fallback?: ReactNode }): ReactNode => {
    if (name === 'directory.browser') {
      pickers.push(props)
      return null
    }
    if (!hasBrowser) return options?.fallback
    const input: FileBrowserInput = props
    browsers.push(input)
    return <div data-testid="tree">{input.header({ isOpen: false, toggle: () => {} })}</div>
  }
  const injected = bodies[0]!.definition.inject()
  const body = (): ReactNode => {
    const tab = canvas.components.getSnapshot().find(item => item.id === tabId)
    const info = { component: { id: tabId, state: tab?.state ?? {} } }
    return <FilesTab {...injected} useComponentInfo={(() => info) as never} renderFactorySlot={renderFactorySlot as never} t={t as never} />
  }
  const view = render(body())
  return {
    ...started, tabId, view, browsers, pickers, redraw: () => { view.rerender(body()) },
    folder: () => view.container.querySelector<HTMLElement>('[data-oa-files-folder]')!,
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
  return { service: { open, current, getSnapshot: () => undefined, subscribe: () => () => {} } satisfies EditorService, open, current }
}

it('offers one kind in the grid, which begins empty, and takes everything back', async () => {
  const { ctx, plugin, canvas, kinds, bodies } = await start()
  const [kind] = kinds
  expect(kind).toMatchObject({ kind: FILES_KIND, implementation: FILES_IMPLEMENTATION, glyph: 'g-folder', color: 'apricot-light', host: 'per-host', multiple: true })
  expect(kind?.inGrid).toBeUndefined()
  expect(kind?.start?.({ near: undefined } as never)).toStrictEqual({})
  const tree = canvas.addTree(canvas.addCard(), { directory: '/work' })
  expect(kind?.start?.({ near: tree } as never)).toStrictEqual({ directory: '/work' })
  const titleOf = (state: FilesTabState) => kind?.title?.({ id: tree, cardId: brandString<CardId>('card'), hostId: undefined, state }).getSnapshot()
  expect([titleOf({}), titleOf({ directory: '/work/app' }), titleOf({ directory: '/' })]).toEqual(['目录树', 'app', '/'])
  expect(componentContractProblems(kind as never, { states: [{}, { directory: '/work/工作 目录' }] })).toEqual([])
  expect(bodies.map(body => [body.definition.key, body.component])).toEqual([[FILES_IMPLEMENTATION, FilesTab]])
  await plugin.dispose()
  expect(ctx.get(FILES_SERVICE)).toBeUndefined()
  expect([kinds, bodies]).toEqual([[], []])
})

it('asks for a directory first, with the search greyed', async () => {
  const { folder, search, browsers } = await draw({})
  expect(folder().textContent).toBe(zh.choose)
  expect(screen.getByText(zh.empty)).toBeTruthy()
  expect(search().disabled).toBe(true)
  expect(browsers).toEqual([])
})

it('shows the directory picked, and moves to another from its name', async () => {
  const { canvas, tabId, folder, search, pickers, browsers, redraw } = await draw({})
  expect(pickers.at(-1)?.open).toBe(false)
  fireEvent.click(folder())
  expect(pickers.at(-1)?.open).toBe(true)
  await act(async () => { pickers.at(-1)?.onPicked('/work/app'); await Promise.resolve() })
  redraw()
  expect(canvas.setState).toHaveBeenLastCalledWith(tabId, { directory: '/work/app' })
  expect(browsers.at(-1)).toMatchObject({ id: tabId, directory: '/work/app' })
  expect(folder().textContent).toBe('app')
  expect(folder().title).toBe('/work/app')
  expect(search().disabled).toBe(false)
  fireEvent.click(folder())
  await act(async () => { pickers.at(-1)?.onPicked('/work/other'); await Promise.resolve() })
  redraw()
  expect(browsers.at(-1)?.directory).toBe('/work/other')
})

it('stays where it is when nothing, or the same directory, is picked', async () => {
  const { canvas, folder, pickers } = await draw({ directory: '/work/app' })
  fireEvent.click(folder())
  act(() => { pickers.at(-1)?.onCancel() })
  expect(pickers.at(-1)?.open).toBe(false)
  fireEvent.click(folder())
  act(() => { pickers.at(-1)?.onPicked('/work/app') })
  expect(canvas.setState).not.toHaveBeenCalled()
})

it('says why a directory was not chosen or not changed, until the next try', async () => {
  const { canvas, folder, pickers } = await draw({ directory: '/work/app' })
  fireEvent.click(folder())
  act(() => { pickers.at(-1)?.onError('no access') })
  expect(screen.getByRole('alert').textContent).toBe('没能选目录：no access')
  fireEvent.click(folder())
  expect(screen.queryByRole('alert')).toBeNull()
  canvas.setState.mockResolvedValueOnce({ status: 'rejected', reason: 'refused' })
  await act(async () => { pickers.at(-1)?.onPicked('/work/other'); await Promise.resolve() })
  expect(screen.getByRole('alert').textContent).toBe(zh.changeFailed)
  canvas.setState.mockRejectedValueOnce(new Error('away'))
  fireEvent.click(folder())
  await act(async () => { pickers.at(-1)?.onPicked('/work/other'); await Promise.resolve() })
  expect(screen.getByRole('alert').textContent).toBe(zh.changeFailed)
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
  browsers.at(-1)?.onOpen?.('/work/readme.md')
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
  browsers.at(-1)?.onOpen?.('/work/a')
  await vi.waitFor(() => { expect(warned).toHaveBeenCalledOnce() })
  editor.open.mockRejectedValueOnce(new Error('away'))
  browsers.at(-1)?.onOpen?.('/work/a')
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
