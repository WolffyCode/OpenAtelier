/**
 * The cards in the whole window (开发员甲): opening, tabs, merging and dragging out, maximizing and pinning, focus,
 * conversations on the cards. The canvas and the shell are in canvas-shell.e2e.ts.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import {
  cards, editor, focus, reply, openCanvas, openAnotherWindow, newChat, addSecondCard, say, headerPoint, storedRecord,
  VIEW_SAVED_TIMEOUT_MS, sessionsButton, bringHeadDown, chooseFolder, givePaths, holdStateWrite,
  NO_PROJECT_FOLDER, attachedFile, pickHeld, promptsOf, referredFiles, sessionShown,
} from './support/composition-window.ts'
import { CAMERA_FAR_MS } from '../src/layout/camera-flight.ts'
import { FIXED_ACCENT } from './support/theme-probe.ts'

/** Well past the time a tab takes to change its conversation once the Host has answered (about 40 ms). */
const SWITCH_WOULD_SHOW_MS = 600

/** Where the top row starts in a window, after the window buttons (S15 一, Bars.module.css --oa-top-row-start). */
const TOP_ROW_START_IN_A_WINDOW = 84
/** Where it starts in full screen, which has no window buttons. */
const TOP_ROW_START_IN_FULL_SCREEN = 8

async function dropNote(page: Page, target: Locator) {
  const transfer = await page.evaluateHandle(() => {
    const files = new DataTransfer()
    files.items.add(new File(['one'], '中文 附件.txt', { type: 'text/plain' }))
    return files
  })
  for (const event of ['dragenter', 'dragover', 'drop']) {
    await target.locator(editor).dispatchEvent(event, { dataTransfer: transfer })
  }
  await transfer.dispose()
}

/** The world's translation and scale, which a maximized card must leave alone. */
async function worldView(page: Page) {
  return page.locator('[data-oa-world]').evaluate((element: HTMLElement) => getComputedStyle(element).transform)
}

/** Drag a card's right edge until the card is this wide, with ⌘ held so it does not snap. */
async function resizeCardTo(page: Page, card: Locator, width: number) {
  const box = await card.boundingBox()
  const edge = await card.locator('[data-edge="e"]').boundingBox()
  if (!box || !edge) throw new Error('No card edge')
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
  await page.mouse.down()
  await page.keyboard.down('Meta')
  await page.mouse.move(edge.x + edge.width / 2 + width - box.width, edge.y + edge.height / 2, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await expect.poll(async () => Math.round((await card.boundingBox())?.width ?? 0)).toBe(width)
}

/** Press one card's header, rest the pointer at a point until the merge chip shows, and release. */
async function mergeAt(page: Page, card: Locator, onto: { x: number; y: number }) {
  const from = await headerPoint(card)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(onto.x, onto.y, { steps: 12 })
  await page.locator('[data-oa-merge-chip]').waitFor()
  await page.mouse.up()
}

it('opens an untitled chat at 440 by 360 without showing its workspace name', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const head = card.locator('[data-oa-card-head]')
  await expect.poll(() => head.innerText()).toContain('New session')
  expect(await card.boundingBox()).toMatchObject({ width: 440, height: 360 })
  await page.keyboard.type('Check the new chat title')
  await page.keyboard.press('Enter')
  await expect.poll(() => head.innerText(), { timeout: 15_000 }).toContain('canvas test reply')
})

/** The thumb of a card's content: the l2 scrollbar colour while shown, none at rest. */
const SHOWN_THUMB = 'rgba(78, 86, 102, 0.55)'
const HIDDEN_THUMB = 'rgba(0, 0, 0, 0)'
/** The thumb's hover colour. Chromium's computed style matches the thumb's :hover against the scroller's own hover, so
    a pointer anywhere over the scroller reads it; the thumb is painted in it only under the pointer. */
const SHOWN_THUMB_HOVER = 'rgba(90, 99, 117, 0.85)'
/** A chat long enough that restyling all of it shows: 80 messages. */
const LONG_CHAT_TURNS = 40
/** How many times the pointer goes over the chat and away. */
const HOVER_CROSSINGS = 4
/** A frame this long is a long animation frame (the browser's own threshold). */
const LONG_FRAME_MS = 50

it('fades only the scrollable edges of a long chat and hides its idle thumb', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  for (let turn = 0; turn < 4; turn += 1) {
    await say(page, 'Scroll through conversation turn ' + String(turn))
    await page.locator('p').filter({ hasText: reply }).nth(turn).waitFor()
  }
  const port = page.locator('[data-conversation-scroll]').first()
  const edges = () => port.evaluate((element) => {
    const style = getComputedStyle(element)
    return [style.getPropertyValue('--oa-fade-top'), style.getPropertyValue('--oa-fade-bottom')]
  })
  await port.evaluate((element) => { element.scrollTop = 0 })
  await expect.poll(edges).toEqual(['0px', '18px'])
  await port.hover()
  await page.mouse.wheel(0, 100)
  await expect.poll(edges).toEqual(['18px', '18px'])
  await page.mouse.move(800, 500)
  const thumb = () => port.evaluate(element => getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor)
  await expect.poll(thumb).toBe(SHOWN_THUMB)
  await expect.poll(thumb).toBe(HIDDEN_THUMB)
  await port.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await expect.poll(edges).toEqual(['18px', '0px'])
})

it('shows a long chat\'s thumb while the pointer is over its content and hides it when the pointer leaves, restyling nothing inside', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  for (let turn = 0; turn < LONG_CHAT_TURNS; turn += 1) {
    await say(page, 'A long conversation, turn ' + String(turn))
    await page.locator('p').filter({ hasText: reply }).nth(turn).waitFor()
  }
  const body = await page.locator('[data-oa-card-body]').boundingBox()
  if (!body) throw new Error('No card body')
  const port = page.locator('[data-conversation-scroll]').first()
  const thumb = () => port.evaluate(element => getComputedStyle(element, '::-webkit-scrollbar-thumb').backgroundColor)
  // The thumb's colour, read deep inside the content: a rebinding of the inherited variable on the content (how the
  // thumb used to show) would change it there, and restyle every element of the chat each time the pointer crossed.
  const innerThumb = () => page.locator('p').filter({ hasText: reply }).last()
    .evaluate(element => getComputedStyle(element).getPropertyValue('--dsh-scrollbar-thumb').trim())
  const away = { x: body.x - 80, y: body.y + body.height / 2 }
  const over = { x: body.x + body.width / 2, y: body.y + body.height / 2 }
  await page.mouse.move(away.x, away.y)
  await expect.poll(thumb).toBe(HIDDEN_THUMB)
  const innerAtRest = await innerThumb()
  await page.evaluate(() => {
    const frames: number[] = []
    window.__longFrames = frames
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) frames.push(entry.duration)
    }).observe({ type: 'long-animation-frame' })
  })
  for (let crossing = 0; crossing < HOVER_CROSSINGS; crossing += 1) {
    await page.mouse.move(over.x, over.y, { steps: 4 })
    await expect.poll(thumb).toBeOneOf([SHOWN_THUMB, SHOWN_THUMB_HOVER])
    expect(await innerThumb()).toBe(innerAtRest)
    await page.mouse.move(away.x, away.y, { steps: 4 })
    await expect.poll(thumb).toBe(HIDDEN_THUMB)
  }
  const longFrames = await page.evaluate(() => window.__longFrames ?? [])
  expect(longFrames.filter(duration => duration > LONG_FRAME_MS)).toEqual([])
})

it('keeps the header buttons in one fixed order, 26 square and 2 apart, with one tab or several (K3)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const head = page.locator('[data-oa-card-head]')
  const names = ['Add another tab', 'Pin to screen', 'Card links', 'Maximize', 'Close card']
  const buttonsInOrder = async () => {
    const boxes = await Promise.all(names.map(name => head.getByRole('button', { name, exact: true }).boundingBox()))
    for (const box of boxes) expect(box).toMatchObject({ width: 26, height: 26 })
    for (let index = 2; index < boxes.length; index += 1) {
      const left = boxes[index - 1]
      const right = boxes[index]
      expect((right?.x ?? 0) - ((left?.x ?? 0) + (left?.width ?? 0))).toBe(2)
    }
    return boxes
  }
  await buttonsInOrder()
  expect(await head.getByRole('button', { name: 'More', exact: true }).count()).toBe(0)
  await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
  await head.getByRole('tablist').waitFor()
  const [add, pin] = await buttonsInOrder()
  const strip = await head.getByRole('tablist').boundingBox()
  if (!strip || !pin || !add) throw new Error('Missing header parts')
  expect(add.x - strip.x - strip.width).toBeCloseTo(6, 0)
  expect(add.x + add.width + 24).toBeLessThanOrEqual(pin.x)
  expect(pin.y + pin.height / 2).toBe(strip.y + strip.height / 2)
  await head.getByRole('tab').last().getByRole('button', { name: 'Close tab' }).click()
  await head.getByRole('tablist').waitFor({ state: 'hidden' })
  await buttonsInOrder()
})

it('creates a tab from the real menu and switches back to its draft', async () => {
  const { page } = await openCanvas()
  await page.mouse.click(350, 200, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  await page.getByText('Chat', { exact: true }).click()
  await page.locator(focus).waitFor()
  await page.keyboard.insertText('第一段草稿')
  await page.locator('[data-oa-card-head]').getByRole('button', { name: 'Add another tab', exact: true }).click()
  await page.getByText('Chat', { exact: true }).click()
  await page.locator(focus).waitFor()
  await page.keyboard.insertText('第二段草稿')
  await page.getByRole('tab').first().click()
  await expect.poll(() => page.locator(focus).textContent()).toBe('第一段草稿')
})

it('opens a blank card with ⇧⌘D under the pointer, over the card there and on top, restoring a maximized one first (K13)', async () => {
  const { page } = await openCanvas()
  // The empty canvas's menu shows the key next to 新增卡片.
  await page.mouse.click(350, 200, { button: 'right' })
  const newCard = page.getByRole('menuitem', { name: 'New card' })
  expect(await newCard.innerText()).toMatch(/^New card\s*⇧\s*⌘\s*D$/u)
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
  const pointer = { x: 700, y: 400 }
  await page.mouse.move(pointer.x, pointer.y)
  await page.keyboard.press('Meta+Shift+KeyD')
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  const headCentre = async (card: Locator) => {
    const box = await card.locator('[data-oa-card-head]').boundingBox()
    if (!box) throw new Error('No card header')
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  }
  const first = page.locator(cards).first()
  await expect.poll(() => headCentre(first)).toEqual(pointer)
  const firstId = await first.getAttribute('data-oa-card')
  await page.keyboard.press('Meta+Shift+KeyD')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  // The cards are drawn in their own order, so the new one is the id that was not there before.
  const ids = await page.locator(cards).evaluateAll(list => list.map(card => (card as HTMLElement).dataset.oaCard))
  const secondId = String(ids.find(id => id !== firstId))
  const second = page.locator(`[data-oa-card="${secondId}"]`)
  await expect.poll(() => headCentre(second)).toEqual(pointer)
  await expect.poll(() => second.getAttribute('data-focused')).toBe('')
  const onTop = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y + 60)?.closest('[data-oa-card]')?.getAttribute('data-oa-card'), pointer)
  expect(onTop).toBe(secondId)
  // The new card has the focus, so ⇧⌘↩ maximizes it; ⇧⌘D restores it before opening the next one.
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(() => second.getAttribute('data-maximized')).toBe('')
  await page.keyboard.press('Meta+Shift+KeyD')
  await expect.poll(() => page.locator(cards).count()).toBe(3)
  expect(await page.locator(`${cards}[data-maximized]`).count()).toBe(0)
})

it('keeps the camera still for a card put down near the bottom edge, by ⇧⌘D and by 新增卡片 (S10 第四节)', async () => {
  const { page } = await openCanvas()
  const world = page.locator('[data-oa-world]')
  const cameraBefore = await world.evaluate(element => (element as HTMLElement).style.transform)
  const headCentreOf = async (index: number) => {
    const box = await page.locator(cards).nth(index).locator('[data-oa-card-head]').boundingBox()
    if (!box) throw new Error('No card header')
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  }
  const nearBottom = { x: 700, y: 800 }
  await page.mouse.move(nearBottom.x, nearBottom.y)
  await page.keyboard.press('Meta+Shift+KeyD')
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await expect.poll(() => headCentreOf(0)).toEqual(nearBottom)
  await expect.poll(() => page.locator(cards).first().getAttribute('data-focused')).toBe('')
  // A flight would have started and ended within the longest one.
  await page.waitForTimeout(CAMERA_FAR_MS[1])
  expect(await world.evaluate(element => (element as HTMLElement).style.transform)).toBe(cameraBefore)
  await page.mouse.click(300, 820, { button: 'right' })
  await page.getByRole('menuitem', { name: 'New card' }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  await page.waitForTimeout(CAMERA_FAR_MS[1])
  expect(await world.evaluate(element => (element as HTMLElement).style.transform)).toBe(cameraBefore)
})

it('keeps a grid card through restart and opens new chats beside it', async () => {
  const { page, restart, sandbox } = await openCanvas()
  await page.mouse.click(250, 150, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  await page.getByText('Chat', { exact: true }).waitFor()
  // The card shows before its write reaches the Host; a restart in between would lose it.
  const cardId = await page.locator(cards).getAttribute('data-oa-card') ?? ''
  await expect.poll(() => storedRecord(sandbox.home, cardId)?.selected, { timeout: VIEW_SAVED_TIMEOUT_MS }).toBeDefined()
  await restart()
  await page.getByText('Chat', { exact: true }).waitFor()
  await newChat(page)
  await say(page, 'other card')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(await page.locator(cards).count()).toBe(2)
})

it('attaches a dropped file only on its receiving card and keeps it through a tab switch', async () => {
  const { page } = await openCanvas()
  await givePaths(page)
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  await dropNote(page, first)
  const dropped = attachedFile(first, '中文 附件.txt')
  await dropped.waitFor()
  // A copy goes along, not the path, even where the window knows it.
  expect(await first.locator(referredFiles).count()).toBe(0)
  expect(await attachedFile(second, '中文 附件.txt').count()).toBe(0)
  await first.locator('[data-oa-card-head]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add another tab' }).click()
  await page.getByText('Chat', { exact: true }).click()
  await first.locator(focus).waitFor()
  await first.getByRole('tab').first().click()
  await dropped.waitFor()
})

it('reveals an existing session from the Sessions panel and opens no other card', async () => {
  const { page, restart } = await openCanvas()
  await newChat(page)
  await say(page, 'find this')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const original = await page.locator(cards).getAttribute('data-oa-card')
  await page.mouse.click(1510, 850)
  await (await sessionsButton(page)).click()
  await page.getByRole('searchbox').fill('default')
  await page.locator('[data-archived=false]').filter({ hasText: reply }).click()
  await page.locator(focus).waitFor()
  expect(await page.locator(cards).count()).toBe(1)
  expect(await page.locator(cards).getAttribute('data-oa-card')).toBe(original)
  await restart()
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(await page.locator(cards).getAttribute('data-oa-card')).toBe(original)
})

it('records only the initiating component when a different card has focus', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const directory = join(sandbox.home, 'Open files')
  mkdirSync(directory)
  for (const name of ['one', 'two']) writeFileSync(join(directory, name), 'file contents ' + name)
  await chooseFolder(page, directory)
  await page.getByText('Open files', { exact: true }).first().waitFor()
  await page.locator(editor).click()
  await say(page, 'open files')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const [[componentId, session]] = await page.evaluate<[[string, string]]>('window.__OA_PROBE__.sessions()')
  await addSecondCard(page)
  const events: Promise<unknown>[] = []
  page.on('console', (line) => {
    if (line.type() === 'debug' && line.text().startsWith('Canvas open')) events.push(line.args()[1]!.jsonValue())
  })
  await page.evaluate('window.__OA_PROBE__.addresses(' + JSON.stringify(session) + ')')
  for (const name of ['one', 'two']) {
    await page.getByRole('tab').filter({ hasText: name }).click()
    await page.getByText('file contents ' + name, { exact: true }).waitFor()
  }
  await expect.poll(() => events.length).toBe(5)
  const canvasId = await page.locator('[data-oa-canvas]').getAttribute('data-oa-canvas')
  expect(await Promise.all(events)).toEqual(['resource', 'content', 'tab', 'resource', 'tab']
    .map((entry, index) => ({ canvasId, componentId, entry, trigger: index === 2 ? 'auto' : 'user' })))
})

it('reports a missing session file at the bridge', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'missing file')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionShown(page)
  if (!session) throw new Error('No conversation')
  await page.evaluate((id) => {
    window.__OA_PROBE__.openIn(id, 'dsh-resource://file/session/' + encodeURIComponent(id) + '/missing')
  }, session)
  await page.getByText('This version cannot display this content on the canvas yet.', { exact: true }).first().waitFor()
})

it('reports an unsupported scene on the canvas', async () => {
  const { page } = await openCanvas()
  await page.evaluate(() => window.__OA_PROBE__.orphan())
  await page.getByText('This kind of content cannot be shown on the canvas yet').first().waitFor()
})

