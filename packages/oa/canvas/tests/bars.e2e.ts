/**
 * The bars in the whole window (S11 1.1～1.4, 1.9): the system default, the search as a plain button, dragging a button
 * to another bar, the right-click menus on a button, on a bar and on the canvas's empty space, 「边栏图标设置…」, hiding
 * the bars, each canvas's own bars kept on the Host, and folding into the 「⋯」.
 */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { cards, newChat, openAnotherWindow, openCanvas, placeBarButtons } from './support/composition-window.ts'

/** The registration ids of each drawn bar's buttons, by part; hidden bars marked. */
function barsOf(page: Page) {
  return page.evaluate(() => {
    const bars: Record<string, (string | null)[][]> = {}
    for (const bar of document.querySelectorAll<HTMLElement>('[data-oa-bar]')) {
      const name = `${bar.dataset.oaBar ?? ''}${bar.dataset.oaHidden === undefined ? '' : ' hidden'}`
      bars[name] = ['start', 'end'].map(segment => [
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

/** The four edges with a bar. */
type Edge = 'top' | 'left' | 'right' | 'bottom'
const EDGES: readonly Edge[] = ['top', 'left', 'right', 'bottom']
/** Cards are cut this far past the inner edge of a bar's buttons (S11 1.3, owner 2026-12-19). */
const CUT_GAP = 4
/** A plain bar button across its bar (S11 1.2). */
const PLAIN_BUTTON = 28
/** How much a channel may differ where nothing changed: the screenshot rounds the background's gradient. */
const ROUNDING = 1
/**
 * The least share of each row or column just inside a line that differs where the card is drawn over the canvas. The left
 * and right lines cross the card's text field, which has the canvas's own color: about 0.7 differs there, all of it elsewhere.
 */
const CARD_SHOWS = 0.5
/** A closed menu fades out within this. */
const MENU_GONE_MS = 400
/** The minimap comes up while the canvas moves and is gone this long after (S11 1.7: a second, then 300ms). */
const MINIMAP_GONE_MS = 1600

/** A box as the window draws it. */
interface Box {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

/**
 * The boxes of each bar's buttons, as drawn: the plain ones, 28 across the bar (S11 1.2), which the line is measured
 * from, and all of them, the zoom pill too, which the comparison leaves out.
 */
function buttonBoxes(page: Page): Promise<{ plain: Record<Edge, Box[]>; all: Box[] }> {
  return page.evaluate((PLAIN_BUTTON) => {
    const plain: Record<string, Box[]> = {}
    const all: Box[] = []
    for (const bar of document.querySelectorAll<HTMLElement>('[data-oa-bar]')) {
      // The units are no boxes of their own; their buttons are.
      const isAcross = bar.dataset.oaBar === 'left' || bar.dataset.oaBar === 'right'
      const drawn = [...bar.querySelectorAll('button')].map(button => button.getBoundingClientRect())
        .filter(box => box.width > 0 && box.height > 0)
        .map(({ top, right, bottom, left, width, height }) => ({ top, right, bottom, left, across: isAcross ? width : height }))
      plain[bar.dataset.oaBar ?? ''] = drawn.filter(box => box.across === PLAIN_BUTTON)
      all.push(...drawn)
    }
    return { plain, all }
  }, PLAIN_BUTTON)
}

/**
 * How far down a new conversation's card the top and bottom lines cross it: under its text field, which has the canvas's
 * own color and would hide whether the card is there.
 */
const UNDER_THE_FIELD = 0.85

/** ⇧⌘ + drag the canvas until an edge's line crosses the card, then wait for the minimap to go. */
async function straddle(page: Page, card: Locator, edge: Edge, line: number) {
  const box = await card.boundingBox()
  if (box === null) throw new Error('the card is not drawn')
  const crossed = { x: box.x + box.width / 2, y: box.y + box.height * UNDER_THE_FIELD }
  const isAcross = edge === 'left' || edge === 'right'
  // From the middle of the window: where the card is now may be under a bar, which takes the press.
  const from = viewportMiddle(page)
  // Along the line it goes to the middle of the window, where no other bar cuts it.
  const by = isAcross
    ? { x: line - crossed.x, y: from.y - (box.y + box.height / 2) }
    : { x: from.x - crossed.x, y: line - crossed.y }
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 10 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  await page.mouse.move(from.x, from.y)
  await page.waitForTimeout(MINIMAP_GONE_MS)
}

function viewportMiddle(page: Page) {
  const viewport = page.viewportSize()
  return { x: (viewport?.width ?? 0) / 2, y: (viewport?.height ?? 0) / 2 }
}

/**
 * Compare the window with the card over an edge's line against the window without it, along the card: the most any
 * channel differs past the line (the bars' buttons left out), and the least share of a row or column just inside it that
 * differs.
 */
function cutAt(page: Page, before: Buffer, after: Buffer, at: {
  readonly edge: Edge
  readonly line: number
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  readonly buttons: readonly Box[]
}) {
  return page.evaluate(async ({ before, after, edge, line, box, buttons, rounding }) => {
    const pixelsOf = async (png: string) => {
      const image = new Image()
      image.src = `data:image/png;base64,${png}`
      await image.decode()
      const canvas = new OffscreenCanvas(image.width, image.height)
      const context = canvas.getContext('2d')
      if (context === null) throw new Error('no 2d context')
      context.drawImage(image, 0, 0)
      return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data }
    }
    const [empty, drawn] = [await pixelsOf(before), await pixelsOf(after)]
    const differs = (x: number, y: number) => {
      const at = (y * empty.width + x) * 4
      return Math.max(...[0, 1, 2].map(channel => Math.abs((empty.data[at + channel] ?? 0) - (drawn.data[at + channel] ?? 0))))
    }
    // A button's hover ring reaches 2 past it.
    const isOnButton = (x: number, y: number) => buttons.some((button) => {
      const isAcrossIt = x >= button.left - 2 && x < button.right + 2
      return isAcrossIt && y >= button.top - 2 && y < button.bottom + 2
    })
    const isAcross = edge === 'left' || edge === 'right'
    // Along the card, clear of its own rounded corners.
    const [start, length] = isAcross ? [box.y, box.height] : [box.x, box.width]
    const [from, to] = [Math.ceil(start) + 16, Math.floor(start + length) - 16]
    const size = isAcross ? empty.width : empty.height
    const pastFrom = edge === 'top' || edge === 'left' ? 0 : line
    const pastTo = edge === 'top' || edge === 'left' ? line : size
    const insideFrom = edge === 'top' || edge === 'left' ? line : line - 3
    const point = (along: number, across: number) => isAcross ? [across, along] as const : [along, across] as const
    let past = 0
    let inside = Number.POSITIVE_INFINITY
    for (let along = from; along < to; along += 1) {
      for (let across = pastFrom; across < pastTo; across += 1) {
        const [x, y] = point(along, across)
        if (!isOnButton(x, y)) past = Math.max(past, differs(x, y))
      }
    }
    for (let across = insideFrom; across < insideFrom + 3; across += 1) {
      let changed = 0
      for (let along = from; along < to; along += 1) if (differs(...point(along, across)) > rounding) changed += 1
      inside = Math.min(inside, changed / (to - from))
    }
    return { past, inside }
  }, { ...at, rounding: ROUNDING, before: before.toString('base64'), after: after.toString('base64') })
}

/** Each open menu's own items, the first menu first; a submenu's items are its own. */
function openMenus(page: Page) {
  return page.getByRole('menu').evaluateAll(list => list.map(menu => [...menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')]
    .filter(item => item.closest('[role="menu"]') === menu)
    .map(item => item.innerText.trim())))
}

/** The system default (S11 1.1, 主人 12-19): settings over notifications on the right, the zoom; the top row empty. */
const DEFAULT_BARS = {
  'top': [[], []],
  'right': [['settings', 'notifications'], []],
  'bottom': [[], ['zoom']],
}

/** The names the bars had before 12-18; none of them may show anywhere any more. */
const OLD_NAMES = /Hide all bars|Show all bars|What goes on the bars/u

it('lays out the system default: settings over the bell on the right, the zoom last on the bottom, and nothing in the top row but the canvas button (S11 1.1, 1.2)', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  expect(await barsOf(page)).toEqual(DEFAULT_BARS)
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  expect(await page.locator('[data-oa-bar="top"] [data-oa-bar-unit]').count()).toBe(0)
  // Settings above the bell at the top of the right bar; the zoom chip ends the bottom bar, 8 from the corner.
  const [gear, bell] = [
    await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).boundingBox(),
    await page.locator('[data-oa-bar-unit="notifications"] [data-oa-bar-icon-button]').boundingBox(),
  ]
  expect(gear && bell && gear.y < bell.y && gear.x === bell.x).toBe(true)
  expect(gear && Math.round(gear.x + gear.width / 2)).toBe(viewport.width - 22)
  const chip = await page.locator('[data-oa-bar="bottom"] [data-oa-zoom-chip]').boundingBox()
  expect(chip && Math.round(chip.x + chip.width)).toBe(viewport.width - 8)
  // Only the canvas button stays in the top row's start: no divider after it.
  expect(await page.locator('[data-oa-bar-divider]').count()).toBe(0)
})

it('puts the search on a bar as a plain 28 × 28 button like the others, which opens the search and is pressed while it shows (S11 1.1, 1.4 第 1 条)', async () => {
  const { page, restart } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  await placeBarButtons(page, [['Search', 'Top']])
  const search = page.locator('[data-oa-bar="top"]').getByRole('button', { name: 'Search', exact: true })
  await search.waitFor()
  expect((await barsOf(page)).top).toEqual([['search'], []])
  expect(await search.boundingBox()).toMatchObject({ width: 28, height: 28 })
  expect(await search.innerText()).toBe('')
  await search.click()
  await page.getByRole('dialog').waitFor()
  expect(await search.getAttribute('aria-pressed')).toBe('true')
  await page.keyboard.press('Escape')
  await expect.poll(() => search.getAttribute('aria-pressed')).toBe('false')
  // Dragged to the empty left edge it goes there like any button, and stays after a restart.
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  await lift(page, search, { x: 22, y: viewport.height / 2 })
  await page.mouse.up()
  const leftSearch = { ...DEFAULT_BARS, left: [['search'], []] }
  expect(await barsOf(page)).toEqual(leftSearch)
  await restart()
  await page.locator('[data-oa-bar="left"]').getByRole('button', { name: 'Search', exact: true }).waitFor()
  expect(await barsOf(page)).toEqual(leftSearch)
})

it('cuts cards off under every bar 4 past its buttons, nothing of them past the line, on all four edges (S11 1.3, owner 2026-12-19)', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  // The default has the top row, the right and the bottom bar; the gear on the left makes the fourth, and Sessions puts
  // a plain button beside the zoom chip, which is lower than one.
  await placeBarButtons(page, [['Settings', 'Left'], ['Sessions', 'Bottom']])
  expect(Object.keys(await barsOf(page)).sort()).toEqual(['bottom', 'left', 'right', 'top'])
  const viewport = page.viewportSize()
  if (viewport === null) throw new Error('no viewport')
  const buttons = await buttonBoxes(page)
  // Each edge's line, 4 past the inner edge of its plain buttons, as the window draws them.
  const lines: Record<Edge, number> = {
    top: Math.max(...buttons.plain.top.map(box => box.bottom)) + CUT_GAP,
    left: Math.max(...buttons.plain.left.map(box => box.right)) + CUT_GAP,
    right: Math.min(...buttons.plain.right.map(box => box.left)) - CUT_GAP,
    bottom: Math.min(...buttons.plain.bottom.map(box => box.top)) - CUT_GAP,
  }
  expect(lines).toEqual({ top: 38, left: 40, right: viewport.width - 40, bottom: viewport.height - 36 })
  // The canvas without the card, once the menu that placed the buttons has faded.
  await expect.poll(() => page.getByRole('menu').count()).toBe(0)
  await page.waitForTimeout(MENU_GONE_MS)
  const empty = await page.screenshot()
  await newChat(page)
  const card = page.locator(cards)
  for (const edge of EDGES) {
    await straddle(page, card, edge, lines[edge])
    const box = await card.boundingBox()
    if (box === null) throw new Error('the card is not drawn')
    const cut = await cutAt(page, empty, await page.screenshot(), { edge, line: lines[edge], box, buttons: buttons.all })
    // Past the line the canvas is as it is without the card: no card, no soft pixel; just inside it the card shows.
    expect({ edge, isClear: cut.past <= ROUNDING }).toEqual({ edge, isClear: true })
    expect({ edge, isCardThere: cut.inside > CARD_SHOWS }).toEqual({ edge, isCardThere: true })
  }
})

it('reorders on a side bar, puts a button back on Esc, and still opens it on a plain click (S11 1.4 第 1 条)', async () => {
  const { page } = await openCanvas()
  const right = page.locator('[data-oa-bar="right"]')
  const gear = right.getByRole('button', { name: 'Settings', exact: true })
  await gear.waitFor()
  const bell = await page.locator('[data-oa-bar-unit="notifications"] [data-oa-bar-icon-button]').boundingBox()
  if (bell === null) throw new Error('The bell is not drawn')
  // Past the bell's middle: after it.
  await lift(page, gear, { x: bell.x + bell.width / 2, y: bell.y + bell.height - 2 })
  await page.mouse.up()
  expect((await barsOf(page)).right).toEqual([['notifications', 'settings'], []])
  await lift(page, gear, { x: 22, y: 400 })
  await page.keyboard.press('Escape')
  expect(await page.locator('[data-oa-drop-frame]').count()).toBe(0)
  await page.mouse.up()
  expect((await barsOf(page)).right).toEqual([['notifications', 'settings'], []])
  await gear.click()
  await page.getByRole('dialog', { name: 'Settings' }).waitFor()
})

it('leaves the first button of the right bar where it was when it is dragged off and back to where it was pressed (S11 1.4 第 1 条)', async () => {
  const { page } = await openCanvas()
  const gear = page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true })
  await gear.waitFor()
  const box = await gear.boundingBox()
  if (box === null) throw new Error('The gear is not drawn')
  // Its press is within the top row's reach as well, at the corner where the two bars meet.
  const pressed = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await lift(page, gear, { x: 700, y: 400 })
  await page.mouse.move(pressed.x, pressed.y, { steps: 8 })
  expect(await page.locator('[data-oa-drop-target]').getAttribute('data-oa-bar')).toBe('right')
  await page.mouse.up()
  expect(await barsOf(page)).toEqual(DEFAULT_BARS)
})

it('moves, takes off and brings back buttons from the right-click menus, and restores the default (S11 1.4 第 2、3 条)', async () => {
  const { page } = await openCanvas()
  const gear = page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true })
  await gear.waitFor()
  await gear.click({ button: 'right' })
  const items = page.getByRole('menuitem')
  await items.first().waitFor()
  expect((await openMenus(page))[0]?.slice(0, 4)).toEqual(['Move to', 'Remove from the bar', 'Bar icon settings…', 'Restore the default layout'])
  expect((await openMenus(page))[0]?.[4]).toMatch(/^Hide bars\s*⇧\s*⌘\s*\\$/u)
  await items.filter({ hasText: 'Move to' }).hover()
  await expect.poll(async () => (await openMenus(page))[1]).toEqual(['Top bar', 'Left bar', 'Right bar', 'Bottom bar'])
  // The bar the button is on now is checked, and read out as checked.
  expect(await page.getByRole('menuitemradio').evaluateAll(list => list.map(item => item.getAttribute('aria-checked'))))
    .toEqual(['false', 'false', 'true', 'false'])
  await page.getByRole('menuitemradio', { name: 'Bottom bar' }).click()
  expect(await barsOf(page)).toEqual({ ...DEFAULT_BARS, right: [['notifications'], []], bottom: [['settings'], ['zoom']] })
  const bottom = await page.locator('[data-oa-bar="bottom"]').boundingBox()
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  expect(bottom && { y: bottom.y + bottom.height, height: bottom.height }).toEqual({ y: viewport.height, height: 36 })

  await page.locator('[data-oa-bar-unit="notifications"] [data-oa-bar-icon-button]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from the bar' }).click()
  expect(await barsOf(page)).toEqual({ top: [[], []], bottom: [['settings'], ['zoom']] })

  // A bar's empty space has only the last three; restoring puts the system default back.
  await page.mouse.click(400, 20, { button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  expect((await openMenus(page))[0]?.slice(0, 2)).toEqual(['Bar icon settings…', 'Restore the default layout'])
  expect((await openMenus(page))[0]?.[2]).toMatch(/^Hide bars/u)
  await page.getByRole('menuitem', { name: 'Restore the default layout' }).click()
  expect(await barsOf(page)).toEqual(DEFAULT_BARS)
})

it('chooses where each button goes in 「边栏图标设置…」, with the canvas fixed and a preview (S11 1.4 第 4 条)', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bar icon settings…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Bar icon settings' })
  await dialog.waitFor()
  const tray = dialog.locator('[data-tray]')
  const preview = dialog.locator('[data-preview]')
  const chat = tray.locator('[data-button="kind:openatelier.chat"]')
  expect(await tray.locator('[data-button="new-session"]').count()).toBe(0)
  const rect = await preview.boundingBox()
  expect(rect?.width).toBe(784)
  expect(rect?.height).toBe(490)
  await chat.dragTo(preview.locator('[data-zone="left"]'), { targetPosition: { x: 8, y: 18 } })
  expect(await chat.count()).toBe(0)
  const placed = preview.locator('[data-zone="left"] [data-button="kind:openatelier.chat"]')
  expect((await placed.boundingBox())?.width).toBeCloseTo(28 * 1.4 * 784 / 1440, 1)
  await placed.click()
  await page.keyboard.press('Delete')
  await chat.waitFor()
  await tray.locator('[data-button="search"]').click()
  await preview.locator('[data-segment="start"] [data-target]').press('Enter')
  expect(await barsOf(page)).toEqual({ ...DEFAULT_BARS, top: [['search'], []] })
  await page.keyboard.press('Escape')
  await expect.poll(() => dialog.count()).toBe(0)
  // ⇧⌘F still reaches what is off the bars.
  await page.keyboard.press('Shift+Meta+KeyF')
  await page.getByRole('dialog').waitFor()
})

