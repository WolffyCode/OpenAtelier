/**
 * The canvas and the shell in the whole window (开发员乙): boot, the Host link, the canvas list, settings and theme, the
 * bars, the camera's keys and gestures, and the Sessions panel. The cards' own suite is composition.e2e.ts.
 */
import { CANVAS_COLOR, FIXED_ACCENT, lineColorOf } from './support/theme-probe.ts'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import {
  cards, editor, focus, reply, verifyBoot, openCanvas, newChat, addSecondCard, say, headerPoint, storedRecord, VIEW_SAVED_TIMEOUT_MS,
  sessionsButton, placeBarButtons, type ProbeCanvasCommand,
} from './support/composition-window.ts'

/** A beat after the rows stop sliding, for the browser to hit-test the row now under a resting pointer. */
const REST_AFTER_SLIDE_MS = 200

async function firstCardPosition(card: Locator) {
  return card.evaluate((element: HTMLElement) => {
    const topRow = document.querySelector('[data-oa-bar="top"]')
    const head = element.querySelector('[data-oa-card-head]')
    if (!topRow || !head) throw new Error('Missing top row or card header')
    const a = topRow.getBoundingClientRect()
    const b = head.getBoundingClientRect()
    if (!a.width || !a.height || !b.width || !b.height) throw new Error('Missing layout boxes')
    const overlaps = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    return { x: element.offsetLeft, y: element.offsetTop, topRowBottom: a.bottom, headTop: b.top, overlaps }
  })
}

/** The canvas list as the window's model has it; the menu that draws it comes with S13's interface. */
function canvasList(page: Page) {
  return page.evaluate(() => window.__OA_PROBE__.canvases())
}

/** Send a canvas list command the menu will send once it is drawn (S13, 乙 item 8). */
function canvasCommand(page: Page, name: ProbeCanvasCommand, id?: string) {
  return page.evaluate(([command, canvasId]) => window.__OA_PROBE__[command](canvasId), [name, id] as const)
}

/**
 * Wait for what an element and those in it play over time to finish: the menu's opening, the rows' slides. The list's
 * fades follow its scroll, not the clock, and never finish.
 */
function playedOut(element: Locator) {
  return element.evaluate(root => Promise.all(root.getAnimations({ subtree: true })
    .filter(animation => animation.timeline === document.timeline)
    .map(animation => animation.finished)))
}

// The zoom chip reads the camera's zoom; the world layer's transform is where the camera is.
async function cameraOf(page: Page) {
  const zoom = await page.locator('[data-oa-zoom-chip]').innerText()
  const transform = await page.locator('[data-oa-world]').evaluate(element => (element as HTMLElement).style.transform)
  return { zoom, transform }
}

it('boots the complete graph, sends on the focused card and restores it after restart', async () => {
  const { page, restart, sandbox } = await openCanvas()
  await newChat(page)
  const initial = await firstCardPosition(page.locator(cards))
  expect(initial.overlaps, JSON.stringify(initial)).toBe(false)
  expect(initial.headTop - initial.topRowBottom).toBeGreaterThanOrEqual(12)
  await say(page, '你好')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const { first, second } = await addSecondCard(page)
  await second.getByRole('button', { name: 'Choose a project' }).waitFor()
  // Wait for the editable hero, which can replace the settling composer after the initial focus request.
  await second.locator(focus).hover({ trial: true })
  await page.keyboard.insertText('草稿二')
  await expect.poll(() => second.locator(editor).textContent()).toContain('草稿二')
  await first.locator('[data-oa-card-head]').click({ position: { x: 40, y: 18 } })
  await first.locator(focus).waitFor()
  await page.keyboard.insertText('草稿一')
  await expect.poll(() => first.locator(editor).textContent()).toContain('草稿一')
  expect(await second.locator(editor).textContent()).toContain('草稿二')
  // Showing the new card outside the bars moved the camera; where the canvas was left reaches the Host before the
  // reload, as the camera rests a second first (C2).
  const shown = (await canvasList(page)).current
  await expect.poll(() => storedRecord(sandbox.home, shown)?.view?.camera, { timeout: VIEW_SAVED_TIMEOUT_MS }).toBeDefined()
  await page.reload()
  await verifyBoot(page)
  await page.locator(cards).nth(1).waitFor()
  await restart()
  await page.locator(cards).nth(1).waitFor()
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(await firstCardPosition(first)).toEqual(initial)
})

it('tells the link to the Host: connected, reconnecting while the Host is down, connected again once it is back (G8)', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  const hostLink = () => page.evaluate(() => window.__OA_PROBE__.hostLink())
  await expect.poll(hostLink).toBe('connected')
  await stopHost()
  await expect.poll(hostLink, { timeout: 15_000 }).toBe('reconnecting')
  await startHost()
  await expect.poll(hostLink, { timeout: 30_000 }).toBe('connected')
})

it('makes a canvas with ⇧⌘E, each canvas keeping its cards, camera and focused card on the Host; ⇧⌘J and ⌥⇧⌘⌫ (web) only ask (C7)', async () => {
  const { page, sandbox, restart } = await openCanvas()
  const canvasName = page.locator('[data-oa-canvas-name]')
  await newChat(page)
  await canvasName.filter({ hasText: 'Canvas 1' }).waitFor()
  const home = (await canvasList(page)).current
  // A real ⇧⌘ + drag moves the camera of the first canvas.
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  await page.mouse.move(900, 600)
  await page.mouse.down()
  await page.mouse.move(700, 500, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  const panned = await cameraOf(page)
  expect(panned.transform).not.toBe('translate(0px, 0px) scale(1)')
  const focusedCard = await page.locator(cards + '[data-focused]').getAttribute('data-oa-card')

  await page.keyboard.press('Shift+Meta+KeyE')
  await canvasName.filter({ hasText: 'Canvas 2' }).waitFor()
  // The window's glow takes the new canvas's color: the next unused one, blue (S1, S13 §4).
  // The second canvas takes the next color, blue (S13 §4); the glow resolves its token.
  const glowColor = () => page.locator('[data-oa-canvas]').evaluate(element => getComputedStyle(element).getPropertyValue('--oa-canvas-color'))
  await expect.poll(glowColor).toBe('rgb(53, 116, 240)')
  expect(await page.locator(cards).count()).toBe(0)
  expect((await cameraOf(page)).transform).toBe('translate(0px, 0px) scale(1)')
  const made = await canvasList(page)
  expect(made.list.map(canvas => [canvas.name, canvas.isDefault, canvas.cardCount])).toEqual([['Canvas 1', true, 1], ['Canvas 2', false, 0]])
  const second = made.current
  // Where the first canvas was left is on the Host, camera and focused card.
  await expect.poll(() => storedRecord(sandbox.home, home)?.view?.camera, { timeout: VIEW_SAVED_TIMEOUT_MS }).toBeDefined()
  expect(storedRecord(sandbox.home, home)?.view?.focusCardId).toBe(focusedCard)

  // ⇧⌘⌫ (⌥⇧⌘⌫ on the web) asks about the canvas shown; nothing is deleted until the user says yes, and Esc says no.
  const confirm = page.locator('[data-oa-confirm]')
  await page.keyboard.press('Alt+Shift+Meta+Backspace')
  await expect.poll(async () => (await canvasList(page)).removal).toEqual({ canvasId: second })
  await expect.poll(() => confirm.locator('h4').textContent()).toBe('Delete the canvas "Canvas 2"?')
  await page.keyboard.press('Escape')
  await expect.poll(() => confirm.count()).toBe(0)
  expect((await canvasList(page)).removal).toBeNull()
  expect((await canvasList(page)).list).toHaveLength(2)
  // ⇧⌘J opens the canvas menu on the canvas shown; a second press picks the next, going round; ↩ switches.
  await page.keyboard.press('Shift+Meta+KeyJ')
  await expect.poll(async () => (await canvasList(page)).menu).toEqual({ page: 'list', selected: second })
  await page.keyboard.press('Shift+Meta+KeyJ')
  await expect.poll(async () => (await canvasList(page)).menu).toEqual({ page: 'list', selected: home })
  await page.keyboard.press('Enter')
  await canvasName.filter({ hasText: 'Canvas 1' }).waitFor()
  await page.locator(cards + '[data-focused]').waitFor()
  expect(await cameraOf(page)).toEqual(panned)

  // A restart comes back to the canvas this client showed last, at the camera and focused card it was left with.
  await restart()
  await canvasName.filter({ hasText: 'Canvas 1' }).waitFor()
  await page.locator(cards + '[data-focused]').waitFor()
  expect((await cameraOf(page)).transform).toBe(panned.transform)

  // Deleting the canvas shown goes to the one above; restoring brings it back to its place and shows it.
  await canvasCommand(page, 'switchTo', second)
  await canvasName.filter({ hasText: 'Canvas 2' }).waitFor()
  await page.keyboard.press('Alt+Shift+Meta+Backspace')
  await confirm.getByRole('button', { name: 'Delete' }).click()
  await canvasName.filter({ hasText: 'Canvas 1' }).waitFor()
  expect((await canvasList(page)).trash.map(canvas => canvas.name)).toEqual(['Canvas 2'])
  await canvasCommand(page, 'restore', second)
  await canvasName.filter({ hasText: 'Canvas 2' }).waitFor()
  expect((await canvasList(page)).list.map(canvas => canvas.name)).toEqual(['Canvas 1', 'Canvas 2'])

  // The default canvas is never deleted: ⇧⌘⌫ there asks nothing, a hint says so for 2.2 seconds (S13 八).
  await canvasCommand(page, 'switchTo', home)
  await page.keyboard.press('Alt+Shift+Meta+Backspace')
  const hint = page.locator('[data-oa-toast="hint"]')
  await expect.poll(() => hint.textContent()).toContain('"Canvas 1" is the default canvas and cannot be deleted')
  expect(await confirm.count()).toBe(0)
  expect((await canvasList(page)).removal).toBeNull()
  expect((await canvasList(page)).list).toHaveLength(2)
})

it('keeps the active tab when closing settings', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.keyboard.press('Meta+Alt+Comma')
  const panel = page.locator('[data-shortcut-modal=settings]')
  await panel.waitFor()
  await panel.getByText('General', { exact: true }).first().waitFor()
  await page.keyboard.press('Meta+Alt+KeyW')
  await panel.waitFor({ state: 'hidden' })
  expect(await page.locator(cards).count()).toBe(1)
})

it('stays dark in a light browser and offers only the dark appearance', async () => {
  const { page } = await openCanvas('fixed', 'light')
  expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: light)').matches)).toBe(true)
  await page.keyboard.press('Meta+Alt+Comma')
  const panel = page.locator('[data-shortcut-modal=settings]')
  await panel.waitFor()
  const appearance = (name: string) => panel.getByRole('button', { name, exact: true })
  await appearance('Dark').waitFor()
  expect(await appearance('Dark').getAttribute('aria-pressed')).toBe('true')
  expect(await appearance('Dark').isDisabled()).toBe(false)
  expect(await appearance('Light').isDisabled()).toBe(true)
  expect(await appearance('System').isDisabled()).toBe(true)
  await appearance('Light').click({ force: true })
  expect(await page.evaluate(() => document.documentElement.dataset.dsThemeSource)).toBe('dark')
})

