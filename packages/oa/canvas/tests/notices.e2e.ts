/**
 * The notice center and the canvases' dots in the whole window (E3, C7; S11 2.7、2.8、2.10, S13 十), driven the way a
 * person does: the bell pressed with the mouse, a notice's buttons clicked, the「去哪一张」chooser answered with a number
 * key, the canvas menu opened from the canvas button. Notices come from the probe's own plugin channel, as any plugin
 * posts them. With OA_NOTICE_SHOTS=<directory> it saves a picture of each step.
 */
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { cards, newChat, openCanvas, reply, say } from './support/composition-window.ts'

const SHOTS = process.env.OA_NOTICE_SHOTS
const BELL = '[data-oa-notice-bell]'
const CENTER = '[data-oa-notice-center]'
const CHOOSER = '[data-oa-notice-chooser]'
/** S11 2.7: the center is 392 wide with a 40 high head. */
const CENTER_WIDTH_PX = 392
const HEAD_HEIGHT_PX = 40
/** S11 2.10: the chooser is 340 wide, 8 from the center. */
const CHOOSER_WIDTH_PX = 340
const CHOOSER_GAP_PX = 8
/** An answered approval stays on top this long, then joins today's (S11 2.7). */
const SETTLING_MS = 2000

async function shot(page: Page, name: string) {
  if (SHOTS === undefined) return
  // A picture of what has finished coming in: the chooser and the menus fade in.
  await page.evaluate(() => Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity)
    // One cancelled while it is waited for (the menu's row hover) has nothing left to show.
    .map(animation => animation.finished.catch(() => undefined))))
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

/** The Session of the conversation tab of a card, as the probe reads it. */
async function sessionOf(page: Page): Promise<string> {
  const sessions = await page.evaluate(() => window.__OA_PROBE__.sessions())
  const session = sessions.find(([, id]) => id !== undefined)?.[1]
  if (session === undefined) throw new Error('no Session open')
  return session
}

function notify(page: Page, post: Record<string, unknown>) {
  return page.evaluate((value) => { window.__OA_PROBE__.notify(value) }, post)
}

/** Open the center with the mouse, as from the bell on the top bar. */
async function openCenter(page: Page) {
  await page.locator(BELL).click()
  await page.locator(CENTER).waitFor()
  await page.locator(CENTER).evaluate(node => Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished)))
}

it('updates an existing notice swatch when its canvas changes color and keeps that color on another canvas', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await notify(page, {
    id: 'color', kind: 'fixture.approval', ask: 'approval', title: 'Login fix', about: { sessionId: await sessionOf(page) },
    actions: [{ id: 'allow', label: 'Allow once' }],
  })
  const center = page.locator(CENTER)
  const row = center.locator('[data-oa-notice-row]').filter({ hasText: 'Login fix' })
  const swatch = row.getByText('Canvas 1', { exact: true }).locator('span')
  const color = () => swatch.evaluate(element => getComputedStyle(element).backgroundColor)
  const button = page.locator('[data-oa-canvas-button]')
  const stage = page.locator('[data-oa-canvas]')
  const canvasColor = () => stage.evaluate(element => getComputedStyle(element).getPropertyValue('--oa-canvas-color'))
  await openCenter(page)
  const original = await canvasColor()
  expect(await color()).toBe(original)
  await page.keyboard.press('Escape')
  await center.waitFor({ state: 'detached' })

  await button.click()
  const first = page.locator('[data-oa-canvas-row]').first()
  await first.hover()
  await first.getByRole('button', { name: /^More for/u }).click()
  await page.getByRole('menuitem', { name: /^Rename and recolor/u }).click()
  const naming = page.locator('[data-oa-canvas-naming]')
  await naming.getByRole('radio', { name: 'Teal' }).click()
  await naming.getByRole('button', { name: /^Done/u }).click()
  await naming.waitFor({ state: 'detached' })
  const teal = 'rgb(36, 163, 148)'
  await expect.poll(canvasColor).toBe(teal)
  await openCenter(page)
  await expect.poll(color).toBe(teal)
  await page.keyboard.press('Escape')
  await center.waitFor({ state: 'detached' })

  await page.keyboard.press('Shift+Meta+KeyE')
  await button.filter({ hasText: 'Canvas 2' }).waitFor()
  await expect.poll(canvasColor).not.toBe(teal)
  await openCenter(page)
  expect(await color()).toBe(teal)
})