it('keeps focus and selection separate and closes just one page per key press', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'selection')
  const paragraph = page.locator('p').filter({ hasText: reply })
  await paragraph.waitFor()
  await addSecondCard(page)
  await paragraph.hover({ position: { x: 5, y: 10 } })
  const box = await paragraph.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const { x, y, width, height } = range.getBoundingClientRect()
    return { x, y, width, height }
  })
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 10 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('anvas')
  expect(await page.locator(focus).count()).toBe(0)
  await page.keyboard.down('Meta')
  await page.keyboard.down('Alt')
  await page.keyboard.down('KeyW')
  await page.keyboard.down('KeyW')
  await page.keyboard.up('KeyW')
  await page.keyboard.up('Alt')
  await page.keyboard.up('Meta')
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await page.mouse.click(10, 10)
  await page.keyboard.press('Meta+Alt+KeyA')
  await page.keyboard.press('Meta+Alt+KeyW')
  expect(await page.locator(cards).count()).toBe(1)
})

it('turns a grid tab into a chat where it is: the card keeps its place and size (K2)', async () => {
  const { page } = await openCanvas()
  await page.mouse.click(350, 200, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  const card = page.locator(cards)
  const grid = await card.boundingBox()
  expect(grid).toMatchObject({ width: 480, height: 360 })
  const chat = page.getByText('Chat', { exact: true })
  // The first icon takes the keyboard of a new card; Enter opens it.
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Chat')
  await page.keyboard.press('Enter')
  await page.locator(focus).waitFor()
  await say(page, 'already here')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(await card.boundingBox()).toEqual(grid)
  await page.locator('[data-oa-card-head]').getByRole('button', { name: 'Add another tab', exact: true }).click()
  await expect.poll(() => page.getByRole('tab').count()).toBe(2)
  expect(await page.getByRole('tab').last().getAttribute('aria-selected')).toBe('true')
  await chat.click()
  await page.locator(focus).waitFor()
  expect(await page.locator(cards).count()).toBe(1)
  await expect.poll(() => page.getByRole('tab').last().innerText()).not.toContain('New tab')
  expect(await card.boundingBox()).toEqual(grid)
})

it('keeps a grid tab whose Session could not be made, with what was typed, and makes it on retry (K2)', async () => {
  const { page } = await openCanvas()
  await page.mouse.click(350, 200, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  let failNext = true
  await page.route('**/*', async (route) => {
    const isCreate = (route.request().postData() ?? '').includes('"method":"session/create"')
    if (!isCreate || !failNext) return route.fallback()
    failNext = false
    await route.abort('failed')
  })
  await page.getByText('Chat', { exact: true }).click()
  const failure = page.locator('[data-oa-start-failed]')
  await failure.waitFor()
  expect(await page.locator('[data-oa-card-head]').innerText()).toContain('Not created')
  await page.locator(cards).locator('textarea').fill('typed while it failed')
  await failure.getByRole('button', { name: 'Retry', exact: true }).click()
  await failure.waitFor({ state: 'detached' })
  await expect.poll(() => page.locator('[data-composer-input]').first().innerText()).toBe('typed while it failed')
  expect(await page.locator(cards).count()).toBe(1)
})

it('renames, copies, splits a tab and closes the others from its own menu (K11)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const head = card.locator('[data-oa-card-head]')
  // Rename the one tab from its title: a double click on the name.
  await head.getByText('New session', { exact: true }).dblclick()
  const field = head.locator('[data-oa-tab-name-field]')
  await field.waitFor()
  await page.keyboard.type('Planning')
  await page.keyboard.press('Enter')
  await field.waitFor({ state: 'detached' })
  await expect.poll(() => head.innerText()).toContain('Planning')
  // A grid tab beside it; a grid tab has nothing to copy.
  await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
  await expect.poll(() => head.getByRole('tab').count()).toBe(2)
  await head.getByRole('tab').last().click({ button: 'right' })
  expect(await page.getByRole('menuitem', { name: 'Duplicate tab' }).isDisabled()).toBe(true)
  await page.keyboard.press('Escape')
  // Copy the conversation: a new conversation tab right of it, with the keyboard.
  await head.getByRole('tab').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Duplicate tab' }).click()
  await expect.poll(() => head.getByRole('tab').count()).toBe(3)
  await page.locator(focus).waitFor()
  const names = await head.getByRole('tab').allInnerTexts()
  expect(names[0]).toContain('Planning')
  expect(names[2]).toContain('New tab')
  // Split the copy into a card of its own, right of this one, with the focus.
  const before = await card.first().boundingBox()
  await head.getByRole('tab').nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to new card' }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const other = page.locator('[data-oa-card]').filter({ hasNotText: 'Planning' })
  const split = await other.boundingBox()
  expect(split?.width).toBe(before?.width)
  expect(split?.y).toBe(before?.y)
  expect(split?.x).toBeGreaterThanOrEqual((before?.x ?? 0) + (before?.width ?? 0))
  await expect.poll(() => other.getAttribute('data-focused')).toBe('')
  await other.locator(focus).waitFor()
  // Rename from the menu: the field keeps the keyboard the menu gives back.
  const firstId = await page.locator('[data-oa-card]').filter({ hasText: 'Planning' }).getAttribute('data-oa-card') ?? ''
  const firstHead = page.locator(`[data-oa-card="${firstId}"] [data-oa-card-head]`)
  await firstHead.getByRole('tab').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename tab…' }).click()
  const menuField = firstHead.locator('[data-oa-tab-name-field]')
  await menuField.waitFor()
  await expect.poll(() => menuField.evaluate(element => element === document.activeElement)).toBe(true)
  await page.keyboard.type('Plan B')
  await page.keyboard.press('Enter')
  await expect.poll(() => firstHead.innerText()).toContain('Plan B')
  // Close the others: the grid tab goes, the card keeps its conversation as its title.
  await firstHead.getByRole('tab').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close other tabs' }).click()
  await expect.poll(() => firstHead.getByRole('tab').count()).toBe(0)
  expect(await firstHead.innerText()).toContain('Plan B')
})

const TAB_TIP_SHOTS = process.env.OA_TAB_TIP_SHOTS
/** Longer than the half second a pointer rests before a tip shows. */
const PAST_TIP_DELAY_MS = 900

it('tells a tab\'s name in a tip while the tab does not show all of it, one tip at a time and none while a tab is dragged', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const head = card.locator('[data-oa-card-head]')
  const tips = () => page.getByRole('tooltip').allInnerTexts()
  const rename = async (shownName: Locator, name: string) => {
    await shownName.dblclick()
    await head.locator('[data-oa-tab-name-field]').waitFor()
    await page.keyboard.type(name)
    await page.keyboard.press('Enter')
    await head.locator('[data-oa-tab-name-field]').waitFor({ state: 'detached' })
  }
  await rename(head.getByText('New session', { exact: true }), 'Planning')
  for (const count of [2, 3]) {
    await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
    await expect.poll(() => head.getByRole('tab').count()).toBe(count)
  }
  await head.getByRole('tab').last().click()
  // 440 wide, three tabs: the two not shown are icons, and still have their names for a screen reader.
  expect((await card.boundingBox())?.width).toBe(440)
  await expect.poll(() => head.locator('[role="tab"][data-icon-only]').count()).toBe(2)
  const planning = head.getByRole('tab', { name: 'Planning' })
  expect(await planning.count()).toBe(1)
  await planning.hover()
  await expect.poll(tips).toEqual(['Planning'])
  if (TAB_TIP_SHOTS !== undefined) {
    mkdirSync(TAB_TIP_SHOTS, { recursive: true })
    await page.waitForTimeout(200)
    const box = await card.boundingBox()
    if (box !== null) await page.screenshot({ path: join(TAB_TIP_SHOTS, 'tab-tip.png'), clip: { x: box.x - 20, y: box.y - 20, width: box.width + 40, height: 180 } })
  }

  // Pressed and dragged along the strip, over the other icon, no tip comes along.
  const [from, over] = [await planning.boundingBox(), await head.getByRole('tab').nth(1).boundingBox()]
  if (from === null || over === null) throw new Error('no tabs')
  await page.mouse.down()
  await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2, { steps: 6 })
  await page.waitForTimeout(PAST_TIP_DELAY_MS)
  expect(await tips()).toEqual([])
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.mouse.move(1500, 900)

  // The shown tab says its whole name: no tip on it, and the ×'s own on the ×.
  const shown = head.locator('[role="tab"][aria-selected="true"]')
  const title = shown.locator('[class*="title"]')
  expect(await title.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await title.hover()
  await page.waitForTimeout(PAST_TIP_DELAY_MS)
  expect(await tips()).toEqual([])
  await shown.locator('[data-oa-tab-close]').hover()
  await expect.poll(tips).toEqual(['Close tab'])
  await page.mouse.move(1500, 900)

  // Cut by an ellipsis, it is told in full; on the × only the ×'s is.
  const long = 'Release notes for the third week of December'
  await rename(title, long)
  expect(await title.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
  await page.mouse.move(1500, 900)
  await title.hover()
  await expect.poll(tips).toEqual([long])
  await shown.locator('[data-oa-tab-close]').hover()
  await expect.poll(tips).toEqual(['Close tab'])
})

it('narrows other tabs to icons, scrolls them, counts the unseen in 「⌄ n」 and lists them there; a narrow card shows icons, the narrowest only 「⌄ n」 (K6)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const head = card.locator('[data-oa-card-head]')
  const strip = head.getByRole('tablist')
  const more = head.locator('[data-oa-tabs-more]')
  // The other tabs whose drawn icon or words are cut by the strip or lie under a fade (20 on the left, 28 on the right):
  // the words as drawn (their text's box, inside the name's own), not the room around them; a tab fully drawn in sight
  // is not counted (卡片实现规格 4.3).
  const unseenOnScreen = () => strip.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const fade = element.dataset.fade ?? ''
    const from = box.left + (fade === 'left' || fade === 'both' ? 20 : 0) - 0.5
    const to = box.right - (fade === 'right' || fade === 'both' ? 28 : 0) + 0.5
    const drawnOf = (part: Element) => {
      const own = part.getBoundingClientRect()
      if (part.textContent === '' || part.querySelector('svg') !== null) return own
      const range = document.createRange()
      range.selectNodeContents(part)
      const words = range.getBoundingClientRect()
      return { left: Math.max(words.left, own.left), right: Math.min(words.right, own.right) }
    }
    return [...element.querySelectorAll('[role="tab"][aria-selected="false"]')].filter((tab) => {
      const parts = [...tab.children].filter(part => part.tagName !== 'BUTTON' && part.getClientRects().length > 0).map(drawnOf)
      return parts.some(part => part.left < from || part.right > to)
    }).length
  })
  const tabWidths = () => head.getByRole('tab').evaluateAll(tabs => tabs.map(tab => tab.getBoundingClientRect().width))
  await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
  await resizeCardTo(page, card, 300)
  for (let added = 0; added < 4; added += 1) {
    const count = await head.getByRole('tab').count()
    await head.locator('[data-oa-add-tab]').click()
    await expect.poll(() => head.getByRole('tab').count()).toBe(count + 1)
    // The strip is measured again after the tab is drawn: two frames later 「⌄ n」 is as it will stay.
    await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve) }) }))
    if (await more.count() > 0) expect((await tabWidths()).slice(0, -1)).toEqual(Array.from({ length: count }, () => 30))
  }
  await expect.poll(() => head.getByRole('tab').count()).toBe(6)
  expect((await tabWidths()).slice(0, -1)).toEqual([30, 30, 30, 30, 30])
  expect(await strip.getAttribute('data-fade')).toBe('left')
  expect(Number(await more.getAttribute('data-oa-tabs-more'))).toBe(await unseenOnScreen())
  // 「⌄ n」 says what it is in the shared bubble (审查 1.8).
  expect(await more.getAttribute('title')).toBeNull()
  await more.hover()
  await expect.poll(() => page.getByRole('tooltip').count()).toBe(1)
  await page.mouse.move(5, 500)
  // A vertical wheel over the strip scrolls it sideways: both ends fade.
  await head.getByRole('tab').first().click()
  await expect.poll(() => strip.getAttribute('data-fade')).toBe('right')
  // A tab drawn whole in sight is not counted: the count goes by the drawn words, and a name's box ends where its words
  // do, never stretched toward the × into the fade (测试员 12-17, 02a).
  await expect.poll(async () => Number(await more.getAttribute('data-oa-tabs-more'))).toBe(await unseenOnScreen())
  const nameOverhangs = await strip.evaluate(element => [...element.querySelectorAll('[role="tab"] [class*="title"]')].map((name) => {
    const range = document.createRange()
    range.selectNodeContents(name)
    return Math.round(name.getBoundingClientRect().right - range.getBoundingClientRect().right)
  }))
  expect(nameOverhangs.every(overhang => overhang <= 0)).toBe(true)
  await strip.hover()
  await page.mouse.wheel(0, 120)
  await expect.poll(() => strip.getAttribute('data-fade')).toBe('both')
  const counted = await more.getAttribute('data-oa-tabs-more')
  expect(Number(counted)).toBe(await unseenOnScreen())
  // Pointing at a tab shows its × but does not change the count, also once it has been measured again. The pointer goes
  // to the middle of the strip, over a tab in sight: hovering a tab by its locator would scroll it into sight first.
  const stripMiddle = await strip.boundingBox()
  await page.mouse.move((stripMiddle?.x ?? 0) + (stripMiddle?.width ?? 0) / 2, (stripMiddle?.y ?? 0) + (stripMiddle?.height ?? 0) / 2)
  await page.waitForTimeout(200)
  expect(await more.getAttribute('data-oa-tabs-more')).toBe(counted)
  expect(Number(counted)).toBe(await unseenOnScreen())
  // 「⌄ n」 lists all six under its title, the shown one checked; picking the last shows it and scrolls it into sight.
  await more.click()
  await page.getByText('This card’s 6 tabs', { exact: true }).waitFor()
  const [moreBox, listBox] = await Promise.all([more.boundingBox(), page.getByRole('menu').boundingBox()])
  expect(Math.round((listBox?.y ?? 0) - ((moreBox?.y ?? 0) + (moreBox?.height ?? 0)))).toBe(6)
  expect(await page.getByRole('menuitemradio').count()).toBe(6)
  expect(await page.getByRole('menuitemradio', { checked: true }).count()).toBe(1)
  await page.getByRole('menuitemradio').last().click()
  await expect.poll(() => head.getByRole('tab').last().getAttribute('aria-selected')).toBe('true')
  const [stripBox, lastBox] = await Promise.all([strip.boundingBox(), head.getByRole('tab').last().boundingBox()])
  expect((lastBox?.x ?? 0) + (lastBox?.width ?? 0)).toBeLessThanOrEqual((stripBox?.x ?? 0) + (stripBox?.width ?? 0))
  // Wide enough for all: no 「⌄ n」, no fade.
  await resizeCardTo(page, card, 1000)
  await expect.poll(() => more.count()).toBe(0)
  expect(await strip.getAttribute('data-fade')).toBeNull()
  // All six fit without scrolling.
  expect(await strip.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0)
  // A narrow card: the other tabs show their icons alone, the selected one stays in sight with nothing faded over it.
  await resizeCardTo(page, card, 340)
  const narrow = await head.getByRole('tab').evaluateAll(tabs => tabs.map(tab => tab.getBoundingClientRect().width))
  expect(narrow.slice(0, 5)).toEqual([30, 30, 30, 30, 30])
  const [narrowStrip, selectedBox] = await Promise.all([strip.boundingBox(), head.getByRole('tab').last().boundingBox()])
  expect(selectedBox?.x).toBeGreaterThanOrEqual(narrowStrip?.x ?? 0)
  expect((selectedBox?.x ?? 0) + (selectedBox?.width ?? 0)).toBeLessThanOrEqual((narrowStrip?.x ?? 0) + (narrowStrip?.width ?? 0) + 0.5)
  // The narrowest: every tab in 「⌄ n」, the selected tab's icon before its count.
  await resizeCardTo(page, card, 260)
  await expect.poll(() => strip.isVisible()).toBe(false)
  expect(await more.getAttribute('data-oa-tabs-more')).toBe('6')
  expect(await more.locator('svg').count()).toBe(2)
  // Tabs closed until the rest fit: 「⌄ n」 goes, and nothing fades or stays scrolled.
  await resizeCardTo(page, card, 480)
  for (let closed = 0; closed < 4; closed += 1) {
    const count = await head.getByRole('tab').count()
    await head.getByRole('tab').last().getByRole('button', { name: 'Close tab' }).dispatchEvent('click')
    await expect.poll(() => head.getByRole('tab').count()).toBe(count - 1)
  }
  await expect.poll(() => head.getByRole('tab').count()).toBe(2)
  await expect.poll(() => more.count()).toBe(0)
  expect(await strip.getAttribute('data-fade')).toBeNull()
  expect(await strip.evaluate(element => element.scrollLeft)).toBe(0)
})