it('loads bundled canvas fonts and keeps custom fonts ahead of them', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const head = page.locator('[data-oa-card-head]').first()
  const fonts = await head.evaluate(async (element) => {
    const text = await document.fonts.load('13px "Inter Var"', 'Canvas Ł')
    const code = await document.fonts.load('13px "JetBrains Mono Var"', 'const')
    const style = getComputedStyle(element)
    return {
      text: text.length,
      code: code.length,
      family: style.fontFamily,
      size: style.fontSize,
      height: element.getBoundingClientRect().height,
      codeFamily: style.getPropertyValue('--ds-font-family-code').trim(),
    }
  })
  expect(fonts.text).toBe(2)
  expect(fonts.code).toBe(1)
  expect(fonts.family).toMatch(/^"Inter Var",/u)
  expect(fonts.codeFamily).toMatch(/^['"]JetBrains Mono Var['"],/u)
  expect(fonts.size).toBe('13px')
  // The head the owner passed with the browser-like tabs (决定 205).
  expect(fonts.height).toBe(38)
  await page.evaluate(() => {
    document.body.style.setProperty('--dsh-font-family-text', 'Arial')
    document.body.style.setProperty('--dsh-font-family-code', 'Menlo')
    document.body.style.setProperty('--dsh-content-font-size', '18px')
  })
  expect(await head.evaluate(element => getComputedStyle(element).fontFamily)).toMatch(/^Arial, "Inter Var"/u)
  expect(await head.evaluate(element => getComputedStyle(element).getPropertyValue('--ds-font-family-code').trim())).toMatch(/^Menlo, ['"]JetBrains Mono Var/u)
  expect(await head.evaluate(element => getComputedStyle(element).fontSize)).toBe('13px')
})

it('paints the dark palette, glows in the canvas color around the canvas button\'s icon, and shows the camera-bound dot grid only while a card is arranged', async () => {
  const { page } = await openCanvas()
  const stage = page.locator('[data-oa-canvas]')
  // The grid is a layer of its own under the cards, shown by its opacity (0313 审查 1.3).
  const dots = page.locator('[data-oa-dots]')
  const dotSpacing = () => dots.evaluate((element: HTMLElement) => element.style.backgroundSize.split(' ')[0] ?? '')
  const dotsShown = () => dots.evaluate(element => getComputedStyle(element).opacity)
  expect(await stage.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(33, 37, 43)')
  // The canvas glows in the first canvas's purple, in an ellipse around the canvas button's icon (owner 12-21).
  expect(await stage.evaluate(element => getComputedStyle(element).getPropertyValue('--oa-canvas-color'))).toBe('rgb(149, 90, 224)')
  const layers = () => stage.evaluate(element => getComputedStyle(element).backgroundImage)
  const icon = await page.locator('[data-oa-canvas-button] [data-oa-canvas-square="button"]').boundingBox()
  if (icon === null) throw new Error('no canvas icon')
  const glow = `radial-gradient(600px 300px at ${String(icon.x + icon.width / 2)}px 0px`
  expect(await layers()).toContain(glow)
  expect(await dotsShown()).toBe('0')
  expect(await dotSpacing()).toBe('20px')
  await newChat(page)
  const card = page.locator(cards).first()
  const head = await card.locator('[data-oa-card-head]').boundingBox()
  if (!head) throw new Error('No card head')
  // The middle of the header is clear of the title and of the buttons on the right (the pin sits at width - 120).
  await page.mouse.move(head.x + head.width / 2, head.y + 18)
  await page.mouse.down()
  await page.mouse.move(head.x + head.width / 2 + 40, head.y + 38, { steps: 6 })
  // The dots show over the glow while a card is moved; the stage itself keeps only the glow.
  expect(await dotsShown()).toBe('1')
  expect(await dots.evaluate(element => getComputedStyle(element).backgroundImage))
    .toBe('radial-gradient(circle, rgba(171, 178, 191, 0.12) 1px, rgba(0, 0, 0, 0) 1.2px)')
  expect((await layers()).match(/gradient/gu)).toHaveLength(1)
  await page.mouse.up()
  expect(await dotsShown()).toBe('0')
  expect(await card.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(40, 44, 52)')
  // The focused card: a grey edge, and a line of light in the canvas's color.
  expect(await card.evaluate(element => getComputedStyle(element).boxShadow)).toContain('rgb(58, 64, 75) 0px 0px 0px 1px')
  expect(await lineColorOf(card)).toBe(CANVAS_COLOR.purple)
  const box = await stage.boundingBox()
  if (!box) throw new Error('canvas stage has no box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  for (let notch = 0; notch < 5; notch += 1) await page.mouse.wheel(0, 100)
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  const zoomLabel = page.locator('[data-oa-zoom-chip]')
  await expect.poll(() => zoomLabel.innerText()).not.toBe('100%')
  const percent = Number.parseInt(await zoomLabel.innerText(), 10)
  expect(Number.parseFloat(await dotSpacing())).toBeCloseTo(20 * percent / 100, 0)
  // The grid stays on the world: its gaps fall where the world's origin does, whatever the camera did.
  const offGrid = await page.evaluate(() => {
    const world = document.querySelector<HTMLElement>('[data-oa-world]')
    const grid = document.querySelector<HTMLElement>('[data-oa-dots]')
    if (!world || !grid) throw new Error('No world or dot grid')
    const worldShift = new DOMMatrix(getComputedStyle(world).transform).e
    const gridLeft = grid.getBoundingClientRect().left - (grid.parentElement?.getBoundingClientRect().left ?? 0)
    const spacing = Number.parseFloat(grid.style.backgroundSize)
    return (((gridLeft - worldShift) % spacing) + spacing) % spacing
  })
  expect(Math.min(offGrid, 20 * percent / 100 - offGrid)).toBeLessThan(0.01)
})

it('opens on the canvas without asking for an API key when no model has credentials (owner 2026-12-16)', async () => {
  const { page } = await openCanvas('keyed')
  await page.locator('[data-oa-canvas]').waitFor()
  // The official-DeepSeek step used to open by itself a moment after boot.
  await page.waitForTimeout(1500)
  expect(await page.getByText('Add an API key to get started', { exact: true }).count()).toBe(0)
  expect(await page.getByRole('dialog').count()).toBe(0)
  await newChat(page)
})

it('routes the first credential through Settings to the keyed loopback model', async () => {
  const { page, model, restart } = await openCanvas('keyed')
  if (!model) throw new Error('Missing keyed endpoint')
  await newChat(page)
  await say(page, 'before credentials')
  await page.getByText(/This model needs credentials/).first().waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const panel = page.locator('[data-shortcut-modal=settings]')
  await panel.getByText('Models', { exact: true }).click()
  expect(model.requests()).toEqual([])
  await panel.getByLabel('API key', { exact: true }).waitFor()
  await panel.getByLabel('API key', { exact: true }).fill('wrong-key')
  await panel.getByText('Apply', { exact: true }).click()
  await panel.getByRole('button', { name: 'Apply' }).waitFor({ state: 'hidden' })
  await page.keyboard.press('Meta+Alt+KeyW')
  await page.locator(editor).click()
  await say(page, 'wrong key')
  await expect.poll(() => model.requests().map(request => request.status)).toContain(401)
  await page.getByText(/API key is invalid/).first().waitFor()
  await page.keyboard.press('Meta+Alt+Comma')
  await panel.getByRole('button', { name: /Edit DeepSeek/ }).click()
  await panel.getByLabel('Replace API key').click()
  await panel.getByLabel('API key', { exact: true }).fill(model.key)
  await panel.getByText('Apply', { exact: true }).click()
  await panel.getByRole('button', { name: 'Apply' }).waitFor({ state: 'hidden' })
  await page.keyboard.press('Meta+Alt+KeyW')
  await page.locator(editor).click()
  await say(page, 'correct key')
  const responses = page.locator('p').filter({ hasText: 'mock response recovered' })
  await responses.first().waitFor()
  for (const [index, action] of ['reload', 'restart'].entries()) {
    const before = model.requests().length
    if (action === 'reload') {
      await page.reload()
      await verifyBoot(page)
    } else await restart()
    await responses.first().waitFor()
    await page.locator(editor).click()
    await say(page, action)
    await responses.nth(index + 1).waitFor()
    expect(model.requests().length).toBeGreaterThan(before)
    expect(model.requests().at(-1)).toEqual({ path: '/v1/messages', status: 200 })
  }
  expect(model.requests().every(request => request.path === '/v1/messages')).toBe(true)
})

it('renames the focused conversation and restores its archived entry from the Sessions panel', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'record')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  await page.keyboard.press('Meta+Alt+KeyG')
  const name = page.getByRole('dialog').locator('input')
  await name.fill('山 谷')
  await name.press('Enter')
  await expect.poll(() => page.title()).toContain('山 谷')
  await page.keyboard.press('Meta+Alt+KeyA')
  await page.getByText('Unarchive', { exact: true }).waitFor()
  // Archived, the tab is read only: its input gives way to the strip (S7).
  await expect.poll(() => page.locator(editor).isVisible()).toBe(false)
  await page.keyboard.press('Meta+Alt+KeyW')
  // The only tab closes its card, which fades out for 140ms first (卡片实现规格 8.1 第 4 条).
  await page.locator('[data-oa-card]').waitFor({ state: 'detached' })
  await (await sessionsButton(page)).click()
  await page.getByRole('button', { name: /^Archived/u }).click()
  await page.locator('[data-archived=true]').filter({ hasText: '山 谷' }).waitFor()
  await page.getByText('Unarchive', { exact: true }).click()
  await page.getByRole('button', { name: /^All/u }).click()
  await page.locator('[data-archived=false]').filter({ hasText: '山 谷' }).click()
  await page.locator(focus).waitFor()
})

it('draws the top row 40 high: the canvas button from 84 alone in it; settings and the bell on the right bar, the zoom chip on the bottom (S11 1.1, 1.2)', async () => {
  const { page } = await openCanvas()
  const top = page.locator('[data-oa-bar="top"]')
  await top.locator('[data-oa-canvas-name]').waitFor()
  const layout = await top.evaluate((element) => {
    const box = element.getBoundingClientRect()
    // Slots render inside layout-neutral anchors; the parts are what the flex rows actually lay out.
    const laidOut = (node: Element): Element[] => getComputedStyle(node).display === 'contents' ? [...node.children].flatMap(laidOut) : [node]
    const parts = [...element.children].flatMap(segment => [...segment.children].flatMap(laidOut))
    const style = getComputedStyle(element)
    return {
      box: { left: box.left, top: box.top, height: box.height, right: window.innerWidth - box.right },
      fill: [style.backgroundColor, style.boxShadow],
      badgeLeft: element.querySelector('[data-oa-canvas-name] > span')?.getBoundingClientRect().left,
      parts: parts.map((part) => {
        const rect = part.getBoundingClientRect()
        const name = part.getAttribute('aria-label') ?? (part.textContent ?? '').trim()
        return { name, middle: rect.top + rect.height / 2 }
      }),
    }
  })
  expect(layout.box).toEqual({ left: 84, top: 0, height: 40, right: 8 })
  // No fill and no line: the buttons sit on the canvas (S11 1.3).
  expect(layout.fill).toEqual(['rgba(0, 0, 0, 0)', 'none'])
  expect(layout.badgeLeft).toBe(88)
  const capsule = top.locator('[data-oa-canvas-button]')
  expect(await capsule.innerText()).toBe('Canvas 1')
  const shellFont = await top.evaluate(row => getComputedStyle(row.parentElement ?? row).fontFamily)
  expect(shellFont).toContain('Inter Var')
  const canvasName = capsule.locator('[data-oa-canvas-square] + span')
  const zoom = page.locator('[data-oa-zoom-chip]')
  for (const text of [canvasName, zoom]) {
    expect.soft(await text.evaluate(node => getComputedStyle(node).fontFamily)).toBe(shellFont)
  }
  const badge = capsule.locator('[data-oa-canvas-square]')
  expect(await badge.evaluate(node => [getComputedStyle(node).borderRadius, getComputedStyle(node).getPropertyValue('corner-shape')]))
    .toEqual(['5px', 'round'])
  const appearance = await capsule.evaluate((button) => {
    const style = getComputedStyle(button)
    const square = button.querySelector('[data-oa-canvas-square]')?.getBoundingClientRect()
    const arrow = button.querySelector(':scope > svg')?.getBoundingClientRect()
    return {
      height: button.getBoundingClientRect().height, radius: style.borderRadius,
      corner: style.getPropertyValue('corner-shape'),
      fill: style.backgroundColor, line: style.boxShadow,
      square: [square?.width, square?.height], arrow: [arrow?.width, arrow?.height],
    }
  })
  expect(appearance).toMatchObject({ height: 28, radius: '8px', corner: 'round', square: [20, 20], arrow: [14, 14] })
  expect(appearance.fill).not.toBe('rgba(0, 0, 0, 0)')
  expect(appearance.line).toContain('inset')
  const icons = await page.locator('[data-oa-bar="right"] [data-oa-bar-icon-button]').evaluateAll(buttons => buttons.map((button) => {
    const glyph = button.querySelector('svg')
    if (glyph === null) throw new Error('missing bar icon')
    const style = getComputedStyle(button)
    return { opacity: style.opacity, color: getComputedStyle(glyph).color }
  }))
  expect(icons).toHaveLength(2)
  for (const icon of icons) {
    expect(icon.opacity).toBe('1')
    expect(icon.color).toMatch(/\/ 0\.78\)$/u)
  }
  expect(layout.parts.map(part => part.name)).toEqual(['Canvas: Canvas 1'])
  // Every part sits on the row's centre line, y = 20.
  for (const part of layout.parts) expect(Math.abs(part.middle - 20)).toBeLessThanOrEqual(0.5)
  // The right bar and the bottom bar, and the island is gone.
  expect(await page.locator('[data-oa-bar]').evaluateAll(bars => bars.map(bar => bar.getAttribute('data-oa-bar')))).toEqual(['top', 'right', 'bottom'])
  const [gear, bell, chip] = [
    await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).boundingBox(),
    await page.locator('[data-oa-bar-unit="notifications"] [data-oa-bar-icon-button]').boundingBox(),
    await page.locator('[data-oa-bar="bottom"] [data-oa-zoom-chip]').boundingBox(),
  ]
  for (const button of [gear, bell]) expect(button && [button.width, button.height]).toEqual([28, 28])
  // The zoom chip ends the bottom bar's right end, 8 short of the window edge: 24 high, at least 40 wide (S11 1.2).
  expect(chip && Math.round(chip.x + chip.width)).toBe((page.viewportSize()?.width ?? 0) - 8)
  expect(chip?.height).toBe(24)
  expect(chip?.width).toBeGreaterThanOrEqual(40)
  // No count on the Sessions button, ever (S11 1.1).
  expect(await (await sessionsButton(page)).textContent()).toBe('')
})

it('names a top-row button after the pointer rests 0.5 s, below it as the S6 tip, and swaps to the next button at once (G3)', async () => {
  const { page } = await openCanvas()
  await placeBarButtons(page, [['Sessions', 'Top'], ['Settings', 'Top']])
  const top = page.locator('[data-oa-bar="top"]')
  const sessions = top.getByRole('button', { name: 'Sessions', exact: true })
  const gear = top.getByRole('button', { name: 'Settings', exact: true })
  await sessions.waitFor()
  const tip = page.getByRole('tooltip')
  await sessions.hover()
  await page.waitForTimeout(300)
  expect(await tip.count()).toBe(0)
  await expect.poll(() => tip.count(), { timeout: 1000 }).toBe(1)
  expect(await tip.innerText()).toBe('Sessions')
  const look = await tip.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      padding: style.padding, radius: style.borderRadius, size: style.fontSize, fill: style.backgroundColor, text: style.color,
      shadow: style.boxShadow,
    }
  })
  const { shadow, ...surface } = look
  expect(surface).toEqual({ padding: '5px 9px', radius: '6px', size: '12px', fill: 'rgb(24, 26, 31)', text: 'rgb(199, 204, 214)' })
  expect(shadow).toContain('rgba(0, 0, 0, 0.4) 0px 4px 12px')
  const [anchorBox, tipBox] = [await sessions.boundingBox(), await tip.boundingBox()]
  expect(anchorBox === null || tipBox === null ? undefined : Math.round(tipBox.y - anchorBox.y - anchorBox.height)).toBe(6)
  // Straight on to the gear: its name and keys come without a second wait, the keys as faint text without keycaps.
  const swappedAt = Date.now()
  await gear.hover()
  await expect.poll(async () => (await tip.count()) === 1 && (await tip.innerText()).startsWith('Settings'), { timeout: 400 }).toBe(true)
  expect(Date.now() - swappedAt).toBeLessThan(500)
  const key = await tip.locator('kbd').first().evaluate((element) => {
    const style = getComputedStyle(element)
    return { text: style.color, fill: style.backgroundColor }
  })
  expect(key).toEqual({ text: 'rgb(142, 147, 157)', fill: 'rgba(0, 0, 0, 0)' })
  await page.mouse.move(700, 400)
  await expect.poll(() => tip.count()).toBe(0)
})