it('opens the center off the bell, answers an approval in it, and shows what came of it before it joins today', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'notice me')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionOf(page)
  await notify(page, {
    id: 'approve', kind: 'fixture.approval', ask: 'approval', title: 'localhost:5173', summary: 'pnpm build && pnpm preview',
    about: { sessionId: session }, actions: [{ id: 'allow', label: 'Allow once' }, { id: 'deny', label: 'No' }],
  })
  // Something needing the user: the bell's count is amber.
  await expect.poll(() => page.locator(`${BELL} [data-level]`).getAttribute('data-level')).toBe('action')
  await openCenter(page)
  await shot(page, '01-center')
  const center = page.locator(CENTER)
  const box = await center.boundingBox()
  const head = await center.locator('[data-oa-bar-panel-head]').boundingBox()
  expect([box?.width, head?.height]).toEqual([CENTER_WIDTH_PX, HEAD_HEIGHT_PX])
  const waiting = center.getByRole('group', { name: 'Needs you' })
  await waiting.getByText('localhost:5173').waitFor()
  await waiting.getByRole('button', { name: 'Allow once' }).click()
  await expect.poll(() => page.evaluate(() => window.__OA_NOTICE_ACTIONS__)).toEqual([['approve', 'allow']])
  // The center stays open: the answer is given where the user reads it.
  expect(await center.count()).toBe(1)
  await page.evaluate(() => { window.__OA_PROBE__.resolveNotice('approve', 'Allowed once') })
  await waiting.getByRole('status').filter({ hasText: 'Allowed once' }).waitFor()
  await shot(page, '02-answered')
  await expect.poll(() => center.getByRole('group', { name: 'Needs you' }).count(), { timeout: SETTLING_MS * 3 }).toBe(0)
  await center.getByRole('group', { name: 'Today' }).getByText('localhost:5173').waitFor()
  await page.keyboard.press('Escape')
  await center.waitFor({ state: 'detached' })
})

it('asks which card when the Session is open in two, picks the last used first, and goes with a number key', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'two cards')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionOf(page)
  const first = await page.locator(cards).first().getAttribute('data-oa-card')
  expect(await page.evaluate(id => window.__OA_PROBE__.openAgain(id), session)).toBe('opened')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  await notify(page, { id: 'reply', kind: 'fixture.replied', title: 'Login fix', summary: 'tests pass', about: { sessionId: session } })
  await openCenter(page)
  const row = page.locator(CENTER).locator('[data-oa-notice-row]').filter({ hasText: 'Login fix' })
  await row.click()
  const chooser = page.locator(CHOOSER)
  await chooser.waitFor()
  await shot(page, '03-chooser')
  const [centerBox, chooserBox, rowBox] = [await page.locator(CENTER).boundingBox(), await chooser.boundingBox(), await row.boundingBox()]
  // Toward the canvas from a center on the right: on its left, 8 apart, top level with the row, 340 wide.
  expect(centerBox === null || chooserBox === null || rowBox === null ? undefined : [
    Math.round(centerBox.x - chooserBox.x - chooserBox.width), Math.round(chooserBox.y - rowBox.y), Math.round(chooserBox.width),
  ]).toEqual([CHOOSER_GAP_PX, 0, CHOOSER_WIDTH_PX])
  const choices = chooser.locator('[data-oa-notice-choice]')
  expect(await choices.count()).toBe(2)
  expect(await chooser.innerText()).toContain('Current canvas')
  expect(await choices.evaluateAll(list => list.filter(choice => choice.hasAttribute('data-selected')).length)).toBe(1)
  // Each number goes to its own card; the second time the last one used is picked first.
  const focusedAfter = async (key: string) => {
    await page.keyboard.press(key)
    await page.locator(CENTER).waitFor({ state: 'detached' })
    await expect.poll(() => page.locator(`${cards}[data-focused]`).count()).toBe(1)
    return page.locator(`${cards}[data-focused]`).getAttribute('data-oa-card')
  }
  const byOne = await focusedAfter('Digit1')
  await openCenter(page)
  await row.click()
  await chooser.waitFor()
  expect(await choices.first().getAttribute('data-selected')).toBe('')
  const byTwo = await focusedAfter('Digit2')
  expect(new Set([byOne, byTwo, first]).size).toBe(2)
  expect(byOne).not.toBe(byTwo)
})

