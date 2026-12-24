/**
 * The grid tab (卡片实现规格 3.1, 10.2): a tab offering the kinds a grid lists; picking one turns the tab into that
 * component where it is. It is stored as an ordinary component of the canvas's own kind, so it survives a restart,
 * shows in every window and moves with its card like any other tab.
 * @module
 */
import { z } from 'zod'
import { CANVAS_PLUGIN, type CanvasComponentType } from '../contract.ts'
import { DEFAULT_MIN_SIZE } from './canvas-model.ts'

/** The kind of a grid tab. */
export const GRID_KIND = 'openatelier.canvas/grid'
/** The grid tab's implementation. */
export const GRID_IMPLEMENTATION = '@openatelier/canvas#grid'
/** A new card opens with one grid tab at this size (需求清单 一.2: 宫格卡 480 × 360). */
export const GRID_CARD_SIZE = { w: 480, h: 360 }

declare module '../contract.ts' {
  interface CanvasComponentStateMap {
    'openatelier.canvas/grid': null
  }
}

// In this package's own program the grid is the only kind, so the lint takes the argument for the default; with
// merged kinds the default is wider.
// oxlint-disable-next-line typescript/no-unnecessary-type-arguments
type GridComponentType = CanvasComponentType<typeof GRID_KIND>

/**
 * The grid tab's kind, registered by the canvas itself, named 「新页签」 with the layout icon. A grid never offers it.
 * @param label - the tab's name.
 * @returns the type to register.
 */
export function gridType(label: () => string): GridComponentType {
  return {
    implementation: GRID_IMPLEMENTATION,
    kind: GRID_KIND,
    label,
    plugin: CANVAS_PLUGIN,
    glyph: 'general/layout',
    inGrid: false,
    defaultSize: GRID_CARD_SIZE,
    // A grid fits the least card (卡片实现规格 10.2: 卡最小 260 × 180).
    minSize: DEFAULT_MIN_SIZE,
    host: 'client',
    multiple: true,
    state: z.null(),
  }
}
