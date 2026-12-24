/**
 * The backend not there, in the whole window over the real Host (开发员丁, G8; S16 一、二):
 * - Just opened: the boot screen with the bars the shell kept, every button grey, and in the middle of the graphite
 *   canvas the waiting page; past 15 seconds it says how long, at 60 the failed page with 「重试」 only (a browser has
 *   nothing to restart the backend with); 「重试」 waits again, the second attempt; once the backend is there the
 *   screen hands off to the canvas. The desktop shell's wait for its backend is played by holding the page's boot gate.
 * - Handing off, nothing on the bars moves: each kept button and the canvas button's placeholder stand where the shell
 *   then draws them, as wide.
 * - In use, cut off: only the chat kind is grey and says why; it comes back with the backend.
 * With `OA_BOOT_SHOTS` set to a folder, the boot screen's pictures land there at 1440 × 900, twice the pixels, dark.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { cards, openCanvas, placeBarButtons } from './support/composition-window.ts'

const SHOTS = process.env.OA_BOOT_SHOTS
/** Where the shell keeps what the boot screen draws (shell/src/boot/snapshot.ts). */
const SNAPSHOT_KEY = 'openatelier.shell.boot-snapshot'
/** The snapshot keeps widths to a hundredth of a pixel (boot-look.tsx). */
const KEPT_WIDTH_STEP_PX = 0.01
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

/** A Chinese user's window at the pictures' size, over the same Host as the page opened first. */
async function chineseWindow(opened: Page, storageState: Awaited<ReturnType<BrowserContext['storageState']>>) {
  const browser = opened.context().browser()
  if (browser === null) throw new Error('the window has no browser')
  const context = await browser.newContext({
    storageState, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark', locale: 'zh-CN',
  })
  onTestFinished(() => context.close())
  return context
}

/** One thing drawn on a bar, by the boot screen or by the shell: where it starts and how wide it is. */
interface BarBox {
  readonly id: string
  readonly left: number
  readonly width: number
}

/** The boot screen's top-row buttons and the canvas button's placeholder (`canvas`), left to right. */
function bootBoxes(page: Page): Promise<BarBox[]> {
  return page.evaluate(() => {
    const row = document.querySelector('[data-oa-boot] [data-oa-boot-bar="top"]')
    const parts = [...row?.querySelectorAll<HTMLElement>('[data-oa-canvas-placeholder], [data-oa-boot-button]') ?? []]
    return parts.map((part) => {
      const box = part.getBoundingClientRect()
      return { id: part.dataset.oaBootButton ?? 'canvas', left: box.left, width: box.width }
    })
  })
}

/**
 * The shell's top-row buttons and the canvas button (`canvas`), left to right. The wrappers are `display: contents`,
 * so each box is the one around the laid-out elements inside.
 */
function shellBoxes(page: Page): Promise<BarBox[]> {
  return page.evaluate(() => {
    const laidOut = (element: Element): Element[] => getComputedStyle(element).display === 'contents'
      ? [...element.children].flatMap(laidOut)
      : [element]
    const around = (id: string, elements: readonly Element[]) => {
      const boxes = elements.flatMap(laidOut).map(element => element.getBoundingClientRect())
      const left = Math.min(...boxes.map(box => box.left))
      return { id, left, width: Math.max(...boxes.map(box => box.right)) - left }
    }
    const row = document.querySelector('[data-oa-bar="top"]')
    const parts = [...row?.querySelectorAll('[data-segment] > *') ?? []]
    const canvasParts = parts.filter(part => part.closest('[data-segment="start"]') !== null
      && !part.hasAttribute('data-oa-bar-unit') && !part.hasAttribute('data-oa-bar-divider'))
    const units = parts.filter(part => part.hasAttribute('data-oa-bar-unit'))
    return [around('canvas', canvasParts), ...units.map(unit => around(unit.getAttribute('data-oa-bar-unit') ?? '', [unit]))]
  })
}

/**
 * Mark the window full screen as the desktop preload marks it (S15 五), from the moment the page has its root element:
 * an init script runs before the document has one.
 */