it('draws a one-screen canvas\'s cards to scale in a smaller window, keeps them where they are seen when it goes back to unlimited, and a second window draws what is stored (C8b)', async () => {
  const { page, sandbox } = await openCanvas()
  const setMode = (mode: 'free' | 'fixed') => page.evaluate(next => window.__OA_PROBE__.setMode(next), mode)
  await setMode('fixed')
  await page.evaluate(() => window.__OA_PROBE__.createCards([{ x: 300, y: 200 }, { x: 900, y: 200 }]))
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const ids = await page.locator(cards).evaluateAll(elements => elements.map(element => element.getAttribute('data-oa-card') ?? ''))
  const boxesOf = (window: Page) => Promise.all(ids.map(async (id) => {
    const box = await window.locator(`[data-oa-card="${id}"]`).boundingBox()
    if (box === null) throw new Error(`card ${id} is not drawn`)
    return box
  }))
  const wide = await boxesOf(page)
  // A smaller window: the range follows it and the cards are drawn to scale (S14 五, 图 13).
  await page.setViewportSize({ width: 1200, height: 760 })
  await expect.poll(async () => (await boxesOf(page))[0]?.width).toBeLessThan(wide[0]?.width ?? 0)
  const scaled = await boxesOf(page)
  // A second window of another size draws the cards to its own scale meanwhile.
  const other = await openAnotherWindow(page, { width: 1440, height: 900 })
  await expect.poll(() => other.locator(cards).count()).toBe(2)
  // Back to unlimited: no card moves or changes size (S14 三「换回无限画布：卡都不动」).
  await setMode('free')
  await page.waitForTimeout(300)
  const after = await boxesOf(page)
  after.forEach((box, index) => {
    const seen = scaled[index]
    expect(Math.abs(box.x - (seen?.x ?? 0))).toBeLessThanOrEqual(1)
    expect(Math.abs(box.y - (seen?.y ?? 0))).toBeLessThanOrEqual(1)
    expect(Math.abs(box.width - (seen?.width ?? 0))).toBeLessThanOrEqual(1)
    expect(Math.abs(box.height - (seen?.height ?? 0))).toBeLessThanOrEqual(1)
  })
  // Stored as seen, in whole pixels; the second window follows the change and draws just that.
  await expect.poll(() => storedRecord(sandbox.home, ids[0] ?? '')?.w).toBe(Math.round(scaled[0]?.width ?? 0))
  const stored = ids.map(id => storedRecord(sandbox.home, id))
  for (const record of stored) for (const value of [record?.x, record?.y, record?.w, record?.h]) expect(Number.isInteger(value)).toBe(true)
  await expect.poll(async () => (await boxesOf(other))[0]?.width).toBeCloseTo(stored[0]?.w ?? 0, 0)
  const inOther = await boxesOf(other)
  inOther.forEach((box, index) => {
    expect(box.width).toBeCloseTo(stored[index]?.w ?? 0, 0)
    expect(box.height).toBeCloseTo(stored[index]?.h ?? 0, 0)
  })
  expect((inOther[1]?.x ?? 0) - (inOther[0]?.x ?? 0)).toBeCloseTo((stored[1]?.x ?? 0) - (stored[0]?.x ?? 0), 0)
  expect((inOther[1]?.y ?? 0) - (inOther[0]?.y ?? 0)).toBeCloseTo((stored[1]?.y ?? 0) - (stored[0]?.y ?? 0), 0)
})

it('shows every tab again once a closed tab leaves room for the rest: 「⌄ n」 does not keep itself by taking the room (K6)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const head = card.locator('[data-oa-card-head]')
  const strip = head.getByRole('tablist')
  const more = head.locator('[data-oa-tabs-more]')
  await resizeCardTo(page, card, 298)
  await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
  await head.locator('[data-oa-add-tab]').click()
  await expect.poll(() => head.getByRole('tab').count()).toBe(3)
  await expect.poll(() => more.count()).toBe(1)
  // Close the middle tab while it is shown: the one right of it is shown and the two left fit the strip.
  await head.getByRole('tab').nth(1).click()
  await head.getByRole('tab').nth(1).getByRole('button', { name: 'Close tab' }).dispatchEvent('click')
  await expect.poll(() => head.getByRole('tab').count()).toBe(2)
  await expect.poll(() => more.count()).toBe(0)
  expect(await strip.getAttribute('data-fade')).toBeNull()
  expect(await strip.evaluate(element => element.scrollLeft)).toBe(0)
  const [stripBox, firstBox, lastBox] = await Promise.all([
    strip.boundingBox(), head.getByRole('tab').first().boundingBox(), head.getByRole('tab').last().boundingBox(),
  ])
  if (stripBox === null || firstBox === null || lastBox === null) throw new Error('the strip is not drawn')
  expect(firstBox.x).toBeGreaterThanOrEqual(stripBox.x)
  expect(lastBox.x + lastBox.width).toBeLessThanOrEqual(stripBox.x + stripBox.width + 0.5)
})

it('measures the header as the spec says: its box, buttons, icons, tip, tabs and the title line (K3)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const head = card.locator('[data-oa-card-head]')
  const styleOf = (locator: Locator, ...properties: string[]) => locator.evaluate((element, names) => {
    const style = getComputedStyle(element)
    return names.map(name => style.getPropertyValue(name))
  }, properties)
  // The card's own surface, with a line at its foot over the buttons (owner 12-21).
  expect(await styleOf(head, 'height', 'padding-left', 'padding-right', 'background-color', 'border-bottom-width'))
    .toEqual(['38px', '6px', '6px', 'rgb(40, 44, 52)', '0px'])
  expect(await head.evaluate((element) => {
    const line = getComputedStyle(element, '::after')
    return [line.height, line.bottom, line.width, line.backgroundColor]
  })).toEqual(['1px', '0px', `${String(await head.evaluate(element => element.clientWidth))}px`, 'rgb(52, 58, 69)'])
  expect((await head.locator('[data-oa-head-blank]').boundingBox())?.width).toBeGreaterThanOrEqual(24)
  // A single tab still offers its own close command.
  const title = head.locator('[data-oa-title-tab]')
  expect(await styleOf(title.locator('span').last(), 'font-weight')).toEqual(['600'])
  expect(await title.getByRole('button', { name: 'Close tab' }).count()).toBe(1)
  // The buttons: 26 square, rounded 6, their icons 16 in the icon color, the right drawings.
  const buttons = head.locator('button[data-control]:not([data-oa-tab-close]):visible')
  expect(await buttons.evaluateAll(all => all.map(button => button.querySelector('svg')?.dataset.oaIcon)))
    .toEqual(['general/add', 'general/pin', 'link-chain', 'max-arrows', 'general/close'])
  for (const button of await buttons.all()) {
    expect(await styleOf(button, 'width', 'height', 'border-radius', 'color')).toEqual(['26px', '26px', '6px', 'rgb(142, 147, 157)'])
    expect(await button.locator('svg').getAttribute('width')).toBe('16')
  }
  // A tip below the maximize button, 6 under it, after the pointer rests there, with its keys.
  const maximize = head.getByRole('button', { name: 'Maximize', exact: true })
  expect(await styleOf(title.locator('[data-oa-tab-close]'), 'color')).toEqual(['rgb(142, 147, 157)'])
  await maximize.hover()
  expect(await styleOf(maximize, 'color')).toEqual(['rgb(171, 178, 191)'])
  const tip = page.getByRole('tooltip')
  await tip.waitFor()
  const [buttonBox, tipBox] = await Promise.all([maximize.boundingBox(), tip.boundingBox()])
  expect(Math.round((tipBox?.y ?? 0) - ((buttonBox?.y ?? 0) + (buttonBox?.height ?? 0)))).toBe(6)
  expect(await tip.innerText()).toMatch(/Maximize/u)
  // The pin's tip says on a second line what pinning does (卡片实现规格 5.2).
  await head.getByRole('button', { name: 'Pin to screen', exact: true }).hover()
  await expect.poll(() => tip.innerText()).toMatch(/Pin to screen[\s\S]*Stays on the screen, not panned or zoomed with the canvas/u)
  // The close button's tip has its keys as the registry gives them: ⇧⌘W, ⌥⇧⌘W on the web (卡片实现规格 5.2, 画布交互规格 6.2).
  const closeKeys = (await page.evaluate(() => window.__OA_PROBE__.keysOf('canvas.closeCard'))).join('')
  expect(closeKeys).not.toBe('')
  await head.getByRole('button', { name: 'Close card', exact: true }).hover()
  await expect.poll(async () => (await tip.innerText()).replace(/\s/gu, '')).toBe(`Closecard${closeKeys}`)
  await page.mouse.move(10, 10)
  // Tabs are blocks rounded all round, in the middle of the header; the focused card's shown one is blue.
  await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
  await head.getByRole('tablist').waitFor()
  expect(await styleOf(head, 'border-bottom-width', 'border-bottom-color')).not.toEqual(['1px', 'rgba(0, 0, 0, 0)'])
  const tab = head.getByRole('tab').first()
  expect(await styleOf(tab, 'height', 'padding-left', 'padding-right', 'border-radius', 'font-size'))
    .toEqual(['28px', '11px', '10px', '6px', '13px'])
  const [tabBox, headBox] = [await tab.boundingBox(), await head.boundingBox()]
  expect((tabBox?.y ?? 0) - (headBox?.y ?? 0)).toBe(5)
  expect(await styleOf(head.getByRole('tab', { selected: true }), 'background-color', 'box-shadow')).toEqual(FIXED_ACCENT.shownTab)
  // The × of a tab not shown is clear until the tab is pointed at.
  const close = tab.getByRole('button', { name: 'Close tab' })
  expect(await styleOf(close, 'opacity', 'width')).toEqual(['0', '14px'])
  await tab.hover()
  await expect.poll(async () => (await styleOf(close, 'opacity'))[0]).toBe('1')
  // Pinned: the solid pin in the link color.
  await head.getByRole('button', { name: 'Pin to screen', exact: true }).click()
  const unpin = head.getByRole('button', { name: 'Unpin', exact: true })
  expect(await unpin.locator('svg').getAttribute('data-oa-icon')).toBe('pin-filled')
  expect(await styleOf(unpin, 'color')).toEqual(['rgb(97, 175, 239)'])
  await unpin.click()
  // Maximized, with its tabs: the whole window, so no pin and no closing the card; links, a new tab and 还原 stay, and
  // each tab keeps its own × (卡片实现规格 7, owner 2026-12-19).
  await maximize.click()
  await expect.poll(() => card.getAttribute('data-maximized')).toBe('')
  const headButtons = () => head.locator('button[data-control]:not([data-oa-tab-close]):visible').evaluateAll(buttons => buttons
    .filter(button => button.closest('[role="tab"]') === null).map(button => button.getAttribute('aria-label')))
  expect(await headButtons()).toEqual(['Card links', 'Add another tab', 'Restore'])
  expect(await head.getByRole('tab').first().getByRole('button', { name: 'Close tab' }).count()).toBe(1)
  // Not from the blank's menu either, nor by ⇧⌘W (the web's ⌥⇧⌘W); the search panel's command says why at the bottom.
  await head.locator('[data-oa-head-blank]').click({ button: 'right' })
  const cardMenu = page.getByRole('menu')
  await cardMenu.getByRole('menuitem', { name: 'Card links…' }).waitFor()
  expect(await cardMenu.getByRole('menuitem', { name: /Pin card|Unpin|Close card/u }).count()).toBe(0)
  await page.keyboard.press('Escape')
  await cardMenu.waitFor({ state: 'detached' })
  const closeKey = await page.evaluateHandle(() => {
    const result = { consumed: false }
    const observe = (event: KeyboardEvent) => {
      if (event.code !== 'KeyW') return
      result.consumed = event.defaultPrevented
      window.removeEventListener('keydown', observe)
    }
    window.addEventListener('keydown', observe)
    return result
  })
  await page.keyboard.press('Meta+Alt+Shift+KeyW')
  expect(await closeKey.evaluate(result => result.consumed)).toBe(true)
  await closeKey.dispose()
  expect(await card.count()).toBe(1)
  const panel = page.locator('[data-oa-search]')
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await panel.getByRole('tab', { name: 'Commands', exact: true }).click()
  await panel.locator('input').fill('close card')
  await expect.poll(() => panel.locator('[data-oa-search-row]').first().innerText()).toContain('Close card')
  await page.keyboard.press('Enter')
  await page.getByText('Maximized; restore first').waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  expect(await card.count()).toBe(1)
  expect(await card.getAttribute('data-maximized')).toBe('')
  expect(await head.getByRole('button', { name: 'Restore', exact: true }).locator('svg').getAttribute('data-oa-icon')).toBe('restore-arrows')
  await head.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect.poll(() => card.getAttribute('data-maximized')).toBeNull()
  // Restored, both are back as they were.
  expect(await headButtons()).toEqual(['Add another tab', 'Pin to screen', 'Card links', 'Maximize', 'Close card'])
  // A double click on the blank maximizes, another restores.
  await head.locator('[data-oa-head-blank]').dblclick()
  await expect.poll(() => card.getAttribute('data-maximized')).toBe('')
  await head.locator('[data-oa-head-blank]').dblclick()
  await expect.poll(() => card.getAttribute('data-maximized')).toBeNull()
})

it('keeps the complete card menu on right click and Shift+F10 on a narrow card (K3)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await resizeCardTo(page, card, 300)
  const head = card.locator('[data-oa-card-head]')
  expect(await head.getByRole('button', { name: 'More', exact: true }).count()).toBe(0)
  const menu = page.getByRole('menu')
  const items = async () => {
    await menu.waitFor()
    return menu.getByRole('menuitem').allInnerTexts()
  }
  await head.locator('[data-oa-head-blank]').click({ button: 'right' })
  const rightClick = await items()
  for (const name of ['Pin card', 'Card links', 'Add another tab', 'Close card']) {
    expect(rightClick.join(' ')).toContain(name)
  }
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await head.focus()
  await page.keyboard.press('Shift+F10')
  expect(await items()).toEqual(rightClick)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  await head.locator('[data-oa-add-tab]').press('Space')
  await head.getByRole('tablist').waitFor()
  await head.locator('[aria-selected="true"] [data-oa-tab-close]').press('Enter')
  await head.locator('[data-oa-title-tab]').waitFor()
})

it('closes the other tabs without asking while a conversation there is still running: closing never stops a Session (卡片实现规格 8.1)', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-hold')
  await page.locator('p').filter({ hasText: 'waiting on the card' }).waitFor()
  const head = page.locator(cards).locator('[data-oa-card-head]')
  await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
  await page.getByText('Chat', { exact: true }).click()
  await page.locator(focus).waitFor()
  await expect.poll(() => head.getByRole('tab').count()).toBe(2)
  await head.getByRole('tab').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close other tabs' }).click()
  await expect.poll(() => head.getByRole('tab').count()).toBe(0)
  expect(await page.getByText('Close the other tabs?', { exact: true }).count()).toBe(0)
  expect(await page.locator(cards).count()).toBe(1)
})

/** A conversation tree tab in a card of its own, made the way a user does: 新增卡片 at a clear spot, then its kind. */
async function newTree(page: Page, spot: { readonly x: number; readonly y: number }): Promise<Locator> {
  const known = await page.locator(cards).evaluateAll(all => all.map(card => card.getAttribute('data-oa-card')))
  await page.mouse.click(spot.x, spot.y, { button: 'right' })
  await page.getByRole('menuitem', { name: 'New card' }).click()
  await page.getByText('Conversation tree', { exact: true }).click()
  const idsNow = () => page.locator(cards).evaluateAll(all => all.map(card => card.getAttribute('data-oa-card')))
  await expect.poll(async () => (await idsNow()).filter(id => !known.includes(id)).length).toBe(1)
  const added = (await idsNow()).find(id => !known.includes(id)) ?? ''
  const tree = page.locator(`[data-oa-card="${added}"]`)
  await tree.locator('[data-key="unassigned"]').waitFor()
  return tree
}

/** The rows of a tree in order, by key: a section, then what is listed under it. */
const treeRows = (tree: Locator) => tree.locator('[data-key]').evaluateAll(rows => rows.map(row => row.getAttribute('data-key') ?? ''))

it('lists a conversation in no project in every tree, one in a project under that project alone, and reuses the open chat', async () => {
  const { page, sandbox } = await openCanvas()
  const folder = 'Tree project'
  const directory = join(sandbox.home, folder)
  mkdirSync(directory)
  const free = 'Keep this conversation in no project'
  const inFolder = 'Keep this conversation in the folder'
  // The conversations of closed cards are listed too.
  const sessionOf = async (chat: Locator) => {
    const tab = await chat.locator('[data-oa-composer-instance]').getAttribute('data-oa-composer-instance')
    return (await page.evaluate<[string, string][]>('window.__OA_PROBE__.sessions()')).find(([id]) => id === tab)?.[1] ?? ''
  }
  // Both are there before any tree is: a tree lists what the Host has, however old.
  const sessions: string[] = []
  for (const message of [free, inFolder]) {
    await newChat(page)
    const chat = page.locator(cards)
    if (message === inFolder) {
      await chooseFolder(page, directory)
      await chat.getByText(folder, { exact: true }).first().waitFor()
      await chat.locator(editor).click()
    } else {
      await chat.getByRole('button', { name: 'Choose a project' }).waitFor()
    }
    await say(page, message)
    await chat.locator('p').filter({ hasText: reply }).waitFor()
    sessions.push(await sessionOf(chat))
    await chat.getByRole('button', { name: 'Close card', exact: true }).click()
    await chat.waitFor({ state: 'hidden' })
  }
  const [freeRow, folderRow] = sessions.map(session => `session:${session}`)
  if (freeRow === undefined || folderRow === undefined) throw new Error('no sessions')

  const tree = await newTree(page, { x: 350, y: 200 })
  const beside = await newTree(page, { x: 1100, y: 200 })
  for (const each of [tree, beside]) {
    const rows = () => treeRows(each)
    await expect.poll(rows).toContain(freeRow)
    // In the folder's project, which neither tree has: in no other place either.
    expect(await rows()).not.toContain(folderRow)
    expect((await rows()).indexOf(freeRow)).toBeGreaterThan((await rows()).indexOf('unassigned'))
  }

  // The folder added to one tree brings its conversation there, under it, and to no other tree.
  await tree.locator('[data-key="projects"]').hover()
  await tree.getByRole('button', { name: 'Add project' }).click()
  const picker = page.getByRole('dialog')
  await picker.getByRole('textbox').first().fill(directory)
  await picker.getByRole('textbox').first().press('Enter')
  await picker.getByText(folder).last().waitFor()
  await picker.getByRole('button', { name: 'Add project' }).click()
  await expect.poll(() => treeRows(tree)).toContain(folderRow)
  const listed = await treeRows(tree)
  expect(listed.indexOf(folderRow)).toBeLessThan(listed.indexOf('unassigned'))
  expect(listed.indexOf(freeRow)).toBeGreaterThan(listed.indexOf('unassigned'))
  expect(await treeRows(beside)).not.toContain(folderRow)

  const target = tree.locator(`[data-key="${freeRow}"]`)
  await target.click()
  const content = page.locator(cards).filter({ has: page.locator(editor) })
  await content.getByText(free, { exact: true }).first().waitFor()
  await content.locator('p').filter({ hasText: reply }).waitFor()
  const opened = await content.getAttribute('data-oa-card')
  // The camera flew to the opened chat: all three cards come back in sight.
  await page.keyboard.press('Meta+Shift+Digit1')
  await target.click()
  await page.locator(focus).waitFor()
  expect(await content.getAttribute('data-oa-card')).toBe(opened)
  expect(await page.locator(cards).count()).toBe(3)

  // Taken off the tree again, the project takes its conversation with it: it is still in the project.
  await page.keyboard.press('Meta+Shift+Digit1')
  await tree.locator('[data-key^="project:"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Remove from this tree' }).click()
  await expect.poll(() => treeRows(tree)).not.toContain(folderRow)
  expect(await treeRows(tree)).toContain(freeRow)
})

