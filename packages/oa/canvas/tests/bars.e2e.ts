/**
 * Moving the bar buttons in the whole window (开发员乙, E1 第二合): dragging a button to another bar, the right-click
 * menus on a button and on a bar, the 「栏里放什么…」 dialog, the layout kept on the device across a restart, and
 * going back to the default.
 */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { openCanvas } from './support/composition-window.ts'

/** The registration ids of each drawn bar's buttons, by end. */
function barsOf(page: Page) {
  return page.evaluate(() => {
    const bars: Record<string, (string | null)[][]> = {}
    for (const bar of document.querySelectorAll<HTMLElement>('[data-oa-bar]')) {
      bars[bar.dataset.oaBar ?? ''] = ['start', 'end'].map(segment => [
        ...bar.querySelectorAll(`[data-segment="${segment}"] > [data-oa-bar-unit]`),
      ].map(unit => unit.getAttribute('data-oa-bar-unit')))
    }
    return bars
  })
}

/** Press a button, move past the drag threshold in steps, and stop over `to` without letting go. */
async function lift(page: Page, button: Locator, to: { readonly x: number; readonly y: number }) {
  const box = await button.boundingBox()
  if (box === null) throw new Error('The button is not drawn')
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 10, from.y + 10, { steps: 3 })
  await page.mouse.move(to.x, to.y, { steps: 8 })
}