it('draws the zoom chip as a round pill with no frame: a faint fill, a lighter one under the pointer, the strongest while its menu is open (S11 1.2 丁, 主人 12-19)', async () => {
  const { page } = await openCanvas()
  const chip = page.locator('[data-oa-zoom-chip]')
  await chip.waitFor()
  const look = () => chip.evaluate((element) => {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    return { height: box.height, radius: style.borderRadius, padding: style.padding, fill: style.backgroundColor, line: style.boxShadow }
  })
  await page.mouse.move(700, 400)
  const box = await chip.boundingBox()
  expect(box && box.width).toBeGreaterThanOrEqual(40)
  expect(await look()).toEqual({ height: 24, radius: '12px', padding: '0px 9px', fill: 'rgba(171, 178, 191, 0.08)', line: 'none' })
  await chip.hover()
  await expect.poll(async () => (await look()).fill).toBe('rgba(171, 178, 191, 0.15)')
  await chip.click()
  await expect.poll(() => chip.getAttribute('aria-expanded')).toBe('true')
  expect(await look()).toMatchObject({ fill: 'rgba(171, 178, 191, 0.18)', line: 'none' })
  await page.keyboard.press('Escape')
})

it('zooms the canvas with ⇧⌘+ ⇧⌘− (the keypad\'s too) ⇧⌘0, frames all with ⇧⌘1, brings the focused card back with ⇧⌘2, and draws by tier', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const canvas = page.locator('[data-oa-canvas]')
  expect((await cameraOf(page)).zoom).toBe('100%')
  await page.keyboard.press('Meta+Shift+Equal')
  await expect.poll(async () => (await cameraOf(page)).zoom).toBe('110%')
  for (const expected of ['100%', '90%', '80%', '70%', '60%', '50%']) {
    await page.keyboard.press('Meta+Shift+Minus')
    await expect.poll(async () => (await cameraOf(page)).zoom).toBe(expected)
  }
  expect(await canvas.getAttribute('data-oa-tier')).toBe('normal')
  await page.keyboard.press('Meta+Shift+Minus')
  await expect.poll(() => canvas.getAttribute('data-oa-tier')).toBe('view')
  // Below 50% what was half typed stops taking keys.
  expect(await page.locator(focus).count()).toBe(0)
  for (let step = 0; step < 2; step += 1) await page.keyboard.press('Meta+Shift+Minus')
  await expect.poll(() => canvas.getAttribute('data-oa-tier')).toBe('summary')
  await page.keyboard.press('Meta+Shift+Digit0')
  await expect.poll(async () => (await cameraOf(page)).zoom).toBe('100%')
  expect(await canvas.getAttribute('data-oa-tier')).toBe('normal')
  // The keypad's + and − with ⇧⌘ zoom too (画布交互规格 6.1, C3).
  await page.keyboard.press('Meta+Shift+NumpadAdd')
  await expect.poll(async () => (await cameraOf(page)).zoom).toBe('110%')
  await page.keyboard.press('Meta+Shift+NumpadSubtract')
  await expect.poll(async () => (await cameraOf(page)).zoom).toBe('100%')
  // Pan the card out of sight, then ⇧⌘2 brings the focused card back whole.
  const card = page.locator(cards)
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  await page.mouse.move(900, 600)
  await page.mouse.down()
  await page.mouse.move(-900, 600, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  const outOfSight = await card.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return box.right < 0 || box.left > window.innerWidth
  })
  expect(outOfSight).toBe(true)
  await page.keyboard.press('Meta+Shift+Digit2')
  await expect.poll(() => card.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return box.left >= 0 && box.right <= window.innerWidth && box.top >= 0 && box.bottom <= window.innerHeight
  })).toBe(true)
  await page.keyboard.press('Meta+Shift+Digit1')
  await expect.poll(async () => (await cameraOf(page)).zoom).toBe('100%')
})

/** Pan the focused card about two and a half windows off to the left with ⇧⌘ + drag. */
async function sendCardFarAway(page: Page) {
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  await page.mouse.move(1600, 600)
  await page.mouse.down()
  await page.mouse.move(-1000, 600, { steps: 10 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
}

/** The world's zoom on every frame for a while, read from its transform. */
function sampleWorldZoom(page: Page, ms: number) {
  return page.evaluate(async (duration) => {
    const world = document.querySelector<HTMLElement>('[data-oa-world]')
    const zooms: number[] = []
    const end = performance.now() + duration
    while (performance.now() < end) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      zooms.push(Number(/scale\(([^)]+)\)/u.exec(world?.style.transform ?? '')?.[1]))
    }
    return zooms
  }, ms)
}

/**
 * How far the card's middle is from the middle of the canvas the bars leave free, where the camera puts a card it aims
 * at, in screen pixels; the bars' insets are the frame's `--oa-bar-*`.
 */
async function offMiddle(page: Page, card: Locator) {
  const box = await card.boundingBox()
  if (box === null) throw new Error('No card')
  const middle = await page.locator('[data-oa-canvas]').evaluate((stage) => {
    const area = stage.getBoundingClientRect()
    const style = getComputedStyle(stage)
    const inset = (edge: string) => Number.parseFloat(style.getPropertyValue(`--oa-bar-${edge}`)) || 0
    return {
      x: area.left + inset('left') + (area.width - inset('left') - inset('right')) / 2,
      y: area.top + inset('top') + (area.height - inset('top') - inset('bottom')) / 2,
    }
  })
  return Math.hypot(box.x + box.width / 2 - middle.x, box.y + box.height / 2 - middle.y)
}

it('flies ⇧⌘2 to a far card by zooming out to no less than 50% and lands it in the middle (C9)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await sendCardFarAway(page)
  const [zooms] = await Promise.all([sampleWorldZoom(page, 1200), page.keyboard.press('Meta+Shift+Digit2')])
  expect(Math.min(...zooms)).toBeLessThan(0.95)
  expect(Math.min(...zooms)).toBeGreaterThanOrEqual(0.5)
  expect(zooms.at(-1)).toBe(1)
  expect(await offMiddle(page, card)).toBeLessThan(2)
})

it('dims the other cards on a far flight and fades the focus frame in late, with nothing left after it lands (C9)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first } = await addSecondCard(page)
  await first.locator('[data-oa-card-head]').click()
  const target = String(await first.getAttribute('data-oa-card'))
  await sendCardFarAway(page)
  const record = page.evaluate(async (targetId) => {
    const frames: { target: string | null; others: string[]; dimmedOpacity: number }[] = []
    const end = performance.now() + 1200
    while (performance.now() < end) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const all = [...document.querySelectorAll<HTMLElement>('[data-oa-card]')]
      const others = all.filter(card => card.dataset.oaCard !== targetId)
      const dimmed = others.find(card => card.dataset.oaFlight === 'dimmed')
      frames.push({
        target: all.find(card => card.dataset.oaCard === targetId)?.dataset.oaFlight ?? null,
        others: others.map(card => card.dataset.oaFlight ?? ''),
        dimmedOpacity: dimmed === undefined ? 1 : Number(getComputedStyle(dimmed).opacity),
      })
    }
    return frames
  }, target)
  const [frames] = await Promise.all([record, page.keyboard.press('Meta+Shift+Digit2')])
  const targetRoles = frames.map(frame => frame.target)
  expect(targetRoles).toContain('arriving')
  expect(targetRoles).toContain('target')
  expect(targetRoles.indexOf('arriving')).toBeLessThan(targetRoles.indexOf('target'))
  expect(frames.some(frame => frame.others.includes('dimmed'))).toBe(true)
  expect(Math.min(...frames.map(frame => frame.dimmedOpacity))).toBeLessThan(0.9)
  expect(frames.at(-1)).toMatchObject({ target: null, others: [''] })
})

it('stops a flight where it is on a wheel, and jumps with reduced motion (C9)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await sendCardFarAway(page)
  await page.keyboard.press('Meta+Shift+Digit2')
  await page.waitForTimeout(150)
  await page.mouse.move(800, 500)
  await page.mouse.wheel(0, 1)
  const stopped = await cameraOf(page)
  await page.waitForTimeout(1000)
  expect(await cameraOf(page)).toEqual(stopped)
  expect(await offMiddle(page, card)).toBeGreaterThan(100)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await sendCardFarAway(page)
  await page.keyboard.press('Meta+Shift+Digit2')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
  expect(await offMiddle(page, card)).toBeLessThan(2)
})

it('draws a ⇧⌘ + drag pan at once while a key zoom is still gliding, without sliding after it', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const world = page.locator('[data-oa-world]')
  await page.mouse.move(900, 600)
  // The pan starts inside the 220 ms glide of the key zoom.
  await page.keyboard.press('Meta+Shift+Minus')
  await page.keyboard.down('Meta')
  await page.mouse.down()
  await page.mouse.move(600, 500, { steps: 3 })
  const drawn = await world.evaluate((element) => {
    const layer = element as HTMLElement
    const shown = new DOMMatrix(getComputedStyle(layer).transform)
    const target = new DOMMatrix(layer.style.transform)
    return { transition: layer.style.transition, offset: Math.hypot(shown.e - target.e, shown.f - target.f) }
  })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  expect(drawn.transition).toBe('')
  expect(drawn.offset).toBeLessThan(0.5)
})

it('keeps the canvas still when focus lands in a card out of sight, by Tab or by script', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { second } = await addSecondCard(page)
  const chip = page.locator('[data-oa-zoom-chip]')
  const chipBefore = await chip.boundingBox()
  // Off to the right, just past the edge: the browser scrolls a box only to positive offsets, and cards within half a
  // screen of the view stay drawn (C11), so focus can still land in them.
  const lefts = await page.locator(cards).evaluateAll(elements => elements.map(element => element.getBoundingClientRect().left))
  const leftmost = Math.min(...lefts)
  const width = await page.evaluate(() => window.innerWidth)
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  await page.mouse.move(100, 800)
  await page.mouse.down()
  await page.mouse.move(100 + width + 40 - leftmost, 800, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  expect(await page.locator(cards).evaluateAll(elements => elements.every((element) => {
    const box = element.getBoundingClientRect()
    return box.right < 0 || box.left > window.innerWidth
  }))).toBe(true)
  await page.mouse.click(800, 500)
  for (let press = 0; press < 12; press += 1) await page.keyboard.press('Tab')
  await second.locator(editor).evaluate((element) => { (element as HTMLElement).focus() })
  const scrolled = await page.locator('[data-oa-canvas]').evaluate((stage) => {
    const moved: string[] = []
    for (let box: Element | null = stage; box !== null; box = box.parentElement) {
      if (box.scrollLeft !== 0 || box.scrollTop !== 0) moved.push(box.tagName + ' ' + String(box.scrollLeft) + ',' + String(box.scrollTop))
    }
    return moved
  })
  expect(scrolled).toEqual([])
  expect(await chip.boundingBox()).toEqual(chipBefore)
})

it('pans with ⇧⌘ from a chat card\'s header and title, and rests a trackpad pinch at exactly 100% within 3%', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  const placeOf = () => card.evaluate((element: HTMLElement) => ({ x: element.offsetLeft, y: element.offsetTop }))
  const place = await placeOf()
  const head = await headerPoint(card)
  const title = await card.locator('[data-oa-card-head] [class*="title"]').first().boundingBox()
  if (!title) throw new Error('No card title')
  for (const start of [head, { x: title.x + 4, y: title.y + title.height / 2 }]) {
    const before = await cameraOf(page)
    await page.mouse.move(start.x, start.y)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(start.x + 50, start.y + 30, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    expect((await cameraOf(page)).transform).not.toBe(before.transform)
    expect(await placeOf()).toEqual(place)
  }
  // A trackpad pinch is a ⌃ + wheel of small pixel steps; 0.97 to 1.03 shows exactly 100%.
  const scaleOf = async () => Number(/scale\((?<zoom>[^)]+)\)/u.exec((await cameraOf(page)).transform)?.groups?.zoom)
  await page.mouse.move(800, 500)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 5)
  await expect.poll(scaleOf).toBeCloseTo(Math.exp(-0.05), 4)
  await page.mouse.wheel(0, -3)
  await expect.poll(scaleOf).toBe(1)
  await page.mouse.wheel(0, -3)
  await expect.poll(scaleOf).toBe(1)
  await page.mouse.wheel(0, -3)
  await expect.poll(scaleOf).toBeCloseTo(Math.exp(0.04), 4)
  await page.keyboard.up('Control')
})

/** Longer than the gap between two events of one gesture (gesture-hints.ts GESTURE_GAP_MS). */
const GESTURE_PAUSE_MS = 500

it('does nothing for a plain wheel or a plain drag on the empty canvas, and says so the first 3 times only', async () => {
  const { page } = await openCanvas()
  const before = await cameraOf(page)
  const hint = page.locator('[data-oa-toast="hint"]')
  await page.mouse.move(700, 500)
  await page.mouse.wheel(0, 300)
  await expect.poll(() => hint.innerText()).toContain('⇧⌘ + drag to pan · ⇧⌘ + scroll to zoom')
  expect(await hint.innerText()).toContain('Scrolling on empty canvas does not move it')
  // Each a gesture of its own: wheels closer than a gesture's gap are one time (审查 2.2).
  for (let wheel = 0; wheel < 4; wheel += 1) {
    await page.waitForTimeout(GESTURE_PAUSE_MS)
    await page.mouse.wheel(0, 300)
  }
  expect(await cameraOf(page)).toEqual(before)
  expect(await page.evaluate(() => localStorage.getItem('openatelier.canvas.hint.wheel-blank'))).toBe('3')
  await page.mouse.move(600, 400)
  await page.mouse.down()
  await page.mouse.move(760, 520, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => hint.innerText()).toContain('Dragging empty canvas does not pan')
  expect(await cameraOf(page)).toEqual(before)
  await hint.waitFor({ state: 'detached', timeout: 4000 })
})

