/** Draft editing on the default web home, including a narrow viewport. */
import { chromium } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchWebScaffold, watchConsole } from './scaffold.ts'
import { ZH_BROWSER_LOCALE } from './support.ts'

it('keeps the default home draft editable when resizing and changing theme', { timeout: 120_000 }, async () => {
  const scaffold = await launchWebScaffold({ firstUse: true })
  onTestFinished(() => scaffold.close())
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: ZH_BROWSER_LOCALE })
  const consoleState = watchConsole(page)
  await page.goto(scaffold.authenticatedUrl)
  const input = page.locator('[data-composer-input][contenteditable=true]')
  await input.fill('保留这个试用草稿')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await input.click()
  expect(await input.innerText()).toBe('保留这个试用草稿')
  await input.press('ControlOrMeta+A')
  await input.press('Backspace')
  await expect.poll(() => input.textContent()).toBe('')
  expect(consoleState.pageErrors).toEqual([])
  expect(consoleState.warnings).toEqual([])
})