it('leaves the input of a new conversation empty when the directory of an earlier one is picked', async () => {
  const { page, sandbox } = await openCanvas()
  const directory = join(sandbox.home, 'Project')
  mkdirSync(directory)
  await newChat(page)
  const first = page.locator(cards)
  await chooseFolder(page, directory)
  await first.getByText('Project', { exact: true }).waitFor()
  await page.locator(editor).click()
  await page.keyboard.insertText('sent before')
  // The draft is stored a moment after typing, and only a stored one can come back.
  await page.waitForTimeout(2000)
  await page.keyboard.press('Enter')
  await first.locator('[data-conversation-scroll]').getByText('sent before').first().waitFor()
  const { second } = await addSecondCard(page)
  await chooseFolder(page, directory, second)
  await second.getByText('Project', { exact: true }).waitFor()
  await page.waitForTimeout(SWITCH_WOULD_SHOW_MS)
  expect((await second.locator(editor).textContent())?.trim()).toBe('')
})

it('keeps the original card and draft when selecting a workspace with a non-ASCII path', async () => {
  const { page, sandbox } = await openCanvas()
  const directory = join(sandbox.home, '中文 目录')
  mkdirSync(directory)
  await givePaths(page)
  await newChat(page)
  const original = await page.locator(cards).getAttribute('data-oa-card')
  await page.keyboard.insertText('工作区草稿')
  await dropNote(page, page.locator(cards))
  const attachment = page.getByText('中文 附件.txt', { exact: true })
  await attachment.waitFor()
  await chooseFolder(page, directory)
  await page.getByText('中文 目录', { exact: true }).first().waitFor()
  expect(await page.locator(cards).getAttribute('data-oa-card')).toBe(original)
  await attachment.waitFor()
  expect(await page.locator(editor).textContent()).toContain('工作区草稿')
})

it('answers the question on the requesting card', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-question')
  const prompt = page.locator('[data-question-key]')
  await prompt.getByRole('radio', { name: 'Blue', exact: true }).click()
  await prompt.getByRole('button', { name: 'Submit', exact: true }).click()
  await page.locator('p').filter({ hasText: 'You picked blue.' }).waitFor()
})

it('approves one workspace action on the card', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await page.locator('[data-mode]').click()
  await page.getByRole('menuitem', { name: 'Always ask' }).click()
  await page.locator(editor).click()
  await say(page, 'scenario-approval')
  // The same request also rolls out of the bell with its own button (S11 2.1); this one is answered on the card.
  await page.locator(cards).getByRole('button', { name: 'Allow once' }).click()
  await page.locator('p').filter({ hasText: 'script completed' }).waitFor()
})

/** The one chat card's Session opened again in a second card, as 「新建卡片打开」 does (K12, S12 5.1). */
async function openSessionAgain(page: Page) {
  const firstId = String(await page.locator(cards).getAttribute('data-oa-card'))
  const [opened] = await page.evaluate<[string, string][]>('window.__OA_PROBE__.sessions()')
  const session = opened?.[1]
  if (session === undefined) throw new Error('no chat on the canvas')
  const status = await page.evaluate((id: string) => window.__OA_PROBE__.openAgain(id), session)
  expect(status).toBe('opened')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const first = page.locator('[data-oa-card="' + firstId + '"]')
  const second = page.locator('[data-oa-card]:not([data-oa-card="' + firstId + '"])')
  await second.locator(editor).waitFor()
  return { first, second }
}

const isPaired = (card: Locator) => card.evaluate((element: HTMLElement) => element.hasAttribute('data-oa-paired'))
const typingElsewhereLine = (card: Locator) => card.locator('[data-composer-typing-elsewhere]')

it('gives each card of one Session its own composer, under its own surface instance', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  const { first, second } = await openSessionAgain(page)
  const instances: string[] = []
  for (const card of [first, second]) {
    const composer = card.locator('[data-oa-composer]')
    await expect.poll(() => composer.count()).toBe(1)
    // Its own model is open: the snapshot reached the view.
    await expect.poll(() => composer.getAttribute('data-oa-composer-ready')).not.toBeNull()
    instances.push(String(await composer.getAttribute('data-oa-composer-instance')))
  }
  expect(instances.every(instance => instance !== '' && instance !== 'null')).toBe(true)
  expect(new Set(instances).size).toBe(2)
})

it('keeps one Session in two cards in step: what is typed, where it is typed, and a message sent from either (K12)', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  const { first, second } = await openSessionAgain(page)
  await expect.poll(() => first.locator('[data-oa-sync-badge="2"]').count()).toBe(1)
  await expect.poll(() => second.locator('[data-oa-sync-badge="2"]').count()).toBe(1)
  // Its tip is the shared bubble, as the header's buttons have, not the system's title (审查 1.8).
  const badge = first.locator('[data-oa-sync-badge="2"]')
  expect(await badge.getAttribute('title')).toBeNull()
  await badge.hover()
  await expect.poll(() => page.getByRole('tooltip').count()).toBe(1)
  await page.mouse.move(5, 500)
  // The card opened again holds the keyboard from the start: typing there, the first card says so.
  await second.locator(focus).waitFor()
  await page.keyboard.type('hey, ')
  await expect.poll(() => first.locator(editor).textContent()).toBe('hey, ')
  await expect.poll(() => typingElsewhereLine(first).count()).toBe(1)
  await first.locator(editor).click()
  await first.locator(focus).waitFor()
  await page.keyboard.type('hello')
  // The other card shows the same text with no caret, rings its input and says it is typed elsewhere.
  await expect.poll(() => second.locator(editor).textContent()).toBe('hey, hello')
  await expect.poll(() => typingElsewhereLine(second).textContent()).toBe('Typing in another card…')
  expect(await second.locator('[data-composer-card][data-typing-elsewhere]').count()).toBe(1)
  expect(await typingElsewhereLine(first).count()).toBe(0)
  expect(await isPaired(second)).toBe(true)
  expect(await isPaired(first)).toBe(false)
  // Clicking into the other card types on there, in the same draft.
  await second.locator(editor).click()
  await page.keyboard.type(' world')
  await expect.poll(() => first.locator(editor).textContent()).toBe('hey, hello world')
  await expect.poll(() => typingElsewhereLine(first).count()).toBe(1)
  expect(await typingElsewhereLine(second).count()).toBe(0)
  await page.keyboard.press('Enter')
  for (const card of [first, second]) {
    await card.locator('p').filter({ hasText: 'script completed' }).waitFor()
    await expect.poll(() => card.locator(editor).textContent()).toBe('')
  }
})

it('keeps what is typed right after ⇧⌘N, while the Host is still making the Session, in its input (K12)', async () => {
  const { page } = await openCanvas()
  // No wait at all: the card's input is there from the first frame, before the Session exists.
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await page.keyboard.type('hi')
  const card = page.locator(cards)
  await expect.poll(() => card.locator(editor).textContent(), { timeout: 8000 }).toBe('hi')
  await card.locator(focus).waitFor()
  await page.keyboard.type('!')
  await expect.poll(() => card.locator(editor).textContent()).toBe('hi!')
})

it('shows one approval in both cards of a Session, and an approval in either answers it in both (K12)', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await page.locator('[data-mode]').click()
  await page.getByRole('menuitem', { name: 'Always ask' }).click()
  const { first, second } = await openSessionAgain(page)
  await first.locator(editor).click()
  await say(page, 'scenario-approval')
  await first.getByRole('button', { name: 'Allow once' }).waitFor()
  await second.getByRole('button', { name: 'Allow once' }).click()
  for (const card of [first, second]) {
    await card.locator('p').filter({ hasText: 'script completed' }).waitFor()
    expect(await card.getByRole('button', { name: 'Allow once' }).count()).toBe(0)
  }
})

it('queues on a busy conversation', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-hold')
  await page.locator('p').filter({ hasText: 'waiting on the card' }).waitFor()
  await page.locator(editor).click()
  // Plain Enter steers a running conversation (decision 191); Ctrl+Enter queues.
  await page.keyboard.insertText('follow up')
  await page.keyboard.press('Control+Enter')
  await page.locator('[data-queue-dock] li:not([data-submission-echo])').filter({ hasText: 'follow up' }).waitFor()
})

/** How long a test watches a held run after an Escape a layer took, to see that the Escape did not stop it. */
const KEEPS_RUNNING_MS = 600

/**
 * Start one held run of the scripted model in a new conversation and return what tells whether it was stopped.
 * @param page - the window.
 * @param home - the sandbox home, where the scripted model writes the runs it saw stopped.
 * @returns the card and the stopped runs written so far.
 */
async function holdRun(page: Page, home: string) {
  const record = join(home, 'stopped-runs')
  await newChat(page)
  await say(page, 'scenario-hold 0')
  await page.locator('p').filter({ hasText: 'waiting on the card' }).waitFor()
  const card = page.locator(cards).first()
  return { card, stoppedRuns: () => existsSync(record) ? readFileSync(record, 'utf8') : '' }
}

/**
 * Press Escape on an open layer and check that it closed the layer and left the run going.
 * @param page - the window.
 * @param layer - the layer the press should close.
 * @param stoppedRuns - the stopped runs written so far.
 */
async function escapeClosesOnly(page: Page, layer: Locator, stoppedRuns: () => string) {
  await page.keyboard.press('Escape')
  await layer.waitFor({ state: 'detached' })
  await page.waitForTimeout(KEEPS_RUNNING_MS)
  expect(stoppedRuns()).toBe('')
}

it('interrupts only the focused run on one Escape', async () => {
  const { page, sandbox } = await openCanvas('script')
  const record = join(sandbox.home, 'stopped-runs')
  await newChat(page)
  await say(page, 'scenario-hold 0')
  const waiting = page.locator('p').filter({ hasText: 'waiting on the card' })
  await waiting.waitFor()
  const { first, second } = await addSecondCard(page)
  await say(page, 'scenario-hold 1')
  await second.locator(waiting).waitFor()
  await first.locator(editor).click()
  await first.locator(focus).waitFor()
  await first.and(page.locator('[data-focused]')).waitFor()
  await page.keyboard.press('Escape')
  await expect.poll(() => existsSync(record) ? readFileSync(record, 'utf8') : '').toBe('0')
  await first.getByText('Stopped', { exact: true }).first().waitFor()
  await second.getByRole('button', { name: 'Stop generating', exact: true }).first().waitFor()
})

it('lets the / and @ menus, the access and model menus and search take Escape first, then stops on the next one', async () => {
  const { page, sandbox } = await openCanvas('script')
  const { card, stoppedRuns } = await holdRun(page, sandbox.home)
  const input = card.locator(editor)
  const menu = page.getByRole('listbox')
  for (const trigger of ['/', '@']) {
    await input.click()
    await page.keyboard.insertText(trigger)
    await menu.waitFor()
    await escapeClosesOnly(page, menu, stoppedRuns)
    await page.keyboard.press('Backspace')
    await expect.poll(() => input.textContent()).toBe('')
  }
  for (const trigger of ['[data-mode]', '[data-model-picker]']) {
    await card.locator(trigger).click()
    const open = page.getByRole('menu')
    await open.waitFor()
    await escapeClosesOnly(page, open, stoppedRuns)
  }
  await input.click()
  await page.keyboard.press('Meta+Shift+KeyF')
  const search = page.locator('[data-oa-search]')
  await search.waitFor()
  await escapeClosesOnly(page, search, stoppedRuns)
  await input.click()
  await page.keyboard.press('Escape')
  await expect.poll(stoppedRuns).toBe('0')
})

it('leaves the run going on an Escape that ends an input method composition', async () => {
  const { page, sandbox } = await openCanvas('script')
  const { card, stoppedRuns } = await holdRun(page, sandbox.home)
  await card.locator(editor).click()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
  // An input method's Escape arrives composing, ends the composition, then lets go of the key.
  await page.keyboard.down('Escape')
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 })
  await page.keyboard.up('Escape')
  await page.waitForTimeout(KEEPS_RUNNING_MS)
  expect(stoppedRuns()).toBe('')
  await page.keyboard.press('Escape')
  await expect.poll(stoppedRuns).toBe('0')
})

it('stops a run that waits on an approval on Escape, without approving it', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await page.locator('[data-mode]').click()
  await page.getByRole('menuitem', { name: 'Always ask' }).click()
  const card = page.locator(cards).first()
  await card.locator(editor).click()
  await say(page, 'scenario-approval')
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  // The approval takes the composer's place, so the conversation is focused by clicking the sent message.
  await card.getByText('scenario-approval', { exact: true }).click()
  await page.keyboard.press('Escape')
  await card.getByText('Stopped', { exact: true }).first().waitFor()
  await allow.waitFor({ state: 'detached' })
  expect(await card.locator('p').filter({ hasText: 'script completed' }).count()).toBe(0)
})

it('opens 「卡片公共」 on the header\'s blank and the tab menu on a title, both at the pointer, the conversation\'s actions first in 「页签特有」 (K4)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'menu')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const card = page.locator(cards).first()
  // The reply counts as read once the card has been looked at for a second (S7 回了话): then the menu offers 「标为未读」.
  await expect.poll(() => card.getAttribute('data-oa-status')).toBeNull()
  const head = card.locator('[data-oa-card-head]')
  const header = await head.boundingBox()
  if (!header) throw new Error('No card header')
  const menu = page.getByRole('menu')
  const readMenu = async () => {
    await menu.waitFor()
    await menu.evaluate(element => Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)))
    const box = await menu.boundingBox()
    const rows = await menu.locator('[role="menuitem"], [role="menuitemradio"]').allInnerTexts()
    // Headings are the presentation rows that hold no menu row (the list's own wrapper holds them all).
    const headings = await menu.locator('[role="presentation"]:not(:has([role="menuitem"], [role="menuitemradio"]))').allInnerTexts()
    return { box, rows: rows.map(row => row.split('\n').map(part => part.trim()).filter(part => part !== '')), headings }
  }
  // The header's blank: 「卡片公共」 alone under its heading (卡片实现规格 9.2 D6), 2 below the pointer (第 18 节).
  const blank = { x: header.x + header.width - 160, y: header.y + header.height / 2 }
  await page.mouse.click(blank.x, blank.y, { button: 'right' })
  const common = await readMenu()
  expect(common.headings.filter(text => text.trim() !== '')).toEqual(['Whole card'])
  expect(common.rows.map(row => row[0])).toEqual(['Pin card', 'Card links…', 'Add another tab', 'Maximize', 'Reveal this card', 'Close card'])
  const closeKeys = (await page.evaluate(() => window.__OA_PROBE__.keysOf('canvas.closeCard'))).join('')
  expect(closeKeys).not.toBe('')
  expect(common.rows.find(row => row[0] === 'Close card')?.slice(1).join('')).toBe(closeKeys)
  // Alone, the part draws no line over its heading: the only one parts 关闭卡片 from the rest.
  expect(await menu.getByRole('separator').count()).toBe(1)
  expect(Math.round(common.box?.x ?? 0)).toBe(Math.round(blank.x))
  expect(Math.round((common.box?.y ?? 0) - blank.y)).toBe(2)
  expect(Math.round(common.box?.width ?? 0)).toBeGreaterThanOrEqual(200)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  // A one-tab card's title: its tab menu, the title outlined while it is open (9.2 右键时), at least 264 wide.
  const title = head.locator('[data-oa-title-tab]')
  const titleBox = await title.boundingBox()
  if (!titleBox) throw new Error('No title')
  await page.mouse.click(titleBox.x + 30, titleBox.y + titleBox.height / 2, { button: 'right' })
  const tabMenu = await readMenu()
  expect(await title.getAttribute('data-menu-open')).toBe('')
  expect(Math.round(tabMenu.box?.width ?? 0)).toBeGreaterThanOrEqual(264)
  expect(tabMenu.headings.filter(text => text.trim() !== '')).toEqual(['This tab', 'Whole card'])
  expect(tabMenu.rows.map(row => row[0])).toEqual([
    'Rename session…', 'Copy Session ID', 'Archive session', 'Link settings…',
    'Rename…', 'Duplicate tab', 'Move to new card', 'Close tab', 'Close other tabs',
    'Pin card', 'Card links…', 'Add another tab', 'Maximize', 'Reveal this card', 'Close card',
  ])
  // Greyed, with why on the right instead of keys (9.3).
  expect(tabMenu.rows.find(row => row[0] === 'Move to new card')?.slice(1)).toEqual(['Only one tab'])
  expect(await menu.getByRole('menuitem', { name: 'Close other tabs' }).getAttribute('aria-disabled')).toBe('true')
  await menu.getByRole('menuitem', { name: 'Rename session…', exact: true }).click()
  await menu.waitFor({ state: 'detached' })
  expect(await title.getAttribute('data-menu-open')).toBeNull()
  const name = page.getByRole('dialog').locator('input')
  await name.fill('菜单 改名')
  await name.press('Enter')
  await expect.poll(() => head.innerText()).toContain('菜单 改名')
})

