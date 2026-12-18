/**
 * The lost-connection notice in the whole window, over the real Host (开发员一, G8; S16 三～五): the Host gone, a line
 * rolls out of the bell, 「Backend disconnected · Reconnecting」, and the notice says the next attempt; 2 minutes on it
 * rolls out amber with 「Retry」 (a browser has no 「Restart backend」); the Host back, the notice goes and the center
 * keeps 「Reconnected」 under 「软件和后台」 without counting it. The retries keep the deployment's timing (S16 三: 1, 2, 4, 8,
 * 16, 30 seconds): the window is given `openatelier.patch.yml`'s `recovery`, and each attempt's 「next in」 falls in the
 * range that timing allows. OA_G8_SHOTS=<directory> saves the steps as pictures.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { deploymentRow } from '../../shell/tests/composition/isolation.ts'
import { cards, newChat, openCanvas, reply, say } from './support/composition-window.ts'

const SHOTS = process.env.OA_G8_SHOTS
/** How long the window takes to see the Host gone. */
const HOST_DOWN_TIMEOUT_MS = 15_000
/** How long the window takes to reach the Host again once it is back (retries up to 30 seconds apart). */
const HOST_BACK_TIMEOUT_MS = 45_000
/** The 2 minutes after a drop (the hosts' FAILED_AFTER_DROP_MS, a browser module this test cannot load), and some room. */
const UNREACHABLE_TIMEOUT_MS = 140_000
/** How long the retries take to reach {@link DISTINCT_ATTEMPT} after a drop (the five waits before it: 31 s at most). */
const ATTEMPTS_TIMEOUT_MS = 60_000
/**
 * The first attempt whose wait the deployment's timing and the connection's own defaults (10 seconds at most) cannot both
 * give: 15 to 30 seconds against 5 to 10.
 */
const DISTINCT_ATTEMPT = 6
const ATTEMPT_POLL_MS = 200
const MS_PER_SECOND = 1000
/** The browser half's package, the id its row has in the window's boot graph. */
const CONNECTION_CLIENT = '@deepseek-ai/dsh-client-connection'
const ATTEMPT_SAID = /Attempt (\d+) · next in (\d+)s/gu
const roll = '[data-oa-notice-roll]'
const bell = '[data-oa-notice-bell]'

interface Recovery {
  readonly backoffBaseMs: number
  readonly backoffFactor: number
  readonly backoffMaxMs: number
}

async function shoot(page: Page, name: string) {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

/** @returns the connection Config the window was given, as its browser half reads it at start. */
async function syncedConnectionConfig(page: Page): Promise<unknown> {
  return page.evaluate((id) => {
    const boot = (globalThis as { __DSH_BOOT__?: { entries: { id: string; config?: unknown }[] } }).__DSH_BOOT__
    return boot?.entries.find(row => row.id === id)?.config
  }, CONNECTION_CLIENT)
}

/**
 * @param recovery - the timing the window retries with.
 * @param attempt - an attempt's number, from 1.
 * @returns the fewest and most whole seconds the notice can say before it: the wait is half its cap to the whole cap
 * (the connection's backoffDelay), rounded up.
 */
function secondsRange(recovery: Recovery, attempt: number): readonly [number, number] {
  const cap = Math.min(recovery.backoffMaxMs, recovery.backoffBaseMs * recovery.backoffFactor ** (attempt - 1))
  return [Math.ceil(cap / 2 / MS_PER_SECOND), Math.ceil(cap / MS_PER_SECOND)]
}

it('tells of a drop, asks for the user after 2 minutes with 「Retry」, and leaves 「Reconnected」 once the Host is back', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  const synced = await syncedConnectionConfig(page) as { recovery: Recovery }
  expect(synced.recovery).toMatchObject((deploymentRow('connection')?.config as { recovery: object }).recovery)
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
  const said = new Map<number, number>()
  const latestAttempt = async () => {
    for (const [, attempt, seconds] of (await center.innerText()).matchAll(ATTEMPT_SAID)) said.set(Number(attempt), Number(seconds))
    return Math.max(0, ...said.keys())
  }
  await expect.poll(latestAttempt, { timeout: HOST_DOWN_TIMEOUT_MS, interval: ATTEMPT_POLL_MS }).toBeGreaterThan(0)
  await shoot(page, 'center-reconnecting')
  await expect.poll(latestAttempt, { timeout: ATTEMPTS_TIMEOUT_MS, interval: ATTEMPT_POLL_MS })
    .toBeGreaterThanOrEqual(DISTINCT_ATTEMPT)
  for (const [attempt, seconds] of said) {
    const [fewest, most] = secondsRange(synced.recovery, attempt)
    expect(seconds, `attempt ${String(attempt)}`).toBeGreaterThanOrEqual(fewest)
    expect(seconds, `attempt ${String(attempt)}`).toBeLessThanOrEqual(most)
  }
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
