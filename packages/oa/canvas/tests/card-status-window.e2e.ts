/**
 * A chat card's state in the whole window, over the real Host and a scripted model (开发员丁, K9 / G6; S7, S16): a reply
 * the user is looking at does not light the card, and while the Host is down the card is offline and read only — ↩
 * does not send, what was typed stays — and it sends again once the Host is back.
 */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { addSecondCard, cards, editor, newChat, openCanvas, placeBarButtons, reply, say, sessionsButton, storedRecord } from './support/composition-window.ts'

/** How long the window takes to see the Host gone (G8: the link notices at once, the retries start). */
const HOST_DOWN_TIMEOUT_MS = 15_000
/** How long the window takes to reach the Host again once it is back (retries 1, 2, 4… seconds apart). */
const HOST_BACK_TIMEOUT_MS = 30_000
/** Long enough for an Enter that went through to have taken the message out of the input. */
const SEND_SETTLE_MS = 1500

it('keeps a chat card read only while the Host is down: its input gives way to the strip, and comes back with the draft once the Host is back (S16 三、五)', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  await newChat(page)
  await say(page, '你好')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const card = page.locator(cards).first()
  // The reply came in while the card was looked at (正在看): it does not light 「回了话」.
  await expect.poll(() => card.getAttribute('data-oa-status')).toBeNull()
  await page.keyboard.insertText('断开时打的字')
  await stopHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_DOWN_TIMEOUT_MS }).toBe('offline')
  expect(await card.locator('[data-oa-status-chip]').getAttribute('title')).toBe('Offline')
  const strip = card.locator('[data-oa-status-strip="offline"]')
  expect(await strip.innerText()).toContain('Backend offline')
  // The input is not there to type in: no editable input shows; the old content still does, under the strip.
  await expect.poll(() => card.locator(editor).isVisible()).toBe(false)
  expect(await card.locator('[contenteditable="true"]:visible').count()).toBe(0)
  expect(await card.locator('p').filter({ hasText: reply }).isVisible()).toBe(true)
  const [stripBox, cardBox] = [await strip.boundingBox(), await card.boundingBox()]
  expect(stripBox !== null && cardBox !== null && stripBox.y + stripBox.height <= cardBox.y + cardBox.height).toBe(true)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(SEND_SETTLE_MS)
  expect(await page.locator('p').filter({ hasText: reply }).count()).toBe(1)
  await startHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_BACK_TIMEOUT_MS }).not.toBe('offline')
  expect(await card.locator('[data-oa-status-strip]').count()).toBe(0)
  // The input is back with what was typed before the Host went; the user sends it.
  await expect.poll(() => card.locator(editor).isVisible()).toBe(true)
  expect(await card.locator(editor).textContent()).toContain('断开时打的字')
  await card.locator(editor).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect.poll(() => card.locator(editor).textContent()).not.toContain('断开时打的字')
  await expect.poll(() => page.locator('p').filter({ hasText: reply }).count()).toBe(2)
})

/** Long enough for a selection's action bar to have come up, had it been going to. */
const SELECTION_BAR_SETTLE_MS = 800

/**
 * Select the start of the reply in a card with the pointer, as the user would.
 * @param page - the window.
 * @param card - the card holding the reply.
 */
async function selectReply(page: Page, card: Locator): Promise<void> {
  const box = await card.locator('p').filter({ hasText: reply }).first().boundingBox()
  if (box === null) throw new Error('the reply is not drawn')
  // A press on text already selected would drag it rather than select anew.
  await page.evaluate(() => { window.getSelection()?.removeAllRanges() })
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + Math.min(120, box.width - 2), box.y + box.height / 2, { steps: 6 })
  await page.mouse.up()
}

it('offers 「引用文本」 on a selected old reply only while the conversation can be used; read only, the text is still selected to copy (过目单 157)', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  await newChat(page)
  await say(page, '你好')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const card = page.locator(cards).first()
  const quote = page.locator('[data-selection-action-bar]').getByRole('button', { name: 'Quote text', exact: true })
  const selectedText = () => page.evaluate(() => window.getSelection()?.toString() ?? '')
  await selectReply(page, card)
  await quote.waitFor()
  await page.keyboard.press('Escape')
  await stopHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_DOWN_TIMEOUT_MS }).toBe('offline')
  await selectReply(page, card)
  await page.waitForTimeout(SELECTION_BAR_SETTLE_MS)
  expect(await quote.count()).toBe(0)
  expect(reply.startsWith(await selectedText())).toBe(true)
  expect(await selectedText()).not.toBe('')
  await startHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_BACK_TIMEOUT_MS }).not.toBe('offline')
  await selectReply(page, card)
  await quote.waitFor()
})

/** Past the second a card other than the focused one has to be in sight before its reply counts as seen (C11). */
const SEEN_MS = 1500
/** Well within that second. */
const GLANCE_MS = 400