const MARK_FULL_SCREEN = `(() => {
  const mark = () => { document.documentElement.dataset.fullscreen = 'true' }
  if (document.documentElement !== null) return mark()
  const observer = new MutationObserver(() => {
    if (document.documentElement === null) return
    mark()
    observer.disconnect()
  })
  observer.observe(document, { childList: true })
})()`
/** Where the top row starts: after the window buttons, or at the left in full screen (S15 一、五). */
const TOP_ROW_START_PX = { window: 84, 'full screen': 12 } as const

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
  const context = await chineseWindow(page, storage)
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
  expect(await screen.locator('[data-oa-boot-bar="top"] [data-oa-canvas-placeholder]').count()).toBe(1)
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

  // The page's source answers, so 「重试」 reloads the page: the boot starts over, the gate held again, as the second
  // attempt. The gate is let go on the reloaded page; let go before, the boot would get through on the old one.
  const reloaded = boot.waitForEvent('framenavigated', frame => frame === boot.mainFrame())
  await waiting.getByRole('button', { name: '重试' }).click()
  await reloaded
  await expect.poll(() => waiting.textContent()).toBe('正在连接后台第 2 次连接，请稍等')
  await shot(boot, '05-retrying')

  await boot.evaluate(() => { (globalThis as { __oaReleaseBoot?: () => void }).__oaReleaseBoot?.() })
  await screen.waitFor({ state: 'detached', timeout: HOST_BACK_TIMEOUT_MS })
  // The canvas is there under the bars (its world layer has no box of its own), the shell's real bars with it.
  await boot.locator('[data-oa-world]').waitFor({ state: 'attached' })
  await boot.locator('[data-oa-bar="right"] [data-oa-bar-unit]').first().waitFor()
  await shot(boot, '07-handed-off')
})

it.each(['window', 'full screen'] as const)('hands off to the shell without moving anything on the top row, the canvas button included, in a %s', async (shown) => {
  const { page } = await openCanvas()
  // The window opened once in Chinese, past the first start's notice, so the snapshot holds what the shell drew then.
  const storage = await page.context().storageState()
  for (const origin of storage.origins) origin.localStorage = origin.localStorage.filter(item => item.name !== SNAPSHOT_KEY)
  const context = await chineseWindow(page, storage)
  if (shown === 'full screen') await context.addInitScript(MARK_FULL_SCREEN)
  const first = await context.newPage()
  await first.goto(page.url())
  await first.locator('[data-oa-canvas-name]').waitFor()
  // The shell keeps what it draws: drawn first in the fallback font, the canvas button is kept again once the web font
  // is in and draws it wider, so the boot screen is read only once the kept width is the one drawn now.
  await first.evaluate(() => document.fonts.ready)
  const keptCanvasWidth = () => first.evaluate((key) => {
    const kept = localStorage.getItem(key)
    return kept === null ? undefined : (JSON.parse(kept) as { canvasWidth?: number }).canvasWidth
  }, SNAPSHOT_KEY)
  const drawnCanvasWidth = async () => (await shellBoxes(first)).find(part => part.id === 'canvas')?.width ?? 0
  await expect.poll(async () => Math.abs((await keptCanvasWidth() ?? 0) - await drawnCanvasWidth())).toBeLessThan(KEPT_WIDTH_STEP_PX)
  const drawn = await shellBoxes(first)
  await first.close()

  const boot = await context.newPage()
  await boot.addInitScript(HOLD_BOOT_GATE)
  await boot.goto(page.url())
  await boot.locator('[data-oa-boot-phase="waiting"]').waitFor()
  const waited = await bootBoxes(boot)
  await boot.evaluate(() => { (globalThis as { __oaReleaseBoot?: () => void }).__oaReleaseBoot?.() })
  await boot.locator('[data-oa-canvas-name]').waitFor({ timeout: HOST_BACK_TIMEOUT_MS })
  const handedOff = await shellBoxes(boot)
  expect(waited[0]?.left).toBe(TOP_ROW_START_PX[shown])
  // The shell draws as it did the first time, and the boot screen drew each part where it then stands.
  expect(handedOff.map(part => part.id)).toEqual(drawn.map(part => part.id))
  expect(waited.map(part => part.id)).toEqual(handedOff.map(part => part.id))
  for (const [index, part] of handedOff.entries()) {
    expect(waited[index]?.left, `${part.id} starts where the shell draws it`).toBeCloseTo(part.left, 0)
    expect(waited[index]?.width, `${part.id} is as wide`).toBeCloseTo(part.width, 0)
  }
})

