// @vitest-environment jsdom
/** The canvas's commands that ask in the search panel (S12 三, 图 07): which canvas, and which mode (S14 三). */
import { describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { CanvasModeChoice } from '@openatelier/canvas/client/canvases-contract'
import type { CanvasId } from '@openatelier/canvas/types'
import { canvasModeStep, canvasSwitchStep } from '../src/client/canvas-steps.ts'

const t = ((key: string, values?: Record<string, unknown>) => values === undefined ? key : `${key} ${JSON.stringify(values)}`) as never

const MODES: readonly CanvasModeChoice[] = [
  { mode: 'free', name: 'Infinite canvas', icon: 'canvas-infinite', description: 'Grows any way and zooms', isCurrent: false },
  { mode: 'right', name: 'Grow right', icon: 'canvas-grow-right', description: 'Grows right only', isCurrent: true },
  { mode: 'fixed', name: 'One screen', icon: 'canvas-fixed', description: 'This one screen', isCurrent: false },
]

function canvasesWith() {
  const switchTo = vi.fn()
  const setMode = vi.fn(() => Promise.resolve())
  const canvases = {
    list: createSnapshotStore([{ id: 'c1' as CanvasId, name: 'Canvas 1', color: 'purple' }, { id: 'c2' as CanvasId, name: '周报', color: 'teal' }]),
    current: createSnapshotStore('c1' as CanvasId),
    modeChoices: createSnapshotStore(MODES),
    switchTo,
    setMode,
  }
  return { ctx: { canvases } as never, switchTo, setMode }
}

const scope = { canvasId: 'c1' as CanvasId }

describe('the canvas steps', () => {
  it('asks which canvas for 「切换画布」, the one shown marked, and shows the one chosen', () => {
    const { ctx, switchTo } = canvasesWith()
    const step = canvasSwitchStep(ctx, t, 'Switch canvas')
    expect(step.title).toBe('Switch canvas')
    const canvases = step.provider.candidates(scope).getSnapshot()
    expect(canvases.map(item => item.keys.title)).toEqual(['Canvas 1', '周报'])
    expect(step.provider.row(canvases[0]!)).toEqual({
      icon: 'canvas-default', stripe: 'var(--oa-project-color-7)', right: [{ label: 'badge.current', tone: 'muted', look: 'tag' }],
    })
    expect(step.provider.row(canvases[1]!).right).toBeUndefined()
    expect(step.provider.open(canvases[1]!, { into: 'newCard' })).toBeUndefined()
    expect(switchTo).toHaveBeenCalledWith('c2')
  })

  it('asks which mode for 「换画布模式…」 as the canvas words them with what each does, under what the canvas is now, the current one marked 「✓ 现在」, and asks where the panel was (S12 图 07)', () => {
    const { ctx, setMode } = canvasesWith()
    const panel = document.createElement('div')
    panel.setAttribute('data-oa-search', '')
    panel.getBoundingClientRect = () => ({ left: 400, top: 80, width: 640, height: 420 }) as DOMRect
    document.body.append(panel)
    const step = canvasModeStep(ctx, t, 'Change canvas mode')
    expect(step.heading).toBe('step.modesHeading {"mode":"Grow right"}')
    // It opens on the mode after the current one (S12 图 07).
    expect(step.startsAt).toBe('fixed')
    const modes = step.provider.candidates(scope).getSnapshot()
    expect(modes.map(item => [item.id, item.keys.title, item.keys.subtitle])).toEqual([
      ['free', 'Infinite canvas', 'Grows any way and zooms'], ['right', 'Grow right', 'Grows right only'], ['fixed', 'One screen', 'This one screen'],
    ])
    expect(modes.map(item => step.provider.row(item))).toEqual([
      { icon: 'canvas-infinite', right: [] },
      { icon: 'canvas-grow-right', right: [{ label: 'badge.now', tone: 'muted', icon: 'actions/checked' }] },
      { icon: 'canvas-fixed', right: [] },
    ])
    expect(step.provider.describeOpen(modes[2]!, [])).toEqual({ icon: 'canvas-fixed', text: 'describe.setMode {"name":"One screen"}' })
    expect(step.provider.open(modes[2]!, { into: 'newCard' })).toBeUndefined()
    expect(setMode).toHaveBeenCalledWith('c1', 'fixed', { anchor: { x: 400, y: 80, width: 640, height: 0 }, align: 'start' })
    panel.remove()
  })
})
