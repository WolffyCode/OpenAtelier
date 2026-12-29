import type { Terminal } from '@xterm/xterm'

type Point = Pick<MouseEvent, 'clientX' | 'clientY'>
interface MouseService {
  getCoords(event: Point, element: HTMLElement, cols: number, rows: number, selection?: boolean): [number, number] | undefined
  getMouseReportCoords(event: Point, element: HTMLElement): { col: number; row: number; x: number; y: number } | undefined
}

function localPoint(event: Point, grid: HTMLElement) {
  // A pointer can cross a redraw. Map each event using the grid actually on screen, not the requested zoom.
  const rect = grid.getBoundingClientRect()
  return {
    clientX: rect.left + (event.clientX - rect.left) * grid.offsetWidth / rect.width,
    clientY: rect.top + (event.clientY - rect.top) * grid.offsetHeight / rect.height,
  }
}

let installed = false

/**
 * xterm 6.0.0 browser/services/MouseService.ts subtracts the screen origin but assumes an unscaled element.
 * @param terminal - First opened terminal in the window. The class is shared by both renderers.
 */
export function useGridCoordinates(terminal: Terminal) {
  if (installed) return
  const service = (terminal as Terminal & { _core: { _mouseService: MouseService } })._core._mouseService
  const prototype: MouseService = Object.getPrototypeOf(service)
  const { getCoords, getMouseReportCoords } = prototype
  prototype.getCoords = function(event, grid, cols, rows, selection) {
    return getCoords.call(this, localPoint(event, grid), grid, cols, rows, selection)
  }
  prototype.getMouseReportCoords = function(event, grid) {
    return getMouseReportCoords.call(this, localPoint(event, grid), grid)
  }
  installed = true
}