it('marks the canvas button and the other canvas\'s row in the canvas menu when something new is there', async () => {
  const { page } = await openCanvas()
  const shownFirst = (await page.evaluate(() => window.__OA_PROBE__.canvases())).current
  // A second canvas, made from the canvas menu with the mouse; it is shown once made.
  await page.locator('[data-oa-canvas-name]').click()
  await page.getByRole('option', { name: /New canvas/u }).click()
  await page.keyboard.press('Enter')
  await expect.poll(async () => (await page.evaluate(() => window.__OA_PROBE__.canvases())).current).not.toBe(shownFirst)
  const other = (await page.evaluate(() => window.__OA_PROBE__.canvases())).current
  await newChat(page)
  await say(page, 'on the other canvas')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionOf(page)
  await page.evaluate(id => window.__OA_PROBE__.switchTo(id), shownFirst)
  await expect.poll(async () => (await page.evaluate(() => window.__OA_PROBE__.canvases())).current).toBe(shownFirst)
  const buttonDot = page.locator('[data-oa-canvas-name] [data-oa-canvas-mark]')
  // The conversation's own「回了话」 may have come while its card was not looked at long enough: read it all first.
  await openCenter(page)
  await page.locator(CENTER).getByRole('button', { name: 'Mark all as read' }).first().click()
  await page.keyboard.press('Escape')
  await expect.poll(() => buttonDot.count()).toBe(0)
  await notify(page, { id: 'weekly', kind: 'fixture.replied', title: 'Weekly', event: 'replied', about: { sessionId: session } })
  await expect.poll(() => buttonDot.getAttribute('data-oa-canvas-mark')).toBe('info')
  await shot(page, '04-canvas-dot')
  await page.locator('[data-oa-canvas-name]').click()
  const row = page.locator(`[data-oa-canvas-row="${other}"]`)
  await row.waitFor()
  expect(await row.locator('[data-oa-canvas-mark]').getAttribute('data-oa-canvas-mark')).toBe('info')
  expect(await row.innerText()).toContain('· replied')
  // The canvas shown draws no dot, and its second line still says its mode.
  expect(await page.locator(`[data-oa-canvas-row="${shownFirst}"] [data-oa-canvas-mark]`).count()).toBe(0)
  await shot(page, '05-canvas-menu')
  await page.keyboard.press('Escape')
  // Read, the dots go.
  await openCenter(page)
  await page.locator(CENTER).getByRole('button', { name: 'Mark all as read' }).first().click()
  await expect.poll(() => buttonDot.count()).toBe(0)
})

it('opens the center from the rolling line with「去哪一张」beside the row, goes with 2, and Esc keeps the center', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'rolled out')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionOf(page)
  expect(await page.evaluate(id => window.__OA_PROBE__.openAgain(id), session)).toBe('opened')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const ask = (id: string) => notify(page, {
    id, kind: 'fixture.approval', ask: 'approval', title: 'Login fix', about: { sessionId: session },
    actions: [{ id: 'allow', label: 'Allow once' }, { id: 'deny', label: 'No' }],
  })
  const line = page.locator('[data-oa-notice-roll]')
  const chooser = page.locator(CHOOSER)
  await ask('first')
  // A press on the line itself, left of its buttons: it opens what the line says.
  await line.locator('b').click()
  await chooser.waitFor()
  await shot(page, '06-roll-chooser')
  const row = page.locator(CENTER).locator('[data-oa-notice-row]').filter({ hasText: 'Login fix' }).first()
  const [chooserBox, rowBox] = [await chooser.boundingBox(), await row.boundingBox()]
  expect(chooserBox === null || rowBox === null ? undefined : Math.round(chooserBox.y - rowBox.y)).toBe(0)
  await page.keyboard.press('Digit2')
  await page.locator(CENTER).waitFor({ state: 'detached' })
  await expect.poll(() => page.locator(`${cards}[data-focused]`).count()).toBe(1)
  await ask('second')
  await line.locator('b').click()
  await chooser.waitFor()
  await page.keyboard.press('Escape')
  await chooser.waitFor({ state: 'detached' })
  expect(await page.locator(CENTER).count()).toBe(1)
})

/** How long the line takes to roll back into the bell (S11 2.8), with a frame to spare. */
const ROLL_IN_MS = 300