function showUndo(page: Page, ms: number) {
  return page.evaluate((shownMs) => { window.__OA_PROBE__.showUndo('Closed 1 card', shownMs) }, ms)
}

function timesUndone(page: Page) {
  return page.evaluate(() => window.__OA_UNDONE__)
}

it('holds the undo bar while the pointer is on it, undoes once, and closes on × (G3)', async () => {
  const { page } = await openCanvas()
  const bar = page.locator('[data-oa-toast="undo"]')
  await showUndo(page, 1500)
  await bar.waitFor()
  const box = await bar.boundingBox()
  const viewport = page.viewportSize()
  // 18 above the bottom bar, which the default puts the zoom chip on (S11 1.1, 1.8).
  expect(box === null || viewport === null ? undefined : Math.round(viewport.height - box.y - box.height)).toBe(36 + 18)
  expect(box === null || viewport === null ? undefined : Math.round(box.x + box.width / 2)).toBe((viewport?.width ?? 0) / 2)
  await bar.hover()
  await page.waitForTimeout(2200)
  await expect.poll(() => bar.count()).toBe(1)
  await page.mouse.move(700, 300)
  await bar.waitFor({ state: 'detached', timeout: 3000 })
  await showUndo(page, 6000)
  await bar.getByRole('button', { name: 'Undo' }).click()
  await bar.waitFor({ state: 'detached' })
  expect(await timesUndone(page)).toBe(1)
  await showUndo(page, 6000)
  await bar.getByRole('button', { name: 'Dismiss' }).click()
  await bar.waitFor({ state: 'detached' })
  expect(await timesUndone(page)).toBe(0)
})

it('grows the confirmation from its anchor with neither answer picked when it deletes, the answer picked otherwise, keeps Tab inside, and answers no on Esc or outside (G3, S14 图 08)', async () => {
  const { page } = await openCanvas()
  const dialog = page.getByRole('alertdialog')
  const anchor = { x: 1200, y: 60, width: 120, height: 28 }
  const ask = (align: 'start' | 'end', at = anchor) => page.evaluate(([where, side]) => {
    window.__OA_PROBE__.ask({
      title: 'Delete “Canvas 2”?', warning: true, body: 'Its cards go too.', confirmLabel: 'Delete', danger: true, anchor: where, align: side,
      itemsTitle: 'Still running', items: [{ label: 'Chat A', where: 'Canvas 2', state: 'Replying', tone: 'attention', after: 'will stop' }],
    })
  }, [at, align] as const)
  const answer = () => page.evaluate(() => window.__OA_ANSWER__)
  // A button's own word, without the key it says.
  const focused = () => page.evaluate(() => document.activeElement?.firstChild?.textContent)
  await ask('end')
  await dialog.waitFor()
  const box = await dialog.boundingBox()
  expect(box === null ? undefined : [Math.round(box.x + box.width), Math.round(box.y)]).toEqual([1320, 94])
  // Neither answer has the keyboard or says a key, and both are as wide.
  expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('alertdialog')
  const answers = await dialog.getByRole('button').evaluateAll((buttons: HTMLElement[]) => buttons.map(button => ({ text: button.innerText, width: button.offsetWidth })))
  expect(answers.map(({ text }) => text)).toEqual(['Cancel', 'Delete'])
  expect(answers[0]?.width).toBe(answers[1]?.width)
  await page.keyboard.press('Enter')
  expect(await dialog.count()).toBe(1)
  await page.keyboard.press('Tab')
  expect(await focused()).toBe('Cancel')
  await page.keyboard.press('Tab')
  expect(await focused()).toBe('Delete')
  await page.keyboard.press('Tab')
  expect(await focused()).toBe('Cancel')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  expect(await answer()).toBe(false)
  await ask('start', { x: 40, y: 960, width: 80, height: 24 })
  await dialog.waitFor()
  const above = await dialog.boundingBox()
  expect(above === null ? undefined : [Math.round(above.x), Math.round(above.y + above.height)]).toEqual([40, 954])
  await page.mouse.click(700, 300)
  await dialog.waitFor({ state: 'detached' })
  expect(await answer()).toBe(false)
  await ask('end')
  await dialog.getByRole('button', { name: 'Delete' }).click()
  await dialog.waitFor({ state: 'detached' })
  expect(await answer()).toBe(true)
  // A question that loses nothing gives the answer the keyboard and says ↩ on it: ↩ answers yes.
  await page.evaluate((where) => {
    window.__OA_PROBE__.ask({ title: 'Switch?', confirmLabel: 'Switch', danger: false, anchor: where, align: 'end' })
  }, anchor)
  await dialog.waitFor()
  await expect.poll(focused).toBe('Switch')
  expect(await dialog.getByRole('button', { name: 'Switch' }).innerText()).toBe('Switch↩')
  await page.keyboard.press('Enter')
  await dialog.waitFor({ state: 'detached' })
  expect(await answer()).toBe(true)
})

it('draws the snap guides in the secondary teal, without a glow, while a card is moved (G7)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { second } = await addSecondCard(page)
  const head = await headerPoint(second)
  await page.mouse.move(head.x, head.y)
  await page.mouse.down()
  await page.mouse.move(head.x + 30, head.y + 2, { steps: 6 })
  const line = page.locator('[data-oa-guides] [data-guide="horizontal"], [data-oa-guides] [data-guide="vertical"]').first()
  await line.waitFor()
  const look = await line.evaluate((element) => {
    const style = getComputedStyle(element)
    return { background: style.backgroundColor, glow: style.boxShadow }
  })
  await page.mouse.up()
  expect(look).toEqual({ background: 'rgb(86, 182, 194)', glow: 'none' })
})

it('opens the search panel with ⇧⌘F at the top centre, matches pinyin first letters, turns tabs with Tab and opens a row (E4)', async () => {
  const { page } = await openCanvas()
  await page.evaluate(() => {
    const probe = window.__OA_PROBE__
    probe.searchTab('Notes', ['修登录被踢出', 'Deploy notes'])
    probe.searchTab('Files', ['登录页'])
  })
  const panel = page.locator('[data-oa-search]')
  const input = panel.locator('input')
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  // The panel scales in for 160ms; measure where it lands.
  await panel.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
  const box = await panel.boundingBox()
  const viewport = page.viewportSize()
  expect(box === null ? undefined : [Math.round(box.y), Math.round(box.width), Math.round(box.x + box.width / 2)])
    .toEqual([52, 640, (viewport?.width ?? 0) / 2])
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('INPUT')
  await panel.getByRole('tab', { name: 'Notes', exact: true }).click()
  await input.fill('dl')
  const rows = panel.locator('[data-oa-search-row]')
  await expect.poll(() => rows.allInnerTexts()).toEqual(['修登录被踢出', 'Deploy notes'])
  expect(await rows.first().locator('mark').innerText()).toBe('登录')
  await page.keyboard.press('Tab')
  await expect.poll(() => panel.locator('[role="tab"][aria-selected="true"]').innerText()).toBe('Files')
  expect(await input.inputValue()).toBe('dl')
  await expect.poll(() => rows.allInnerTexts()).toEqual(['登录页'])
  await page.keyboard.press('Enter')
  await panel.waitFor({ state: 'detached' })
  expect(await page.evaluate(() => window.__OA_OPENED__)).toEqual([['Files0', 'newCard']])
})

it('opens and closes search from its bar button, closes it on Esc and outside, and leaves ⌘F to the tab (E4)', async () => {
  const { page } = await openCanvas()
  // The search is on no bar by default (S11 1.1, 主人 12-19): put it on the top row first.
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).waitFor()
  await placeBarButtons(page, [['Search', 'Top']])
  await page.evaluate(() => { window.__OA_PROBE__.searchTab('Files', ['登录页']) })
  const panel = page.locator('[data-oa-search]')
  const button = page.locator('[data-oa-search-opener]')
  await button.click()
  await panel.waitFor()
  expect(await button.getAttribute('aria-pressed')).toBe('true')
  await button.click()
  await panel.waitFor({ state: 'detached' })
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await page.mouse.click(700, 700)
  await panel.waitFor({ state: 'detached' })
  // ⌘F (⌥⌘F on the web) goes to the focused tab; no tab takes it here, so nothing opens.
  await page.keyboard.press('Meta+Alt+KeyF')
  await page.waitForTimeout(300)
  expect(await panel.count()).toBe(0)
})

it('lists the open Sessions and the cards, focused last first, and goes to the card chosen (E4 第二合)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'search me')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const { first, second } = await addSecondCard(page)
  const panel = page.locator('[data-oa-search]')
  const rows = panel.locator('[data-oa-search-row]')
  const shownTab = panel.locator('[role="tab"][aria-selected="true"]')
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  expect(await panel.getByRole('tab').allInnerTexts()).toEqual(['Chat', 'Cards', 'Commands'])
  // Every open conversation card's Session is listed, the new one nothing was sent in yet too, named as its tab is.
  await expect.poll(() => shownTab.innerText()).toBe('Chat')
  await expect.poll(() => rows.allInnerTexts()).toEqual([expect.stringContaining('New session'), expect.stringContaining(reply)])
  await page.keyboard.press('Tab')
  await expect.poll(() => shownTab.innerText()).toBe('Cards')
  const [firstId, secondId] = [await first.getAttribute('data-oa-card'), await second.getAttribute('data-oa-card')]
  await expect.poll(() => rows.evaluateAll(list => list.map(row => row.getAttribute('data-oa-search-row'))))
    .toEqual([`card:${secondId}`, `card:${firstId}`])
  await expect.poll(() => rows.first().innerText()).toContain('Current')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await panel.waitFor({ state: 'detached' })
  await expect.poll(() => page.locator(cards + '[data-focused]').getAttribute('data-oa-card')).toBe(firstId)
})

it('asks where a Session open already goes, opens it in a new card, and goes to the card chosen (E4 第三合)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'choose me')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  // Cards are told apart by id: their order in the page is not their order on the canvas.
  const firstCard = await page.locator(cards).first().getAttribute('data-oa-card')
  const panel = page.locator('[data-oa-search]')
  const chooser = page.locator('[data-oa-search-chooser]')
  const places = chooser.locator('[data-oa-search-choice]')
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await expect.poll(() => panel.locator('[data-oa-search-row]').count()).toBe(1)
  expect(await panel.locator('[class*="footerAction"]').innerText()).toBe('↩ Already open — choose where')
  // What ↩ does starts with the action's icon (S12: two cards for 已经开着).
  expect(await panel.locator('[class*="footerAction"] [data-oa-icon]').getAttribute('data-oa-icon')).toBe('sync-cards')
  await page.keyboard.press('Enter')
  await chooser.waitFor()
  for (const element of [panel, chooser]) {
    await element.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
  }
  // To the right of the panel, top aligned, 12 apart, 340 wide; one place, then「新建卡片打开」.
  const [panelBox, chooserBox] = [await panel.boundingBox(), await chooser.boundingBox()]
  expect(chooserBox === null || panelBox === null ? undefined : [
    Math.round(chooserBox.x - panelBox.x - panelBox.width), Math.round(chooserBox.y), Math.round(chooserBox.width),
  ]).toEqual([12, 52, 340])
  expect(await chooser.evaluate(node => getComputedStyle(node).borderTopLeftRadius)).toBe('8px')
  expect(await places.count()).toBe(2)
  expect((await places.first().boundingBox())?.height).toBe(40)
  expect(await places.first().innerText()).toContain('In sight')
  expect(await places.last().innerText()).toContain('Open in a new card')
  expect(await places.last().innerText()).toContain('Beside the focused card')
  await page.keyboard.press('Escape')
  await chooser.waitFor({ state: 'detached' })
  expect(await panel.count()).toBe(1)
  await page.keyboard.press('Enter')
  await chooser.waitFor()
  await page.keyboard.press('Digit2')
  await panel.waitFor({ state: 'detached' })
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  // The new card opens right of the focused one, top edges aligned, 12 apart (K10).
  const placed = await page.locator(cards).evaluateAll(list => list.map((card) => {
    const element = card as HTMLElement
    return { id: element.dataset.oaCard, x: element.offsetLeft, y: element.offsetTop, w: element.offsetWidth }
  }))
  const left = placed.find(card => card.id === firstCard)
  const right = placed.find(card => card.id !== firstCard)
  expect(right === undefined || left === undefined ? undefined : [right.x - left.x - left.w, right.y - left.y]).toEqual([12, 0])
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  expect(await panel.locator('[class*="footerAction"]').innerText()).toBe('↩ 2 on this canvas — choose where')
  await page.keyboard.press('Enter')
  await expect.poll(() => places.count()).toBe(3)
  expect(await chooser.innerText()).toContain('Cards open here: 2')
  await page.locator('[data-oa-search-choice="0"]').click()
  await panel.waitFor({ state: 'detached' })
  await expect.poll(() => page.locator(cards + '[data-focused]').getAttribute('data-oa-card')).toBe(firstCard)
  // With no card focused, the new card opens in the middle of the view outside the bars (S12 一, K13 ①).
  const stage = await page.locator('[data-oa-canvas]').boundingBox()
  const topBar = await page.locator('[data-oa-bar="top"]').boundingBox()
  const [rightBar, bottomBar] = [await page.locator('[data-oa-bar="right"]').boundingBox(), await page.locator('[data-oa-bar="bottom"]').boundingBox()]
  if (stage === null || topBar === null || rightBar === null || bottomBar === null) throw new Error('no canvas')
  // What the bars leave of the view: under the top row, left of the right bar, above the bottom bar.
  const usableTop = topBar.y + topBar.height
  const usable = { left: stage.x, right: rightBar.x, top: usableTop, bottom: bottomBar.y }
  await page.mouse.click(stage.x + 40, stage.y + stage.height - 60)
  await expect.poll(() => page.locator(cards + '[data-focused]').count()).toBe(0)
  const shown = new Set(await page.locator(cards).evaluateAll(list => list.map(card => (card as HTMLElement).dataset.oaCard)))
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await page.keyboard.press('Enter')
  await expect.poll(() => places.count()).toBe(3)
  await page.keyboard.press('Digit3')
  await panel.waitFor({ state: 'detached' })
  await expect.poll(() => page.locator(cards).count()).toBe(3)
  const added = await page.locator(cards).evaluateAll(list => list.map(card => (card as HTMLElement).dataset.oaCard))
  const newCard = page.locator(`[data-oa-card="${String(added.find(id => !shown.has(id)))}"]`)
  await expect.poll(async () => {
    const box = await newCard.boundingBox()
    // How far the card's middle is from the view's, in whole pixels either way.
    return box === null ? undefined : [
      Math.abs(Math.round(box.x + box.width / 2 - (usable.left + usable.right) / 2)),
      Math.abs(Math.round(box.y + box.height / 2 - (usable.top + usable.bottom) / 2)),
    ]
  }).toEqual([0, 0])
})

