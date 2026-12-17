/** The commands tab (E4, S12 三, 命令): every command but the panel's own, run as a menu would, 「切换画布」 as a step. */
import { describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ShortcutRunResult } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { CanvasId } from '@openatelier/canvas/types'
import { commandsTab } from '../src/client/command-tab.ts'

const t = ((key: string, values?: Record<string, unknown>) => values === undefined ? key : `${key} ${JSON.stringify(values)}`) as never

function memoryStorage() {
  const values = new Map<string, string>()
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

const entry = (id: string, label: string, keys: string[] = []) => ({ id, label, aliases: [`${label} alias`], keys })

function tabWith(result: ShortcutRunResult = { status: 'handled' }) {
  const run = vi.fn(() => result)
  const show = vi.fn()
  const switchTo = vi.fn()
  const catalog = createSnapshotStore([
    entry('search.toggle', 'Search', ['⇧', '⌘', 'F']), entry('search.findInTab', 'Find in tab'),
    entry('canvas.zoomIn', 'Zoom in', ['⌘', '=']), entry('canvas.openSwitcher', 'Switch canvas', ['⇧', '⌘', 'J']),
    entry('session.rename', 'Rename session'),
  ])
  const ctx = {
    shortcuts: { catalog, run },
    toasts: { show },
    canvases: {
      list: createSnapshotStore([{ id: 'c1' as CanvasId, name: 'Canvas 1', color: 'purple' }, { id: 'c2' as CanvasId, name: '周报', color: 'teal' }]),
      current: createSnapshotStore('c1' as CanvasId),
      switchTo,
    },
  }
  const storage = memoryStorage()
  const tab = commandsTab(ctx as never, t, storage, ['search.findInTab'])
  return { tab, run, show, switchTo, storage }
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

  it('asks which canvas for 「切换画布」 in the panel, the one shown marked, and shows the one chosen', () => {
    const { tab, run, switchTo } = tabWith()
    const step = tab.open(tab.candidates(scope).getSnapshot()[1]!, { into: 'newCard' })
    if (step === undefined || step === 'stay') throw new Error('no step')
    expect(run).not.toHaveBeenCalled()
    expect(step.title).toBe('Switch canvas')
    const canvases = step.provider.candidates(scope).getSnapshot()
    expect(canvases.map(item => item.keys.title)).toEqual(['Canvas 1', '周报'])
    expect(step.provider.row(canvases[0]!)).toEqual({
      icon: 'canvas-default', stripe: 'var(--oa-project-color-7)', right: [{ label: 'badge.current', tone: 'accent' }],
    })
    expect(step.provider.row(canvases[1]!).right).toBeUndefined()
    expect(step.provider.open(canvases[1]!, { into: 'newCard' })).toBeUndefined()
    expect(switchTo).toHaveBeenCalledWith('c2')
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
