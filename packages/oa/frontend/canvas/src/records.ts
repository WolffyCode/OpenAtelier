import type { CanvasRecord } from './types.ts'

/** A fresh canvas has no placeholder card. */
export function createCanvas(name: string, color = 'blue', id: string = crypto.randomUUID()): CanvasRecord {
  return { id, name, color, mode: 'free', camera: { x: 0, y: 0, zoom: 1 }, cards: [], closed: [] }
}
