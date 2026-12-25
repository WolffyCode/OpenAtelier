/** The settings in the whole window: every page opens, each key does what it says, and three window sizes hold it. */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { openCanvas } from '../../canvas/tests/support/composition-window.ts'

const shots = process.env.OA_SETTINGS_SHOTS
const shoot = async (page: Page, name: string): Promise<void> => {
  if (shots === undefined) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

const panelOf = (page: Page): Locator => page.locator('[data-shortcut-modal=settings]')
const row = (page: Page, key: string): Locator => panelOf(page).locator(`[data-oa-settings-row="${key}"]`)
/** The panel stands still once its way in is over. */
const settled = (page: Page): Promise<unknown> => panelOf(page)
  .evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
const shownPage = (page: Page): Promise<string | null> => panelOf(page).locator('[data-oa-settings-page]').getAttribute('data-oa-settings-page')

/** The pages that have their content already; the others are blank. */
const FILLED_PAGES: readonly string[] = [
  'page/general', 'page/notices', 'page/canvases', 'page/appearance', 'page/shortcuts', 'page/about', 'page/chat', 'page/terminal',
  'page/ui-plugins', 'page/ui-plugins.installed', 'page/ui-plugins.market', 'page/host-overview', 'page/models',
  'page/agent-market', 'page/agent-roles', 'page/agent-presets', 'page/usage',
]

it('opens every page, blank until it is filled, and goes by the keyboard as by the mouse', async () => {
  const { page } = await openCanvas()
  const gear = page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true })
  await gear.click()
  await settled(page)
  expect(await row(page, 'page/general').evaluate(element => element === document.activeElement)).toBe(true)
  const rows = await panelOf(page).getByRole('treeitem').evaluateAll(items => items.map(item => item.getAttribute('data-oa-settings-row') ?? ''))
  const pages = rows.filter(key => key.startsWith('page/'))
  expect(pages).toHaveLength(19)
  for (const key of pages) {
    await row(page, key).click()
    // Some pages wait for what the Host tells before there is anything to read.
    const isFilled = async (): Promise<boolean> => await panelOf(page).locator('[data-oa-settings-page]').innerText() !== ''
    await expect.poll(isFilled, { message: key }).toBe(FILLED_PAGES.includes(key))
  }
  expect(await shownPage(page)).toBe('usage')
  await page.keyboard.press('Meta+KeyF')
  await page.keyboard.type('market')
  await page.keyboard.press('Enter')
  expect(await shownPage(page)).toBe('ui-plugins.market')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  expect(await row(page, 'page/ui-plugins.market').count()).toBe(0)
  expect(await row(page, 'page/ui-plugins').getAttribute('aria-selected')).toBe('true')
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  expect(await gear.evaluate(element => element === document.activeElement)).toBe(true)
  // What was folded, and the page, are there again; the folding outlives the window.
  await page.keyboard.press('Meta+Alt+Comma')
  expect(await shownPage(page)).toBe('ui-plugins.market')
  await page.keyboard.press('Meta+Alt+Comma')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.reload()
  await page.locator('[data-oa-canvas]').waitFor()
  await gear.click()
  await panelOf(page).waitFor()
  expect(await row(page, 'page/ui-plugins').getAttribute('aria-expanded')).toBe('false')
  expect(await shownPage(page)).toBe('general')
})

it('holds in a wide, a low and a narrow window', async () => {
  const { page } = await openCanvas()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).click()
  await row(page, 'page/ui-plugins.market').click()
  for (const [width, height] of [[1440, 900], [1180, 560], [860, 640]] as const) {
    await page.setViewportSize({ width, height })
    await settled(page)
    const { box, spills } = await panelOf(page).evaluate((element) => {
      const { left, top, right, bottom } = element.getBoundingClientRect()
      const parts = [...element.querySelectorAll('header, header ol, [role=tree]')]
      return { box: { left, top, right, bottom }, spills: parts.filter(part => part.scrollWidth > part.clientWidth).length }
    })
    expect(box.left).toBeGreaterThanOrEqual(12)
    expect(box.top).toBeGreaterThanOrEqual(12)
    expect(box.right).toBeLessThanOrEqual(width - 12)
    expect(box.bottom).toBeLessThanOrEqual(height - 12)
    expect(spills).toBe(0)
    await shoot(page, `${String(width)}x${String(height)}`)
  }
  // Narrow, the sub page is put away and the page over it stands for it.
  expect(await row(page, 'page/ui-plugins.market').isVisible()).toBe(false)
  expect(await row(page, 'page/ui-plugins').getAttribute('data-holds-current')).toBe('true')
})
