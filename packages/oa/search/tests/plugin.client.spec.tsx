// @vitest-environment jsdom
/** The search plugin (E4): it provides `ctx.search`, owns ⇧⌘F and hands ⌘F to the focused tab only when it takes it. */
import { expect, it, onTestFinished, vi } from 'vitest'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { ShortcutCommand } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { SearchService } from '../src/contract.ts'
import { apply, inject, SEARCH_COMMANDS } from '../src/client/index.ts'

async function mountSearch() {
  const runtime = await SlotTestRuntime.create()
  onTestFinished(() => runtime.dispose())
  const { ctx } = runtime
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  const commands = new Map<string, ShortcutCommand>()
  ctx.provide('shortcuts', {
    register: (command: ShortcutCommand) => { commands.set(command.id, command); return () => { commands.delete(command.id) } },
    catalog: createSnapshotStore([]),
  } as never)
  const focused = createSnapshotStore<{ cardId: string; componentId: string } | undefined>(undefined)
  const view = { visible: createSnapshotStore(new Set()), seen: createSnapshotStore(new Set()) }
  ctx.provide('canvas', {
    focused, cards: createSnapshotStore([]), components: createSnapshotStore([]), kindOf: () => undefined, view,
  } as never)
  ctx.provide('toasts', { show: () => ({ dismiss: () => {} }) } as never)
  ctx.provide('canvases', { current: createSnapshotStore('c1'), list: createSnapshotStore([{ id: 'c1', name: 'Canvas 1', color: 'purple' }]) } as never)
  await runtime.declare({ 'shell.overlay': { kind: 'list', scope: 'root' } })
  const plugin = await runtime.mount({ inject, apply })
  return { runtime, commands, focused, search: ctx.get('search') as SearchService, plugin }
}

const context = { region: 'page', modal: null, target: null } as const

it('provides the service and opens and closes the panel with ⇧⌘F', async () => {
  const { commands, search } = await mountSearch()
  const toggle = commands.get(SEARCH_COMMANDS.toggle)
  expect(toggle?.defaults['desktop:macos']).toEqual({ code: 'KeyF', modifiers: ['primary', 'shift'] })
  const resolution = toggle?.resolve(context)
  if (resolution?.status !== 'handled') throw new Error('⇧⌘F does not open search')
  resolution.run()
  expect(search.isOpen.getSnapshot()).toBe(true)
  search.toggle()
  expect(search.isOpen.getSnapshot()).toBe(false)
})

it('passes ⌘F on unless the focused tab registered a find, and stops taking it once released', async () => {
  const { commands, focused, search } = await mountSearch()
  const find = commands.get(SEARCH_COMMANDS.findInTab)
  expect(find?.resolve(context)).toEqual({ status: 'pass' })
  const findInNote = vi.fn()
  const release = search.registerFind('note-1' as never, findInNote)
  focused.set({ cardId: 'card-1', componentId: 'note-1' })
  const resolution = find?.resolve(context)
  if (resolution?.status !== 'handled') throw new Error('⌘F skips the registered tab')
  resolution.run()
  expect(findInNote).toHaveBeenCalledOnce()
  release()
  expect(find?.resolve(context)).toEqual({ status: 'pass' })
  expect(search.isOpen.getSnapshot()).toBe(false)
})
