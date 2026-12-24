/**
 * The plugin as the application loads it: the kind nobody is offered, the body it draws, `ctx.editor`, and what is left
 * once it is unloaded.
 */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CanvasComponentType, CardId, ComponentId } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { expect, it, vi } from 'vitest'
import { componentContractProblems } from '../../canvas/tests/support/component-contract.client.ts'
import { EDITOR_IMPLEMENTATION, EDITOR_KIND, EDITOR_SERVICE, type EditorKind } from '../src/contract.ts'
import { apply, inject } from '../src/client/index.ts'
import { dictionaries, type EditorLocaleKey } from '../src/client/locales.ts'
import { EditorTab } from '../src/client/view/EditorTab.tsx'
import { FakeCanvas, FakeResources } from './support/fakes.client.ts'

async function start() {
  const canvas = new FakeCanvas()
  const resources = new FakeResources()
  const ctx = new Context()
  const kinds: CanvasComponentType<EditorKind>[] = []
  const bodies: { readonly definition: { readonly key: string; readonly inject: () => object }; readonly component: unknown }[] = []
  const register = vi.fn(() => () => {})
  ctx.provide('canvas', Object.assign(canvas, { registerType: (type: CanvasComponentType<EditorKind>) => {
    kinds.push(type)
    return () => { kinds.splice(kinds.indexOf(type), 1) }
  } }) as never)
  ctx.provide('canvases', { trash: new ValueSource([]) } as never)
  ctx.provide('resources', resources as never)
  ctx.provide('contextMenus', { registeredKinds: new ValueSource([]), open: () => {} } as never)
  ctx.provide('locale', { register, bind: () => (key: EditorLocaleKey) => dictionaries.zh[key] } as never)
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
  return { ctx, plugin, canvas, resources, kinds, bodies, register }
}

it('registers one kind no grid offers and no grid tab can turn into', async () => {
  const { kinds, bodies, register } = await start()
  expect(kinds).toHaveLength(1)
  const [kind] = kinds
  expect(kind).toMatchObject({
    kind: EDITOR_KIND, implementation: EDITOR_IMPLEMENTATION, plugin: '@openatelier/component-editor', host: 'per-host', multiple: true, inGrid: false,
  })
  expect(kind?.start).toBeUndefined()
  expect(kind?.label()).toBe('文件')
  expect(register).toHaveBeenCalledWith('oaEditor', dictionaries)
  expect(bodies).toHaveLength(1)
  expect(bodies[0]?.definition.key).toBe(EDITOR_IMPLEMENTATION)
  expect(bodies[0]?.component).toBe(EditorTab)
  expect(Object.keys(bodies[0]?.definition.inject() ?? {})).toEqual(['sessions', 'offerExcerpt'])
})

it('names a tab by its file, and keeps one of two tabs of a file when their cards merge', async () => {
  const { kinds } = await start()
  const [kind] = kinds
  const state = { path: '/work/工作 目录/readme.md' }
  const ref = { id: brandString<ComponentId>('tab-1'), cardId: brandString<CardId>('card-1'), hostId: undefined, state }
  const title = kind?.title?.(ref)
  expect(title?.getSnapshot()).toBe('readme.md')
  title?.subscribe(() => {})()
  expect(kind?.identity?.(state)).toBe(state.path)
  expect(kind?.mergeSame?.(state, { ...state })).toBe(state)
  expect(componentContractProblems(kind as never, { states: [state, { path: 'C:\\work\\a.txt' }] })).toEqual([])
})

it('leaves a tab whose record is broken to the canvas, which says it cannot open', async () => {
  const { ctx, canvas } = await start()
  const broken = canvas.addTab(canvas.addCard(), { kind: EDITOR_KIND, state: { file: '/work/readme.md' } })
  expect(ctx.editor.getSnapshot(broken)).toBeUndefined()
  // A broken tab shows no file, so it is not taken for the file asked for.
  await expect(ctx.editor.open({ path: '/work/readme.md' })).resolves.toMatchObject({ status: 'opened' })
})

it('provides ctx.editor while it is loaded, and takes the kind, the body and the service back', async () => {
  const { ctx, plugin, kinds, bodies, resources } = await start()
  await expect(ctx.editor.open({ path: '/work/readme.md' })).resolves.toMatchObject({ status: 'opened' })
  await plugin.dispose()
  expect(ctx.get(EDITOR_SERVICE)).toBeUndefined()
  expect([kinds, bodies]).toEqual([[], []])
  expect([...resources.followers.values()]).toEqual([0])
})

it('accepts absolute chat file targets of all three classes, preserving one identity per file', async () => {
  const { kinds } = await start()
  for (const scene of ['openatelier.chat/code', 'openatelier.chat/document', 'openatelier.chat/image'] as const) {
    const take = kinds[0]?.accepts?.[scene]
    expect(take?.({ address: 'dsh-resource://file/session/chat//work/a%20b.ts' }, undefined)).toEqual({ path: '/work/a b.ts' })
    expect(take?.({ address: 'dsh-resource://file/absolute/work/a.md' }, undefined)).toEqual({ path: '/work/a.md' })
    expect(take?.({ address: 'dsh-resource://file/session/chat/../secret' }, undefined)).toBeUndefined()
    expect(take?.({ address: 'dsh-resource://file/absolute/%zz' }, undefined)).toBeUndefined()
  }
})
