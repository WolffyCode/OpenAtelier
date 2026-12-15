/**
 * Canvas record ids shared by the Host (storage) and browser programs; types only.
 * @module @openatelier/canvas/types
 */
import type { Branded } from '@deepseek-ai/dsh-brand'

/** The id of one canvas. */
export type CanvasId = Branded<'openatelier.canvasId'>
/** The id of one card on a canvas. */
export type CardId = Branded<'openatelier.cardId'>
/** The id of one component (tab) in a card. */
export type ComponentId = Branded<'openatelier.componentId'>
