import type { Terminal } from '@xterm/xterm'

/** @param family - Primary monospace family. @param size - Size in CSS pixels. @returns Grid with the font's leading included. */
export function measure(family: string, size: number) {
  const fontFamily = `"${family}", "Symbols Nerd Font Mono", "Symbols Nerd Font", "PingFang SC", monospace`
  const context = new OffscreenCanvas(1, 1).getContext('2d')!
  context.font = `${size}px ${fontFamily}`
  const glyph = context.measureText('W')
  // Measure normal line boxes at high resolution before rounding. At display size the fractional leading is lost.
  const em = 2048
  const probe = document.createElement('span')
  probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;line-height:normal'
  probe.style.font = `${em}px ${fontFamily}`
  probe.textContent = 'W'
  document.body.append(probe)
  const height = Math.ceil(probe.offsetHeight * size / em)
  probe.remove()
  // xterm floors the product in device pixels. Round the ratio upward so an integer height never loses a pixel.
  const lineHeight = height / (glyph.fontBoundingBoxAscent + glyph.fontBoundingBoxDescent) * (1 + Number.EPSILON)
  return { fontFamily, fontSize: size, lineHeight, height, width: Math.round(glyph.width) }
}

/** @param terminal - Both renderers and xterm mouse reporting must use the same integral advance. */
export function alignColumns(terminal: Terminal) {
  // xterm 6.0 rounds WebGL down to a device pixel but leaves DOM advances fractional.
  const { _charSizeService: glyph, _renderService: renderer } = (terminal as Terminal & {
    _core: {
      _charSizeService: { width: number; onCharSizeChange(listener: () => void): { dispose(): void } }
      _renderService: { handleCharSizeChanged(): void }
    }
  })._core
  function align() {
    glyph.width = Math.round(glyph.width)
    renderer.handleCharSizeChanged()
  }
  align()
  return glyph.onCharSizeChange(align)
}
