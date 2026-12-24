/**
 * The notifications page of the settings in the whole window: a kind turned off only keeps its notices, do not disturb
 * is the notice center's own, both ways from the center lead here, and a notification pressed goes to its card. The
 * browser's notifications are a stand-in: nothing leaves the page.
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const CENTER = '[data-oa-notice-center]'
const BELL = '[data-oa-notice-bell]'
const pageOf = (page: Page) => page.locator('[data-oa-settings-page="notices"]')
const rowOf = (page: Page, name: string) => pageOf(page).locator('li').filter({ has: page.getByText(name, { exact: true }) })

async function openPage(page: Page) {
  await page.keyboard.press('Meta+Alt+Comma')
  await page.locator('[data-oa-settings-row="page/notices"]').click()
  await pageOf(page).waitFor()
}

/** The window with what the stand-in for the browser's notifications was asked to show. */
interface StandInWindow { readonly __OA_SHOWN__: readonly { readonly onclick?: () => void }[] }

const notify = (page: Page, post: Record<string, unknown>) => page.evaluate((value) => { window.__OA_PROBE__.notify(value) }, post)

it('turns a plugin\'s kind off, shares do not disturb with the notice center, and is opened from there', async () => {
  const { page } = await openCanvas()
  await notify(page, { id: 'first', kind: 'fixture.approval', title: 'Login fix' })
  await openPage(page)
  const plugins = pageOf(page).locator('[data-oa-notices-plugins] li')
  // The recorded kind of the probe is not listed.
  await expect.poll(() => plugins.count()).toBe(3)
  await rowOf(page, 'replied').getByRole('switch').click()
  await page.keyboard.press('Escape')
  await page.locator(BELL).click()
  await page.locator(CENTER).getByRole('switch', { name: 'Do not disturb' }).click()
  await page.getByRole('button', { name: 'Turn off by kind…' }).click()
  await pageOf(page).waitFor()
  expect(await page.locator(CENTER).count()).toBe(0)
  expect(await rowOf(page, 'Do not disturb').getByRole('switch').getAttribute('aria-checked')).toBe('true')
  // The Host keeps what was turned off.
  await page.reload()
  await page.locator('[data-oa-canvas]').waitFor()
  await notify(page, { id: 'quiet', kind: 'fixture.replied', title: 'Weekly report' })
  await openPage(page)
  expect(await rowOf(page, 'replied').getByRole('switch').getAttribute('aria-checked')).toBe('false')
  await page.keyboard.press('Escape')
  expect(await page.locator(BELL).innerText()).toBe('')
  await page.locator(BELL).click()
  await page.locator(CENTER).getByText('Weekly report').waitFor()
})

it('shows a request as a notification while the page is in the background, which goes to its card when pressed', async () => {
  const { page } = await openCanvas()
  await page.addInitScript(() => {
    const shown: { title: string; onclick?: () => void }[] = []
    class StandIn {
      static readonly permission = 'granted'
      onclick?: () => void
      constructor(readonly title: string) { shown.push(this) }
      readonly close = () => {}
    }
    Object.assign(window, { Notification: StandIn, __OA_SHOWN__: shown })
    document.hasFocus = () => false
  })
  await page.reload()
  await page.locator('[data-oa-canvas]').waitFor()
  await newChat(page)
  const session = await page.evaluate(() => window.__OA_PROBE__.sessions().find(([, id]) => id !== undefined)?.[1])
  await openPage(page)
  await notify(page, { id: 'ask', kind: 'fixture.approval', title: 'Login fix', about: { sessionId: session } })
  await expect.poll(() => page.evaluate(() => (window as Window & typeof globalThis & StandInWindow).__OA_SHOWN__.length)).toBe(1)
  await page.evaluate(() => { (window as Window & typeof globalThis & StandInWindow).__OA_SHOWN__[0]?.onclick?.() })
  await pageOf(page).waitFor({ state: 'detached' })
  expect(await page.locator(BELL).innerText()).toBe('')
})