it('takes the amber line away once the center opens: closed again, it stays gone and the next notice rolls out alone (S11 2.1)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'collected')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionOf(page)
  const line = page.locator('[data-oa-notice-roll]')
  await notify(page, {
    id: 'first', kind: 'fixture.approval', ask: 'approval', title: 'First one', about: { sessionId: session },
    actions: [{ id: 'allow', label: 'Allow once' }],
  })
  await line.waitFor()
  expect(await line.getAttribute('data-level')).toBe('action')
  await openCenter(page)
  await page.keyboard.press('Escape')
  await page.locator(CENTER).waitFor({ state: 'detached' })
  await page.waitForTimeout(ROLL_IN_MS)
  expect(await line.count()).toBe(0)
  // Within the 1.5 seconds a line gathers notices in: the one taken into the center is not among them.
  await notify(page, { id: 'second', kind: 'fixture.replied', title: 'Second one', about: { sessionId: 'elsewhere' } })
  await line.waitFor()
  expect(await line.locator('b').innerText()).toBe('Second one')
})

it('rolls out an approval with one button, its kind\'s 「去批准」, going where the line goes; the plugin\'s buttons are the center\'s (S11 2.8)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'one button')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionOf(page)
  const line = page.locator('[data-oa-notice-roll]')
  await notify(page, {
    id: 'approve', kind: 'fixture.approval', ask: 'approval', title: 'localhost:5173', about: { sessionId: session },
    actions: [{ id: 'allow', label: 'Allow once' }, { id: 'deny', label: 'No' }],
  })
  await line.waitFor()
  await shot(page, '07-roll-one-button')
  expect(await line.getByRole('button').allInnerTexts()).toEqual(['Go and approve'])
  // The card is put out of the way first, so going there is seen: the Session is open in that one card only.
  await page.locator(`${cards}[data-focused]`).waitFor()
  await page.mouse.click(1400, 900)
  await expect.poll(() => page.locator(`${cards}[data-focused]`).count()).toBe(0)
  await line.getByRole('button', { name: 'Go and approve' }).click()
  await expect.poll(() => page.locator(`${cards}[data-focused]`).count()).toBe(1)
  expect(await page.locator(CENTER).count()).toBe(0)
  expect(await page.evaluate(() => window.__OA_NOTICE_ACTIONS__)).toEqual([])
  await page.waitForTimeout(ROLL_IN_MS)
  expect(await line.count()).toBe(0)
})

it('works on the selected row: opened on the first one needing the user, ⌘↩ allows it, ↓ and 4 answer the question\'s fourth (S11 2.7)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'keys')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionOf(page)
  await notify(page, {
    id: 'ask', kind: 'fixture.question', ask: 'question', title: 'How long', about: { sessionId: 'question-session' },
    actions: ['5 min', '15 min', '30 min', '1 hour'].map((label, at) => ({ id: `option/${String(at)}`, label })),
  })
  await notify(page, {
    id: 'approve', kind: 'fixture.approval', ask: 'approval', title: 'localhost:5173', about: { sessionId: session },
    actions: [{ id: 'allow', label: 'Allow once' }, { id: 'deny', label: 'No' }],
  })
  await openCenter(page)
  const waiting = page.locator(CENTER).getByRole('group', { name: 'Needs you' })
  const selected = waiting.locator('[data-oa-notice-row][data-selected]')
  expect(await selected.innerText()).toContain('localhost:5173')
  await shot(page, '08-center-selected')
  await page.keyboard.press('Meta+Enter')
  await expect.poll(() => page.evaluate(() => window.__OA_NOTICE_ACTIONS__)).toEqual([['approve', 'allow']])
  await page.keyboard.press('ArrowDown')
  expect(await selected.innerText()).toContain('How long')
  await page.keyboard.press('Digit4')
  await expect.poll(() => page.evaluate(() => window.__OA_NOTICE_ACTIONS__)).toEqual([['approve', 'allow'], ['ask', 'option/3']])
  expect(await page.locator(CENTER).count()).toBe(1)
})

