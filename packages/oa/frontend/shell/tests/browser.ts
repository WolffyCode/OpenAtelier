/** Drive the window with real keys and pointer input in the headless Chromium of playwright-core. */
import { after, before } from 'node:test'
import { buildSync } from 'esbuild'
import { chromium, type Browser } from 'playwright-core'

let browser: Browser
let script: string

before(async () => {
  script = buildSync({ entryPoints: ['tests/page.ts'], bundle: true, format: 'iife', target: 'es2024', write: false }).outputFiles[0]!.text
  browser = await chromium.launch({ headless: true })
})

after(async () => { await browser?.close() })

/** Answered by the test itself. Canvas ids need crypto.randomUUID, which a blank page does not have. */
const ADDRESS = 'https://shell.test/'

/** Open the window with one empty canvas. */
export async function openShell() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors: Error[] = []
  page.on('pageerror', error => errors.push(error))
  await page.route(ADDRESS, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><body>' }))
  await page.goto(ADDRESS)
  await page.addScriptTag({ content: script })
  return { page, errors }
}