it('hands ⌘F to the focused tab that takes it, and opens no panel for it (E4 第三合, S12 一.3)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.evaluate(() => { window.__OA_PROBE__.findInFocused() })
  // ⌘F on the desktop is ⌥⌘F on the web.
  await page.keyboard.press('Meta+Alt+KeyF')
  await expect.poll(() => page.evaluate(() => window.__OA_FOUND__)).toBe(1)
  expect(await page.locator('[data-oa-search]').count()).toBe(0)
})

it('runs a command from the commands tab, and asks which canvas for 切换画布 in the panel (E4 第二合)', async () => {
  const { page } = await openCanvas()
  const panel = page.locator('[data-oa-search]')
  const input = panel.locator('input')
  const rows = panel.locator('[data-oa-search-row]')
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await panel.getByRole('tab', { name: 'Commands', exact: true }).click()
  await input.fill('zoom canvas in')
  await expect.poll(() => rows.first().innerText()).toContain('Zoom canvas in')
  const before = await cameraOf(page)
  await page.keyboard.press('Enter')
  await panel.waitFor({ state: 'detached' })
  await expect.poll(async () => (await cameraOf(page)).zoom).not.toBe(before.zoom)
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  // The panel opens on the tab used last, with its text.
  expect(await input.inputValue()).toBe('zoom canvas in')
  await input.fill('switch canvas')
  await expect.poll(() => rows.first().innerText()).toContain('Switch canvas')
  await page.keyboard.press('Enter')
  await expect.poll(() => panel.locator('[class*="crumb"]').first().innerText()).toBe('Switch canvas')
  expect(await panel.getByRole('tab').count()).toBe(0)
  await expect.poll(() => rows.allInnerTexts()).toEqual([expect.stringContaining('Canvas 1')])
  await page.keyboard.press('Backspace')
  await expect.poll(() => panel.getByRole('tab').count()).toBe(3)
  expect(await input.inputValue()).toBe('switch canvas')
})

it('asks which mode for 换画布模式… in the panel under what the canvas is now, each with what it does, the current one marked, and switches; bound to no key (C8, S14 三, S12 图 07)', async () => {
  const { page } = await openCanvas()
  const panel = page.locator('[data-oa-search]')
  const rows = panel.locator('[data-oa-search-row]')
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await panel.getByRole('tab', { name: 'Commands', exact: true }).click()
  await panel.locator('input').fill('change canvas mode')
  await expect.poll(() => rows.first().innerText()).toContain('Change canvas mode…')
  await page.keyboard.press('Enter')
  await expect.poll(() => panel.locator('[class*="crumb"]').first().innerText()).toBe('Change canvas mode')
  expect(await panel.locator('input').getAttribute('placeholder')).toBeNull()
  expect(await panel.locator('[data-oa-search-heading]').innerText()).toContain('Now Infinite canvas')
  await expect.poll(() => rows.allInnerTexts()).toEqual([
    expect.stringContaining('Infinite canvas'), expect.stringContaining('Grow right'),
    expect.stringContaining('Grow down'), expect.stringContaining('One screen'),
  ])
  expect(await rows.first().innerText()).toContain('Now')
  expect(await rows.nth(1).innerText()).toContain('Grows right only, as tall as the window')
  await rows.nth(3).click()
  await panel.waitFor({ state: 'detached' })
  const chip = page.locator('[data-oa-zoom-chip]')
  await expect.poll(() => chip.getAttribute('aria-label')).toBe('Zoom fixed at 100%')
})

it('lists no command the canvas has no use for in the commands tab, and 在本地打开 there without a key (画布交互规格 6.5, C3)', async () => {
  const { page } = await openCanvas()
  const panel = page.locator('[data-oa-search]')
  const rows = panel.locator('[data-oa-search-row]')
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await panel.getByRole('tab', { name: 'Commands', exact: true }).click()
  await expect.poll(() => rows.count()).toBeGreaterThan(10)
  const listed = await rows.evaluateAll(items => items.map(item => item.getAttribute('data-oa-search-row')))
  // Gone with the DSH sidebar, panes and directory picker the canvas has none of: not listed, not even greyed out.
  for (const gone of ['session.search', 'workspace.add', 'sidebar.right.toggle', 'pane.split', 'pane.fullscreen.toggle']) {
    expect(listed).not.toContain(gone)
  }
  expect(listed).toContain('workspace.openLocal')
  expect(await panel.locator('[data-oa-search-row="workspace.openLocal"] kbd').count()).toBe(0)
})

it('opens the Sessions panel off the top row against the left edge, in a card\'s material, with the cursor in the filter, and closes it on Esc, × or outside (E2)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'panel record')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const sessions = await sessionsButton(page)
  await sessions.click()
  const panel = page.getByRole('region', { name: 'Sessions', exact: true })
  const filter = panel.getByRole('searchbox', { name: 'Find sessions' })
  await expect.poll(() => filter.evaluate(element => element === document.activeElement)).toBe(true)
  const geometry = await panel.evaluate((element) => {
    const box = element.getBoundingClientRect()
    // No scrim: a point beside the panel still reaches the canvas.
    const beside = document.elementFromPoint(box.right + 40, box.top + 40)
    return {
      left: box.left, top: box.top, width: box.width, bottom: window.innerHeight - box.bottom,
      shadow: getComputedStyle(element).boxShadow, besideCanvas: beside?.closest('[data-oa-canvas]') !== null,
    }
  })
  // S11 1.5: hangs off the top row (40 + 4), 8 from the window edge on the button's side, down to 12 from the bottom.
  expect([geometry.left, geometry.top, geometry.width, geometry.bottom]).toEqual([8, 44, 392, 12])
  expect(geometry.shadow).toContain('0px 6px 20px')
  expect(geometry.besideCanvas).toBe(true)
  expect(await sessions.getAttribute('aria-pressed')).toBe('true')
  // One workspace group holding the conversation; the state tabs count it.
  const group = panel.getByRole('group', { name: 'Default workspace' })
  await group.locator('[data-session-row]').first().waitFor()
  expect(await panel.getByRole('button', { name: /^All/u }).getAttribute('aria-pressed')).toBe('true')
  // The pin is always there and not usable until the session list card exists.
  expect(await panel.getByRole('button', { name: 'Pin to canvas' }).getAttribute('aria-disabled')).toBe('true')
  // A folded group stays folded when the panel opens again.
  await group.getByRole('button', { expanded: true }).click()
  expect(await group.locator('[data-session-row]').count()).toBe(0)
  await page.keyboard.press('Escape')
  await sessions.click()
  expect(await group.getByRole('button', { expanded: false }).count()).toBe(1)
  expect(await group.locator('[data-session-row]').count()).toBe(0)
  await group.getByRole('button', { expanded: false }).click()
  await group.locator('[data-session-row]').first().waitFor()
  await filter.focus()
  await page.keyboard.insertText('no such session')
  await panel.getByText('No session matches "no such session"', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await expect.poll(() => sessions.evaluate(element => element === document.activeElement)).toBe(true)
  await sessions.click()
  await panel.waitFor()
  await page.mouse.click(900, 600)
  await panel.waitFor({ state: 'detached' })
  await sessions.click()
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await panel.waitFor({ state: 'detached' })
})

it('opens a session from the Sessions panel beside the focused card, or brings its card on this canvas back into view (L5)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'stays on the canvas')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  // The stage orders cards by UUID, so the first card is held by its id.
  const homeId = await page.locator(cards).getAttribute('data-oa-card') ?? ''
  const home = page.locator('[data-oa-card="' + homeId + '"]')
  await home.locator('[data-oa-card-head]').getByRole('button', { name: 'Add another tab', exact: true }).click()
  await page.getByText('Chat', { exact: true }).click()
  await say(page, 'leaves the canvas')
  await home.locator('p').filter({ hasText: reply }).filter({ visible: true }).waitFor()
  // Closing the tab drops the component, so the session is no longer on this canvas; its card stays focused.
  await page.keyboard.press('Meta+Alt+KeyW')
  // One tab left draws as the card's title row, not a tab strip.
  await expect.poll(() => home.getByRole('tab').count()).toBeLessThan(2)
  const worldRect = (card: Locator) => card.evaluate((element: HTMLElement) =>
    ({ x: element.offsetLeft, y: element.offsetTop, w: element.offsetWidth }))
  const origin = await worldRect(home)
  const panel = page.getByRole('region', { name: 'Sessions', exact: true })
  const rows = panel.locator('[data-session-row]')
  const openFromPanel = async (row: Locator) => {
    await (await sessionsButton(page)).click()
    await rows.nth(1).waitFor()
    await row.click()
    await panel.waitFor({ state: 'detached' })
  }
  const chordDrag = async (fromX: number, toX: number) => {
    await page.mouse.move(fromX, 900)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(toX, 900, { steps: 12 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
  }
  // With the card in the middle of the screen a free spot in view would be on its left; beside it is on its right.
  await chordDrag(300, 900)
  await openFromPanel(rows.filter({ hasNot: page.getByLabel('On this canvas') }))
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const opened = page.locator('[data-oa-card]:not([data-oa-card="' + homeId + '"])')
  expect(await worldRect(opened)).toMatchObject({ x: origin.x + origin.w + 12, y: origin.y })
  await opened.locator(focus).waitFor()
  // Pan the first card out of sight, then open its session again: the camera brings that card back, no third card.
  await chordDrag(1500, 100)
  const isInView = (card: Locator) => card.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return box.left >= 0 && box.right <= window.innerWidth && box.top >= 0 && box.bottom <= window.innerHeight
  })
  expect(await isInView(home)).toBe(false)
  // Both sessions are on the canvas now; the one not marked current is the first card's.
  await openFromPanel(panel.locator('[data-session-row][aria-current="false"]'))
  await expect.poll(() => isInView(home)).toBe(true)
  await home.locator(focus).waitFor()
  expect(await page.locator(cards).count()).toBe(2)
})

it('keeps the focused card through a ⇧⌘ pan from anywhere: header, tab, its ×, buttons, body, edge, empty canvas (owner 2026-12-17)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  await second.locator('[data-oa-card-head]').getByRole('button', { name: 'Add another tab', exact: true }).click()
  await page.getByText('Chat', { exact: true }).click()
  await second.locator(focus).waitFor()
  await expect.poll(() => second.getByRole('tab').count()).toBe(2)
  const focusedCards = () => page.locator('[data-oa-card][data-focused]').evaluateAll(elements =>
    elements.map(element => element.getAttribute('data-oa-card')))
  const metaDragFrom = async (start: Locator) => {
    const box = await start.boundingBox()
    if (!box) throw new Error('No place to start the pan')
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.move(from.x, from.y)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(from.x + 90, from.y + 40, { steps: 10 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
    // Back again from the empty canvas below the cards, so the next start is where it was.
    await page.mouse.move(800, 900)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(710, 860, { steps: 10 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
  }
  const starts: [string, Locator][] = [
    ['header blank', second.locator('[data-oa-card-head] > [class*="grow"]')],
    ['tab', second.getByRole('tab').first()],
    ['tab ×', second.getByRole('button', { name: 'Close tab' }).first()],
    ['pin', second.getByRole('button', { name: 'Pin to screen' })],
    ['close', second.getByRole('button', { name: 'Close card' })],
    ['body', second.locator('[data-composer-input]')],
    ['edge', second.locator('[data-edge="e"]')],
    ['empty canvas', page.locator('[data-oa-canvas]')],
  ]
  await first.locator(editor).click()
  const focusedId = await first.getAttribute('data-oa-card')
  await expect.poll(focusedCards).toEqual([focusedId])
  for (const [name, start] of starts.filter(([name]) => name !== 'empty canvas')) {
    await metaDragFrom(start)
    expect(await focusedCards(), name).toEqual([focusedId])
    expect(await page.locator(cards).count(), name).toBe(2)
    expect(await second.getByRole('tab').count(), name).toBe(2)
    expect(await second.getAttribute('data-pinned'), name).toBeNull()
  }
  // With no card focused, a ⇧⌘ pan from a card brings no focus with it.
  await page.mouse.click(800, 900)
  expect(await focusedCards()).toEqual([])
  for (const [name, start] of starts) {
    await metaDragFrom(start)
    expect(await focusedCards(), name).toEqual([])
  }
})

it('pans with ⇧⌘ + left drag across a real chat card and from inside it', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  const world = page.locator('[data-oa-world]')
  const offset = () => world.evaluate((element: HTMLElement) => {
    const transform = new DOMMatrix(getComputedStyle(element).transform)
    return { x: Math.round(transform.e), y: Math.round(transform.f) }
  })
  const box = await card.boundingBox()
  if (!box) throw new Error('No chat card')
  const chordDrag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y)
    await page.keyboard.down('Shift')
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 16 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await page.keyboard.up('Shift')
  }
  const start = await offset()
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await chordDrag(center, { x: center.x + 150, y: center.y - 60 })
  const fromInside = await offset()
  expect({ dx: fromInside.x - start.x, dy: fromInside.y - start.y }).toEqual({ dx: 150, dy: -60 })
  const moved = await card.boundingBox()
  if (!moved) throw new Error('No panned card')
  const middle = moved.y + moved.height / 2
  await chordDrag({ x: moved.x + moved.width + 120, y: middle }, { x: moved.x + 40, y: middle + 20 })
  const crossed = await offset()
  expect({ dx: crossed.x - fromInside.x, dy: crossed.y - fromInside.y }).toEqual({ dx: -Math.round(moved.width + 80), dy: 20 })
  expect(await page.evaluate(() => document.getSelection()?.toString() ?? '')).toBe('')
})