it('folds a card\'s strip and names the card from the header\'s blank, opens it again from 「⌄ n」, and outlines a tab right-clicked (K4, S7)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  const head = card.locator('[data-oa-card-head]')
  for (let added = 0; added < 2; added += 1) await head.locator('[data-oa-add-tab]').click()
  await expect.poll(() => head.getByRole('tab').count()).toBe(3)
  const blankAt = async () => {
    const box = await head.locator('[data-oa-head-blank]').boundingBox()
    if (!box) throw new Error('No header blank')
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  // A tab right-clicked is outlined while its menu is open.
  const first = head.getByRole('tab').first()
  await first.click({ button: 'right' })
  await page.getByRole('menu').waitFor()
  expect(await first.getAttribute('data-menu-open')).toBe('')
  await page.keyboard.press('Escape')
  await expect.poll(() => first.getAttribute('data-menu-open')).toBeNull()
  // Fold: only the tab shown stays, and 「⌄ n」 counts the other two.
  let blank = await blankAt()
  await page.mouse.click(blank.x, blank.y, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Collapse tab strip' }).click()
  await expect.poll(() => head.getByRole('tab').count()).toBe(1)
  expect(await head.getByRole('tab').getAttribute('aria-selected')).toBe('true')
  const more = head.locator('[data-oa-tabs-more]')
  expect(await more.getAttribute('data-oa-tabs-more')).toBe('2')
  // 「⌄ n」's last row opens it again.
  await more.click()
  await page.getByRole('menuitem', { name: 'Expand tab strip' }).click()
  await expect.poll(() => head.getByRole('tab').count()).toBe(3)
  // Name the card over its strip: 「Card name」 before the field, the name its tabs give after it.
  blank = await blankAt()
  await page.mouse.click(blank.x, blank.y, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename card…' }).click()
  const field = head.locator('[data-oa-card-name-field] input')
  await field.waitFor()
  await expect.poll(() => field.evaluate(element => element === document.activeElement)).toBe(true)
  // The two tabs added are grids, which the name does not count (卡片实现规格 8.1).
  expect(await head.locator('[data-oa-card-name-default]').innerText()).toBe('New session')
  await page.keyboard.type('Plan')
  await page.keyboard.press('Enter')
  await expect.poll(() => head.getByRole('tab').count()).toBe(3)
  expect(await head.locator('[data-oa-card-name-field]').count()).toBe(0)
})

/** How many parts of the bars are drawn: the top row, the side and the bottom bars, the canvas button and the zoom chip. */
function shownOnBars(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('[data-oa-bar] *')]
    .filter(part => getComputedStyle(part).visibility === 'visible' && part.getBoundingClientRect().width > 0).length)
}

it('maximizes a chat card to the whole window, bars set aside, and restores it, keeping its draft and its editor (卡片实现规格 7)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.keyboard.insertText('half a thought')
  const card = page.locator(cards).first()
  await page.locator(focus).evaluate((element: HTMLElement) => { element.dataset.probe = 'same editor' })
  const placed = await card.boundingBox()
  const view = await worldView(page)
  const stage = await page.locator('[data-oa-canvas]').boundingBox()
  if (!placed || !stage) throw new Error('No card or canvas')
  const isMaximized = () => card.evaluate(element => element.hasAttribute('data-maximized'))
  const filled = { x: Math.round(stage.x), y: Math.round(stage.y), width: Math.round(stage.width), height: Math.round(stage.height) }
  const box = async () => {
    const current = await card.boundingBox()
    if (!current) throw new Error('No card box')
    return { x: Math.round(current.x), y: Math.round(current.y), width: Math.round(current.width), height: Math.round(current.height) }
  }
  const bars = await shownOnBars(page)
  expect(bars).toBeGreaterThan(0)
  await card.getByRole('button', { name: 'Maximize' }).click()
  await expect.poll(isMaximized).toBe(true)
  // The whole window, nothing of the canvas around it: no bar, no canvas button, no zoom chip, no edge, corner or light.
  expect(await box()).toEqual(filled)
  expect(await shownOnBars(page)).toBe(0)
  expect(await card.evaluate(element => [getComputedStyle(element).borderRadius, getComputedStyle(element).boxShadow]))
    .toEqual(['0px', 'none'])
  // One tab: no head until the pointer is at the window's top edge; the content starts under the window buttons' row.
  const head = card.locator('[data-oa-card-head]')
  const headTop = async () => (await head.boundingBox())?.y
  await expect.poll(headTop).toBeLessThan(0)
  expect(await card.locator('[data-window-drag]').boundingBox()).toMatchObject({ y: stage.y, height: 40 })
  await page.mouse.move(stage.x + stage.width / 2, stage.y + 3)
  await expect.poll(headTop).toBe(stage.y)
  expect((await head.boundingBox())?.height).toBe(40)
  expect(await head.locator('[data-oa-tab-close], [data-oa-card-close]').count()).toBe(0)
  expect(await head.getByRole('button').evaluateAll(all => all.map(button => button.getAttribute('aria-label'))))
    .toEqual(['Card links', 'Add another tab', 'Restore'])
  // Away from it, the head stays a second, then goes back up.
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2)
  await page.waitForTimeout(500)
  expect(await headTop()).toBe(stage.y)
  await expect.poll(headTop, { timeout: 3000 }).toBeLessThan(0)
  // Neither pan nor zoom moves the canvas under a maximized card.
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2)
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  await page.mouse.down()
  await page.mouse.move(stage.x + stage.width / 2 + 120, stage.y + stage.height / 2 + 40, { steps: 8 })
  await page.mouse.up()
  await page.mouse.wheel(0, -200)
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  expect(await worldView(page)).toBe(view)
  expect(await box()).toEqual(filled)
  // Only ⇧⌘↩ restores from the keyboard; Escape never does (owner 2026-12-16), nor the old ⇧⌘Space (owner 2026-12-18).
  await page.locator(editor).click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
  expect(await isMaximized()).toBe(true)
  await page.keyboard.press('Meta+Shift+Space')
  await page.waitForTimeout(150)
  expect(await isMaximized()).toBe(true)
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(isMaximized).toBe(false)
  expect(await card.boundingBox()).toEqual(placed)
  // Restored, the bars are back as they were.
  expect(await shownOnBars(page)).toBe(bars)
  await page.locator(editor).click()
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(isMaximized).toBe(true)
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(isMaximized).toBe(false)
  const placedHead = await head.boundingBox()
  if (!placedHead) throw new Error('No card header')
  await head.locator('[data-oa-head-blank]').dblclick()
  await expect.poll(isMaximized).toBe(true)
  await bringHeadDown(page)
  await card.getByRole('button', { name: 'Restore' }).click()
  await expect.poll(isMaximized).toBe(false)
  expect(await page.locator(editor).getAttribute('data-probe')).toBe('same editor')
  expect(await page.locator(editor).textContent()).toContain('half a thought')
})

it('slides at the six-pixel edge without moving content and restarts the delay after keyboard and panel use', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  const head = card.locator('[data-oa-card-head]')
  await page.keyboard.press('Meta+Shift+Enter')
  const out = () => card.getAttribute('data-oa-head-out')
  const top = async () => (await head.boundingBox())?.y
  await expect.poll(top).toBe(-40)
  const body = page.locator(editor)
  const baseline = await body.boundingBox()
  await page.mouse.move(320, 7)
  expect(await out()).toBeNull()
  const sample = async (entering: boolean) => {
    const motion = await head.evaluateHandle((el) => {
      const transition = el.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === 'transform')
      if (!transition) throw new Error('No slide')
      transition.pause()
      return transition
    })
    expect(await motion.evaluate(a => a.effect?.getTiming().duration)).toBe(160)
    let previous = entering ? -41 : 1
    for (const ms of [0, 40, 80, 120, 160]) {
      await motion.evaluate((a, time) => { a.currentTime = time }, ms)
      const y = await top()
      if (y === undefined) throw new Error('No window bar')
      expect(entering ? y > previous : y < previous).toBe(true)
      expect(await body.boundingBox()).toEqual(baseline)
      previous = y
    }
    expect(previous).toBe(entering ? 0 : -40)
    await motion.evaluate((a) => { a.finish() })
    await motion.dispose()
  }
  await page.mouse.move(320, 6)
  await expect.poll(out).toBe('')
  await sample(true)
  const link = head.locator('[data-oa-link-button]')
  await link.click()
  await page.locator('[data-oa-link-panel]').waitFor()
  await page.mouse.move(320, 300)
  await page.waitForTimeout(1050)
  expect(await out()).toBe('')
  await page.keyboard.press('Escape')
  await page.locator('[data-oa-link-panel]').waitFor({ state: 'detached' })
  await page.keyboard.press('Tab')
  await link.focus()
  await page.waitForTimeout(1050)
  expect(await out()).toBe('')
  await body.click()
  await page.waitForTimeout(500)
  expect(await out()).toBe('')
  await page.mouse.move(320, 0)
  await page.waitForTimeout(600)
  expect(await out()).toBe('')
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:02Z'))
  await page.mouse.move(320, 300)
  await page.clock.fastForward(999)
  expect(await out()).toBe('')
  await page.clock.fastForward(1)
  await expect.poll(out).toBeNull()
  await sample(false)
})

it('keeps the tab strip of a maximized card with tabs at the window\'s top, after the window buttons, and none in full screen (卡片实现规格 7)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  const head = card.locator('[data-oa-card-head]')
  await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
  await expect.poll(() => head.getByRole('tab').count()).toBe(2)
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(() => card.getAttribute('data-maximized')).toBe('')
  // With tabs the head stays, at the window's top; its strip starts after the window buttons, where the top row does.
  expect(await card.getAttribute('data-oa-head-tucked')).toBeNull()
  expect((await head.boundingBox())?.y).toBe(0)
  const stripStart = async () => (await head.getByRole('tablist').boundingBox())?.x ?? 0
  expect((await head.boundingBox())?.height).toBe(40)
  expect((await head.getByRole('tab').first().boundingBox())?.height).toBe(28)
  expect(await stripStart()).toBe(TOP_ROW_START_IN_A_WINDOW)
  expect(await shownOnBars(page)).toBe(0)
  // Full screen takes the window buttons away: the strip moves to the left.
  await page.evaluate(() => { document.documentElement.toggleAttribute('data-fullscreen', true) })
  await expect.poll(stripStart).toBe(TOP_ROW_START_IN_FULL_SCREEN)
  const dragTab = head.getByRole('tab').first()
  const before = await dragTab.getAttribute('data-tab')
  await dragTab.hover()
  await page.mouse.down()
  await page.mouse.move(480, 300, { steps: 8 })
  await page.mouse.up()
  expect(await dragTab.getAttribute('data-tab')).toBe(before)
  expect(await page.locator(cards).count()).toBe(1)
  await page.keyboard.press('Meta+Alt+KeyW')
  await expect.poll(() => card.getAttribute('data-oa-head-tucked')).toBe('')
  expect(await card.locator('[data-window-drag]').isVisible()).toBe(false)
  await page.mouse.move(250, 0)
  await expect.poll(async () => (await head.boundingBox())?.y).toBe(0)
  expect((await head.locator('[data-oa-title-tab]').boundingBox())?.x).toBe(TOP_ROW_START_IN_FULL_SCREEN)
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(() => card.getAttribute('data-maximized')).toBeNull()
})