it('greys only the chat kind while the backend is down in use, says why when pointed at, and gives it back once the backend is back', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  // On no bar by default (S11 1.1): put it on one.
  await placeBarButtons(page, [['Chat', 'top.start']])
  const chatButton = page.locator('[data-oa-bar-unit="kind:openatelier.chat"]')
  await chatButton.locator('button').waitFor()
  await stopHost()
  await chatButton.locator('[data-oa-offline]').waitFor({ timeout: HOST_DOWN_TIMEOUT_MS })
  expect(await page.locator('[data-oa-bar-unit] [data-oa-offline]').count()).toBe(1)
  const box = await chatButton.locator('[data-oa-offline]').boundingBox()
  if (box === null) throw new Error('Chat is not drawn')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.getByText('The backend disconnected. Cards can open once it reconnects', { exact: true }).waitFor()
  await shot(page, '08-down-chat')
  const before = await page.locator(cards).count()
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(500)
  expect(await page.locator(cards).count()).toBe(before)
  await startHost()
  await chatButton.locator('[data-oa-offline]').waitFor({ state: 'detached', timeout: HOST_BACK_TIMEOUT_MS })
})

declare global {
  interface Window {
    /** Set on a page a test expects not to be reloaded; a reload clears it. */
    __samePage?: boolean
  }
}

/** S16 二: 60 seconds from opening the window without the canvas out, and a second's tick to show it. */
const FAILED_PAGE_TIMEOUT_MS = 62_000
/** Long enough for this whole start-over to run: a 60-second wait, a restart of the backend, a reload. */
const START_OVER_TEST_MS = 150_000
/** The plugins' bundles, served combined under /plugins/??; the module loader itself, served there too, still comes. */
const isBundle = (url: URL) => url.href.includes('/plugins/??') && !url.href.includes('dsh-client-modules')

it('fails 60 seconds after opening while the plugins hang, waits again without reloading while the backend is down, and starts the whole boot over once it answers (S16 二, 过目单 154)', async () => {
  const { page, stopHost, startHost, allowErrors } = await openCanvas()
  await page.locator('[data-oa-canvas]').waitFor()
  // The plugins failing to load is what this test brings about.
  allowErrors(/did not activate/u)
  // The backend is there, but the plugins' bundles never come: the boot hangs past the backend.
  const held: import('playwright').Route[] = []
  await page.route(isBundle, (route) => { held.push(route) })
  await page.reload({ waitUntil: 'commit' })
  const bootPage = page.locator('[data-oa-boot-phase]')
  await expect.poll(() => bootPage.getAttribute('data-oa-boot-phase')).toBe('waiting')
  await expect.poll(() => bootPage.getAttribute('data-oa-boot-phase'), { timeout: FAILED_PAGE_TIMEOUT_MS }).toBe('unreachable')
  // With the backend down 「重试」 does not reload into the browser's error page: the page waits again, attempt 2.
  await stopHost()
  await page.evaluate(() => { window.__samePage = true })
  await bootPage.getByRole('button', { name: 'Retry' }).click()
  await expect.poll(() => bootPage.getAttribute('data-oa-boot-phase')).toBe('waiting')
  expect(await bootPage.innerText()).toContain('attempt 2')
  await page.waitForTimeout(4000)
  expect(await page.evaluate(() => window.__samePage)).toBe(true)
  // The backend is back; the hung bundles now fail outright, so the boot reports the plugins that did not load.
  await startHost()
  await page.unroute(isBundle)
  await page.route(isBundle, route => route.abort())
  for (const route of held) await route.abort().catch(() => {})
  await expect.poll(() => bootPage.getAttribute('data-oa-boot-phase'), { timeout: FAILED_PAGE_TIMEOUT_MS }).toMatch(/^(failed|unreachable)$/u)
  // The bundles come again: 「重试」 starts the whole boot over, and this time every plugin loads.
  await page.unroute(isBundle)
  await bootPage.getByRole('button', { name: 'Retry' }).click()
  await page.locator('[data-oa-canvas]').waitFor({ timeout: HOST_BACK_TIMEOUT_MS })
  await page.locator('[data-oa-boot]').waitFor({ state: 'detached' })
  expect(await page.evaluate(() => window.__samePage)).toBeUndefined()
  expect(await page.evaluate(() => window.sessionStorage.getItem('openatelier.boot.attempt'))).toBeNull()
}, START_OVER_TEST_MS)
