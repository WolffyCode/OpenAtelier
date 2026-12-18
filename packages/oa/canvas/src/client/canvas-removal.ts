/**
 * Asking before a canvas is deleted (S13 六、八): the canvas list's model says a delete is waiting; this shows the
 * question through the shell's confirmation, growing from the canvas button, with what is still unfinished on the
 * canvas, and sends the answer back. For the default canvas nothing is asked: a hint says it cannot be deleted.
 * @module
 */
import { createElement, type ReactNode } from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConfirmAnchor, ConfirmItem, ConfirmService, ToastService } from '@openatelier/shell/client/contract'
import type { CanvasRemoval } from '../canvases-contract.ts'
import type { CardId, ComponentId, UnfinishedTab } from '../contract.ts'
import type { CanvasId } from '../types.ts'
import type { CanvasesModel } from './canvases-model.ts'
import type { CanvasLocaleKey } from './locales.ts'
import { KindGlyph } from './ui/KindGlyph.tsx'
import type { ErasedComponentType } from './registry.ts'

/** How long the hint that the default canvas stays (S13 八). */
const DEFAULT_CANVAS_HINT_MS = 2200
/** The confirmation is a little wider than the shell's default (S13 六.2). */
const CONFIRM_WIDTH_PX = 420
/** Attribute on the canvas button, which the confirmation grows from. */
export const CANVAS_BUTTON_ATTRIBUTE = 'data-oa-canvas-button'

/** What the question reads about the canvas and its tabs. */
export interface CanvasRemovalSource {
  readonly canvases: Pick<CanvasesModel, 'list' | 'removal' | 'confirmRemoval' | 'dismissRemoval'>
  /** The canvas's tabs that have not finished something. */
  readonly unfinishedOn: (canvasId: CanvasId) => readonly UnfinishedTab[]
  readonly tabNameOf: (tabId: ComponentId) => string
  readonly cardNameOf: (cardId: CardId) => string | undefined
  readonly typeOf: (tabId: ComponentId) => ErasedComponentType | undefined
  /** Fly to a tab: shows its canvas and brings it into view (镜头过渡). */
  readonly goTo: (canvasId: CanvasId, tabId: ComponentId) => void
}

/** What shows the question and the hint. */
export interface CanvasRemovalOverlays {
  readonly confirm: ConfirmService
  readonly toasts: ToastService
  readonly t: Translate<CanvasLocaleKey>
}

/**
 * Show each delete the model waits on, and answer it.
 * @param source - the canvas list and what the question reads about the canvas.
 * @param overlays - the confirmation, the hint and the copy.
 * @returns the disposer.
 */
export function presentCanvasRemoval(source: CanvasRemovalSource, overlays: CanvasRemovalOverlays): () => void {
  let shown: CanvasRemoval | undefined
  const follow = () => {
    const removal = source.canvases.removal.getSnapshot()
    if (removal === shown) return
    shown = removal
    if (removal === undefined) return
    if (removal.refused === 'default') {
      showDefaultHint(source, overlays, removal.canvasId)
      return
    }
    void ask(source, overlays, removal.canvasId)
  }
  follow()
  return source.canvases.removal.subscribe(follow)
}

function showDefaultHint(source: CanvasRemovalSource, overlays: CanvasRemovalOverlays, canvasId: CanvasId): void {
  const name = source.canvases.list.getSnapshot().find(canvas => canvas.id === canvasId)?.name ?? ''
  overlays.toasts.show({
    kind: 'hint',
    icon: 'lock',
    text: overlays.t('canvasRemove.defaultText', { name }),
    detail: overlays.t('canvasRemove.defaultDetail'),
    ms: DEFAULT_CANVAS_HINT_MS,
  })
  source.canvases.dismissRemoval()
}

async function ask(source: CanvasRemovalSource, overlays: CanvasRemovalOverlays, canvasId: CanvasId): Promise<void> {
  const { t } = overlays
  const canvas = source.canvases.list.getSnapshot().find(summary => summary.id === canvasId)
  if (canvas === undefined) return
  const items = source.unfinishedOn(canvasId).map(tab => unfinishedItem(source, t, canvasId, tab))
  const isYes = await overlays.confirm.ask({
    title: t('canvasRemove.title', { name: canvas.name }),
    warning: items.length > 0,
    body: t('canvasRemove.body'),
    note: t('canvasRemove.note', { count: String(canvas.cardCount) }),
    ...items.length > 0 ? { items, itemsTitle: t('canvasRemove.itemsTitle') } : {},
    confirmLabel: t('canvasRemove.confirm'),
    danger: true,
    anchor: canvasButtonBox(),
    align: 'start',
    width: CONFIRM_WIDTH_PX,
  })
  // Another answer may have come meanwhile, from another key or window.
  if (source.canvases.removal.getSnapshot()?.canvasId !== canvasId) return
  if (isYes) await source.canvases.confirmRemoval()
  else source.canvases.dismissRemoval()
}

/** One row of 「还有没收尾的」: the tab, its card, what it has not finished, what deleting does to it, and a way to it. */
function unfinishedItem(
  source: CanvasRemovalSource, t: Translate<CanvasLocaleKey>, canvasId: CanvasId, tab: UnfinishedTab,
): ConfirmItem {
  const isUnsaved = tab.work.kind === 'unsaved'
  const card = source.cardNameOf(tab.cardId)
  const icon: ReactNode = createElement(KindGlyph, { type: source.typeOf(tab.componentId) })
  return {
    icon,
    label: source.tabNameOf(tab.componentId),
    ...card === undefined ? {} : { where: t('canvasRemove.inCard', { card }) },
    state: t(isUnsaved ? 'canvasRemove.unsaved' : 'canvasRemove.running', { detail: tab.work.detail }),
    tone: isUnsaved ? 'attention' : 'muted',
    after: t(isUnsaved ? 'canvasRemove.unsavedAfter' : 'canvasRemove.runningAfter'),
    go: { label: t('canvasRemove.go'), run: () => { source.goTo(canvasId, tab.componentId) } },
  }
}

/** The canvas button's box (S13 六.2: the confirmation grows from under it). */
function canvasButtonBox(): ConfirmAnchor {
  const button = document.querySelector(`[${CANVAS_BUTTON_ATTRIBUTE}]`)?.getBoundingClientRect()
  if (button === undefined) {
    throw /* plain-error: A canvas is deleted only once the list is read, and then the top row always draws the canvas button. */ new Error(
      'canvas: asked to delete a canvas before the canvas button is drawn',
    )
  }
  return { x: button.left, y: button.top, width: button.width, height: button.height }
}