it('swaps a hidden tab into the window bar without scrolling it', async () => {
  const { page } = await openCanvas()
  await page.setViewportSize({ width: 740, height: 640 })
  const id = await page.evaluate(async () => {
    window.__OA_PROBE__.codeViewer()
    return window.__OA_PROBE__.codeCard(Array.from({ length: 24 }, (_, i) => String(i)))
  })
  const card = page.locator(`[data-oa-card="${id}"]`)
  const head = card.locator('[data-oa-card-head]')
  await head.hover()
  await head.getByRole('button', { name: 'Maximize', exact: true }).click()
  await expect.poll(() => card.getAttribute('data-maximized')).toBe('')
  const more = head.locator('[data-oa-tabs-more]')
  const row = head.getByRole('tablist')
  await more.click()
  const items = page.getByRole('menuitemradio')
  await expect.poll(() => items.count()).toBe(24)
  const selected = row.locator('[aria-selected=true]')
  const first = await row.getByRole('tab').first().getAttribute('data-tab')
  const latin = selected.getByText('Code', { exact: true })
  expect(await latin.evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/^["']?Inter/u)
  await items.first().click()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await expect.poll(() => selected.getAttribute('data-tab')).toBe(first)
  await more.click()
  await items.last().click()
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await expect.poll(() => selected.getAttribute('data-tab')).not.toBe(first)
  expect(await row.getByRole('tab').last().getAttribute('aria-selected')).toBe('true')
  expect(await row.getByRole('tab').count() + Number(await more.getAttribute('data-oa-tabs-more'))).toBe(24)
  await row.hover()
  await page.mouse.wheel(0, 150)
  await page.evaluate(() => new Promise(requestAnimationFrame))
  expect(await row.evaluate(el => el.scrollLeft)).toBe(0)
  expect(await row.getAttribute('data-fade')).toBeNull()
  expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  const title = await selected.boundingBox()
  const button = await more.boundingBox()
  if (!title || !button) throw new Error('Missing selected tab or menu')
  expect(title.x + title.width).toBeLessThanOrEqual(button.x + 0.5)
  await page.setViewportSize({ width: 360, height: 640 })
  await expect.poll(async () => (await head.locator('[data-oa-head-blank]').boundingBox())?.width).toBeGreaterThanOrEqual(24)
  expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(() => row.getByRole('tab').count()).toBe(24)
  await expect.poll(() => more.count()).toBe(0)
  expect(await head.locator('[data-oa-head-actions] button').evaluateAll(buttons =>
    buttons.map(button => button.getBoundingClientRect().x))).toEqual([1350, 1378, 1406])
  expect(await row.getByRole('tab').last().getAttribute('aria-selected')).toBe('true')
})

it('restores a maximized card before a new card opens', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const first = page.locator(cards).first()
  const maximized = page.locator('[data-maximized]')
  await page.keyboard.press('Meta+Shift+Enter')
  await maximized.waitFor()
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  expect(await maximized.count()).toBe(0)
  expect(await first.isVisible()).toBe(true)
})

it('keeps a card pinned to the screen through a restart, and closes it while pinned', async () => {
  const { page, restart } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  await card.getByRole('button', { name: 'Pin to screen' }).click()
  await card.and(page.locator('[data-pinned]')).waitFor()
  const pinned = await card.boundingBox()
  await restart()
  await page.locator('[data-pinned]').waitFor()
  expect(await page.locator('[data-pinned]').boundingBox()).toEqual(pinned)
  expect(await page.locator('[data-pinned]').getByRole('button', { name: 'Unpin' }).getAttribute('aria-pressed')).toBe('true')
  await page.locator('[data-pinned]').getByRole('button', { name: 'Close card' }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(0)
})

it.each(['single card', 'whole card', 'one tab'])('keeps the original chat when the same session lands in its card (%s)', async (mode) => {
  const { page, sandbox, restart } = await openCanvas()
  const sessions = () => page.evaluate(() => window.__OA_PROBE__.sessions())
  await newChat(page)
  await say(page, 'Open this session twice')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const original = await sessions()
  const targetId = String(await page.locator(cards).getAttribute('data-oa-card'))
  const target = page.locator('[data-oa-card="' + targetId + '"]')
  await page.keyboard.press('Meta+Shift+KeyF')
  await page.locator('[data-oa-search-row]').first().click()
  await page.getByText('Open in a new card', { exact: true }).click()
  const source = page.locator('[data-oa-card]:not([data-oa-card="' + targetId + '"])')
  await source.locator('[data-oa-sync-badge="2"]').waitFor()
  await target.locator('[data-oa-sync-badge="2"]').waitFor()
  const sourceId = String(await source.getAttribute('data-oa-card'))
  const expected = [...original]
  if (mode !== 'single card') {
    await source.getByRole('button', { name: 'Add another tab', exact: true }).click()
    await source.getByText('Chat', { exact: true }).click()
    const other = async () => (await sessions()).find(([, id]) => id !== undefined && id !== original[0]?.[1])
    await expect.poll(other).toBeDefined()
    const extra = await other()
    if (!extra) throw new Error('Missing second chat')
    expected.push(extra)
    await source.getByRole('tab').first().click()
  }

  const onto = await headerPoint(target)
  const movesOneTab = mode === 'one tab'
  if (movesOneTab) {
    const box = await source.getByRole('tab').first().boundingBox()
    if (!box) throw new Error('Missing shared tab')
    const x = box.x + box.width / 2
    await page.mouse.move(x, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, box.y + 200, { steps: 6 })
  } else {
    await source.locator('[data-oa-head-blank]').hover()
    await page.mouse.down()
  }
  await page.mouse.move(onto.x, onto.y, { steps: 12 })
  await page.locator('[data-oa-merge-chip]').waitFor()
  await page.mouse.up()
  const checkTabs = async () => {
    // Across cards the record order can change on restart. Each tab must keep its own session.
    await expect.poll(sessions).toHaveLength(expected.length)
    expect(await sessions()).toEqual(expect.arrayContaining(expected))
    await expect.poll(() => page.locator(cards).count()).toBe(movesOneTab ? 2 : 1)
    expect(await page.locator('[data-oa-sync-badge]').count()).toBe(0)
    if (mode === 'whole card') {
      const ids = () => target.getByRole('tab').evaluateAll(tabs => tabs.map(tab => tab.getAttribute('data-tab')))
      await expect.poll(ids).toEqual(expected.map(([id]) => id))
    } else {
      expect(await target.getByRole('tab').count()).toBe(0)
    }
  }
  await checkTabs()
  const remaining = movesOneTab ? expected[1]?.[0] : undefined
  await expect.poll(() => storedRecord(sandbox.home, sourceId)?.selected).toBe(remaining)
  if (!movesOneTab) expect(storedRecord(sandbox.home, sourceId)).toBeUndefined()
  // One write moves the tab; the Host files each record it changes one after another.
  await expect.poll(() => storedRecord(sandbox.home, targetId)?.selected).toBe(original[0]?.[0])
  await restart()
  await checkTabs()
})

it('merges a chat card into another by its header on the real Host, and keeps both tabs after restart', async () => {
  const { page, restart, sandbox } = await openCanvas()
  const sessions = () => page.evaluate<[string, string][]>('window.__OA_PROBE__.sessions()')
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = await second.getAttribute('data-oa-card')
  const opened = (await sessions()).map(([componentId]) => componentId).toSorted()
  await mergeAt(page, first, await headerPoint(second))
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  const strip = () => page.locator('[data-oa-card="' + String(secondId) + '"] [role="tab"]')
  const tabIds = () => strip().evaluateAll(tabs => tabs.map(tab => tab.getAttribute('data-tab')))
  await expect.poll(() => strip().count()).toBe(2)
  expect((await tabIds()).toSorted()).toEqual(opened)
  expect(await strip().nth(1).getAttribute('aria-selected')).toBe('true')
  const moved = await strip().nth(1).getAttribute('data-tab')
  // Restart only once the Host stored the merge: the browser shows it before the write lands.
  await expect.poll(() => storedRecord(sandbox.home, String(secondId))?.selected).toBe(moved)
  await restart()
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await expect.poll(() => strip().count()).toBe(2)
  expect(await strip().nth(1).getAttribute('data-tab')).toBe(moved)
  expect(await strip().nth(1).getAttribute('aria-selected')).toBe('true')
})

it('merges three chat cards into one card one after another, dropped on a tab, on the strip and on the new-tab button (owner 2026-12-16)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const target = page.locator(cards).first()
  const targetId = await target.getAttribute('data-oa-card')
  const into = page.locator('[data-oa-card="' + String(targetId) + '"]')
  const tabs = into.locator('[role="tab"]')
  const others = page.locator('[data-oa-card]:not([data-oa-card="' + String(targetId) + '"])')
  const center = async (element: Locator) => {
    const box = await element.boundingBox()
    if (!box) throw new Error('Nothing to drop on')
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const spots = [
    () => headerPoint(into),
    () => center(tabs.first()),
    () => center(into.getByRole('button', { name: 'Add another tab', exact: true })),
  ]
  for (const [index, spot] of spots.entries()) {
    await page.keyboard.press('Meta+Alt+Shift+KeyN')
    await expect.poll(() => others.count()).toBe(1)
    await mergeAt(page, others.first(), await spot())
    await expect.poll(() => page.locator(cards).count()).toBe(1)
    await expect.poll(() => tabs.count()).toBe(index + 2)
  }
})

it('takes a chat tab out of its card into a new card on the real Host, and keeps both cards after restart', async () => {
  const { page, restart, sandbox } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = String(await second.getAttribute('data-oa-card'))
  await mergeAt(page, first, await headerPoint(second))
  const strip = page.locator('[data-oa-card="' + secondId + '"] [role="tab"]')
  await expect.poll(() => strip.count()).toBe(2)
  const leaving = String(await strip.nth(0).getAttribute('data-tab'))
  const box = await strip.nth(0).boundingBox()
  const stripBox = await page.locator('[data-oa-card="' + secondId + '"] [role="tablist"]').boundingBox()
  if (!box || !stripBox) throw new Error('No tab to take out')
  // Two tabs may not fit the strip: it shows the selected one, and this tab is grabbed where it shows.
  const shownLeft = Math.max(box.x, stripBox.x)
  await page.mouse.move(shownLeft + (box.x + box.width - shownLeft) * 0.4, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.4 - 300, box.y + 420, { steps: 12 })
  await page.locator('[data-oa-detached-tab]').waitFor()
  await page.mouse.up()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const outside = page.locator('[data-oa-card]:not([data-oa-card="' + secondId + '"])')
  await expect.poll(() => outside.locator('[data-oa-card-head]').textContent()).toBeTruthy()
  const newId = String(await outside.getAttribute('data-oa-card'))
  // The card the tab left is back to one tab, drawn as a title line.
  await expect.poll(() => strip.count()).toBe(0)
  // The new card is as large as the card the tab came from (owner 2026-12-16).
  const stored = () => ({ from: storedRecord(sandbox.home, secondId), to: storedRecord(sandbox.home, newId) })
  await expect.poll(() => stored().to?.w).toBe(stored().from?.w)
  expect(stored().to?.h).toBe(stored().from?.h)
  await restart()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  expect(await page.locator('[data-oa-card="' + newId + '"]').count()).toBe(1)
  expect(leaving).not.toBe('')
})

it('lets the tab that has just arrived be pressed and dragged out while it is still opening (测试员 12-19 T-O8)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = String(await second.getAttribute('data-oa-card'))
  await mergeAt(page, first, await headerPoint(second))
  const strip = page.locator('[data-oa-card="' + secondId + '"] [role="tab"]')
  await expect.poll(() => strip.count()).toBe(2)
  // While it still opens, the pointer over the middle of the tab that came is over that tab: it is in its place at once.
  const pressed = await strip.last().evaluate((tab: HTMLElement) => {
    const box = tab.getBoundingClientRect()
    const point = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    const hit = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>('[role="tab"]')
    return { point, isOpening: tab.getAnimations().length > 0, isHit: hit === tab }
  })
  expect(pressed).toMatchObject({ isOpening: true, isHit: true })
  await page.mouse.move(pressed.point.x, pressed.point.y)
  await page.mouse.down()
  await page.mouse.move(pressed.point.x - 300, pressed.point.y + 420, { steps: 12 })
  await page.locator('[data-oa-detached-tab]').waitFor()
  await page.mouse.up()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
})

/**
 * Two chat tabs in one card, the user typing in the second; that tab is dragged off by (40, 90), over the card it
 * leaves, and held there: the caller releases it and does what the user does right after.
 */
async function holdTabOverItsCard(page: Page) {
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const sourceId = String(await second.getAttribute('data-oa-card'))
  await mergeAt(page, first, await headerPoint(second))
  const source = page.locator('[data-oa-card="' + sourceId + '"]')
  const strip = source.locator('[role="tab"]')
  await expect.poll(() => strip.count()).toBe(2)
  await source.locator(editor).first().click()
  await source.locator(editor + ':focus').waitFor()
  const before = await source.boundingBox()
  const tab = await strip.nth(1).boundingBox()
  if (!before || !tab) throw new Error('No tab to take out')
  const grab = { x: tab.x + tab.width / 2, y: tab.y + tab.height / 2 }
  const moved = { x: 40, y: 90 }
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x + moved.x, grab.y + moved.y, { steps: 10 })
  const ghost = page.locator('[data-oa-detached-tab]')
  await ghost.waitFor()
  const created = page.locator('[data-oa-card]:not([data-oa-card="' + sourceId + '"])')
  return { source, ghost, created, before, moved }
}

function zIndexOf(element: Locator) {
  return element.evaluate((node: HTMLElement) => Number(getComputedStyle(node).zIndex))
}

it('draws a tab taken out over its own card on top, where the pointer left it, with the keyboard (owner 2026-12-16)', async () => {
  const { page } = await openCanvas()
  const { source, ghost, created, before, moved } = await holdTabOverItsCard(page)
  // While dragged over the card it leaves, the card it becomes is drawn in front of it, as it will land.
  expect(await zIndexOf(ghost)).toBeGreaterThan(await zIndexOf(source))
  await page.mouse.up()
  // A key typed right after the release goes with the tab or is dropped, never into the card left (lead 2026-12-17,
  // T-O8).
  await page.keyboard.type('z')
  await expect.poll(() => created.count()).toBe(1)
  const newId = String(await created.getAttribute('data-oa-card'))
  // Where the pointer let go: the new card keeps the offset the tab was grabbed at, so it sits off the source by the move.
  const landed = await created.boundingBox()
  expect(Math.abs((landed?.x ?? 0) - (before.x + moved.x))).toBeLessThanOrEqual(1)
  expect(Math.abs((landed?.y ?? 0) - (before.y + moved.y))).toBeLessThanOrEqual(1)
  // In front of the card it left: what is under its middle and under the part both cards cover is the new card, and the
  // keyboard is in it, also once every body has mounted.
  const topCardAt = (x: number, y: number) => page.evaluate(([px, py]) =>
    document.elementFromPoint(px ?? 0, py ?? 0)?.closest('[data-oa-card]')?.getAttribute('data-oa-card') ?? null, [x, y])
  const overlap = { x: before.x + moved.x + 20, y: before.y + moved.y + 60 }
  for (let check = 0; check < 3; check += 1) {
    const middle = { x: (landed?.x ?? 0) + (landed?.width ?? 0) / 2, y: (landed?.y ?? 0) + (landed?.height ?? 0) / 2 }
    await expect.poll(() => topCardAt(middle.x, middle.y)).toBe(newId)
    expect(await topCardAt(overlap.x, overlap.y)).toBe(newId)
    await created.locator(editor + ':focus').waitFor()
    await page.waitForTimeout(300)
  }
  expect(await zIndexOf(created)).toBeGreaterThan(await zIndexOf(source))
  // Once the new card's input is up, typing goes there and only there.
  await page.keyboard.type('j')
  await expect.poll(() => created.locator(editor).textContent()).toContain('j')
  const leftDraft = await source.locator(editor).textContent()
  expect(leftDraft).not.toContain('z')
  expect(leftDraft).not.toContain('j')
})

it('puts a key typed right after a card is merged by its header into the merged card, as later keys (owner 2026-12-17)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const mergedId = String(await second.getAttribute('data-oa-card'))
  // The user types the moment the pointer is up, before the moved tab's body is drawn in its new card.
  await mergeAt(page, first, await headerPoint(second))
  await page.keyboard.type('v')
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  const merged = page.locator('[data-oa-card="' + mergedId + '"]')
  const shownInput = merged.locator(editor)
  await expect.poll(() => shownInput.textContent()).toContain('v')
  await merged.locator(editor + ':focus').waitFor()
  await page.keyboard.type('w')
  await expect.poll(() => shownInput.textContent()).toContain('vw')
})

it('leaves no card focused and the keyboard in no card after a click on the empty canvas right after a tab is taken out', async () => {
  const { page } = await openCanvas()
  const { created } = await holdTabOverItsCard(page)
  await page.mouse.up()
  const viewport = page.viewportSize()
  if (!viewport) throw new Error('No viewport')
  // Left of the right bar, which the default puts the gear and the bell on.
  await page.mouse.click(viewport.width - 80, viewport.height / 2)
  await expect.poll(() => created.count()).toBe(1)
  // Spec 12: the empty canvas holds no focus, also once the new card's body has mounted (it used to take the keyboard
  // it was asked for before the click, 1.2 s later).
  await page.waitForTimeout(1200)
  expect(await page.locator('[data-oa-card][data-focused]').count()).toBe(0)
  const keyboardCard = await page.evaluate(() => document.activeElement?.closest('[data-oa-card]')?.getAttribute('data-oa-card') ?? null)
  expect(keyboardCard).toBeNull()
})

it('moves a chat tab along its strip on the real Host, also pressed while the tab merged in still opens, and keeps the order after restart', async () => {
  const { page, restart, sandbox } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = String(await second.getAttribute('data-oa-card'))
  await mergeAt(page, first, await headerPoint(second))
  const strip = () => page.locator('[data-oa-card="' + secondId + '"] [role="tab"]')
  const tabIds = () => strip().evaluateAll(tabs => tabs.map(tab => tab.getAttribute('data-tab')))
  await expect.poll(() => strip().count()).toBe(2)
  const [leading, trailing] = await tabIds()
  const from = await strip().nth(0).boundingBox()
  const list = await page.locator('[data-oa-card="' + secondId + '"] [role="tablist"]').boundingBox()
  if (!from || !list) throw new Error('No strip')
  // The person takes the first tab the moment the merge lands, while the tab merged in still opens (卡片实现规格 11.2
  // 并入: 110 ms, then 200 ms; on the Mac mini this press always falls inside it). The strip takes the drag at once.
  const pressX = Math.max(from.x, list.x) + 6
  const y = from.y + from.height / 2
  await page.mouse.move(pressX, y)
  await page.mouse.down()
  await page.mouse.move(pressX + 12, y, { steps: 2 })
  await expect.poll(() => page.locator('[data-oa-card="' + secondId + '"] [data-oa-tab-insert]').count()).toBe(1)
  // They take it past the second tab where they see it, once it has opened: measured before, it was still closed.
  await expect.poll(() => strip().evaluateAll(tabs => tabs.every(tab => tab.getAnimations().length === 0))).toBe(true)
  const past = await strip().nth(1).boundingBox()
  if (!past) throw new Error('No second tab')
  await page.mouse.move(past.x + past.width - 4, y, { steps: 8 })
  await page.mouse.up()
  await expect.poll(tabIds).toEqual([trailing, leading])
  // Restart only once the Host stored the new order.
  const storedOrder = (id: string | null | undefined) => storedRecord(sandbox.home, String(id))?.order ?? Number.NaN
  await expect.poll(() => storedOrder(leading) > storedOrder(trailing)).toBe(true)
  await restart()
  await expect.poll(tabIds).toEqual([trailing, leading])
})

it('puts a chat tab dropped on another card\'s header into that card on the real Host', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = String(await second.getAttribute('data-oa-card'))
  const firstId = String(await first.getAttribute('data-oa-card'))
  await mergeAt(page, first, await headerPoint(second))
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  const third = page.locator('[data-oa-card]:not([data-oa-card="' + secondId + '"])')
  await expect.poll(() => third.count()).toBe(1)
  const thirdId = String(await third.getAttribute('data-oa-card'))
  const tab = page.locator('[data-oa-card="' + secondId + '"] [role="tab"]').nth(1)
  const moving = String(await tab.getAttribute('data-tab'))
  const box = await tab.boundingBox()
  if (!box) throw new Error('No tab')
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.4, box.y + 200, { steps: 6 })
  const onto = await headerPoint(third)
  await page.mouse.move(onto.x, onto.y, { steps: 10 })
  await page.locator('[data-oa-merge-chip]').waitFor()
  await page.mouse.up()
  const thirdTabs = page.locator('[data-oa-card="' + thirdId + '"] [role="tab"]')
  await expect.poll(() => thirdTabs.count()).toBe(2)
  expect(await thirdTabs.nth(1).getAttribute('data-tab')).toBe(moving)
  expect(await thirdTabs.nth(1).getAttribute('aria-selected')).toBe('true')
  // The card it left is back to one tab, drawn as a title line.
  await expect.poll(() => page.locator('[data-oa-card="' + secondId + '"] [role="tab"]').count()).toBe(0)
  expect(firstId).not.toBe(thirdId)
})

it('snaps a chat card\'s dragged top edge level with the next card\'s top on the real Host (spec 4-07, owner 2026-12-16)', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = String(await second.getAttribute('data-oa-card'))
  const top = (card: Locator) => card.evaluate((element: HTMLElement) => element.offsetTop)
  const firstTop = await top(first)
  // Move the second card 40 pixels down with ⌘ held once it moves, so it does not snap back level; ⇧⌘ at the press would pan.
  const head = await headerPoint(second)
  await page.mouse.move(head.x, head.y)
  await page.mouse.down()
  await page.mouse.move(head.x, head.y + 10, { steps: 2 })
  await page.keyboard.down('Meta')
  await page.mouse.move(head.x, head.y + 40, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await expect.poll(() => top(second)).toBe(firstTop + 40)
  // Drag its top edge up to 3 pixels below the first card's top.
  const edge = await second.locator('[data-edge="n"]').boundingBox()
  if (!edge) throw new Error('No top edge')
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
  await page.mouse.down()
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2 - 37, { steps: 8 })
  await expect.poll(() => page.locator('[data-oa-guides] [data-guide="horizontal"]').count()).toBeGreaterThan(0)
  expect(await second.locator('[data-oa-size-badge]').count()).toBe(1)
  await page.mouse.up()
  await expect.poll(() => top(second)).toBe(firstTop)
  await expect.poll(() => storedRecord(sandbox.home, secondId)?.y).toBe(firstTop)
})

