/**
 * The second steps of the canvas's commands in the search panel (S12 三, 图 07): 「切换画布」 asks which canvas,
 * 「换画布模式…」 which mode. The canvas words its canvases and its modes; the panel only lists them and sends the
 * choice back.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CanvasModeChoice } from '@openatelier/canvas/client/canvases-contract'
import type { CanvasId } from '@openatelier/canvas/types'
import { derived } from '@openatelier/canvas/client/observable'
import type { ConfirmAnchor } from '@openatelier/shell/client/contract'
import { projectColorVar, type ProjectColorName } from '@openatelier/ui-brand/client/palette'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import { searchStep, type RowBadge, type SearchItem, type SearchProvider, type SearchStep } from '../contract.ts'

/** A canvas of the 「切换画布」 step. */
interface CanvasItem extends SearchItem {
  readonly id: CanvasId
  readonly color: ProjectColorName
}

/** A mode of the 「换画布模式…」 step; what it does is its subtitle, after its name (S12 图 07). */
interface ModeItem extends SearchItem {
  readonly id: CanvasModeChoice['mode']
  readonly icon: IconName
  readonly isCurrent: boolean
}

/** The panel's mark (SearchPanel.tsx). */
const PANEL_SELECTOR = '[data-oa-search]'

/** Where the panel was is where the mode question opens (S14 三: 从 ⇧⌘F 换，开在搜索面板的位置). */
function panelAnchor(): ConfirmAnchor | undefined {
  const panel = document.querySelector(PANEL_SELECTOR)?.getBoundingClientRect()
  if (panel === undefined) return undefined
  return { x: panel.left, y: panel.top, width: panel.width, height: 0 }
}

/**
 * The 「切换画布」 step: the canvases, the one shown marked; ↩ shows the canvas chosen.
 * @param ctx - the plugin context with the canvas list.
 * @param t - the panel's copy.
 * @param title - the command's name, the step's crumb.
 * @returns the step.
 */
export function canvasSwitchStep(ctx: Context, t: TranslateNS<'oaSearch'>, title: string): SearchStep {
  const canvases = derived([ctx.canvases.list], () => ctx.canvases.list.getSnapshot()
    .map((canvas): CanvasItem => ({ id: canvas.id, color: canvas.color, keys: { title: canvas.name } })))
  const provider: SearchProvider<CanvasItem> = {
    id: 'canvases',
    tab: () => title,
    placeholder: () => t('placeholder.canvases'),
    candidates: () => canvases,
    recent: () => canvases.getSnapshot(),
    row: item => ({
      icon: 'canvas-default',
      stripe: projectColorVar(item.color),
      ...item.id === ctx.canvases.current.getSnapshot() ? { right: [{ label: t('badge.current'), tone: 'muted', look: 'tag' }] } : {},
    }),
    openTargets: () => [],
    open: (item) => {
      ctx.canvases.switchTo(item.id)
      return undefined
    },
    describeOpen: item => ({ icon: 'canvas-default', text: t('describe.switchTo', { name: item.keys.title }) }),
    emptyHint: () => undefined,
  }
  return searchStep(title, provider)
}

/**
 * The 「换画布模式…」 step (S12 图 07): over the rows a line saying what the canvas is now and that only how far it
 * grows changes; the four modes as the canvas words them, each with what it does, the canvas shown's marked 「✓ 现在」;
 * ↩ switches, asking first where the panel was when cards would move.
 * @param ctx - the plugin context with the canvas list.
 * @param t - the panel's copy.
 * @param title - the command's name, the step's crumb.
 * @returns the step.
 */
export function canvasModeStep(ctx: Context, t: TranslateNS<'oaSearch'>, title: string): SearchStep {
  const modes = derived([ctx.canvases.modeChoices], () => ctx.canvases.modeChoices.getSnapshot().map((choice): ModeItem => ({
    id: choice.mode,
    icon: choice.icon,
    isCurrent: choice.isCurrent,
    keys: { title: choice.name, subtitle: choice.description },
  })))
  const now: RowBadge = { label: t('badge.now'), tone: 'muted', icon: 'actions/checked' }
  const choices = ctx.canvases.modeChoices.getSnapshot()
  const currentIndex = choices.findIndex(choice => choice.isCurrent)
  const currentName = choices[currentIndex]?.name ?? ''
  // S12 图 07 opens on the mode after the current one, the current being where the user already is.
  const next = choices[(currentIndex + 1) % choices.length]
  const provider: SearchProvider<ModeItem> = {
    id: 'canvas-modes',
    tab: () => title,
    placeholder: () => t('placeholder.modes'),
    candidates: () => modes,
    recent: () => modes.getSnapshot(),
    row: item => ({ icon: item.icon, right: item.isCurrent ? [now] : [] }),
    openTargets: () => [],
    open: (item) => {
      const anchor = panelAnchor()
      const from = anchor === undefined ? undefined : { anchor, align: 'start' as const }
      ctx.canvases.setMode(ctx.canvases.current.getSnapshot(), item.id, from).catch((error: unknown) => {
        console.error('search: switching the canvas mode failed', error)
      })
      return undefined
    },
    describeOpen: item => ({ icon: item.icon, text: t('describe.setMode', { name: item.keys.title }) }),
    emptyHint: () => undefined,
  }
  const heading = t('step.modesHeading', { mode: currentName })
  return searchStep(title, provider, next === undefined ? { heading } : { heading, startsAt: next.mode })
}
