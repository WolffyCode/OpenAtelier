/**
 * Moving the bar buttons in the whole window (开发员乙, E1 第二合): dragging a button to another bar, the right-click
 * menus on a button and on a bar, the 「栏里放什么…」 dialog, the layout kept on the device across a restart, and
 * going back to the default. Hiding all the bars and peeking one out (E1 第三合).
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
  return page.getByRole('menu').evaluateAll(list => list.map(menu => [...menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')]
    .filter(item => item.closest('[role="menu"]') === menu)
    .map(item => item.innerText.trim())))
}

const DEFAULT_BARS = {
  top: [['sessions', 'new-session', 'search'], ['notifications', 'settings', 'zoom']],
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
  expect(await barsOf(page)).toEqual({ top: [['sessions', 'new-session'], ['notifications', 'settings', 'zoom']], left: [['search'], []] })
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
  expect(await barsOf(page)).toEqual({ top: [['sessions', 'new-session'], ['notifications', 'settings', 'zoom']], left: [['search'], []] })
})

/** Move a top-row button onto another bar from its right-click menu (S11 1.4 第 2 条). */
async function moveOnto(page: Page, name: string | RegExp, bar: string) {
  await page.locator('[data-oa-bar="top"]').getByRole('button', { name, exact: typeof name === 'string' }).click({ button: 'right' })
  await page.getByRole('menuitem').filter({ hasText: 'Move to' }).hover()
  await page.getByRole('menuitemradio', { name: bar }).click()
}