it('restores moved and resized cards and the pointer-anchored camera after restart', async () => {
  const { page, sandbox, restart } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const world = page.locator('[data-oa-world]')
  const rect = () => card.evaluate((element: HTMLElement) => [
    element.offsetLeft, element.offsetTop, element.offsetWidth, element.offsetHeight,
  ])
  const anchor = () => world.evaluate((element: HTMLElement) => {
    const transform = new DOMMatrix(getComputedStyle(element).transform)
    const point = transform.inverse().transformPoint(new DOMPoint(1300, 300))
    return { x: point.x, y: point.y, zoom: transform.a }
  })
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 8 })
    await page.mouse.up()
  }
  const head = await card.locator('[data-oa-card-head]').boundingBox()
  if (!head) throw new Error('No card head')
  const before = await rect()
  // The middle of the header is clear of the title and of the buttons on the right (the pin sits at width - 120).
  await drag(head.x + head.width / 2, head.y + 18, 60, 25)
  await expect.poll(rect).not.toEqual(before)
  const moved = await card.boundingBox()
  if (!moved) throw new Error('No moved card')
  await drag(moved.x + moved.width - 4, moved.y + moved.height - 4, -400, -600)
  await expect.poll(async () => (await rect()).slice(2)).toEqual([260, 180])
  const saved = await rect()
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  const start = await anchor()
  await drag(1300, 300, 50, 20)
  await expect.poll(anchor).not.toEqual(start)
  const pivot = await anchor()
  await page.mouse.move(1300, 300)
  await page.mouse.wheel(0, -100)
  await expect.poll(async () => (await anchor()).zoom).toBeGreaterThan(pivot.zoom)
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  const zoomed = await anchor()
  // Where the canvas was left is written to its record on the Host once the camera rests (S13 §11).
  const canvasId = String(await page.locator('[data-oa-canvas]').getAttribute('data-oa-canvas'))
  const savedZoom = () => (storedRecord(sandbox.home, canvasId)?.view?.camera as { zoom?: number } | undefined)?.zoom
  await expect.poll(savedZoom, { timeout: VIEW_SAVED_TIMEOUT_MS }).toBe(zoomed.zoom)
  expect(Math.hypot(zoomed.x - pivot.x, zoomed.y - pivot.y) * zoomed.zoom).toBeLessThanOrEqual(1)
  await restart()
  await expect.poll(rect).toEqual(saved)
  await expect.poll(anchor).toEqual(zoomed)
})

async function blankSessions(page: Page, count: number, previous: readonly string[] = []) {
  const ids = () => page.evaluate(() => window.__OA_PROBE__.sessions()
    .map(([, session]) => session).filter(session => session !== undefined))
  await expect.poll(async () => (await ids()).filter(id => !previous.includes(id))).toHaveLength(count)
  return ids()
}

it('gives a new tab from the grid and a duplicate tab independent blank sessions before any typing', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const head = page.locator('[data-oa-card-head]')
  await head.getByRole('button', { name: 'Add another tab', exact: true }).click()
  await page.getByText('Chat', { exact: true }).click()
  const pair = await blankSessions(page, 2)
  expect(new Set(pair).size).toBe(2)
  await head.getByRole('tab').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Duplicate tab' }).click()
  const sessions = await blankSessions(page, 3)
  expect(new Set(sessions).size).toBe(3)
  expect(sessions).toEqual(expect.arrayContaining(pair))
  expect(await page.locator(cards).count()).toBe(1)
  expect(await head.locator('[data-oa-sync-badge]').count()).toBe(0)
})

async function closeOriginalIfNeeded(page: Page, status: string) {
  if (status === 'closed') {
    await page.locator(cards).getByRole('button', { name: 'Close card' }).click()
    await page.locator(cards).waitFor({ state: 'hidden' })
  }
}

async function createSecondCanvas(page: Page) {
  await page.locator('[data-oa-canvas-name]').click()
  await page.getByRole('option', { name: /^New canvas/u }).click()
  await page.locator('[data-oa-canvas-naming]').getByRole('textbox').press('Enter')
  await page.locator('[data-oa-canvas-name]').filter({ hasText: 'Canvas 2' }).waitFor()
}

it.each(['open', 'closed'])('keeps a new session independent of another canvas’s blank session (%s card)', async (status) => {
  const { page } = await openCanvas()
  await newChat(page)
  const original = await blankSessions(page, 1)
  await closeOriginalIfNeeded(page, status)
  await createSecondCanvas(page)
  await newChat(page)
  const created = await blankSessions(page, 1)
  expect(created).not.toEqual(original)
  expect(await page.locator('[data-oa-sync-badge]').count()).toBe(0)
})

it.each(['open', 'closed'])('skips a blank on another canvas when switching workspaces (%s card)', async (status) => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  await createSecondCanvas(page)
  await newChat(page)
  const away = await blankSessions(page, 1)
  const switchTo = async (name: string) => {
    const button = page.locator('[data-oa-canvas-name]')
    await button.click()
    await page.locator('[data-oa-canvas-row]').filter({ hasText: name }).click()
    await button.filter({ hasText: name }).waitFor()
  }

  // Make the first tab the only candidate in this workspace.
  await switchTo('Canvas 1')
  const first = await blankSessions(page, 1)
  const folder = 'Shared workspace'
  const directory = join(sandbox.home, folder)
  mkdirSync(directory)
  await chooseFolder(page, directory)
  await page.locator(cards).getByText(folder, { exact: true }).waitFor()
  const original = await blankSessions(page, 1, first)
  await closeOriginalIfNeeded(page, status)

  await switchTo('Canvas 2')
  await page.locator(cards).getByRole('button', { name: 'Choose a project' }).click()
  await page.getByText(folder, { exact: true }).click()
  await page.locator(cards).getByText(folder, { exact: true }).waitFor()
  const created = await blankSessions(page, 1, away)
  expect(created).not.toEqual(original)
  expect(await page.locator('[data-oa-sync-badge]').count()).toBe(0)
})

it.each([
  { what: 'the caret', extend: 0, typed: 'beta ', result: 'alpha beta omega' },
  { what: 'the selection', extend: 5, typed: 'beta', result: 'alpha beta' },
])('keeps the keyboard and $what in the input when the directory picked takes hold while typing', async ({ extend, typed, result }) => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const { input, isReplaced, release } = await pickHeld(page, sandbox.home)
  await input.click()
  await page.keyboard.insertText('alpha omega')
  for (let step = 0; step < 'omega'.length; step += 1) await page.keyboard.press('ArrowLeft')
  for (let step = 0; step < extend; step += 1) await page.keyboard.press('Shift+ArrowRight')
  release()
  await expect.poll(isReplaced).toBe(true)
  await page.keyboard.insertText(typed)
  await expect.poll(() => input.innerText()).toBe(result)
  await page.keyboard.press('Enter')
  await page.locator('p').filter({ hasText: reply }).waitFor()
})

it('lets a word being spelled with an input method end before the directory picked takes hold', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const { input, isReplaced, release } = await pickHeld(page, sandbox.home)
  await input.click()
  await page.keyboard.insertText('在')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 })
  release()
  await page.waitForTimeout(SWITCH_WOULD_SHOW_MS)
  expect(await isReplaced()).toBe(false)
  await cdp.send('Input.imeSetComposition', { text: 'zhongw', selectionStart: 6, selectionEnd: 6 })
  // Lexical keeps an invisible character after a word being spelled.
  expect((await input.innerText()).replace('\u200B', '')).toBe('在zhongw')
  await cdp.send('Input.insertText', { text: '中文' })
  await expect.poll(isReplaced).toBe(true)
  await page.keyboard.insertText('里')
  await expect.poll(() => input.innerText()).toBe('在中文里')
})

/** Keep the Host's answer to the next new Session, which a tab changing its directory asks for first. */
async function holdSessionMade(page: Page) {
  const answer = Promise.withResolvers<undefined>()
  let isHeld = false
  await page.route('**/api/session/create', async (route) => {
    if (isHeld) return route.fallback()
    const response = await route.fetch()
    isHeld = true
    await answer.promise
    await route.fulfill({ response })
  })
  return { isHeld: () => isHeld, release: () => { answer.resolve(undefined) } }
}

/** The buttons that set what a blank conversation runs with, and the one for its directory. */
const settingButtons = (card: Locator) => [
  card.locator('[data-model-picker]'), card.locator('[data-mode]'), card.getByRole('button', { name: 'Choose a project' }),
]

it.each([
  { stage: 'the new conversation is being made', hold: holdSessionMade },
  { stage: 'the tab is being given it', hold: holdStateWrite },
])('sends nothing by any way and has nothing set while $stage, and leaves the sending to the user', async ({ hold }) => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const left = await sessionShown(page)
  const { input, isReplaced, release } = await pickHeld(page, sandbox.home, card, hold)
  const prompts = promptsOf(page)
  const commands: string[] = []
  page.on('request', (request) => { if (request.url().endsWith('/api/commands/execute')) commands.push(request.url()) })
  await card.getByRole('status').getByText('Changing the directory').waitFor()
  for (const button of settingButtons(card)) expect(await button.isDisabled()).toBe(true)
  const send = page.getByRole('button', { name: 'Send message', exact: true })
  // As a hand does it: the press goes to whatever is there.
  const press = async (button: Locator) => {
    const box = await button.boundingBox()
    if (!box) throw new Error('No button')
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  }
  await input.click()
  for (const text of ['/plan', 'work in the folder']) {
    await page.keyboard.press('Meta+KeyA')
    await page.keyboard.type(text)
    for (const key of ['Enter', 'Meta+Enter', 'Control+Enter']) await page.keyboard.press(key)
    expect(await send.isDisabled()).toBe(true)
    // The keyboard stays in the input.
    for (const button of [send, card.locator('[data-mode]')]) {
      await press(button)
      await page.locator(focus).waitFor()
    }
    expect(await input.innerText()).toBe(text)
  }
  if (process.env.OA_CHANGING_SHOTS !== undefined) await page.screenshot({ path: join(process.env.OA_CHANGING_SHOTS, 'changing.png') })
  release()
  await expect.poll(isReplaced).toBe(true)
  await expect.poll(() => input.innerText()).toBe('work in the folder')
  await page.waitForTimeout(SWITCH_WOULD_SHOW_MS)
  expect(prompts).toEqual([])
  expect(commands).toEqual([])
  for (const button of settingButtons(card)) await expect.poll(() => button.isEnabled()).toBe(true)
  // The keyboard is in the input: the user sends it from the directory picked.
  await page.locator(focus).waitFor()
  await page.keyboard.press('Enter')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionShown(page)
  expect(session).not.toBe(left)
  expect(prompts).toEqual([{ folder: 'Picked folder', text: 'work in the folder' }])
})

it('goes on in the directory it was in when the change is refused', async () => {
  const { page, sandbox } = await openCanvas()
  const directory = join(sandbox.home, 'Picked folder')
  mkdirSync(directory)
  await newChat(page)
  const card = page.locator(cards)
  const prompts = promptsOf(page)
  const answer = Promise.withResolvers<undefined>()
  let isRefused = false
  // The Host refuses a state update for a tab that has gone.
  await page.route('**/api/canvasStore/write', async (route) => {
    const body = route.request().postData() ?? ''
    if (isRefused || !body.includes('"component-state"')) return route.fallback()
    isRefused = true
    await answer.promise
    await route.continue({ postData: body.replace(/"id":"[^"]+"/u, '"id":"00000000-0000-4000-8000-000000000000"') })
  })
  await chooseFolder(page, directory)
  await expect.poll(() => isRefused).toBe(true)
  await card.locator(editor).click()
  await page.keyboard.insertText('stay here')
  await page.keyboard.press('Enter')
  answer.resolve(undefined)
  for (const button of settingButtons(card)) await expect.poll(() => button.isEnabled()).toBe(true)
  await page.waitForTimeout(SWITCH_WOULD_SHOW_MS)
  expect(await card.locator(editor).innerText()).toBe('stay here')
  expect(prompts).toEqual([])
  await page.locator(focus).waitFor()
  await page.keyboard.press('Enter')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(prompts).toEqual([{ folder: NO_PROJECT_FOLDER, text: 'stay here' }])
})

/** Past the time after which a change of directory is given up. */
const GIVEN_UP_MS = 25_000

it.each([
  { stage: 'the new conversation is being made', hold: holdSessionMade },
  { stage: 'the tab is being given it', hold: holdStateWrite },
])('goes back to the directory it was in when the Host does not answer while $stage, for good', { timeout: 90_000 }, async ({ hold }) => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const { input, isReplaced, release } = await pickHeld(page, sandbox.home, card, hold)
  const prompts = promptsOf(page)
  await input.click()
  await page.keyboard.insertText('stay here')
  await card.getByText('Changing the directory took too long').waitFor({ timeout: GIVEN_UP_MS })
  for (const button of settingButtons(card)) await expect.poll(() => button.isEnabled()).toBe(true)
  expect(await isReplaced()).toBe(false)
  expect(await input.innerText()).toBe('stay here')
  await input.click()
  await page.keyboard.press('Enter')
  // The answer that comes after all takes the user nowhere.
  release()
  await expect.poll(() => prompts).toEqual([{ folder: NO_PROJECT_FOLDER, text: 'stay here' }])
  await card.locator('p').filter({ hasText: reply }).waitFor()
  await page.waitForTimeout(SWITCH_WOULD_SHOW_MS)
  await card.getByRole('button', { name: 'No project' }).or(card.getByText('No project', { exact: true })).first().waitFor()
  await card.locator('p').filter({ hasText: reply }).waitFor()
})

it.each(['made', 'refused'])('sends nothing from the moment the file picker gives a directory whose project is then %s', async (outcome) => {
  const { page, sandbox } = await openCanvas()
  const directory = join(sandbox.home, 'Picked folder')
  mkdirSync(directory)
  await newChat(page)
  const left = await sessionShown(page)
  const prompts = promptsOf(page)
  const registered = Promise.withResolvers<undefined>()
  let isRegistering = false
  await page.route('**/api/workspace/create', async (route) => {
    isRegistering = true
    await registered.promise
    if (outcome === 'made') await route.fallback()
    else await route.continue({ postData: (route.request().postData() ?? '').replace(directory, join(directory, 'gone')) })
  })
  await chooseFolder(page, directory)
  await expect.poll(() => isRegistering).toBe(true)
  const card = page.locator(cards)
  const input = card.locator(editor)
  await input.click()
  await page.keyboard.insertText('work in the folder')
  await page.keyboard.press('Enter')
  for (const button of settingButtons(card)) expect(await button.isDisabled()).toBe(true)
  registered.resolve(undefined)
  if (outcome === 'made') await expect.poll(() => sessionShown(page)).not.toBe(left)
  else await page.getByRole('dialog').getByRole('alert').waitFor()
  for (const button of settingButtons(card)) await expect.poll(() => button.isEnabled()).toBe(true)
  await page.waitForTimeout(SWITCH_WOULD_SHOW_MS)
  expect(await input.innerText()).toBe('work in the folder')
  expect(prompts).toEqual([])
})

it('ignores a directory whose project is made only after that was given up, and lets another be chosen', { timeout: 90_000 }, async () => {
  const { page, sandbox } = await openCanvas()
  const [late, other] = [join(sandbox.home, 'Late folder'), join(sandbox.home, 'Other folder')]
  for (const directory of [late, other]) mkdirSync(directory)
  await newChat(page)
  const card = page.locator(cards)
  const left = await sessionShown(page)
  const registered = Promise.withResolvers<undefined>()
  await page.route('**/api/workspace/create', async (route) => {
    if ((route.request().postData() ?? '').includes('Late folder')) await registered.promise
    await route.fallback()
  })
  await chooseFolder(page, late)
  await card.getByText('Changing the directory took too long').waitFor({ timeout: GIVEN_UP_MS })
  registered.resolve(undefined)
  await page.waitForTimeout(SWITCH_WOULD_SHOW_MS)
  expect(await sessionShown(page)).toBe(left)
  await chooseFolder(page, other)
  await card.getByRole('button', { name: 'Choose a project' }).getByText('Other folder', { exact: true }).waitFor()
})

it('sends as ever once the file picker was cancelled', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const prompts = promptsOf(page)
  await page.keyboard.insertText('stay here')
  await page.locator('[data-oa-composer] button[title="Directory"]').click()
  await page.getByRole('menuitem', { name: 'Choose another directory on this computer…' }).click()
  const picker = page.locator('[data-oa-file-picker]')
  await picker.waitFor()
  await page.keyboard.press('Escape')
  await picker.waitFor({ state: 'detached' })
  await page.locator(cards).locator(editor).click()
  await page.keyboard.press('Enter')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(prompts).toEqual([{ folder: NO_PROJECT_FOLDER, text: 'stay here' }])
})

it('leaves the keyboard in another card when the directory picked takes hold', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const { isReplaced, release } = await pickHeld(page, sandbox.home, second)
  const beside = first.locator(editor)
  await beside.click()
  await page.keyboard.insertText('beside')
  release()
  await expect.poll(isReplaced).toBe(true)
  await page.keyboard.insertText(' it')
  await expect.poll(() => beside.innerText()).toBe('beside it')
  expect((await second.locator(editor).innerText()).trim()).toBe('')
})

