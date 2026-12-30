import type { Terminal } from '@xterm/xterm'

/** @param family - Primary monospace family. @param size - Size in CSS pixels. @returns Grid with the font's leading included. */
export function measure(family: string, size: number) {
  const fontFamily = `"${family}", "Symbols Nerd Font Mono", "Symbols Nerd Font", "PingFang SC", monospace`
  const glyph = fontMetrics(fontFamily, size)
  // Measure normal line boxes at high resolution before rounding. At display size the fractional leading is lost.
  const em = 2048
  const probe = document.createElement('span')
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;line-height:normal'
  probe.style.font = `${em}px ${fontFamily}`
  probe.textContent = 'W'
  document.body.append(probe)
  const height = Math.ceil(probe.offsetHeight * size / em)
  probe.remove()
  return { fontFamily, fontSize: size, lineHeight: leading(glyph, height), height, width: Math.round(glyph.width) }
}

function fontMetrics(family: string, size: number) {
  const context = new OffscreenCanvas(1, 1).getContext('2d')!
  context.font = `${size}px ${family}`
  return context.measureText('W')
}

function leading(glyph: TextMetrics, height: number) {
  // xterm floors the product in device pixels. Round the ratio upward so an integer height never loses a pixel.
  return height / (glyph.fontBoundingBoxAscent + glyph.fontBoundingBoxDescent) * (1 + Number.EPSILON)
}

/** @returns A fresh raster size without changing the logical grid or its reported dimensions. */
export function rasterFont(cell: ReturnType<typeof measure>, scale: number) {
  const { fontFamily } = cell
  const fontSize = cell.fontSize * scale
  const height = Math.round(cell.height * scale * devicePixelRatio) / devicePixelRatio
  const glyph = fontMetrics(fontFamily, fontSize)
  // At small scales a rasterized glyph can occupy more than the scaled line. xterm cannot use negative leading.
  const lineHeight = leading(glyph, Math.max(height, glyph.fontBoundingBoxAscent + glyph.fontBoundingBoxDescent))
  return { fontFamily, fontSize, lineHeight }
}

function rendering(terminal: Terminal) {
  return (terminal as Terminal & {
    _core: {
      _charSizeService: { width: number; onCharSizeChange(listener: () => void): { dispose(): void } }
      _renderService: {
        handleCharSizeChanged(): void
        dimensions: { css: { cell: { width: number; height: number } } }
      }
    }
  })._core
}

/** @param terminal - Both renderers and xterm mouse reporting must use the same integral advance. */
export function alignColumns(terminal: Terminal, advance: () => number) {
  // xterm 6.0 rounds WebGL down to a device pixel but leaves DOM advances fractional.
  const { _charSizeService: glyph, _renderService: renderer } = rendering(terminal)
  function align() {
    glyph.width = Math.max(1, Math.round(advance() * devicePixelRatio)) / devicePixelRatio
    renderer.handleCharSizeChanged()
  }
  align()
  return glyph.onCharSizeChange(align)
}

/** @param terminal - Open terminal. @param cell - Unscaled logical cell to retain after device-pixel rounding. */
export function fitRaster(terminal: Terminal, cell: ReturnType<typeof measure>) {
  const root = terminal.element!
  // When clipped out of view, xterm can accept new rows and columns before its renderer resizes.
  // Only a cell of the current renderer describes the pixels we are scaling.
  const { width, height } = rendering(terminal)._renderService.dimensions.css.cell
  if (!width || !height) return
  const x = cell.width / width
  const y = cell.height / height
  root.style.transformOrigin = 'top left'
  root.style.width = `${100 / x}%`
  root.style.transform = `scale(${x}, ${y})`
}