it('counts a reply in the focused card as seen at once: closed right away and reopened, it does not light 「回了话」 (S7, K8)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, '你好')
  const card = page.locator(cards).first()
  await card.locator('p').filter({ hasText: reply }).waitFor()
  expect(await card.getAttribute('data-oa-status')).toBeNull()
  await page.keyboard.press('Meta+Alt+KeyW')
  await card.waitFor({ state: 'detached' })
  // With no card showing it, the conversation's row says whether the Host has it read.
  await (await sessionsButton(page)).click()
  await page.locator('[data-archived=false]').first().waitFor()
  expect(await page.getByLabel('Unread', { exact: true }).count()).toBe(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Alt+Shift+Meta+KeyT')
  await card.locator('p').filter({ hasText: reply }).waitFor()
  expect(await card.getAttribute('data-oa-status')).toBeNull()
})

/** How much of a card a narrowed window leaves in sight: less than the half that counts as looked at (C11). */
const SHOWN_SHARE = 0.4

it('keeps 「回了话」 on a card that is not focused until it has been in sight a whole second (C11, S7)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const fullSize = page.viewportSize()
  const box = await second.boundingBox()
  if (fullSize === null || box === null) throw new Error('the second card is not drawn')
  // A narrower window leaves less than half of the second card in sight: focused and typed in, but not looked at.
  await page.setViewportSize({ width: Math.round(box.x + box.width * SHOWN_SHARE), height: fullSize.height })
  await say(page, '你好')
  await second.locator('p').filter({ hasText: reply }).waitFor()
  await expect.poll(() => second.getAttribute('data-oa-status')).toBe('replied')
  // The focus goes to the other card; then the window grows back and the second card is all in sight.
  await first.locator('[data-oa-head-blank]').first().click()
  await page.setViewportSize(fullSize)
  await page.waitForTimeout(GLANCE_MS)
  expect(await second.getAttribute('data-oa-status')).toBe('replied')
  await page.waitForTimeout(SEEN_MS)
  expect(await second.getAttribute('data-oa-status')).toBeNull()
})

it('keeps a chat tab made while the Host is down being made, and makes it by itself once the Host is back (S7 正在创建)', async () => {
  const { page, sandbox, stopHost, startHost } = await openCanvas()
  // The blank card opens while the Host is there and is stored; its kinds are picked once the window has seen the
  // Host go.
  await page.mouse.click(350, 200, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  await page.getByText('Chat', { exact: true }).waitFor()
  const cardId = await page.locator(cards).first().getAttribute('data-oa-card')
  await expect.poll(() => cardId === null ? undefined : storedRecord(sandbox.home, cardId)).toBeDefined()
  // 新会话 greys once the window has seen the Host go; it is on no bar by default.
  await placeBarButtons(page, [['Chat', 'Top']])
  await stopHost()
  await page.locator('[data-oa-bar-unit="kind:openatelier.chat"] [data-oa-offline]').waitFor({ timeout: HOST_DOWN_TIMEOUT_MS })
  await page.getByText('Chat', { exact: true }).click()
  const card = page.locator(cards).first()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_DOWN_TIMEOUT_MS }).toBe('creating')
  await page.waitForTimeout(SEND_SETTLE_MS)
  expect(await card.getAttribute('data-oa-status')).toBe('creating')
  expect(await card.locator('[data-oa-start-failed]').count()).toBe(0)
  await startHost()
  await card.locator(editor).waitFor({ timeout: HOST_BACK_TIMEOUT_MS })
  expect(await card.locator('[data-oa-start-failed]').count()).toBe(0)
})

/** Long enough after the Host is back for its Session list to have landed and settled. */
const BACK_WATCH_MS = 5000

it('keeps a conversation card named after its Session while the Host is down and comes back (S16 三, K9)', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  await newChat(page)
  await say(page, '你好')
  const card = page.locator(cards).first()
  await card.locator('p').filter({ hasText: reply }).waitFor()
  const cardId = await card.getAttribute('data-oa-card') ?? ''
  await expect.poll(() => page.evaluate(id => window.__OA_PROBE__.cardName(id), cardId)).toBe(reply)
  // Stopped the moment the reply came: the Host's list has to come back for the title.
  await stopHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_DOWN_TIMEOUT_MS }).toBe('offline')
  await startHost()
  // Every name the card has, frame by frame, from now until well after the Host is back.
  const names = await page.evaluate(async ({ id, ms }) => {
    const seen: string[] = []
    const start = performance.now()
    while (performance.now() - start < ms) {
      const name = window.__OA_PROBE__.cardName(id) ?? ''
      if (seen.at(-1) !== name) seen.push(name)
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
    return seen
  }, { id: cardId, ms: BACK_WATCH_MS })
  expect(names).toEqual([reply])
  expect(await card.getAttribute('data-oa-status')).not.toBe('offline')
})
