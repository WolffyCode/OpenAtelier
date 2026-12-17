/** The commands tab (E4, S12 三, 命令): every command but the panel's own, run as a menu would, or asking its step first. */
import { describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ShortcutRunResult } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { CanvasId } from '@openatelier/canvas/types'
import { commandsTab } from '../src/client/command-tab.ts'
import type { SearchStep } from '../src/contract.ts'

const t = ((key: string, values?: Record<string, unknown>) => values === undefined ? key : `${key} ${JSON.stringify(values)}`) as never

function memoryStorage() {
  const values = new Map<string, string>()
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

const entry = (id: string, label: string, keys: string[] = []) => ({ id, label, aliases: [`${label} alias`], keys })

function tabWith(
  result: ShortcutRunResult = { status: 'handled' }, extra: readonly (ReturnType<typeof entry> & { icon?: string })[] = [],
) {
  const run = vi.fn(() => result)
  const show = vi.fn()
  const catalog = createSnapshotStore([
    entry('search.toggle', 'Search', ['⇧', '⌘', 'F']), entry('search.findInTab', 'Find in tab'),
    entry('canvas.zoomIn', 'Zoom in', ['⌘', '=']), entry('canvas.openSwitcher', 'Switch canvas', ['⇧', '⌘', 'J']),
    entry('session.rename', 'Rename session'), ...extra,
  ])
  const ctx = { shortcuts: { catalog, run }, toasts: { show } }
  const storage = memoryStorage()
  const step: SearchStep = { title: 'step', provider: {} as never }
  const asksStep = new Set(['canvas.openSwitcher', 'canvas.chooseMode'])
  const stepOf = vi.fn((command: string) => asksStep.has(command) ? (title: string) => ({ ...step, title }) : undefined)
  const tab = commandsTab(ctx as never, t, storage, ['search.findInTab'], stepOf)
  return { tab, run, show, storage }
}

const scope = { canvasId: 'c1' as CanvasId }

describe('the commands tab', () => {
  it('lists every command but the panel\'s own with its keys, matched by name and aliases', () => {
    const { tab } = tabWith()
    const items = tab.candidates(scope).getSnapshot()
    expect(items.map(item => item.id)).toEqual(['canvas.zoomIn', 'canvas.openSwitcher', 'session.rename'])
    expect(items[0]?.keys).toEqual({ title: 'Zoom in', extra: ['Zoom in alias'] })
    expect(tab.row(items[0]!)).toEqual({ icon: 'general/command', keys: ['⌘', '='] })
  })

  it('runs a command as its menu item, closes the panel and lists it first among the recent ones', () => {
    const { tab, run, storage } = tabWith()
    expect(tab.recent(scope).map(item => item.id)).toEqual(['canvas.zoomIn', 'canvas.openSwitcher', 'session.rename'])
    const rename = tab.candidates(scope).getSnapshot()[2]!
    expect(tab.open(rename, { into: 'newCard' })).toBeUndefined()
    expect(run).toHaveBeenCalledWith('session.rename', { region: 'page', modal: null, target: null })
    expect(tab.recent(scope).map(item => item.id)).toEqual(['session.rename'])
    expect(JSON.parse(storage.values.get('openatelier.search.recent.commands') ?? '')).toEqual(['session.rename'])
  })

  it.each([
    [{ status: 'blocked', reason: 'No session' } as const, 'No session'],
    [{ status: 'pass' } as const, 'command.refused'],
  ])('keeps the panel open and says why when the command answers %o', (result, text) => {
    const { tab, show, storage } = tabWith(result)
    expect(tab.open(tab.candidates(scope).getSnapshot()[0]!, { into: 'newCard' })).toBe('stay')
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ kind: 'hint', text }))
    expect(storage.values.size).toBe(0)
  })

  it('asks a command\'s registered step in the panel instead of running it, its name the crumb, and remembers it', () => {
    const { tab, run } = tabWith()
    const step = tab.open(tab.candidates(scope).getSnapshot()[1]!, { into: 'newCard' })
    if (step === undefined || step === 'stay') throw new Error('no step')
    expect(run).not.toHaveBeenCalled()
    expect(step.title).toBe('Switch canvas')
    expect(tab.recent(scope).map(item => item.id)).toEqual(['canvas.openSwitcher'])
  })

  it('draws each command\'s own icon, the warning for one this table lacks, and the command icon for one without (S12 图 06)', () => {
    const { tab } = tabWith(undefined, [
      { ...entry('canvas.createDefault', 'New canvas'), icon: 'general/add' },
      { ...entry('plugin.odd', 'Odd'), icon: 'nowhere/missing' },
    ])
    const rowOf = (id: string) => {
      const item = tab.candidates(scope).getSnapshot().find(each => each.id === id)
      if (item === undefined) throw new Error('no command')
      return { icon: tab.row(item).icon, hint: tab.describeOpen(item, []).icon }
    }
    expect(rowOf('canvas.createDefault')).toEqual({ icon: 'general/add', hint: 'general/add' })
    expect(rowOf('plugin.odd')).toEqual({ icon: 'status/warning', hint: 'status/warning' })
    expect(rowOf('session.rename')).toEqual({ icon: 'general/command', hint: 'general/command' })
  })

  it('leaves the 「…」 that says a command asks more off its crumb, since the step is that asking (S12 图 07)', () => {
    const { tab } = tabWith(undefined, [entry('canvas.chooseMode', 'Change canvas mode…')])
    const chooseMode = tab.candidates(scope).getSnapshot().find(item => item.id === 'canvas.chooseMode')
    if (chooseMode === undefined) throw new Error('no command')
    const step = tab.open(chooseMode, { into: 'newCard' })
    if (step === undefined || step === 'stay') throw new Error('no step')
    expect(step.title).toBe('Change canvas mode')
  })

  it('falls back to every command when the recent list is unreadable', () => {
    const { tab, storage } = tabWith()
    storage.values.set('openatelier.search.recent.commands', '{broken')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(tab.recent(scope)).toHaveLength(3)
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
})
