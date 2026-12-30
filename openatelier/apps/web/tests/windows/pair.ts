import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, guardClient, waitForEmpty } from '@openatelier/backend-core-guard'
import { browserPages } from '@openatelier/frontend-browser-test'
import { openApplication } from '../../src/application.ts'
import { deployment, discard } from '../deployment.ts'

const newPage = browserPages()
export type Page = Awaited<ReturnType<typeof newPage>>['page']
export const cards = '[data-oa-card]'
export const board = '.oa-cv-name'
export const banner = '.oa-disconnect:visible'

/** Wait for an observable condition, including the time spent sampling the other window. */
export async function until(reason: string, check: () => Promise<boolean> | boolean, ms = 500) {
  const end = performance.now() + ms
  do {
    if (await check() && performance.now() <= end) return
    await delay(10)
  } while (performance.now() < end)
  assert.fail(reason + ' (' + ms + ' ms)')
}

export async function pair(t: TestContext, options: {
  preload?: URL
  prepare?: (page: Page, dataRoot: string) => Promise<void>
  connect?: (page: Page) => Promise<void>
  browserConnect?: (page: Page) => Promise<void>
} = {}) {
  const root = realpathSync(mkdtempSync('/tmp/oa-windows-'))
  const { file, dataRoot } = deployment(root, 'claude')
  const home = root + '/home'
  mkdirSync(home, { mode: 0o700 })
  writeFileSync(home + '/.zshrc', 'PROMPT="READY> "\nunset HISTFILE\n')
  const saved = { ...process.env }
  Object.assign(process.env, { HOME: home, OA_DATA_ROOT: dataRoot })
  delete process.env.PASEO_HOME
  if (options.preload) process.env.NODE_OPTIONS = '--import=' + options.preload.href
  const pages: Page[] = []
  const errors: Error[] = []
  const guards = new Set<Awaited<ReturnType<typeof openApplication>>['guard']>()
  t.after(async () => {
    process.env = saved
    try {
      await Promise.all(pages.map(page => page.context().close()))
    } finally {
      for (const guard of guards) {
        if (alive(guard)) await guardClient(guard.path).quit()
        assert.ok(await waitForEmpty(async () => !alive(guard), 15_000))
      }
      discard(root)
    }
    assert.deepEqual(errors, [])
  })

  async function open(client: boolean) {
    const { page } = await newPage(client
      ? { viewport: { width: 1440, height: 900 }, userAgent: 'Mozilla/5.0 OpenAtelierClient' }
      : { viewport: { width: 1120, height: 720 } })
    pages.push(page)
    page.setDefaultTimeout(3500)
    page.on('pageerror', error => errors.push(error))
    if (client) await options.connect?.(page)
    else await options.browserConnect?.(page)
    let url = ''
    const { guard } = await openApplication(file, address => { url = address })
    guards.add(guard)
    assert.ok(url)
    await page.goto(url, { waitUntil: 'commit' })
    await page.locator(board).waitFor({ timeout: 10_000 })
    return page
  }

  const a = await open(true)
  await options.prepare?.(a, dataRoot)
  const b = await open(false)
  assert.equal(new Set([...guards].map(g => g.pid)).size, 1)
  return { a, b, dataRoot, file, guards, open }
}
