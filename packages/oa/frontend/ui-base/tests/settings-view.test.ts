import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'
import { chromium } from 'playwright-core'

test('settings controls and their menu answer to the keyboard, the pointer and an input method', async (t) => {
  const built = buildSync({ entryPoints: ['tests/settings.browser.ts'], bundle: true, format: 'iife', globalName: 'fixture', write: false })
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  // Low enough for the last choice to open upwards and scroll.
  const page = await browser.newPage({ viewport: { width: 890, height: 456 } })
  await page.addScriptTag({ content: built.outputFiles[0]!.text })
  await assert.doesNotReject(page.evaluate(() => { Reflect.get(window, 'fixture').verify() }))
})