it('pans and zooms only with ⇧⌘ (owner 2026-12-18): ⌘ alone drags and wheels move no canvas; ⇧⌘ + wheel zooms around the pointer over a card, ⇧⌘ + drag pans', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  const box = await card.boundingBox()
  if (!box) throw new Error('No chat card')
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const blank = { x: 1500, y: 900 }
  const dragHolding = async (keys: readonly string[], from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y)
    for (const key of keys) await page.keyboard.down(key)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 12 })
    await page.mouse.up()
    for (const key of [...keys].reverse()) await page.keyboard.up(key)
  }
  const wheelHolding = async (keys: readonly string[], at: { x: number; y: number }, deltaY: number) => {
    await page.mouse.move(at.x, at.y)
    for (const key of keys) await page.keyboard.down(key)
    await page.mouse.wheel(0, deltaY)
    for (const key of [...keys].reverse()) await page.keyboard.up(key)
  }
  const before = await cameraOf(page)
  expect(before.zoom).toBe('100%')

  // ⌘ without ⇧: a drag from the empty canvas and one from inside the card, then a wheel on each.
  await dragHolding(['Meta'], blank, { x: blank.x - 200, y: blank.y - 100 })
  await dragHolding(['Meta'], center, { x: center.x + 150, y: center.y - 60 })
  await wheelHolding(['Meta'], blank, -100)
  await wheelHolding(['Meta'], center, -100)
  // Give a pan or a zoom that should not happen the time to show.
  await page.waitForTimeout(300)
  expect(await cameraOf(page)).toEqual(before)
  expect(await page.locator('[data-oa-canvas]').getAttribute('data-panning')).toBeNull()

  // ⇧⌘ + wheel over the card: one 10% step around the pointer, so the card's middle stays under it.
  await wheelHolding(['Shift', 'Meta'], center, -100)
  await expect.poll(async () => (await cameraOf(page)).zoom).toBe('110%')
  const zoomed = await card.boundingBox()
  if (!zoomed) throw new Error('No zoomed card')
  expect(zoomed.x + zoomed.width / 2).toBeCloseTo(center.x, 0)
  expect(zoomed.y + zoomed.height / 2).toBeCloseTo(center.y, 0)

  // ⇧⌘ + drag from the empty canvas pans by the pointer's move.
  const beforePan = await card.boundingBox()
  if (!beforePan) throw new Error('No card before the pan')
  await dragHolding(['Shift', 'Meta'], blank, { x: blank.x - 200, y: blank.y - 100 })
  await expect.poll(async () => {
    const panned = await card.boundingBox()
    return panned && { dx: Math.round(panned.x - beforePan.x), dy: Math.round(panned.y - beforePan.y) }
  }).toEqual({ dx: -200, dy: -100 })
})

it('opens the canvas menu with Enter and Space and renames a canvas from a right click', async () => {
  const { page } = await openCanvas()
  const button = page.locator('[data-oa-canvas-button]')
  const menu = page.locator('[data-oa-canvas-menu]')
  for (const key of ['Enter', 'Space']) {
    await button.press(key)
    await expect.poll(() => button.getAttribute('aria-expanded')).toBe('true')
    await expect.poll(() => menu.isVisible()).toBe(true)
    await page.keyboard.press('Escape')
    await expect.poll(() => menu.count()).toBe(0)
    expect(await button.getAttribute('aria-expanded')).toBe('false')
  }
  await button.click({ button: 'right' })
  const row = menu.locator('[data-oa-canvas-row]').first()
  await row.hover()
  await row.getByRole('button', { name: /^More for/u }).click()
  await page.getByRole('menuitem', { name: /^Rename and recolor/u }).click()
  const field = page.locator('[data-oa-canvas-naming]').getByRole('textbox')
  expect(await field.inputValue()).toBe('Canvas 1')
  await field.fill('Release Notes')
  await field.press('Enter')
  await expect.poll(() => button.innerText()).toBe('Release Notes')
  expect(await button.getAttribute('aria-label')).toBe('Canvas: Release Notes')
})

it('opens the canvas menu from the canvas button: 40-high rows, the shown one checked, the default tagged; a row switches, its 「⋯」 deletes (C7, S13 一、二)', async () => {
  const { page } = await openCanvas()
  const button = page.locator('[data-oa-canvas-button]')
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  await page.mouse.move(900, 600)
  await page.keyboard.press('Shift+Meta+KeyE')
  await button.filter({ hasText: 'Canvas 2' }).waitFor()
  // Made by a key: the button flashes once, 600ms (S13 一).
  expect(await button.locator('[data-oa-flash]').evaluate(flash => flash.getAnimations().map(animation => animation.effect?.getTiming().duration)))
    .toEqual([600])

  await button.click()
  const menu = page.locator('[data-oa-canvas-menu]')
  await menu.waitFor()
  expect(await button.getAttribute('aria-expanded')).toBe('true')
  const menuBox = await menu.boundingBox()
  expect(menuBox && { x: menuBox.x, y: menuBox.y, width: menuBox.width }).toEqual({ x: 84, y: 40, width: 316 })
  const rows = menu.locator('[data-oa-canvas-row]')
  const rowsOf = () => rows.evaluateAll(list => list.map(row => ({
    text: (row as HTMLElement).innerText.split('\n').map(line => line.trim()).filter(Boolean),
    shown: row.hasAttribute('data-shown'),
    picked: row.getAttribute('aria-selected'),
    height: Math.round(row.getBoundingClientRect().height),
  })))
  expect(await rowsOf()).toEqual([
    { text: ['Canvas 1', 'Default', '0 cards · Infinite canvas'], shown: false, picked: 'false', height: 40 },
    { text: ['Canvas 2', '0 cards · Infinite canvas'], shown: true, picked: 'true', height: 40 },
  ])

  // The default canvas's 「⋯」: its menu opens beside the canvas menu, level with the row, delete greyed out.
  const first = rows.nth(0)
  await first.hover()
  expect((await rowsOf())[0]?.picked).toBe('true')
  await first.getByRole('button', { name: /^More for/u }).click()
  const deleteItem = page.getByRole('menuitem', { name: /^Delete canvas/u })
  await deleteItem.waitFor()
  const [rowBox, rowMenuBox] = [await first.boundingBox(), await page.getByRole('menu').boundingBox()]
  const rowMenuAt = rowMenuBox && rowBox && menuBox
    && { x: Math.round(rowMenuBox.x - (menuBox.x + menuBox.width)), y: Math.round(rowMenuBox.y - rowBox.y) }
  expect(rowMenuAt).toEqual({ x: 4, y: 0 })
  expect(await deleteItem.isDisabled()).toBe(true)
  expect(await deleteItem.innerText()).toContain('Default canvas stays')
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })

  // Another canvas's 「⋯」 asks before deleting, growing from the canvas button; the canvas menu goes.
  await menu.waitFor()
  await rows.nth(1).hover()
  await rows.nth(1).getByRole('button', { name: /^More for/u }).click()
  expect(await page.getByRole('menuitem', { name: /^Delete canvas/u }).innerText()).toContain('Asks first')
  await page.getByRole('menuitem', { name: /^Delete canvas/u }).click()
  const confirm = page.locator('[data-oa-confirm]')
  await confirm.waitFor()
  // The canvas menu fades out in the shared menus' close (100ms) as the question grows in.
  await expect.poll(() => menu.count()).toBe(0)
  const [confirmBox, buttonBox] = [await confirm.boundingBox(), await button.boundingBox()]
  expect(confirmBox && buttonBox && Math.round(confirmBox.x - buttonBox.x)).toBe(0)
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await confirm.waitFor({ state: 'detached' })

  // A click on a row switches and closes the menu, the new canvas fading in over 160ms (S13 三); a press outside
  // closes it without switching.
  await page.evaluate(() => {
    const world = document.querySelector('[data-oa-world]') as HTMLElement & { fades?: unknown[] }
    const animate = world.animate.bind(world)
    world.fades = []
    world.animate = (keyframes, options) => {
      world.fades?.push(typeof options === 'object' ? options.duration : options)
      return animate(keyframes, options)
    }
  })
  await button.click()
  await rows.nth(0).click()
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  expect(await page.locator('[data-oa-world]').evaluate(world => (world as HTMLElement & { fades?: unknown[] }).fades)).toEqual([160])
  await expect.poll(() => menu.count()).toBe(0)
  await button.click()
  await menu.waitFor()
  await page.mouse.click(900, 600)
  await menu.waitFor({ state: 'detached' })
  expect(await button.textContent()).toBe('Canvas 1')
  // A right click on the button opens it too; Esc closes it.
  await button.click({ button: 'right' })
  await menu.waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
})

async function openRecoloring(page: Page, name = 'Canvas 1') {
  await page.locator('[data-oa-canvas-button]').click()
  const row = page.locator('[data-oa-canvas-row]').filter({ hasText: name })
  await row.hover()
  await row.getByRole('button', { name: /^More for/u }).click()
  await page.getByRole('menuitem', { name: /^Rename and recolor/u }).click()
  const naming = page.locator('[data-oa-canvas-naming]')
  await naming.getByRole('textbox').click()
  return naming
}

it('keeps the chosen canvas color between previews and saves it only on Done', async () => {
  const { page } = await openCanvas()
  const stage = page.locator('[data-oa-canvas]')
  const square = page.locator('[data-oa-canvas-button] [data-oa-canvas-square="button"]')
  const naming = await openRecoloring(page)
  const field = naming.getByRole('textbox')
  const done = naming.getByRole('button', { name: /^Done/u })
  const orange = naming.getByRole('radio', { name: 'Orange' })
  const teal = 'rgb(36, 163, 148)'
  const chosen = 'rgb(224, 136, 85)'
  const rose = 'rgb(200, 77, 143)'
  const expectWindowColor = async (canvas: string) => {
    const glow = () => stage.evaluate(element => getComputedStyle(element).getPropertyValue('--oa-canvas-color'))
    await expect.poll(glow).toBe(canvas)
    expect(await square.evaluate(element => getComputedStyle(element).backgroundImage)).toContain(canvas)
    // The color the focused card's line is drawn from, which every window color goes through.
    expect(await page.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.color = 'var(--oa-canvas-tone)'
      document.body.append(probe)
      const { color } = getComputedStyle(probe)
      probe.remove()
      return color
    })).toBe(canvas)
  }
  const expectClosedWith = async (color: string) => {
    await naming.waitFor({ state: 'detached' })
    await expectWindowColor(color)
  }
  const chooseOrange = async () => {
    await openRecoloring(page)
    await orange.click()
    await field.hover()
    expect(await orange.isChecked()).toBe(true)
    await expectWindowColor(chosen)
  }

  await naming.getByRole('radio', { name: 'Teal' }).click()
  await done.click()
  await expectClosedWith(teal)

  await chooseOrange()
  await naming.getByRole('radio', { name: 'Rose' }).hover()
  await expectWindowColor(rose)
  await field.hover()
  await expectWindowColor(chosen)
  await naming.getByRole('button', { name: /^Cancel/u }).click()
  await expectClosedWith(teal)

  await chooseOrange()
  await page.keyboard.press('Escape')
  await expectClosedWith(teal)

  await chooseOrange()
  await stage.click()
  await expectClosedWith(teal)

  await chooseOrange()
  await done.click()
  await expectClosedWith(chosen)
  await openRecoloring(page)
  expect(await orange.isChecked()).toBe(true)
  await expectWindowColor(chosen)
})

