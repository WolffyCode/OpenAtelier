/** Browser fixtures for node:test. Register them once at file scope, before the tests. */
import { after, before } from 'node:test'
import { buildSync } from 'esbuild'
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright-core'

/** One headless browser per suite, with a fresh context for each page, including pages served by a test server. */
export function browserPages(args?: string[]) {
  let browser: Browser
  before(async () => { browser = await chromium.launch({ headless: true, args }) })
  after(async () => { await browser?.close() })

  return async (options?: BrowserContextOptions) => {
    const page = await browser.newPage(options)
    const errors: Error[] = []
    page.on('pageerror', error => errors.push(error))
    return { page, errors }
  }
}

interface Fixture {
  entry?: string
  globalName?: string
  viewport?: { width: number; height: number }
}

/** Bundle once, then run the fixture on a blank HTTPS document so crypto.randomUUID is available. */
export function testPage(address: string, {
  entry = 'tests/page.ts', globalName, viewport = { width: 1280, height: 800 },
}: Fixture = {}) {
  // Before any hook, because a hook that fails leaves the browser of another one running, and then the process never ends.
  const script = buildSync({
    entryPoints: [entry], bundle: true, format: 'iife', globalName, target: 'es2024', write: false,
    define: { 'process.env.NODE_ENV': '"development"' },
  }).outputFiles[0]!.text
  const newPage = browserPages()
  return async (beforeLoad?: (page: Page) => Promise<void>) => {
    const opened = await newPage({ viewport })
    const { page } = opened
    try {
      await beforeLoad?.(page)
      await page.route(address, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><body>' }))
      await page.goto(address)
      await page.addScriptTag({ content: script })
      return opened
    } catch (error) {
      await page.close()
      throw error
    }
  }
}