/** Each open menu's own items, the first menu first; a submenu's items are its own. */
function openMenus(page: Page) {
  return page.getByRole('menu').evaluateAll(list => list.map(menu => [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .filter(item => item.closest('[role="menu"]') === menu)
    .map(item => item.innerText.trim())))
}

const DEFAULT_BARS = {
  top: [['sessions', 'new-session', 'search'], ['settings']],
}

it('drags a button to an empty edge, shows where it can go, keeps it there after a restart, and its tip faces the canvas (S11 1.4 第 1、6 条)', async () => {
  const { page, restart } = await openCanvas()
  const top = page.locator('[data-oa-bar="top"]')
  const search = top.getByRole('button', { name: /^Search/u })
  await search.waitFor()
  expect(await barsOf(page)).toEqual(DEFAULT_BARS)
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  await lift(page, search, { x: 22, y: viewport.height / 2 })
  // The empty edges show their frames, the one under the pointer lit; a faint copy stays in the top row.
  const frames = page.locator('[data-oa-drop-frame]')
  expect(await frames.evaluateAll(list => list.map(frame => [frame.getAttribute('data-oa-drop-frame'), frame.hasAttribute('data-on')])))
    .toEqual([['left', true], ['right', false], ['bottom', false]])
  expect(await page.locator('[data-oa-lifted] button').evaluate(element => getComputedStyle(element).opacity)).toBe('0.25')
  await page.mouse.up()
  expect(await barsOf(page)).toEqual({ top: [['sessions', 'new-session'], ['settings']], left: [['search'], []] })
  expect(await page.locator('[data-oa-drop-frame]').count()).toBe(0)
  // Letting go was not a click: the search panel stays shut.
  expect(await page.getByRole('dialog').count()).toBe(0)

  const left = page.locator('[data-oa-bar="left"]')
  const moved = left.getByRole('button', { name: /^Search/u })
  const barBox = await left.boundingBox()
  expect(barBox && { x: barBox.x, y: barBox.y, width: barBox.width }).toEqual({ x: 0, y: 40, width: 44 })
  await moved.hover()
  const tip = page.getByRole('tooltip')
  await expect.poll(() => tip.count(), { timeout: 1500 }).toBe(1)
  const [anchor, bubble] = [await moved.boundingBox(), await tip.boundingBox()]
  expect(await tip.getAttribute('data-side')).toBe('right')
  expect(anchor === null || bubble === null ? undefined : Math.round(bubble.x - anchor.x - anchor.width)).toBe(6)

  await restart()
  await page.locator('[data-oa-bar="left"]').getByRole('button', { name: /^Search/u }).waitFor()
  expect(await barsOf(page)).toEqual({ top: [['sessions', 'new-session'], ['settings']], left: [['search'], []] })
})

it('reorders within a bar, puts a button back on Esc, and still opens it on a plain click (S11 1.4 第 1 条)', async () => {
  const { page } = await openCanvas()
  const top = page.locator('[data-oa-bar="top"]')
  const sessions = top.getByRole('button', { name: 'Sessions', exact: true })
  const newSession = top.getByRole('button', { name: 'New session', exact: true })
  const search = top.getByRole('button', { name: /^Search/u })
  await search.waitFor()
  const [newSessionBox, searchBox] = [await newSession.boundingBox(), await search.boundingBox()]
  if (newSessionBox === null || searchBox === null) throw new Error('The buttons are not drawn')
  // Past New session's middle, short of Search's: in between, with the line in the gap before Search.
  await lift(page, sessions, { x: newSessionBox.x + newSessionBox.width - 2, y: 20 })
  const line = await page.locator('[data-oa-insertion]').boundingBox()
  expect(line && Math.abs(line.x + line.width / 2 - searchBox.x)).toBeLessThanOrEqual(3)
  await page.mouse.up()
  expect((await barsOf(page)).top).toEqual([['new-session', 'sessions', 'search'], ['settings']])

  await lift(page, sessions, { x: 22, y: 400 })
  await page.keyboard.press('Escape')
  expect(await page.locator('[data-oa-drop-frame]').count()).toBe(0)
  await page.mouse.up()
  expect((await barsOf(page)).top).toEqual([['new-session', 'sessions', 'search'], ['settings']])

  await search.click()
  await page.getByRole('dialog').waitFor()
})

it('moves, takes off and brings back buttons from the right-click menus, and restores the default (S11 1.4 第 2、3 条)', async () => {
  const { page } = await openCanvas()
  const top = page.locator('[data-oa-bar="top"]')
  const gear = top.getByRole('button', { name: 'Settings', exact: true })
  await gear.waitFor()
  await gear.click({ button: 'right' })
  const items = page.getByRole('menuitem')
  await items.first().waitFor()
  expect((await openMenus(page))[0]).toEqual(['Move to', 'Remove from the bar', 'What goes on the bars…', 'Restore the default layout'])
  await items.filter({ hasText: 'Move to' }).hover()
  await expect.poll(async () => (await openMenus(page))[1]).toEqual(['Top bar', 'Left bar', 'Right bar', 'Bottom bar'])
  await page.getByRole('menuitem', { name: 'Bottom bar' }).click()
  expect(await barsOf(page)).toEqual({ top: [['sessions', 'new-session', 'search'], []], bottom: [[], ['settings']] })
  const bottom = await page.locator('[data-oa-bar="bottom"]').boundingBox()
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  expect(bottom && { y: bottom.y + bottom.height, height: bottom.height }).toEqual({ y: viewport.height, height: 36 })
  // The canvas's zoom chip keeps 12 from the corner inside the bottom bar instead of sitting under its buttons.
  const zoomChip = await page.locator('[data-oa-canvas-control]').filter({ has: page.locator('button[aria-haspopup="menu"]') }).first().boundingBox()
  expect(zoomChip && viewport.height - (zoomChip.y + zoomChip.height)).toBe(36 + 12)

  await top.getByRole('button', { name: 'Sessions', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from the bar' }).click()
  expect((await barsOf(page)).top).toEqual([['new-session', 'search'], []])

  // A bar's empty space has only the last two.
  const topBox = await top.boundingBox()
  if (topBox === null) throw new Error('The top row is not drawn')
  await page.mouse.click(topBox.x + topBox.width / 2, 20, { button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  expect(await openMenus(page)).toEqual([['What goes on the bars…', 'Restore the default layout']])
  await page.getByRole('menuitem', { name: 'Restore the default layout' }).click()
  expect(await barsOf(page)).toEqual(DEFAULT_BARS)
})

it('chooses where each button goes in 「栏里放什么…」, with the canvas fixed and a preview (S11 1.4 第 4 条)', async () => {
  const { page } = await openCanvas()
  const top = page.locator('[data-oa-bar="top"]')
  await top.getByRole('button', { name: 'Settings', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'What goes on the bars…' }).click()
  const dialog = page.getByRole('dialog', { name: 'What goes on the bars' })
  await dialog.waitFor()
  const rows = await dialog.locator('[data-oa-chooser-row]').evaluateAll(list => list.map(row => row.getAttribute('data-oa-chooser-row')))
  expect(rows).toEqual(['canvas', 'sessions', 'new-session', 'search', 'settings'])
  expect(await dialog.locator('[data-oa-chooser-row="canvas"] [role="radio"]').count()).toBe(0)
  const checked = (id: string) => dialog.locator(`[data-oa-chooser-row="${id}"] [aria-checked="true"]`).innerText()
  expect(await checked('settings')).toBe('Top')
  await dialog.getByRole('radiogroup', { name: 'New session' }).getByRole('radio', { name: 'Right' }).click()
  await dialog.getByRole('radiogroup', { name: 'Search' }).getByRole('radio', { name: 'Off' }).click()
  expect(await checked('new-session')).toBe('Right')
  expect(await barsOf(page)).toEqual({ top: [['sessions'], ['settings']], right: [['new-session'], []] })
  expect(await dialog.locator('[data-edge="right"] i').count()).toBe(1)
  await page.keyboard.press('Escape')
  await expect.poll(() => dialog.count()).toBe(0)
  // ⇧⌘F still reaches what is off the bars.
  await page.keyboard.press('Shift+Meta+KeyF')
  await page.getByRole('dialog').waitFor()
})
