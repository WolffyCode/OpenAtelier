/** Headless checks for interactive terminal applications. */
import assert from 'node:assert/strict'
import { focus } from './terminal-browser.mjs'

/** @param page Terminal page. @returns The visible cells, cursor and number of broken wide characters. */
export function picture(page) {
  return page.evaluate(() => {
    const p = pane(0)
    const { cols, rows } = p.terminal
    const { type, cursorX, cursorY, viewportY } = p.buffer()
    let broken = 0
    for (let i = 0; i < rows; i++) {
      const line = p.buffer().getLine(viewportY + i)
      for (let j = 0; j < cols; j++) {
        const width = line.getCell(j).getWidth()
        if (width === 2 && line.getCell(j + 1)?.getWidth() !== 0) broken++
        if (width === 0 && line.getCell(j - 1)?.getWidth() !== 2) broken++
      }
    }
    return { cols, rows, type, cursorX, cursorY, broken, lines: p.visible() }
  })
}

/** @param page Terminal page. @param text Fragment expected in the visible rows. */
export async function see(page, text) {
  await page.waitForFunction(text => pane(0)?.visible().some(line => line.includes(text)), text)
}

/** @param page Terminal page. @returns Geometry before and after a corner drag. */
export async function resize(page) {
  const before = await picture(page)
  const handle = page.locator('[data-edge="se"]').first()
  await handle.hover()
  const box = await handle.boundingBox()
  await page.mouse.down()
  await page.mouse.move(box.x - 120, box.y - 62, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction(({ cols, rows }) => pane(0).terminal.cols < cols && pane(0).terminal.rows < rows, before)
  await focus(page)
  const after = await picture(page)
  return [before.cols, before.rows, after.cols, after.rows]
}

/** @param page Terminal page. Unmount the view and return through the original tab. */
export async function revisit(page) {
  await page.keyboard.press('Alt+Shift+Meta+KeyT')
  await page.waitForFunction(() => !pane(0))
  await page.locator('[data-tab="term0"]').click()
  await page.waitForFunction(() => pane(0)?.paints && pane(0).writes && pane(0).visible().some(Boolean))
  assert.equal(await page.locator('.xterm-screen > canvas:not([class])').count(), 1)
  await focus(page)
}