it('fades cards under every bar over a band of 16 past the bar, on all four edges (S11 1.3, owner 2026-12-18)', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="top"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  await moveOnto(page, 'Settings', 'Left bar')
  await moveOnto(page, /^Notifications/u, 'Right bar')
  await moveOnto(page, /^Zoom/u, 'Bottom bar')
  expect(Object.keys(await barsOf(page)).sort()).toEqual(['bottom', 'left', 'right', 'top'])
  // Each edge's gradient: opaque up to what the bar takes, gone 16 past it.
  const bands = () => page.locator('[data-oa-canvas]').evaluate((stage) => {
    const fade = [...stage.children].find(child => getComputedStyle(child).maskImage.includes('linear-gradient'))
    if (fade === undefined) throw new Error('no fade under the bars')
    const gradients = getComputedStyle(fade).maskImage.match(/linear-gradient\((?:[^()]|\([^()]*\))*\)/gu) ?? []
    return gradients.map(gradient => [...gradient.matchAll(/(-?[\d.]+)px/gu)].map(match => Number(match[1])))
  })
  // Top, bottom, left, right, as the canvas writes them (Canvas.module.css .barFade).
  expect(await bands()).toEqual([[40, 56], [36, 52], [44, 60], [44, 60]])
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
  expect((await barsOf(page)).top).toEqual([['new-session', 'sessions', 'search'], ['notifications', 'settings', 'zoom']])

  await lift(page, sessions, { x: 22, y: 400 })
  await page.keyboard.press('Escape')
  expect(await page.locator('[data-oa-drop-frame]').count()).toBe(0)
  await page.mouse.up()
  expect((await barsOf(page)).top).toEqual([['new-session', 'sessions', 'search'], ['notifications', 'settings', 'zoom']])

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
  expect((await openMenus(page))[0]?.slice(0, 4)).toEqual(['Move to', 'Remove from the bar', 'What goes on the bars…', 'Restore the default layout'])
  expect((await openMenus(page))[0]?.[4]).toMatch(/^Hide all bars\s*⇧\s*⌘\s*\\$/u)
  await items.filter({ hasText: 'Move to' }).hover()
  await expect.poll(async () => (await openMenus(page))[1]).toEqual(['Top bar', 'Left bar', 'Right bar', 'Bottom bar'])
  // The bar the button is on now is checked, and read out as checked.
  expect(await page.getByRole('menuitemradio').evaluateAll(list => list.map(item => item.getAttribute('aria-checked'))))
    .toEqual(['true', 'false', 'false', 'false'])
  await page.getByRole('menuitemradio', { name: 'Bottom bar' }).click()
  expect(await barsOf(page)).toEqual({ top: [['sessions', 'new-session', 'search'], ['notifications', 'zoom']], bottom: [[], ['settings']] })
  const bottom = await page.locator('[data-oa-bar="bottom"]').boundingBox()
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  expect(bottom && { y: bottom.y + bottom.height, height: bottom.height }).toEqual({ y: viewport.height, height: 36 })

  await top.getByRole('button', { name: 'Sessions', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from the bar' }).click()
  expect((await barsOf(page)).top).toEqual([['new-session', 'search'], ['notifications', 'zoom']])

  // A bar's empty space has only the last three.
  const topBox = await top.boundingBox()
  if (topBox === null) throw new Error('The top row is not drawn')
  await page.mouse.click(topBox.x + topBox.width / 2, 20, { button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  expect((await openMenus(page))[0]?.slice(0, 2)).toEqual(['What goes on the bars…', 'Restore the default layout'])
  expect((await openMenus(page))[0]?.[2]).toMatch(/^Hide all bars/u)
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
  expect(rows).toEqual(['canvas', 'sessions', 'new-session', 'search', 'notifications', 'settings', 'zoom'])
  expect(await dialog.locator('[data-oa-chooser-row="canvas"] [role="radio"]').count()).toBe(0)
  const checked = (id: string) => dialog.locator(`[data-oa-chooser-row="${id}"] [aria-checked="true"]`).innerText()
  expect(await checked('settings')).toBe('Top')
  await dialog.getByRole('radiogroup', { name: 'New session' }).getByRole('radio', { name: 'Right' }).click()
  await dialog.getByRole('radiogroup', { name: 'Search' }).getByRole('radio', { name: 'Off' }).click()
  expect(await checked('new-session')).toBe('Right')
  expect(await barsOf(page)).toEqual({ top: [['sessions'], ['notifications', 'settings', 'zoom']], right: [['new-session'], []] })
  expect(await dialog.locator('[data-edge="right"] i').count()).toBe(1)
  await page.keyboard.press('Escape')
  await expect.poll(() => dialog.count()).toBe(0)
  // ⇧⌘F still reaches what is off the bars.
  await page.keyboard.press('Shift+Meta+KeyF')
  await page.getByRole('dialog').waitFor()
})

it('hides all the bars with ⇧⌘\\, peeks the one the pointer rests on, keeps it hidden after a restart and shows them again (S11 1.4 第 8 条)', async () => {
  const { page, restart } = await openCanvas()
  const top = page.locator('[data-oa-bar="top"]')
  const search = top.getByRole('button', { name: /^Search/u })
  await search.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to' }).hover()
  await page.getByRole('menuitemradio', { name: 'Left bar' }).click()
  expect(await barsOf(page)).toEqual({ top: [['sessions', 'new-session'], ['notifications', 'settings', 'zoom']], left: [['search'], []] })
  const frameVariable = (name: string) => page.locator('[data-oa-bar="top"]').evaluate(
    (bar, variable) => (bar.parentElement as HTMLElement).style.getPropertyValue(variable), name)
  expect(await frameVariable('--oa-bar-left')).toBe('44px')

  await page.mouse.move(800, 500)
  await page.keyboard.press('Shift+Meta+Backslash')
  // Only the window buttons and the canvas button stay; the left edge gives its room back to the canvas.
  await expect.poll(() => barsOf(page)).toEqual({ top: [[], []] })
  // The canvas's name stays at the start of the top row.
  expect((await top.innerText()).trim()).not.toBe('')
  expect(await frameVariable('--oa-bar-left')).toBe('0px')
  expect(await frameVariable('--toast-bottom')).toBe('18px')

  // Resting at the left edge brings the left bar out over the cards, on the card body, with a shadow.
  await page.mouse.move(40, 500, { steps: 4 })
  await page.mouse.move(3, 500, { steps: 4 })
  const left = page.locator('[data-oa-bar="left"]')
  await left.waitFor()
  expect(await left.getAttribute('data-oa-peek')).toBe('true')
  // It slides out in 160ms (S11 1.4 第 8 条).
  expect(await left.evaluate(bar => bar.getAnimations().map(animation => (animation.effect?.getTiming().duration))))
    .toEqual([160])
  await expect.poll(async () => {
    const box = await left.boundingBox()
    return box && { x: box.x, y: box.y, width: box.width }
  }).toEqual({ x: 0, y: 40, width: 44 })
  expect(await left.evaluate(bar => [getComputedStyle(bar).backgroundColor, getComputedStyle(bar).boxShadow.includes('18px 0px 40px -12px')]))
    .toEqual(['rgb(25, 26, 28)', true])
  expect(await frameVariable('--oa-bar-left')).toBe('0px')
  // On the bar it stays; 1 second after the pointer leaves it goes away.
  await page.mouse.move(22, 300, { steps: 4 })
  await page.waitForTimeout(1300)
  expect(await left.count()).toBe(1)
  await page.mouse.move(400, 300, { steps: 4 })
  const leftAt = Date.now()
  await expect.poll(() => left.count(), { timeout: 3000 }).toBe(0)
  expect(Date.now() - leftAt).toBeGreaterThanOrEqual(900)

  // The top row's buttons come back after a rest in it.
  await page.mouse.move(800, 20, { steps: 4 })
  await expect.poll(() => barsOf(page)).toEqual({ top: [['sessions', 'new-session'], ['notifications', 'settings', 'zoom']] })
  await page.mouse.move(800, 500, { steps: 4 })
  await expect.poll(() => barsOf(page), { timeout: 3000 }).toEqual({ top: [[], []] })

  await restart()
  await page.locator('[data-oa-bar="top"]').waitFor()
  await page.waitForTimeout(500)
  expect(await barsOf(page)).toEqual({ top: [[], []] })

  // From a peeking bar's menu the same item now shows them all again.
  await page.mouse.move(40, 600, { steps: 4 })
  await page.mouse.move(2, 600, { steps: 4 })
  await page.locator('[data-oa-bar="left"]').waitFor()
  await page.mouse.click(22, 600, { button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  expect((await openMenus(page))[0]?.at(-1)).toMatch(/^Show all bars/u)
  await page.getByRole('menuitem', { name: /^Show all bars/u }).click()
  await expect.poll(() => barsOf(page)).toEqual({ top: [['sessions', 'new-session'], ['notifications', 'settings', 'zoom']], left: [['search'], []] })
  expect(await page.locator('[data-oa-peek]').count()).toBe(0)
  await page.keyboard.press('Shift+Meta+Backslash')
  await expect.poll(() => barsOf(page)).toEqual({ top: [[], []] })
  await page.keyboard.press('Shift+Meta+Backslash')
  await expect.poll(() => barsOf(page)).toEqual({ top: [['sessions', 'new-session'], ['notifications', 'settings', 'zoom']], left: [['search'], []] })
})

/** The window rows the 「⋯」 menu lists: each item's first line, its name. */
/** Narrow enough that the top row folds two buttons, the gear and New session, with the bell on it. */
const NARROW_WIDTH = 612

function overflowRows(page: Page) {
  return page.getByRole('menuitem').evaluateAll((list: HTMLElement[]) => list.map(item => item.innerText.split('\n')[0]?.trim()))
}

it('folds the buttons a narrow window has no room for into the top row\'s 「⋯」, keeps 120 to drag the window, and brings them back (S11 1.9)', async () => {
  const { page } = await openCanvas()
  const top = page.locator('[data-oa-bar="top"]')
  await top.getByRole('button', { name: 'Settings', exact: true }).waitFor()
  expect(await top.locator('[data-oa-bar-overflow]').count()).toBe(0)
  // The canvas button holds its color, its name and a chevron (S13 一), about 120 wide; the zoom chip ends the row.
  await page.setViewportSize({ width: NARROW_WIDTH, height: 900 })
  const overflow = top.locator('[data-oa-bar-overflow]')
  await overflow.waitFor()
  // Settings went first, then new session; the rest keep their places and the drag stretch stays at least 120.
  expect(await barsOf(page)).toEqual({ top: [['sessions', 'search'], ['notifications', 'zoom']] })
  const gap = await top.evaluate((bar) => {
    const start = bar.querySelector('[data-segment="start"]')?.getBoundingClientRect()
    const end = bar.querySelector('[data-segment="end"]')?.getBoundingClientRect()
    return start && end ? end.left - start.right : undefined
  })
  expect(gap).toBeGreaterThanOrEqual(120)
  // The 「⋯」 comes before the zoom chip, which stays last and folds last (S11 1.9).
  const [overflowBox, chipBox] = [await overflow.boundingBox(), await top.locator('[data-oa-zoom-chip]').boundingBox()]
  if (overflowBox === null || chipBox === null) throw new Error('The 「⋯」 or the zoom chip is not drawn')
  expect({ width: overflowBox.width, height: overflowBox.height }).toEqual({ width: 28, height: 28 })
  expect(Math.round(chipBox.x + chipBox.width)).toBe(NARROW_WIDTH - 8)
  expect(overflowBox.x + overflowBox.width).toBeLessThan(chipBox.x)
  await overflow.click()
  await page.getByRole('menuitem').first().waitFor()
  expect(await overflowRows(page)).toEqual(['Settings', 'New session'])
  // Under its heading, each row with its button's icon; the faint last line says a wider window brings them back.
  expect(await page.getByRole('menuitem').evaluateAll(list => list.map(item => item.querySelector('[data-oa-icon]')?.getAttribute('data-oa-icon'))))
    .toEqual(['general/settings', 'session-new'])
  const menuText = await page.getByRole('menu').innerText()
  expect(menuText.startsWith('Buttons that do not fit')).toBe(true)
  expect(menuText.trim().endsWith('Widen the window to bring them back')).toBe(true)
  // The menu opens right under the top row, into the canvas.
  const menuBox = await page.getByRole('menu').boundingBox()
  expect(menuBox && Math.round(menuBox.y)).toBe(40)
  await page.getByRole('menuitem', { name: /^Settings/u }).click()
  await page.getByRole('dialog', { name: 'Settings' }).waitFor()
  await page.keyboard.press('Escape')

  // A wider window puts them back in the user's order; the layout itself never changed.
  await page.setViewportSize({ width: 1680, height: 1000 })
  await expect.poll(() => barsOf(page)).toEqual(DEFAULT_BARS)
  expect(await top.locator('[data-oa-bar-overflow]').count()).toBe(0)
})

it('folds a side bar too short for its buttons into the 「⋯」 at its bottom, from the bottom up, and opens the menu beside it (S11 1.9, 图 24)', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="top"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  await page.evaluate(() => {
    window.localStorage.setItem('openatelier.shell.bar-layout', JSON.stringify({
      top: { start: [], end: [] }, left: { start: ['sessions', 'new-session', 'search'], end: ['settings'] },
      right: { start: [], end: [] }, bottom: { start: [], end: [] },
    }))
  })
  await page.reload()
  const left = page.locator('[data-oa-bar="left"]')
  await left.getByRole('button', { name: 'Settings', exact: true }).waitFor()
  await page.setViewportSize({ width: 1000, height: 150 })
  const overflow = left.locator('[data-oa-bar-overflow]')
  await overflow.waitFor()
  expect(await barsOf(page)).toEqual({ top: [[], []], left: [['sessions', 'search'], []] })
  const [bar, button] = [await left.boundingBox(), await overflow.boundingBox()]
  // At the bottom of the bar, inside its 8 of padding.
  expect(bar && button && Math.round(bar.y + bar.height - (button.y + button.height))).toBe(8)
  await overflow.click()
  await page.getByRole('menuitem').first().waitFor()
  expect(await overflowRows(page)).toEqual(['Settings', 'New session'])
  expect((await page.getByRole('menu').innerText()).trim().endsWith('Make the window taller to bring them back')).toBe(true)
  // Beside the bar, 6 past its inner edge, opening upward from the 「⋯」's bottom; the shared menu keeps 12 from the
  // window's edge, the 「⋯」 sits 8 from it, so the menu's bottom ends 4 above the 「⋯」's.
  const menuBox = await page.getByRole('menu').boundingBox()
  expect(menuBox && { x: Math.round(menuBox.x), bottom: Math.round(menuBox.y + menuBox.height) }).toEqual({ x: 50, bottom: 150 - 12 })
})