it('draws the focused card\'s line in the canvas color through recoloring, preview, cancellation and canvas switches, and nothing else in it', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await card.getByRole('button', { name: 'Add another tab', exact: true }).click()
  const tab = card.getByRole('tab', { selected: true })
  await tab.waitFor()
  const naming = await openRecoloring(page)
  const field = naming.getByRole('textbox')
  const done = naming.getByRole('button', { name: /^Done/u })
  const line = () => lineColorOf(card)
  // Buttons, the shown tab and the field's focus ring keep the accent's blue whatever the canvas's color is.
  const accented = async () => ({
    button: await done.evaluate(element => [getComputedStyle(element).backgroundColor, getComputedStyle(element).color]),
    shownTab: await tab.evaluate(element => [getComputedStyle(element).backgroundColor, getComputedStyle(element).boxShadow]),
  })
  const fieldRing = () => field.evaluate(element => getComputedStyle(element).boxShadow)
  const changes = await page.locator('[data-oa-canvas]').evaluateHandle((stage) => {
    let count = 0
    const observer = new MutationObserver((records) => { count += records.length })
    observer.observe(stage, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      return count
    }
  })
  await expect.poll(accented).toEqual(FIXED_ACCENT)
  await naming.getByRole('radio', { name: 'Teal' }).click()
  await done.click()
  await naming.waitFor({ state: 'detached' })
  await openRecoloring(page)
  await expect.poll(line).toBe(CANVAS_COLOR.teal)
  await expect.poll(accented).toEqual(FIXED_ACCENT)
  await expect.poll(fieldRing).toContain('rgb(82, 139, 255) 0px 0px 0px 1px inset')
  const swatch = naming.getByRole('radio', { name: 'Rose' })
  await swatch.hover()
  await expect.poll(line).toBe(CANVAS_COLOR.rose)
  await expect.poll(accented).toEqual(FIXED_ACCENT)
  await expect.poll(fieldRing).toContain('rgb(82, 139, 255) 0px 0px 0px 1px inset')
  await field.hover()
  await expect.poll(line).toBe(CANVAS_COLOR.teal)
  await swatch.hover()
  await expect.poll(line).toBe(CANVAS_COLOR.rose)
  await page.keyboard.press('Escape')
  await naming.waitFor({ state: 'detached' })
  await expect.poll(line).toBe(CANVAS_COLOR.teal)
  expect(await changes.evaluate(read => read())).toBe(0)
  await changes.dispose()

  // The color of a canvas not shown, new or previewed, does not reach the shown canvas's card.
  const button = page.locator('[data-oa-canvas-button]')
  await button.click()
  await page.getByRole('option', { name: /^New canvas/u }).click()
  await swatch.click()
  await field.hover()
  await expect.poll(line).toBe(CANVAS_COLOR.teal)
  await page.keyboard.press('Enter')
  await button.filter({ hasText: 'Canvas 2' }).waitFor()
  await newChat(page)
  await expect.poll(line).toBe(CANVAS_COLOR.rose)
  await openRecoloring(page, 'Canvas 1')
  await naming.getByRole('radio', { name: 'Orange' }).hover()
  await expect.poll(line).toBe(CANVAS_COLOR.rose)
  await page.keyboard.press('Escape')
  await naming.waitFor({ state: 'detached' })
  await button.click()
  await page.locator('[data-oa-canvas-row]').filter({ hasText: 'Canvas 1' }).click()
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  await expect.poll(line).toBe(CANVAS_COLOR.teal)
})

it('names a new canvas in the card, previews a color while recoloring, and brings a deleted canvas back from the second page (C7, S13 四、五、七)', async () => {
  const { page } = await openCanvas()
  const button = page.locator('[data-oa-canvas-button]')
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  const menu = page.locator('[data-oa-canvas-menu]')
  const glow = () => page.locator('[data-oa-canvas]').evaluate(element => getComputedStyle(element).getPropertyValue('--oa-canvas-color'))

  // 「新建画布…」: the card grows from under the canvas button, "Canvas 2" all selected, the next color chosen.
  await button.click()
  await menu.getByRole('option', { name: /^New canvas/u }).click()
  const card = page.locator('[data-oa-canvas-naming]')
  await card.waitFor()
  await expect.poll(() => menu.count()).toBe(0)
  const cardBox = await card.boundingBox()
  expect(cardBox && { x: cardBox.x, y: cardBox.y, width: cardBox.width }).toEqual({ x: 84, y: 44, width: 320 })
  const field = card.getByRole('textbox')
  const fieldState = () => field.evaluate((input: HTMLInputElement) => [
    input.value, input.selectionStart, input.selectionEnd, document.activeElement === input,
  ])
  expect(await fieldState()).toEqual(['Canvas 2', 0, 8, true])
  expect(await card.getByRole('radio', { checked: true }).getAttribute('aria-label')).toBe('Blue')
  await page.keyboard.type('Release')
  await card.getByRole('radio', { name: 'Rose' }).click()
  await page.keyboard.press('Enter')
  await button.filter({ hasText: 'Release' }).waitFor()
  expect(await card.count()).toBe(0)
  await expect.poll(glow).toBe('rgb(200, 77, 143)')

  // 「改名字和颜色…」: pointing at a color previews it on the window and the button; leaving the colors and Esc undo it.
  await button.click()
  const rows = menu.locator('[data-oa-canvas-row]')
  await rows.nth(1).hover()
  await rows.nth(1).getByRole('button', { name: /^More for/u }).click()
  await page.getByRole('menuitem', { name: /^Rename and recolor/u }).click()
  await card.waitFor()
  expect(await card.getAttribute('aria-label')).toBe('Edit canvas')
  expect(await field.evaluate((input: HTMLInputElement) => [input.value, input.selectionStart, input.selectionEnd])).toEqual(['Release', 7, 7])
  await card.getByRole('radio', { name: 'Teal' }).hover()
  await expect.poll(glow).toBe('rgb(36, 163, 148)')
  expect(await card.innerText()).toContain('Teal · previewed while pointed at')
  await page.mouse.move(700, 600)
  await expect.poll(glow).toBe('rgb(200, 77, 143)')
  await field.fill('Canvas 1')
  expect(await card.innerText()).toContain('Another canvas already has this name')
  await page.keyboard.press('Escape')
  await card.waitFor({ state: 'detached' })
  expect(await button.textContent()).toBe('Release')

  // Deleted, it is on the second page of the same menu; Esc goes back, a click brings it back where it was.
  await page.keyboard.press('Alt+Shift+Meta+Backspace')
  await page.locator('[data-oa-confirm]').getByRole('button', { name: 'Delete' }).click()
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  await button.click()
  await menu.getByRole('option', { name: /^Recently deleted canvases/u }).click()
  const deleted = menu.locator('[data-oa-canvas-row][data-deleted]')
  await deleted.waitFor()
  expect((await deleted.innerText()).split('\n').map(line => line.trim()).filter(Boolean)).toEqual(['Release', '0 cards · deleted today', 'Restore'])
  // The second page has its own head, ‹ back, in place of the list's (S13 七).
  expect(await menu.innerText()).not.toContain('Switch canvas')
  await page.keyboard.press('Escape')
  await expect.poll(() => menu.locator('[data-oa-canvas-row]:not([data-deleted])').count()).toBe(1)
  await menu.getByRole('option', { name: /^Recently deleted canvases/u }).click()
  await deleted.click()
  await button.filter({ hasText: 'Release' }).waitFor()
  await expect.poll(() => menu.count()).toBe(0)
  expect(await button.locator('[data-oa-flash]').count()).toBe(1)
})

/** What a page of the canvas menu ends with: its last part's class, the one under every row. */
function lastPartOf(menu: Locator) {
  return menu.evaluate(element => element.querySelector('[class*="page"]')?.lastElementChild?.className ?? '')
}

it('writes no hint lines in the canvas menu: opened by a click or by ⇧⌘J, it ends with its last row, the deleted page with its list (主人 12-19)', async () => {
  const { page } = await openCanvas()
  const button = page.locator('[data-oa-canvas-button]')
  const menu = page.locator('[data-oa-canvas-menu]')
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  await page.mouse.move(900, 600)
  await page.keyboard.press('Shift+Meta+KeyE')
  await button.filter({ hasText: 'Canvas 2' }).waitFor()
  await page.keyboard.press('Alt+Shift+Meta+Backspace')
  await page.locator('[data-oa-confirm]').getByRole('button', { name: 'Delete' }).click()
  await button.filter({ hasText: 'Canvas 1' }).waitFor()

  await button.click()
  await menu.waitFor()
  const lastRow = menu.getByRole('option', { name: /^Recently deleted canvases/u })
  expect(await lastPartOf(menu)).toBe(await lastRow.getAttribute('class'))
  await page.keyboard.press('Escape')
  await expect.poll(() => menu.count()).toBe(0)
  await page.keyboard.press('Shift+Meta+KeyJ')
  await menu.waitFor()
  expect(await lastPartOf(menu)).toBe(await lastRow.getAttribute('class'))
  await lastRow.click()
  await menu.locator('[data-oa-canvas-row][data-deleted]').waitFor()
  expect(await lastPartOf(menu)).toMatch(/list/u)
  expect(await menu.innerText()).not.toMatch(/Esc/u)
})

