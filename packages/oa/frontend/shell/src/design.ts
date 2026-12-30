import { toast } from '@openatelier/frontend-ui-base'
import { inMode, modeChange, type AreaSize, type CanvasMode, type ModeChange } from '@openatelier/frontend-canvas'
import { defaultsOf, updateBoard, type Layout, type Board } from './layout.ts'
import { CROSS_CUT_PX, SIDE_CUT_PX } from './bar-grid.ts'
import { idsOn, type BarLayout } from './bar-layout.ts'

export function appearance(board: Board, doc: Layout) {
  return board.bars ?? defaultsOf(doc).bars
}

/** Editing a follower back to the default makes it a follower again. */
export function arrange(doc: Layout, id: string | undefined, bars: BarLayout) {
  if (!id) return { ...doc, defaultBars: bars }
  const follows = JSON.stringify(defaultsOf(doc).bars) === JSON.stringify(bars)
  return updateBoard(doc, id, board => ({ ...board, bars: follows ? undefined : bars }))
}

/** No canvas stands for the default of new ones. */
export interface DesignChoice { canvas: string | undefined }

export type DesignHost = {
  area(): AreaSize
  get(): Layout
  set(doc: Layout): void
}

/** The room for cards on a canvas in this window, inside its own bars. */
function cardArea(item: Board, doc: Layout) {
  const bars = appearance(item, doc)
  const shown = (edge: 'left' | 'right' | 'bottom') => !item.hidden && !!idsOn(bars[edge]).length
  return {
    width: Math.max(1, innerWidth - (shown('left') ? SIDE_CUT_PX : 0) - (shown('right') ? SIDE_CUT_PX : 0)),
    height: Math.max(1, innerHeight - CROSS_CUT_PX - (shown('bottom') ? CROSS_CUT_PX : 0)),
  }
}

/** The window that chooses a mode writes its range too. Every other window draws that range and never works it out again. */
export function withMode(item: Board, doc: Layout, mode: CanvasMode, area = cardArea(item, doc)): Board {
  return { ...item, canvas: inMode(item.canvas, mode, area) }
}

/**
 * Change the mode of a canvas, or of the canvases made from now on.
 * @param ask - Agrees to the cards that would move. Asked only when there are any.
 * @returns Whether the canvas has the mode now. Not when the user declined, or when it changed under the question.
 */
export async function changeMode(host: DesignHost, id: string | undefined, mode: CanvasMode,
  ask: (change: ModeChange, item: Board) => Promise<boolean>) {
  const doc = host.get()
  if (!id) {
    host.set({ ...doc, defaultMode: mode })
    return true
  }
  const item = doc.boards.find(board => board.canvas.id === id)
  if (!item) return false
  if (item.canvas.mode === mode) return true
  const change = modeChange(item.canvas, mode, id === doc.selected ? host.area() : cardArea(item, doc))
  if (change.moves.length) {
    const isAgreed = await ask(change, item)
    const isSame = host.get().boards.find(board => board.canvas.id === id)?.canvas === item.canvas
    if (!isAgreed) return false
    if (!isSame) {
      toast('画布已经改动，请重新选择模式')
      return false
    }
  }
  host.set(updateBoard(host.get(), id, board => ({ ...board, canvas: change.canvas })))
  return true
}
