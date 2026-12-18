/**
 * A chat card's state in the whole window, over the real Host and a scripted model (开发员丁, K9 / G6; S7, S16): a reply
 * the user is looking at does not light the card, and while the Host is down the card is offline and read only — ↩
 * does not send, what was typed stays — and it sends again once the Host is back.
 */
import { expect, it } from 'vitest'
import { cards, editor, newChat, openCanvas, reply, say, storedRecord } from './support/composition-window.ts'

/** How long the window takes to see the Host gone (G8: the link notices at once, the retries start). */
const HOST_DOWN_TIMEOUT_MS = 15_000
/** How long the window takes to reach the Host again once it is back (retries 1, 2, 4… seconds apart). */
const HOST_BACK_TIMEOUT_MS = 30_000
/** Long enough for an Enter that went through to have taken the message out of the input. */
const SEND_SETTLE_MS = 1500

it('keeps a chat card read only while the Host is down: ↩ does not send, the draft stays, and it sends once it is back', async () => {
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
  expect(await card.locator('[data-oa-status-strip="offline"]').innerText()).toContain('Backend offline')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(SEND_SETTLE_MS)
  expect(await card.locator(editor).textContent()).toContain('断开时打的字')
  expect(await page.locator('p').filter({ hasText: reply }).count()).toBe(1)
  await startHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_BACK_TIMEOUT_MS }).not.toBe('offline')
  expect(await card.locator('[data-oa-status-strip]').count()).toBe(0)
  // The draft is still there; the user sends it.
  await card.locator(editor).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect.poll(() => card.locator(editor).textContent()).not.toContain('断开时打的字')
  await expect.poll(() => page.locator('p').filter({ hasText: reply }).count()).toBe(2)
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
  await stopHost()
  await page.locator('[data-oa-bar-unit="new-session"] [data-oa-offline]').waitFor({ timeout: HOST_DOWN_TIMEOUT_MS })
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
