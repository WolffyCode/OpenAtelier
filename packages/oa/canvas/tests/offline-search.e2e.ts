/**
 * Searching while the backend is down, in the whole window over the real Host (开发员一, G8; S16 一): the chat tab finds
 * nothing and says why in the middle of its results, the cards tab still lists the canvas's cards, and once the Host is
 * back the chat tab finds the conversation again. OA_G8_SHOTS=<directory> saves the steps as pictures.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { cards, newChat, openCanvas, reply, say } from './support/composition-window.ts'

const SHOTS = process.env.OA_G8_SHOTS
/** How long the window takes to see the Host gone. */
const HOST_DOWN_TIMEOUT_MS = 15_000
/** How long the window takes to reach the Host again once it is back (S16 三: retries 1, 2, 4… seconds apart). */
const HOST_BACK_TIMEOUT_MS = 30_000
const OFFLINE_TEXT = 'The backend is offline; search once it is back'

async function shoot(page: Page, name: string) {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

it('says in the chat tab that the backend is offline, keeps the cards tab, and finds the chat again once it is back', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  await newChat(page)
  await say(page, '你好')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const card = page.locator(cards).first()
  await stopHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_DOWN_TIMEOUT_MS }).toBe('offline')
  const panel = page.locator('[data-oa-search]')
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await panel.getByRole('tab', { name: 'Chat', exact: true }).click()
  await expect.poll(() => panel.innerText()).toContain(OFFLINE_TEXT)
  expect(await panel.locator('[data-oa-search-row]').count()).toBe(0)
  await shoot(page, 'chat-offline')
  await panel.getByRole('tab', { name: 'Cards', exact: true }).click()
  await expect.poll(() => panel.locator('[data-oa-search-row]').count()).toBeGreaterThan(0)
  await shoot(page, 'cards-offline')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await startHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_BACK_TIMEOUT_MS }).not.toBe('offline')
  await page.keyboard.press('Meta+Shift+KeyF')
  await panel.waitFor()
  await panel.getByRole('tab', { name: 'Chat', exact: true }).click()
  await expect.poll(() => panel.locator('[data-oa-search-row]').count()).toBeGreaterThan(0)
  expect(await panel.innerText()).not.toContain(OFFLINE_TEXT)
  await shoot(page, 'chat-back')
})