/** How the rolling line lays out a notice, as the eye reads it: its width, the button, and which words are cut. */
async function rolledLayout(page: Page, post: Record<string, unknown>) {
  await notify(page, post)
  const line = page.locator('[data-oa-notice-roll]')
  await line.waitFor()
  await line.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => undefined))))
  const facts = await page.evaluate(() => {
    const rolled = document.querySelector('[data-oa-notice-roll]')
    const bellBox = document.querySelector('[data-oa-notice-bell]')?.getBoundingClientRect()
    const button = rolled?.querySelector('button')?.getBoundingClientRect()
    const name = rolled?.querySelector('b')
    const event = name?.nextElementSibling
    const isDrawn = rolled instanceof HTMLElement && name instanceof HTMLElement && event instanceof HTMLElement
    if (!isDrawn || bellBox === undefined || button === undefined) return undefined
    const box = rolled.getBoundingClientRect()
    const isCut = (element: HTMLElement) => element.scrollWidth > element.clientWidth
    return {
      width: box.width,
      isButtonInside: button.left >= box.left && button.right <= box.right,
      isClearOfBell: box.right <= bellBox.left,
      isNameCut: isCut(name),
      isEventCut: isCut(event),
      overflow: [getComputedStyle(name).textOverflow, getComputedStyle(event).textOverflow],
    }
  })
  if (facts === undefined) throw new Error('the line, its button, its name or what happened is not drawn')
  return facts
}

it('keeps a long line\'s button whole and clear of the bell; the summary, the name and only then what happened give way (S11 2.8)', async () => {
  const { page } = await openCanvas()
  const approve = { kind: 'fixture.approval', ask: 'approval', actions: [{ id: 'allow', label: 'Allow once' }] }
  const longName = await rolledLayout(page, {
    ...approve, id: 'long-name', title: 'Cannot reach the backend on this machine at all today', event: 'needs approval',
    summary: 'The window keeps trying in the background every few seconds',
  })
  await shot(page, '07-long-line')
  expect(longName.width).toBeLessThanOrEqual(332)
  expect([longName.isButtonInside, longName.isClearOfBell]).toEqual([true, true])
  // What happened shows whole while the name is still there to give way.
  expect([longName.isEventCut, longName.isNameCut]).toEqual([false, true])
  expect(longName.overflow).toEqual(['ellipsis', 'ellipsis'])
  // Opening the center puts the line away (S11 2.1), so the next one rolls out on its own.
  await openCenter(page)
  await page.keyboard.press('Escape')
  await page.locator(CENTER).waitFor({ state: 'detached' })
  // What happened is itself too long (N15a): it gives way last, and the button still shows whole.
  const longEvent = await rolledLayout(page, {
    ...approve, id: 'long-event', title: 'Release notes for the login fix',
    event: 'needs approval for this very long command before it can go on with the rest of the run',
    summary: 'pnpm build && pnpm preview',
  })
  await shot(page, '08-long-event')
  expect(longEvent.width).toBeLessThanOrEqual(332)
  expect([longEvent.isButtonInside, longEvent.isClearOfBell]).toEqual([true, true])
  expect([longEvent.isEventCut, longEvent.isNameCut]).toEqual([true, true])
})

it('rolls the line out of the bell on the right bar toward the canvas and opens the center beside the bar, both from the default place (S11 1.5, 2.8)', async () => {
  const { page } = await openCanvas()
  const bell = page.locator(BELL)
  await bell.waitFor()
  await notify(page, { id: 'r', kind: 'fixture.replied', title: 'Release notes', summary: 'All done' })
  const line = page.locator('[data-oa-notice-roll]')
  await line.waitFor()
  await line.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => undefined))))
  await shot(page, '09-roll-right-bar')
  const [bellBox, lineBox, barBox] = [
    await bell.boundingBox(), await line.boundingBox(), await page.locator('[data-oa-bar="right"]').boundingBox(),
  ]
  if (bellBox === null || lineBox === null || barBox === null) throw new Error('the bell, its line or the right bar is not drawn')
  // Leftward out of the bell, 32 high, level with it, 8 short of the bar (S11 2.8 竖栏).
  expect(Math.round(lineBox.height)).toBe(32)
  expect(Math.round(lineBox.y + lineBox.height / 2)).toBe(Math.round(bellBox.y + bellBox.height / 2))
  expect(Math.round(barBox.x - (lineBox.x + lineBox.width))).toBe(8)
  await openCenter(page)
  await shot(page, '10-center-right-bar')
  const center = await page.locator(CENTER).boundingBox()
  // Out of the bar, 4 past its inner edge, along the bar's height 4 in from its ends (S11 1.5, 图 20).
  expect(center && {
    right: Math.round(barBox.x - (center.x + center.width)), top: Math.round(center.y - barBox.y),
    bottom: Math.round(barBox.y + barBox.height - (center.y + center.height)), width: center.width,
  }).toEqual({ right: 4, top: 4, bottom: 4, width: CENTER_WIDTH_PX })
})
