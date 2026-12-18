/**
 * The lost-connection notice in the whole window, over the real Host (开发员一, G8; S16 三～五): the Host gone, a line
 * rolls out of the bell, 「Backend disconnected · Reconnecting」, and the notice says the next attempt; 2 minutes on it
 * rolls out amber with 「Retry」 (a browser has no 「Restart backend」); the Host back, the notice goes and the center
 * keeps 「Reconnected」 under 「软件和后台」 without counting it. OA_G8_SHOTS=<directory> saves the steps as pictures.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { cards, newChat, openCanvas, reply, say } from './support/composition-window.ts'

const SHOTS = process.env.OA_G8_SHOTS
/** How long the window takes to see the Host gone. */
const HOST_DOWN_TIMEOUT_MS = 15_000
/** How long the window takes to reach the Host again once it is back (retries up to 30 seconds apart). */
const HOST_BACK_TIMEOUT_MS = 45_000
/** The 2 minutes after a drop (the hosts' FAILED_AFTER_DROP_MS, a browser module this test cannot load), and some room. */
const UNREACHABLE_TIMEOUT_MS = 140_000
const roll = '[data-oa-notice-roll]'
const bell = '[data-oa-notice-bell]'

async function shoot(page: Page, name: string) {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

it('tells of a drop, asks for the user after 2 minutes with 「Retry」, and leaves 「Reconnected」 once the Host is back', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  await newChat(page)
  await say(page, '你好')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  await stopHost()
  const line = page.locator(roll)
  await expect.poll(() => line.innerText().catch(() => ''), { timeout: HOST_DOWN_TIMEOUT_MS }).toContain('Backend disconnected')
  expect(await line.getAttribute('data-level')).toBe('info')
  await shoot(page, 'notice-lost')
  // The line goes back into the bell; the notice itself says the next attempt as the retries go on.
  await page.locator(bell).click()
  const center = page.locator('[data-oa-notice-center]')
  await center.waitFor()
  await expect.poll(() => center.innerText(), { timeout: HOST_DOWN_TIMEOUT_MS }).toMatch(/Attempt \d+ · next in \d+s/u)
  await shoot(page, 'center-reconnecting')
  await page.keyboard.press('Escape')
  await center.waitFor({ state: 'detached' })
  await expect.poll(() => line.getAttribute('data-level').catch(() => null), { timeout: UNREACHABLE_TIMEOUT_MS }).toBe('action')
  expect(await line.innerText()).toContain('Can’t reach the backend')
  expect(await line.getByRole('button').allInnerTexts()).toEqual(['Retry'])
  expect(await page.locator(`${bell} [data-level="action"]`).count()).toBe(1)
  await shoot(page, 'notice-unreachable')
  await startHost()
  await line.getByRole('button', { name: 'Retry' }).click()
  const card = page.locator(cards).first()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_BACK_TIMEOUT_MS }).not.toBe('offline')
  await page.locator(bell).click()
  await center.waitFor()
  await expect.poll(() => center.locator('[data-group="app"]').count()).toBe(1)
  expect(await center.innerText()).toContain('Reconnected')
  expect(await center.innerText()).not.toContain('Can’t reach the backend')
  await shoot(page, 'center-back')
}, 300_000)
