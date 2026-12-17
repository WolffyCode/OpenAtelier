/**
 * The backend not there, in the whole window over the real Host (开发员丁, G8; S16 一、二):
 * - Just opened: the boot screen with the bars the shell kept, every button grey, and in the middle of the graphite
 *   canvas the waiting page; past 15 seconds it says how long, at 60 the failed page with 「重试」 only (a browser has
 *   nothing to restart the backend with); 「重试」 waits again, the second attempt; once the backend is there the
 *   screen hands off to the canvas. The desktop shell's wait for its backend is played by holding the page's boot gate.
 * - In use, cut off: only 新会话 is grey and says why; it comes back with the backend.
 * With `OA_BOOT_SHOTS` set to a folder, the boot screen's pictures land there at 1440 × 900, twice the pixels, dark.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { cards, openCanvas } from './support/composition-window.ts'

const SHOTS = process.env.OA_BOOT_SHOTS
/** Where the shell keeps what the boot screen draws (shell/src/boot/snapshot.ts). */
const SNAPSHOT_KEY = 'openatelier.shell.boot-snapshot'
/** How long the window takes to see the Host gone, and to reach it again once it is back (card-status-window.e2e). */
const HOST_DOWN_TIMEOUT_MS = 15_000
const HOST_BACK_TIMEOUT_MS = 30_000

/**
 * Hold the page's boot gate until the test lets it go, as the desktop shell holds it while its backend starts: the
 * served page's own tail script resolves it, and that resolve waits for `__oaReleaseBoot()`.
 */
const HOLD_BOOT_GATE = `(() => {
  const gate = Promise.withResolvers()
  let release
  const held = new Promise((resolve) => { release = resolve })
  globalThis.__DSH_BOOT_READY__ = { promise: gate.promise, resolve: (value) => { void held.then(() => gate.resolve(value)) }, reject: gate.reject }
  globalThis.__oaReleaseBoot = release
})()`

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

it('waits for the backend on the boot screen with the kept bars, fails after 60 seconds, waits again on 「重试」, and hands off to the canvas', async () => {
  const { page } = await openCanvas()
  // Once the window has drawn, the shell has kept what the boot screen draws next time.
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), SNAPSHOT_KEY)).not.toBeNull()
  // A Chinese user's device: the same storage, the snapshot naming the language the window last spoke.
  const storage = await page.context().storageState()
  for (const item of storage.origins.flatMap(origin => origin.localStorage)) {
    if (item.name === SNAPSHOT_KEY) item.value = JSON.stringify({ ...JSON.parse(item.value) as object, language: 'zh' })
  }
  const browser = page.context().browser()
  if (browser === null) throw new Error('the window has no browser')
  const context = await browser.newContext({
    storageState: storage, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark', locale: 'zh-CN',
  })
  onTestFinished(() => context.close())
  const boot = await context.newPage()
  await boot.clock.install()
  await boot.addInitScript(HOLD_BOOT_GATE)
  await boot.goto(page.url())
  const screen = boot.locator('[data-oa-boot]')
  const waiting = screen.locator('[data-oa-boot-phase]')
  await expect.poll(() => waiting.getAttribute('data-oa-boot-phase')).toBe('waiting')
  expect(await waiting.textContent()).toBe('正在连接后台请稍等')
  // The bars as kept: the icons the shell drew last time, all grey; the canvas button's placeholder first.
  const keptButtons = screen.locator('[data-oa-boot-button]')
  expect(await keptButtons.count()).toBeGreaterThan(0)
  // Each button with the icon it drew; the zoom chip, which draws text, as a grey block as wide as it was.
  const kept = await keptButtons.evaluateAll(buttons => buttons.map(button => [
    (button as HTMLElement).dataset.oaBootButton, button.querySelector('svg') !== null,
  ]))
  expect(kept.filter(([id]) => id !== 'zoom').every(([, hasIcon]) => hasIcon)).toBe(true)
  expect(kept.find(([id]) => id === 'zoom')).toEqual(['zoom', false])
  expect(await keptButtons.first().evaluate(button => getComputedStyle(button).opacity)).toBe('0.4')
  expect(await screen.locator('[data-oa-bar="top"] [data-oa-canvas-placeholder]').count()).toBe(1)
  // The waiting page sits in the middle of the canvas below the top row (S16 二): 340 wide.
  const box = await waiting.boundingBox()
  expect(box?.width).toBe(340)
  expect(Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2)).toBe(720)
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2)).toBe(470)
  await shot(boot, '01-starting')

  await boot.clock.fastForward(16_000)
  await expect.poll(() => waiting.textContent()).toContain('已等 16 秒')
  await shot(boot, '06-waited')

  await boot.clock.fastForward(45_000)
  await expect.poll(() => waiting.getAttribute('data-oa-boot-phase')).toBe('unreachable')
  expect(await waiting.textContent()).toContain('连不上后台')
  expect(await waiting.locator('button').allTextContents()).toEqual(['重试'])
  await shot(boot, '04-failed')

  await waiting.getByRole('button', { name: '重试' }).click()
  await expect.poll(() => waiting.textContent()).toBe('正在连接后台第 2 次连接，请稍等')
  await shot(boot, '05-retrying')

  await boot.evaluate(() => { (globalThis as { __oaReleaseBoot?: () => void }).__oaReleaseBoot?.() })
  await screen.waitFor({ state: 'detached', timeout: HOST_BACK_TIMEOUT_MS })
  // The canvas is there under the bars (its world layer has no box of its own), the shell's real bars with it.
  await boot.locator('[data-oa-world]').waitFor({ state: 'attached' })
  await boot.locator('[data-oa-bar="top"] [data-oa-bar-unit]').first().waitFor()
  await shot(boot, '07-handed-off')
})

it('greys only 新会话 while the backend is down in use, says why when pointed at, and gives it back once the backend is back', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  const newSession = page.locator('[data-oa-bar-unit="new-session"]')
  await newSession.locator('button').waitFor()
  await stopHost()
  await newSession.locator('[data-oa-offline]').waitFor({ timeout: HOST_DOWN_TIMEOUT_MS })
  expect(await page.locator('[data-oa-bar-unit] [data-oa-offline]').count()).toBe(1)
  const box = await newSession.locator('[data-oa-offline]').boundingBox()
  if (box === null) throw new Error('新会话 is not drawn')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.getByText('The backend is offline; new sessions open once it is back', { exact: true }).waitFor()
  await shot(page, '08-down-new-session')
  const before = await page.locator(cards).count()
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(500)
  expect(await page.locator(cards).count()).toBe(before)
  await startHost()
  await newSession.locator('[data-oa-offline]').waitFor({ state: 'detached', timeout: HOST_BACK_TIMEOUT_MS })
})