it('drags a canvas menu row to reorder: past 4 pixels it lifts over a drop line, the rows slide 160ms, Esc puts it back; ⌥↑ / ⌥↓ move the picked one (C7, S13 九)', async () => {
  const { page } = await openCanvas()
  const button = page.locator('[data-oa-canvas-button]')
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  await page.keyboard.press('Shift+Meta+KeyE')
  await button.filter({ hasText: 'Canvas 2' }).waitFor()
  await page.keyboard.press('Shift+Meta+KeyE')
  await button.filter({ hasText: 'Canvas 3' }).waitFor()
  const names = async () => (await canvasList(page)).list.map(canvas => canvas.name)
  expect(await names()).toEqual(['Canvas 1', 'Canvas 2', 'Canvas 3'])
  // Every slide a row plays, by its length, seen each frame.
  await page.evaluate(() => {
    const slides: number[] = []
    window.__slides = slides
    const watch = () => {
      for (const animation of document.getAnimations()) {
        const effect = animation.effect instanceof KeyframeEffect ? animation.effect : undefined
        if (effect?.target?.hasAttribute('data-oa-canvas-row') === true) slides.push(Number(effect.getTiming().duration))
      }
      requestAnimationFrame(watch)
    }
    watch()
  })
  await button.click()
  const menu = page.locator('[data-oa-canvas-menu]')
  const rows = menu.locator('[data-oa-canvas-row]')
  await rows.nth(2).waitFor()
  // The menu slides 4px in over 140ms (G2); boxes are measured once it and whatever else it plays have finished.
  const settled = () => playedOut(menu)
  const rowBox = async (index: number) => {
    const box = await rows.nth(index).boundingBox()
    if (box === null) throw new Error(`row ${String(index)} is not drawn`)
    return box
  }
  await settled()
  const [first, third] = [await rowBox(0), await rowBox(2)]
  const line = menu.locator('[data-oa-canvas-drop-line]')

  // A press moving 4 pixels or less lifts nothing.
  await page.mouse.move(first.x + 100, first.y + 20)
  await page.mouse.down()
  await page.mouse.move(first.x + 100, first.y + 24)
  expect(await line.count()).toBe(0)
  // Past it the row lifts, tilted, a 30% shade left in its place; the drop line stands under the last row.
  await page.mouse.move(first.x + 100, third.y + third.height - 4, { steps: 8 })
  await line.waitFor({ state: 'attached' })
  expect(await rows.nth(0).evaluate(row => getComputedStyle(row).opacity)).toBe('0.3')
  const lift = menu.locator('[class*="lift"]')
  await settled()
  expect(await lift.evaluate(element => getComputedStyle(element).transform)).toMatch(/^matrix\(0\.9997/u)
  expect(await lift.innerText()).toContain('Canvas 1')
  const lineTop = await line.evaluate(element => element.getBoundingClientRect().top)
  const lastRow = await rowBox(2)
  expect(Math.round(lineTop)).toBe(Math.round(lastRow.y + lastRow.height))
  // Letting go puts it there without switching canvases; the rows slide into their places. No text got selected.
  await page.mouse.up()
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('')
  await expect.poll(names).toEqual(['Canvas 2', 'Canvas 3', 'Canvas 1'])
  expect(await line.count()).toBe(0)
  expect(await menu.count()).toBe(1)
  expect(await button.innerText()).toContain('Canvas 3')
  await expect.poll(() => page.evaluate(() => window.__slides)).toContain(160)

  // Esc while dragging puts the row back and keeps the menu.
  const top = await rowBox(0)
  await page.mouse.move(top.x + 100, top.y + 20)
  await page.mouse.down()
  await page.mouse.move(top.x + 100, third.y + third.height - 4, { steps: 8 })
  await line.waitFor({ state: 'attached' })
  await page.keyboard.press('Escape')
  expect(await line.count()).toBe(0)
  await page.mouse.up()
  expect(await names()).toEqual(['Canvas 2', 'Canvas 3', 'Canvas 1'])
  expect(await menu.count()).toBe(1)

  // ⌥↓ moves the picked canvas down a place, ⌥↑ back up; the menu stays open.
  await rows.nth(0).hover()
  await page.keyboard.press('Alt+ArrowDown')
  await expect.poll(names).toEqual(['Canvas 3', 'Canvas 2', 'Canvas 1'])
  await page.keyboard.press('Alt+ArrowUp')
  await expect.poll(names).toEqual(['Canvas 2', 'Canvas 3', 'Canvas 1'])
  expect(await menu.count()).toBe(1)
})

it('keeps ⌥↑ / ⌥↓ on the canvas they moved while the pointer rests: a row sliding under it does not take the pick (C7, S13 九)', async () => {
  const { page } = await openCanvas()
  const button = page.locator('[data-oa-canvas-button]')
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  await page.keyboard.press('Shift+Meta+KeyE')
  await button.filter({ hasText: 'Canvas 2' }).waitFor()
  await page.keyboard.press('Shift+Meta+KeyE')
  await button.filter({ hasText: 'Canvas 3' }).waitFor()
  const names = async () => (await canvasList(page)).list.map(canvas => canvas.name)
  await button.click()
  const menu = page.locator('[data-oa-canvas-menu]')
  const rows = menu.locator('[data-oa-canvas-row]')
  await rows.nth(2).waitFor()
  const settled = () => playedOut(menu)
  await settled()
  const picked = () => menu.locator('[data-oa-canvas-row][aria-selected="true"]').innerText()
  // The pointer comes to rest on the first row and stays there; only the keyboard acts from here.
  const top = await rows.nth(0).boundingBox()
  if (top === null) throw new Error('the first row is not drawn')
  await page.mouse.move(top.x + 100, top.y + top.height / 2)
  await expect.poll(picked).toContain('Canvas 1')
  // Each press waits for the rows to finish sliding (160ms), so another row has come under the resting pointer.
  const moveAndSettle = async (keys: string, order: readonly string[]) => {
    await page.keyboard.press(keys)
    await expect.poll(names).toEqual(order)
    await settled()
    await page.waitForTimeout(REST_AFTER_SLIDE_MS)
    expect(await picked()).toContain('Canvas 1')
  }
  await moveAndSettle('Alt+ArrowDown', ['Canvas 2', 'Canvas 1', 'Canvas 3'])
  await moveAndSettle('Alt+ArrowUp', ['Canvas 1', 'Canvas 2', 'Canvas 3'])
  await moveAndSettle('Alt+ArrowDown', ['Canvas 2', 'Canvas 1', 'Canvas 3'])
  // A real move of the pointer still picks the row under it.
  const third = await rows.nth(2).boundingBox()
  if (third === null) throw new Error('the third row is not drawn')
  await page.mouse.move(third.x + 100, third.y + third.height / 2, { steps: 4 })
  await expect.poll(picked).toContain('Canvas 3')
})

/** A window full of canvases: one more than fit in the canvas menu of a 900-high window. */
const MANY_CANVASES = 30
/** The fade at each end of a list that scrolls (QuietScroll.module.css). */
const LIST_FADE = '16px'
const SHOTS = process.env.OA_NOTICE_SHOTS

it('keeps a long canvas menu in the window: the head and bottom rows stay, the rows scroll with a fade at the end that has more, keys and a drag bring a row into view, and it fades out as it shuts (0313 第七单)', async () => {
  const { page } = await openCanvas()
  const button = page.locator('[data-oa-canvas-button]')
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  for (let made = 2; made <= MANY_CANVASES; made += 1) {
    await page.keyboard.press('Shift+Meta+KeyE')
    await button.filter({ hasText: `Canvas ${String(made)}` }).waitFor()
  }
  const ids = (await canvasList(page)).list.map(canvas => canvas.id)
  await canvasCommand(page, 'switchTo', ids[0])
  await button.filter({ hasText: 'Canvas 1' }).waitFor()
  await page.setViewportSize({ width: 1440, height: 900 })

  const menu = page.locator('[data-oa-canvas-menu]')
  const list = menu.locator('[class*="list"]')
  const rows = menu.locator('[data-oa-canvas-row]')
  const look = () => menu.evaluate((element) => {
    const scroller = element.querySelector<HTMLElement>('[class*="list"]')
    const bottom = [...element.querySelectorAll('[class*="action"]')].at(-1)
    const head = element.querySelector('[class*="head"]')
    if (!scroller || !bottom || !head) throw new Error('The canvas menu has no list, head or bottom row')
    const style = getComputedStyle(scroller)
    return {
      menu: element.getBoundingClientRect().toJSON() as DOMRect,
      head: head.getBoundingClientRect().toJSON() as DOMRect,
      bottom: bottom.getBoundingClientRect().toJSON() as DOMRect,
      scrolls: scroller.scrollHeight > scroller.clientHeight,
      fade: [style.getPropertyValue('--oa-scroll-fade-start'), style.getPropertyValue('--oa-scroll-fade-end')],
    }
  })
  const opened = async (height: number) => {
    await button.click()
    await rows.nth(MANY_CANVASES - 1).waitFor({ state: 'attached' })
    await playedOut(menu)
    const seen = await look()
    // Under the button, the bottom 8 or more above the window's, the head and the bottom row inside it.
    expect(Math.round(seen.menu.top)).toBe(40)
    expect(seen.menu.bottom).toBeLessThanOrEqual(height - 8)
    expect(seen.head.top).toBeGreaterThanOrEqual(seen.menu.top)
    expect(seen.bottom.bottom).toBeLessThanOrEqual(seen.menu.bottom)
    expect(seen.scrolls).toBe(true)
    return seen
  }
  const rowInView = (index: number) => rows.nth(index).evaluate((row) => {
    const scroller = row.closest('[class*="list"]')
    if (!scroller) throw new Error('The row is not in the list')
    const port = scroller.getBoundingClientRect()
    const box = row.getBoundingClientRect()
    return box.top >= port.top && box.bottom <= port.bottom
  })
  const fade = async () => (await look()).fade

  // The rows start at the top: no fade over the first, a fade under the last one seen.
  expect((await opened(900)).fade).toEqual(['0px', LIST_FADE])
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/canvas-menu-1440x900.png` })
  // ⇧⌘J walks down to the last canvas, which comes into view; the fade moves to the top.
  for (let step = 1; step < MANY_CANVASES; step += 1) await page.keyboard.press('Shift+Meta+KeyJ')
  await expect.poll(async () => (await canvasList(page)).menu?.selected).toBe(ids[MANY_CANVASES - 1])
  await expect.poll(() => rowInView(MANY_CANVASES - 1)).toBe(true)
  await expect.poll(fade).toEqual([LIST_FADE, '0px'])
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/canvas-menu-1440x900-last.png` })
  // ↓ goes round to the first, which comes back into view.
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => rowInView(0)).toBe(true)
  await expect.poll(fade).toEqual(['0px', LIST_FADE])

  // A row dragged to the list's bottom edge scrolls the list under it, and drops past the rows that were out of view.
  const first = await rows.nth(0).boundingBox()
  const listBox = await list.boundingBox()
  if (first === null || listBox === null) throw new Error('The canvas menu is not drawn')
  await page.mouse.move(first.x + 100, first.y + 20)
  await page.mouse.down()
  await page.mouse.move(first.x + 100, listBox.y + listBox.height - 4, { steps: 8 })
  await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  await expect.poll(() => rowInView(MANY_CANVASES - 1)).toBe(true)
  await page.mouse.up()
  const names = async () => (await canvasList(page)).list.map(canvas => canvas.name)
  await expect.poll(async () => (await names()).at(-1)).toBe('Canvas 1')

  // Esc: it fades out in the shared menus' close, taking no pointer, then goes.
  await page.keyboard.press('Escape')
  expect(await menu.evaluate(element => [element.getAttribute('data-menu-phase'), (element as HTMLElement).inert])).toEqual(['dismiss', true])
  await expect.poll(() => menu.count()).toBe(0)

  // In a smaller window it is cut to the room under the button the same way.
  await page.setViewportSize({ width: 1180, height: 760 })
  await opened(760)
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/canvas-menu-1180x760.png` })
})

it('opens the zoom menu from the chip on the bottom bar: above it, its right edge on the chip\'s, the zoom bar first; a second press shuts it (C2, S11 1.5、1.6)', async () => {
  const { page } = await openCanvas()
  const chip = page.locator('[data-oa-zoom-chip]')
  await chip.waitFor()
  expect(await chip.innerText()).toBe('100%')
  await chip.click()
  const menu = page.getByRole('menu')
  await menu.waitFor()
  expect(await chip.getAttribute('aria-expanded')).toBe('true')
  // Open, the chip keeps its pressed fill with the pointer still on it, the same as away from it.
  const fill = () => chip.evaluate(element => getComputedStyle(element).backgroundColor)
  const pressedUnderPointer = await fill()
  await page.mouse.move(800, 600)
  expect(await fill()).toBe(pressedUnderPointer)
  expect(pressedUnderPointer).not.toBe('rgba(0, 0, 0, 0)')
  await playedOut(menu)
  // Right above the bottom bar, ending at the chip's right edge as far as the shared menu goes: it keeps 12 from the
  // window's edge, the chip sits 8 from it. At least 248 wide (S14 图 07); the English words make it wider.
  const [chipBox, menuBox, barBox] = [await chip.boundingBox(), await menu.boundingBox(), await page.locator('[data-oa-bar="bottom"]').boundingBox()]
  if (chipBox === null || menuBox === null || barBox === null) throw new Error('the chip, its menu or the bottom bar is not drawn')
  const windowWidth = page.viewportSize()?.width ?? 0
  expect(Math.round(chipBox.x + chipBox.width)).toBe(windowWidth - 8)
  expect({ right: Math.round(menuBox.x + menuBox.width), bottom: Math.round(menuBox.y + menuBox.height) })
    .toEqual({ right: windowWidth - 12, bottom: Math.round(barBox.y) })
  expect(menuBox.width).toBeGreaterThanOrEqual(248)
  // The zoom bar comes first, then the three items with their keys.
  const bar = menu.locator('[data-oa-zoom-bar]')
  expect(await bar.innerText()).toBe('100%')
  expect(await menu.getByRole('menuitem').evaluateAll((items: HTMLElement[]) => items.map(item => item.innerText.split('\n')[0]?.trim())))
    .toEqual(['Fit all', 'Reveal focused card', 'Back to 100%'])
  // A press on the bar's zoom in steps 10% and keeps the menu open.
  await bar.getByRole('button', { name: 'Zoom in' }).click()
  await expect.poll(() => chip.innerText()).toBe('110%')
  expect(await bar.innerText()).toBe('110%')
  expect(await menu.count()).toBe(1)
  // The chip shuts what it opened.
  await chip.click()
  await menu.waitFor({ state: 'detached' })
  expect(await chip.getAttribute('aria-expanded')).toBe('false')
  await page.keyboard.press('Meta+Shift+Digit0')
  await expect.poll(() => chip.innerText()).toBe('100%')
})

it('switches the canvas shown to one screen at 100%, refuses zoom keys and ⇧⌘ drag there with a hint, asks before moving a card in, and back unlimited zooms again (C8, S14 三～五)', async () => {
  const { page, sandbox } = await openCanvas()
  const chip = page.locator('[data-oa-zoom-chip]')
  await chip.waitFor()
  await page.keyboard.press('Meta+Shift+Equal')
  await expect.poll(() => chip.innerText()).toBe('110%')
  const shown = (await canvasList(page)).current
  const setMode = (mode: 'free' | 'right' | 'fixed') => page.evaluate(next => window.__OA_PROBE__.setMode(next), mode)
  // Every card in sight: it switches at once, back at 100%.
  await setMode('fixed')
  await expect.poll(() => storedRecord(sandbox.home, shown)?.extent?.mode).toBe('fixed')
  await expect.poll(() => chip.innerText()).toBe('100%')
  const before = await cameraOf(page)
  const hint = page.locator('[data-oa-toast="hint"]')
  await page.keyboard.press('Meta+Shift+Equal')
  await hint.waitFor()
  expect(await hint.innerText()).toContain('One screen cannot be panned or zoomed')
  expect(await cameraOf(page)).toEqual(before)
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  await page.mouse.move(900, 700)
  await page.mouse.down()
  await page.mouse.move(700, 500, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  expect(await cameraOf(page)).toEqual(before)
  // Back to unlimited nothing is asked; a card far off to the right is then outside a range that grows right only
  // from its own top: the switch asks, naming it, and Esc leaves the canvas as it was.
  await setMode('free')
  await expect.poll(() => storedRecord(sandbox.home, shown)?.extent).toBeUndefined()
  await page.evaluate('window.__OA_PROBE__.createCards([{ x: 200, y: 3000 }])')
  const switching = setMode('right')
  const dialog = page.getByRole('alertdialog')
  await dialog.waitFor()
  expect(await dialog.innerText()).toContain('Switch to Grow right?')
  expect(await dialog.innerText()).toContain('1 card outside the range: “')
  expect(await dialog.locator('b').first().innerText()).toBe('1 card')
  // It grows from under the zoom chip, its right edge on the chip's.
  const [chipBox, dialogBox] = [await chip.boundingBox(), await dialog.boundingBox()]
  expect(dialogBox && chipBox && Math.round(dialogBox.x + dialogBox.width)).toBe(chipBox && Math.round(chipBox.x + chipBox.width))
  await page.keyboard.press('Escape')
  await switching
  expect(storedRecord(sandbox.home, shown)?.extent).toBeUndefined()
  await page.keyboard.press('Meta+Shift+Equal')
  await expect.poll(() => chip.innerText()).toBe('110%')
})

it('switches the canvas mode from the zoom menu: a lock on the chip, the zoom bar and framing greyed with why, and back (C8, S14 三、四)', async () => {
  const { page } = await openCanvas()
  const chip = page.locator('[data-oa-zoom-chip]')
  const menu = page.getByRole('menu')
  const openMenu = async () => {
    await chip.click()
    await menu.waitFor()
  }
  await openMenu()
  expect(await menu.getByRole('menuitemradio').evaluateAll((items: HTMLElement[]) => items.map(item => [item.innerText.split('\n')[0]?.trim(), item.getAttribute('aria-checked')])))
    .toEqual([['Infinite canvas', 'true'], ['Grow right', 'false'], ['Grow down', 'false'], ['One screen', 'false']])
  await menu.getByRole('menuitemradio', { name: /One screen/u }).click()
  await menu.waitFor({ state: 'detached' })
  await expect.poll(() => chip.getAttribute('aria-label')).toBe('Zoom fixed at 100%')
  expect(await chip.locator('[data-oa-icon="zoom-locked"]').count()).toBe(1)
  // The canvas menu says each canvas's mode on its row's second line (S13, S14 图 10).
  await page.locator('[data-oa-canvas-button]').click()
  const canvasMenu = page.locator('[data-oa-canvas-menu]')
  await canvasMenu.waitFor()
  expect(await canvasMenu.locator('[data-oa-canvas-row] small').first().innerText()).toBe('0 cards · One screen')
  await page.keyboard.press('Escape')
  await canvasMenu.waitFor({ state: 'detached' })
  await openMenu()
  expect(await menu.locator('[data-oa-zoom-bar]').innerText()).toBe('Fixed 100%')
  expect(await menu.locator('[data-oa-zoom-bar] button:disabled').count()).toBe(2)
  const fitAll = menu.getByRole('menuitem', { name: /Fit all/u })
  expect(await fitAll.isDisabled()).toBe(true)
  expect(await fitAll.innerText()).toContain('Only the infinite canvas zooms')
  expect(await menu.getByRole('menuitemradio', { name: /One screen/u }).getAttribute('aria-checked')).toBe('true')
  await menu.getByRole('menuitemradio', { name: /Infinite canvas/u }).click()
  await expect.poll(() => chip.getAttribute('aria-label')).toBe('Zoom 100%')
  expect(await chip.locator('[data-oa-icon="zoom-locked"]').count()).toBe(0)
})
