import type { PNG } from 'pngjs'

/** Count exact RGB matches in a physical-pixel rectangle. */
export function count(image: PNG, color: string, x: number, y: number, width: number, height: number) {
  const rgb = Number.parseInt(color, 16)
  let total = 0
  for (let row = y; row < y + height; row++) {
    for (let col = x; col < x + width; col++) {
      if (image.data.readUIntBE((row * image.width + col) * 4, 3) === rgb) total++
    }
  }
  return total
}