it.each(['written', 'rejected'])('isolates concurrent workspace switches when the first write is %s', async (outcome) => {
  const { page, sandbox } = await openCanvas()
  const folder = 'Shared workspace'
  const directory = join(sandbox.home, folder)
  mkdirSync(directory)
  await newChat(page)
  const original = await blankSessions(page, 1)
  await chooseFolder(page, directory)
  const [available] = await blankSessions(page, 1, original)
  await page.locator(cards).getByText(folder, { exact: true }).click()
  await page.getByRole('menuitem', { name: 'No project', exact: true }).click()
  await blankSessions(page, 1, [available!])
  const { first, second } = await addSecondCard(page)
  const before = await blankSessions(page, 2)
  const replies = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()]
  let requests = 0
  await page.route('**/api/session/create', async (route) => {
    const reply = replies[requests++]
    const response = await route.fetch()
    await reply?.promise
    await route.fulfill({ response })
  })
  let refused = false
  if (outcome === 'rejected') {
    // The Host refuses a state update for a tab that has gone. Keep the actual write ticket and response.
    await page.route('**/api/canvasStore/write', async (route) => {
      const body = route.request().postData() ?? ''
      if (refused || !body.includes('"component-state"')) return route.fallback()
      refused = true
      await route.continue({ postData: body.replace(/"id":"[^"]+"/u, '"id":"00000000-0000-4000-8000-000000000000"') })
    })
  }
  const pick = async (card: Locator, text: string) => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await card.getByRole('button', { name: 'Choose a project' }).click()
    await page.getByRole('menuitem', { name: folder, exact: true }).click()
  }
  try {
    await pick(first, 'first draft')
    await expect.poll(() => requests).toBe(1)
    await pick(second, 'second draft')
    replies[0]!.resolve(undefined)
    await expect.poll(() => requests).toBe(2)
  } finally {
    for (const reply of replies) reply.resolve(undefined)
  }
  const after = await blankSessions(page, outcome === 'written' ? 2 : 1, before)
  expect(new Set(after).size).toBe(2)
  expect(after).toContain(available)
  expect(refused).toBe(outcome === 'rejected')
  await expect.poll(() => first.locator(editor).innerText()).toBe('first draft')
  await expect.poll(() => second.locator(editor).innerText()).toBe('second draft')
})

it('opens two blank sessions in succession and does not reuse a closed blank', async () => {
  const { page } = await openCanvas()
  const sessions = () => page.evaluate<[string, string][]>('window.__OA_PROBE__.sessions()')
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await expect.poll(async () => (await sessions()).length).toBe(2)
  await page.locator(cards).first().getByRole('button', { name: 'Close card' }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await expect.poll(async () => new Set((await sessions()).map(([, id]) => id)).size).toBe(3)
  expect(await page.locator(cards).count()).toBe(2)
})

it('opens a file link from the actual assistant message in a card beside the conversation, through its links', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-link')
  await page.getByRole('button', { name: 'Read the note' }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  await page.locator(cards).filter({ hasText: 'canvas-note.txt', hasNot: page.locator('[data-composer-input]') }).waitFor()
  expect(await page.getByText('This version cannot display this content on the canvas yet.').count()).toBe(0)
})

// The shortcut asks DSH for the fork, which knows no agent's conversation: a card opens that says it was not created.
it.fails('forks the focused conversation from the web shortcut while a grid card waits', async () => {
  const { page } = await openCanvas()
  await page.mouse.click(1400, 200, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  await page.getByText('Chat', { exact: true }).waitFor()
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await say(page, 'fork me')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  await page.locator(editor).click()
  // On the web ⌥⇧⌘F forks; ⇧⌘F opens search (S12 六).
  await page.keyboard.press('Meta+Alt+Shift+KeyF')
  await expect.poll(() => page.locator(editor).count()).toBe(2)
  await page.getByText('Chat', { exact: true }).waitFor()
})

it('asks from the × before closing a card with an unsaved tab, then undoes the close and reopens it with ⇧⌘T (K8)', async () => {
  const { page, sandbox } = await openCanvas()
  expect(await page.evaluate(() => window.__OA_PROBE__.draftCard())).toBe('opened')
  const card = page.locator(cards)
  await card.waitFor()
  const cardId = String(await card.getAttribute('data-oa-card'))
  const place = () => {
    const record = storedRecord(sandbox.home, cardId)
    return { status: record?.status, x: record?.x, y: record?.y, w: record?.w, h: record?.h }
  }
  await expect.poll(() => place().status).toBe('open')
  const before = place()
  const close = card.locator('[data-oa-card-close]')
  const dialog = page.getByRole('alertdialog')
  await close.click()
  await dialog.waitFor()
  const button = await close.boundingBox()
  const box = await dialog.boundingBox()
  // 第 18 节: it grows from the button, its end edge on the button's, 6 below it.
  expect(box === null || button === null ? undefined : Math.round(box.x + box.width - (button.x + button.width))).toBe(0)
  expect(box === null || button === null ? undefined : Math.round(box.y - (button.y + button.height))).toBe(6)
  expect(await dialog.innerText()).toContain('Draft')
  // Each row leads with its tab's glyph at 14 (8.1 第 3 条); the title's warning sign is the h4's own.
  const rowGlyph = await dialog.locator('span > svg').first().boundingBox()
  expect([rowGlyph?.width, rowGlyph?.height]).toEqual([14, 14])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  expect(await card.count()).toBe(1)
  await close.click()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await card.waitFor({ state: 'detached' })
  await expect.poll(() => place().status).toBe('closed')
  const bar = page.locator('[data-oa-toast="undo"]')
  await bar.getByRole('button', { name: 'Undo' }).click()
  await card.waitFor()
  await expect.poll(place).toEqual(before)
  await close.click()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await card.waitFor({ state: 'detached' })
  // The web build: Chrome keeps ⇧⌘T, so the canvas takes ⌥⇧⌘T (画布交互规格 6.2).
  await page.keyboard.press('Alt+Shift+Meta+KeyT')
  await card.waitFor()
  await expect.poll(place).toEqual(before)
})

/** How long the late write is held: past the Host's patience for a missing write (host/ordered-writes.ts, 2 seconds). */
const LATE_WRITE_MS = 2600
/** Time for the refusal of the late write to come back and the window to put the stored order back. */
const SETTLE_AFTER_LATE_MS = 600

/** Drag a card's first tab past its second and let go, as a person reorders tabs. */
async function moveFirstTabLast(page: Page, cardId: string) {
  const tabs = page.locator(`[data-oa-card="${cardId}"] [role="tab"]`)
  const first = await tabs.nth(0).boundingBox()
  const list = await page.locator(`[data-oa-card="${cardId}"] [role="tablist"]`).boundingBox()
  if (first === null || list === null) throw new Error('no tabs')
  const y = first.y + first.height / 2
  const pressX = Math.max(first.x, list.x) + 6
  await page.mouse.move(pressX, y)
  await page.mouse.down()
  await page.mouse.move(pressX + 12, y, { steps: 2 })
  await expect.poll(() => tabs.evaluateAll(all => all.every(tab => tab.getAnimations().length === 0))).toBe(true)
  const second = await tabs.nth(1).boundingBox()
  if (second === null) throw new Error('no second tab')
  await page.mouse.move(second.x + second.width - 4, y, { steps: 4 })
  await page.mouse.up()
}

it('keeps a tab move made just before a reload, also while the write before it has not been answered', async () => {
  const { page } = await openCanvas()
  const cardId = await page.evaluate(() => window.__OA_PROBE__.plainTabs())
  const tabs = page.locator(`[data-oa-card="${cardId}"] [role="tab"]`)
  const order = () => tabs.evaluateAll(all => all.map(tab => tab.getAttribute('data-tab')))
  const reload = async () => {
    await page.reload()
    await page.waitForFunction('!!window.__OA_PROBE__ && window.__OA_PROBE__.ready()')
    await expect.poll(async () => (await order()).length).toBe(2)
  }
  await expect.poll(async () => (await order()).length).toBe(2)
  const [one, two] = await order()
  await moveFirstTabLast(page, cardId)
  await expect.poll(order).toEqual([two, one])
  await reload()
  expect(await order()).toEqual([two, one])
  // The Host takes every write from here on and applies it, but its answers stay away from the page: a window that
  // waited for one write's answer before sending the next would still hold the move when the page goes.
  const writes = (url: URL) => url.pathname.endsWith('/canvasStore/write')
  await page.route(writes, async (route) => { await route.fetch() })
  await moveFirstTabLast(page, cardId)
  await expect.poll(order).toEqual([one, two])
  // Moved back while the first move's answer is still away: only this second write tells the two apart.
  await moveFirstTabLast(page, cardId)
  await expect.poll(order).toEqual([two, one])
  await page.unroute(writes)
  await reload()
  expect(await order()).toEqual([two, one])
})

it('lets the first tab drag right after a reload through while the boot screen fades out: it takes no pointer and no keys', async () => {
  const { page } = await openCanvas()
  const cardId = await page.evaluate(() => window.__OA_PROBE__.plainTabs())
  const tabs = page.locator(`[data-oa-card="${cardId}"] [role="tab"]`)
  const order = () => tabs.evaluateAll(all => all.map(tab => tab.getAttribute('data-tab')))
  await expect.poll(async () => (await order()).length).toBe(2)
  const [one, two] = await order()
  // The moment the boot screen starts to leave: whether it would still take the pointer or the keys.
  await page.addInitScript(() => {
    const seen = new MutationObserver(() => {
      const leaving = document.querySelector<HTMLElement>('[data-oa-boot][data-leaving]')
      if (leaving === null) return
      seen.disconnect()
      const hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)
      Object.assign(window, { __oaBootLeaving: {
        pointerEvents: getComputedStyle(leaving).pointerEvents, isInert: leaving.inert, isHit: leaving.contains(hit),
      } })
    })
    seen.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-leaving'] })
  })
  await page.reload()
  await page.waitForFunction('!!window.__OA_PROBE__ && window.__OA_PROBE__.ready()')
  await expect.poll(async () => (await order()).length).toBe(2)
  await moveFirstTabLast(page, cardId)
  await expect.poll(order).toEqual([two, one])
  expect(await page.evaluate(() => (window as { __oaBootLeaving?: unknown }).__oaBootLeaving))
    .toEqual({ pointerEvents: 'none', isInert: true, isHit: false })
})

it('shows what is stored when a write reaches the Host after the next one went in without it (stale, refused)', async () => {
  const { page } = await openCanvas()
  const cardId = await page.evaluate(() => window.__OA_PROBE__.plainTabs())
  const tabs = page.locator(`[data-oa-card="${cardId}"] [role="tab"]`)
  const order = () => tabs.evaluateAll(all => all.map(tab => tab.getAttribute('data-tab')))
  await expect.poll(async () => (await order()).length).toBe(2)
  // The first write from here on is held 2.6 seconds on its way: longer than the Host's 2 seconds of patience, so the
  // move after it goes in without it and it comes too late.
  let isFirstHeld = false
  const writes = (url: URL) => url.pathname.endsWith('/canvasStore/write')
  await page.route(writes, async (route) => {
    if (!isFirstHeld) {
      isFirstHeld = true
      await new Promise((resolve) => { setTimeout(resolve, LATE_WRITE_MS) })
    }
    await route.continue()
  })
  // The window hears that the late move was not stored: the refusal comes back as a failed write, not a success.
  const refusals: string[] = []
  page.on('console', (line) => {
    if (line.type() === 'error' && line.text().startsWith('canvas:')) refusals.push(line.text())
  })
  const stored = await order()
  await moveFirstTabLast(page, cardId)
  await expect.poll(order).toEqual([...stored].reverse())
  // A write of something else goes in without the held move; the move then comes too late and is refused.
  await page.evaluate(() => window.__OA_PROBE__.createCards([{ x: 3000, y: 3000 }]))
  await page.waitForTimeout(LATE_WRITE_MS + SETTLE_AFTER_LATE_MS)
  await page.unroute(writes)
  // The window shows what is stored, not a move the Host never stored, and was told so.
  expect(await order()).toEqual(stored)
  expect(refusals).toHaveLength(1)
  await page.reload()
  await page.waitForFunction('!!window.__OA_PROBE__ && window.__OA_PROBE__.ready()')
  await expect.poll(async () => (await order()).length).toBe(2)
  expect(await order()).toEqual(stored)
})

it('lays a card dropped on another\'s body over it, both still cards: dropping is not merging (C6, S10 一)', async () => {
  const { page, sandbox } = await openCanvas()
  await page.evaluate(() => window.__OA_PROBE__.createCards([{ x: 100, y: 100 }, { x: 700, y: 100 }]))
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const placed = await page.locator(cards).evaluateAll(list => list.map(card => ({
    id: String((card as HTMLElement).dataset.oaCard), x: (card as HTMLElement).offsetLeft,
  })))
  const [lowerId, upperId] = placed.toSorted((first, second) => first.x - second.x).map(card => card.id)
  const lower = page.locator(`[data-oa-card="${String(lowerId)}"]`)
  const upper = page.locator(`[data-oa-card="${String(upperId)}"]`)
  const stored = () => storedRecord(sandbox.home, String(upperId))
  await expect.poll(() => stored()?.x).toBeDefined()
  const opened = { x: stored()?.x, y: stored()?.y }
  const from = await headerPoint(upper)
  const body = await lower.boundingBox()
  if (body === null) throw new Error('no card')
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect.poll(() => ({ x: stored()?.x, y: stored()?.y })).not.toEqual(opened)
  // Dropped on the body, not the header: it lies over the card below, and nothing takes them apart.
  expect(await page.locator(cards).count()).toBe(2)
  const [lowerBox, upperBox] = [await lower.boundingBox(), await upper.boundingBox()]
  if (lowerBox === null || upperBox === null) throw new Error('no card')
  const isOver = upperBox.x < lowerBox.x + lowerBox.width && lowerBox.x < upperBox.x + upperBox.width
    && upperBox.y < lowerBox.y + lowerBox.height && lowerBox.y < upperBox.y + upperBox.height
  expect(isOver).toBe(true)
})

it('closes a card while the Host is away with its undo bar at once; undone, the card is still open once the Host is back (S16 一)', async () => {
  const { page, sandbox, stopHost, startHost } = await openCanvas()
  const hostLink = () => page.evaluate(() => window.__OA_PROBE__.hostLink())
  await page.mouse.click(900, 500, { button: 'right' })
  await page.getByRole('menuitem', { name: /^New card/u }).click()
  const card = page.locator(cards)
  await card.waitFor()
  const cardId = String(await card.getAttribute('data-oa-card'))
  await expect.poll(() => storedRecord(sandbox.home, cardId)?.status).toBe('open')
  const zBefore = storedRecord(sandbox.home, cardId)?.z ?? 0
  await stopHost()
  await expect.poll(hostLink, { timeout: 15_000 }).toBe('reconnecting')
  await card.locator('[data-oa-card-close]').click()
  await card.waitFor({ state: 'detached' })
  const bar = page.locator('[data-oa-toast="undo"]')
  await bar.waitFor({ timeout: 2000 })
  await bar.getByRole('button', { name: 'Undo' }).click()
  await card.waitFor()
  await startHost()
  await expect.poll(hostLink, { timeout: 30_000 }).toBe('connected')
  // The close and its undo reach the Host in that order: the reopen, on top, comes last, and the card stays open.
  await expect.poll(() => storedRecord(sandbox.home, cardId)?.z ?? 0, { timeout: 10_000 }).toBeGreaterThan(zBefore)
  expect(storedRecord(sandbox.home, cardId)?.status).toBe('open')
  await page.waitForTimeout(1000)
  expect(storedRecord(sandbox.home, cardId)?.status).toBe('open')
  expect(await card.count()).toBe(1)
})

it('keeps a blank card made and moved while the Host is away, sends it once the Host is back, and it is there after a reload (S16 三)', async () => {
  const { page, sandbox, stopHost, startHost } = await openCanvas()
  const hostLink = () => page.evaluate(() => window.__OA_PROBE__.hostLink())
  await expect.poll(hostLink).toBe('connected')
  await stopHost()
  await expect.poll(hostLink, { timeout: 15_000 }).toBe('reconnecting')
  // A grid card needs no Host (S16 三): made from the empty canvas's menu and moved by its header, as a person does.
  await page.mouse.click(900, 500, { button: 'right' })
  await page.getByRole('menuitem', { name: /^New card/u }).click()
  const card = page.locator(cards)
  await card.waitFor()
  const cardId = String(await card.getAttribute('data-oa-card'))
  const from = await headerPoint(card)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 200, from.y + 60, { steps: 10 })
  await page.mouse.up()
  const moved = await card.boundingBox()
  // Its writes cannot reach the Host: nothing goes back, nothing is stored yet.
  await page.waitForTimeout(3000)
  expect(await card.count()).toBe(1)
  expect(await card.boundingBox()).toEqual(moved)
  expect(storedRecord(sandbox.home, cardId)).toBeUndefined()
  await startHost()
  await expect.poll(hostLink, { timeout: 30_000 }).toBe('connected')
  await expect.poll(() => storedRecord(sandbox.home, cardId)?.status, { timeout: 10_000 }).toBe('open')
  expect(await card.boundingBox()).toEqual(moved)
  await page.reload()
  await page.waitForFunction('!!window.__OA_PROBE__ && window.__OA_PROBE__.ready()')
  await card.waitFor()
  expect(await card.boundingBox()).toEqual(moved)
})