it('hides the bars with ⇧⌘\\, brings nothing out at any edge, shows them again from the canvas\'s empty space, and keeps it after a restart (S11 1.4 第 8、9 条)', async () => {
  const { page, restart } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  const frameVariable = (name: string) => page.locator('[data-oa-bar="top"]').evaluate(
    (bar, variable) => (bar.parentElement as HTMLElement).style.getPropertyValue(variable), name)
  expect([await frameVariable('--oa-bar-right'), await frameVariable('--oa-bar-bottom')]).toEqual(['44px', '36px'])
  await page.mouse.move(800, 500)
  await page.keyboard.press('Shift+Meta+Backslash')
  const hidden = { 'top hidden': [[], []], 'right hidden': [['settings', 'notifications'], []], 'bottom hidden': [[], ['zoom']] }
  await expect.poll(() => barsOf(page)).toEqual(hidden)
  // Nothing of them is drawn or takes the pointer; the canvas button stays, and the edges give their room back.
  const drawnParts = () => page.evaluate(() => [...document.querySelectorAll('[data-oa-bar] button, [data-oa-zoom-chip]')]
    .filter(part => getComputedStyle(part).visibility !== 'hidden' && !part.closest('[data-oa-canvas-name]'))
    .map(part => part.getAttribute('aria-label') ?? part.textContent))
  expect(await drawnParts()).toEqual([])
  expect(await page.locator('[data-oa-canvas-name]').isVisible()).toBe(true)
  expect([await frameVariable('--oa-bar-right'), await frameVariable('--oa-bar-bottom'), await frameVariable('--toast-bottom')])
    .toEqual(['0px', '0px', '18px'])
  // Resting a second at each edge brings no bar out (主人 12-18).
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  for (const [x, y] of [[2, 500], [viewport.width / 2, 4], [viewport.width - 2, 500], [viewport.width / 2, viewport.height - 2]] as const) {
    await page.mouse.move(x, y, { steps: 4 })
    await page.waitForTimeout(1000)
    expect(await barsOf(page)).toEqual(hidden)
    expect(await drawnParts()).toEqual([])
  }

  // The canvas's empty space: 新增卡片, a line, 显示边栏 with its key, 边栏图标设置… (S11 1.4 第 9 条).
  await page.mouse.click(700, 500, { button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  const blank = (await openMenus(page))[0] ?? []
  expect(blank[0]).toMatch(/^New card/u)
  expect(blank.slice(-2).map(item => item.split(/\s{2,}|\n/u)[0])).toEqual(['Show bars', 'Bar icon settings…'])
  expect(blank.at(-2)).toMatch(/^Show bars\s*⇧\s*⌘\s*\\$/u)
  expect(await page.getByRole('menu').innerText()).not.toMatch(OLD_NAMES)
  await restart()
  await page.locator('[data-oa-bar="top"]').waitFor()
  await expect.poll(() => barsOf(page)).toEqual(hidden)
  await page.mouse.click(700, 500, { button: 'right' })
  await page.getByRole('menuitem', { name: /^Show bars/u }).click()
  await expect.poll(() => barsOf(page)).toEqual(DEFAULT_BARS)
  // And hides them from there too; 「边栏图标设置…」 opens the dialog.
  await page.mouse.click(700, 500, { button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  expect((await openMenus(page))[0]?.at(-2)).toMatch(/^Hide bars/u)
  await page.getByRole('menuitem', { name: /^Hide bars/u }).click()
  await expect.poll(() => barsOf(page)).toEqual(hidden)
  await page.keyboard.press('Shift+Meta+Backslash')
  await expect.poll(() => barsOf(page)).toEqual(DEFAULT_BARS)
  await page.mouse.click(700, 500, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Bar icon settings…' }).click()
  await page.getByRole('dialog', { name: 'Bar icon settings' }).waitFor()
})

it('names the bars only by their new names: the menus, the ⇧⌘F command and the dialog (S11 1.4 第 2、3、4、8 条)', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  const seen: string[] = []
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  seen.push((await page.getByRole('menu').allInnerTexts()).join('\n'))
  await page.keyboard.press('Escape')
  await page.mouse.click(400, 20, { button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  seen.push((await page.getByRole('menu').allInnerTexts()).join('\n'))
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 500, { button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  seen.push((await page.getByRole('menu').allInnerTexts()).join('\n'))
  await page.getByRole('menuitem', { name: 'Bar icon settings…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Bar icon settings' })
  seen.push(await dialog.innerText())
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  // The search panel's commands: 「隐藏边栏」 by its words.
  await page.keyboard.press('Shift+Meta+KeyF')
  const panel = page.getByRole('dialog')
  await panel.waitFor()
  await page.getByRole('tab', { name: /^Commands/u }).click()
  await page.keyboard.insertText('bars')
  await expect.poll(() => panel.innerText()).toContain('Hide bars')
  seen.push(await panel.innerText())
  for (const text of seen) expect(text).not.toMatch(OLD_NAMES)
  expect(seen.join('\n')).toContain('Bar icon settings')
})

it('keeps each canvas\'s own bars: a new canvas copies the shown one, restoring touches only the shown one, both windows follow (S11 1.4 第 6 条)', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  // Canvas A: the search to the left bar.
  await placeBarButtons(page, [['Search', 'Left']])
  const leftSearch = { ...DEFAULT_BARS, left: [['search'], []] }
  expect(await barsOf(page)).toEqual(leftSearch)
  const nameOf = () => page.locator('[data-oa-canvas-name]').innerText()
  const canvasA = await nameOf()
  // Canvas B, made from A, starts the same.
  await page.keyboard.press('Shift+Meta+KeyE')
  await expect.poll(nameOf).not.toBe(canvasA)
  const canvasB = await nameOf()
  expect(await barsOf(page)).toEqual(leftSearch)
  // Restoring on B puts B back on the system default; A keeps its own.
  await page.mouse.click(400, 20, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Restore the default layout' }).click()
  expect(await barsOf(page)).toEqual(DEFAULT_BARS)
  const switchTo = async (name: string) => {
    await page.locator('[data-oa-canvas-name]').click()
    await page.locator('[data-oa-canvas-menu] [data-oa-canvas-row]').filter({ hasText: name }).first().click()
    await expect.poll(nameOf).toBe(name)
  }
  await switchTo(canvasA)
  await expect.poll(() => barsOf(page)).toEqual(leftSearch)
  // Two windows on A share its bars: one moves a button, the other follows.
  const other = await openAnotherWindow(page, { width: 1440, height: 900 })
  await expect.poll(() => other.locator('[data-oa-canvas-name]').innerText()).toBe(canvasA)
  await expect.poll(() => barsOf(other)).toEqual(leftSearch)
  await placeBarButtons(other, [['Settings', 'Bottom']])
  const moved = { ...leftSearch, right: [['notifications'], []], bottom: [['settings'], ['zoom']] }
  await expect.poll(() => barsOf(page)).toEqual(moved)
  // B still has the default.
  await switchTo(canvasB)
  await expect.poll(() => barsOf(page)).toEqual(DEFAULT_BARS)
})

/** The rows the 「⋯」 menu lists: each item's first line, its name. */
function overflowRows(page: Page) {
  return page.getByRole('menuitem').evaluateAll((list: HTMLElement[]) => list.map(item => item.innerText.split('\n')[0]?.trim()))
}

/** Frames the bars take to measure again after a resize and fold what no longer fits. */
const SETTLE_FRAMES = 4

/**
 * A window this narrow folds every button of the top row and still keeps 120 to drag beside the canvas button and the
 * 「⋯」; narrower than about 350, the canvas button and the 「⋯」 alone leave less.
 */
const NARROWEST_KEEPING_DRAG = 380

it('folds the top row as the window narrows: settings first, the search with it once the 「⋯」 takes settings\' room, the zoom chip last, keeping 120 to drag (S11 1.9)', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  await placeBarButtons(page, [['Settings', 'Top'], ['Search', 'Top'], ['Zoom', 'Top']])
  const top = page.locator('[data-oa-bar="top"]')
  // Settings and the search at the start; the zoom from the bottom bar's end keeps the top row's end.
  expect((await barsOf(page)).top).toEqual([['settings', 'search'], ['zoom']])
  // Narrowed 10 at a time. Folding settings frees as much as the 「⋯」 then takes, so the search folds in the same step;
  // the zoom chip folds last.
  const seen: string[] = []
  for (let width = 640; width >= NARROWEST_KEEPING_DRAG; width -= 10) {
    await page.setViewportSize({ width, height: 900 })
    // The bars measure again after a resize and fold in the frames after: read them once those have gone by.
    await page.evaluate(count => new Promise<void>((done) => {
      let frames = count
      const tick = () => {
        frames -= 1
        if (frames <= 0) done()
        else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    }), SETTLE_FRAMES)
    const now = JSON.stringify((await barsOf(page)).top)
    if (seen.at(-1) !== now) seen.push(now)
    const overflow = top.locator('[data-oa-bar-overflow]')
    if (await overflow.count() === 0) continue
    const [overflowBox, start] = [await overflow.boundingBox(), await top.locator('[data-segment="start"]').boundingBox()]
    if (overflowBox !== null && start !== null) expect(overflowBox.x - (start.x + start.width), `at ${String(width)}`).toBeGreaterThanOrEqual(120)
  }
  expect(seen).toEqual([JSON.stringify([['settings', 'search'], ['zoom']]), JSON.stringify([[], ['zoom']]), JSON.stringify([[], []])])
  await top.locator('[data-oa-bar-overflow]').click()
  await page.getByRole('menuitem').first().waitFor()
  // The 「⋯」 lists them in folding order: settings first, the zoom last.
  expect(await overflowRows(page)).toEqual(['Settings', 'Search', 'Zoom'])
})

it('folds a side bar too short for its buttons into the 「⋯」 at its bottom, from the bottom up, and opens the menu beside it (S11 1.9, 图 24)', async () => {
  const { page } = await openCanvas()
  const right = page.locator('[data-oa-bar="right"]')
  await right.getByRole('button', { name: 'Settings', exact: true }).waitFor()
  await placeBarButtons(page, [['Sessions', 'Right'], ['Chat', 'Right'], ['Search', 'Right']])
  expect((await barsOf(page)).right).toEqual([['settings', 'notifications', 'sessions', 'kind:openatelier.chat', 'search'], []])
  // 186 high: the right bar runs from the top row to the bottom bar, 110 of it, 98 inside its padding.
  await page.setViewportSize({ width: 1000, height: 186 })
  const overflow = right.locator('[data-oa-bar-overflow]')
  await overflow.waitFor()
  expect((await barsOf(page)).right).toEqual([['notifications', 'search'], []])
  const [bar, button] = [await right.boundingBox(), await overflow.boundingBox()]
  // At the bottom of the bar, inside its 8 of padding.
  expect(bar && button && Math.round(bar.y + bar.height - (button.y + button.height))).toBe(8)
  await overflow.click()
  await page.getByRole('menuitem').first().waitFor()
  expect(await overflowRows(page)).toEqual(['Chat', 'Settings', 'Sessions'])
  expect((await page.getByRole('menu').innerText()).trim().endsWith('Make the window taller to bring them back')).toBe(true)
  // Beside the bar, 6 past its inner edge, into the canvas, kept inside the window.
  const menuBox = await page.getByRole('menu').boundingBox()
  expect(menuBox && Math.round(menuBox.x + menuBox.width)).toBe(1000 - 44 - 6)
  expect(menuBox && menuBox.y + menuBox.height).toBeLessThanOrEqual(186 - 12)
})

it('opens a new chat from the left bar and toggles the persistent minimap from the bottom bar', async () => {
  const { page } = await openCanvas()
  await placeBarButtons(page, [['Chat', 'Left'], ['Minimap', 'Bottom']])
  const chat = page.locator('[data-oa-bar="left"] [data-oa-bar-unit="kind:openatelier.chat"] button')
  await chat.click()
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await page.locator(cards).getByText('New session', { exact: true }).first().waitFor()
  await chat.click()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  await expect.poll(async () => {
    const sessions = await page.evaluate<[string, string | undefined][]>('window.__OA_PROBE__.sessions()')
    return new Set(sessions.map(([, session]) => session).filter(Boolean)).size
  }).toBe(2)
  const button = page.locator('[data-oa-bar="bottom"] [data-oa-bar-unit="minimap"] button')
  await button.click()
  await expect.poll(() => button.getAttribute('aria-pressed')).toBe('true')
  const map = page.locator('[data-oa-minimap]')
  await map.waitFor()
  await page.waitForTimeout(MINIMAP_GONE_MS)
  expect(await map.getAttribute('data-oa-minimap')).toBe('shown')
  await button.click()
  await expect.poll(() => button.getAttribute('aria-pressed')).toBe('false')
  await expect.poll(() => map.count()).toBe(0)
})
