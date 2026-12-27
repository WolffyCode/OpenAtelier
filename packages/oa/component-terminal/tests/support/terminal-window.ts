/**
 * The whole window for the terminal suites: the canvas harness's real Host and Web build in an isolated home, the
 * canvas probe, and one more probe plugin that puts what the tests read from inside the page on `window`. The canvas
 * harness's own files are not changed: its exported pieces are composed here.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { onTestFinished } from 'vitest'
import { isolatedEnvironment, startCanvasWeb } from '../../../shell/tests/composition/isolation.ts'
import { endSandbox } from '../../../shell/tests/composition/sandbox-end.ts'
import { openAnotherWindow, probeOverlay, verifyBoot } from '../../../canvas/tests/support/composition-window.ts'

/** The probe plugin's id. */
export const TERMINAL_PROBE_PLUGIN = '@fixture/oa-terminal-probe'
/** Where the probe puts what it reads on the page's window. */
export const TERMINAL_PROBE = '__OA_TERMINAL_PROBE__'

/** The Chinese window the shots are taken in: 1440 × 900 at 2×. */
export const WINDOW = { width: 1440, height: 900 } as const

/** An application started in an isolated home, with the window a test works in. */
export interface TerminalWindow {
  readonly page: Page
  readonly browser: Browser
  readonly home: string
  /** Stop the application's backend and start it again on the same port; the window then shows what it kept. */
  restart: () => Promise<void>
}

/**
 * Write the terminal probe plugin and the patch that inserts it beside the canvas probe.
 * @param home - the sandbox home.
 * @param clientSource - the probe's browser half: a module calling `window.__ModuleLoader__.load`.
 * @returns the combined patch.
 */
function terminalProbePatch(home: string, clientSource: string): string {
  const root = join(home, 'terminal-probe')
  mkdirSync(root)
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name: TERMINAL_PROBE_PLUGIN, version: '1.0.0', type: 'module', exports: { '.': './index.js', './client': './client.js' },
    dsh: { client: { platform: 'web', inject: [] } },
  }))
  writeFileSync(join(root, 'index.js'), 'export function apply() {}')
  writeFileSync(join(root, 'client.js'), clientSource)
  type Inserted = { id: string; name: string }
  const canvasPatch = JSON.parse(readFileSync(probeOverlay(home, 'script'), 'utf8')) as { insert: Inserted[] }[]
  const first = canvasPatch[0]
  if (first === undefined) throw new Error('The canvas probe patch inserts nothing')
  first.insert.push({ id: 'oa-terminal-probe', name: join(root, 'index.js') })
  const patch = join(root, 'patch.json')
  writeFileSync(patch, JSON.stringify(canvasPatch))
  return patch
}

/**
 * Open the application's first page and accept its first-run notice; the other windows are signed in as it is. The
 * page is English because the notice's button is looked up by its English name.
 * @param browser - the test's browser.
 * @param url - the application's page.
 * @returns that page, which the test's window is opened from and which must be closed once it is.
 */
async function openFirstRun(browser: Browser, url: string): Promise<Page> {
  const first = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: 'en-US', colorScheme: 'dark' })
  await first.goto(url)
  await verifyBoot(first)
  const next = first.getByRole('button', { name: 'Continue', exact: true })
  await next.waitFor()
  await next.click()
  await next.waitFor({ state: 'hidden' })
  return first
}

/**
 * Start the application in a fresh home and open the Chinese window the tests work in.
 *
 * The first-run page is closed once the window is open. Both would show the same canvas, and a terminal takes input
 * from one attachment at a time: with two windows on it, the one that attached first shows 「此页面当前只读。」.
 * @param probeSource - the probe's browser half, which sets `window.__OA_TERMINAL_PROBE__` once every plugin is up.
 * @returns the window, its browser and the home the application keeps its files in.
 */
export async function openTerminalWindow(probeSource: string): Promise<TerminalWindow> {
  const sandbox = isolatedEnvironment()
  sandbox.env.LANG = 'zh_CN.UTF-8'
  endSandbox(sandbox)
  const probe = terminalProbePatch(sandbox.home, probeSource)
  let web = await startCanvasWeb(sandbox, { probe })
  let isStopped = false
  const stopHost = async (): Promise<void> => {
    if (isStopped) return
    isStopped = true
    await web.stop()
  }
  onTestFinished(stopHost)
  const browser = await chromium.launch({ headless: true })
  onTestFinished(() => browser.close())
  const url = web.url
  const first = await openFirstRun(browser, url)
  const page = await openAnotherWindow(first, WINDOW, { locale: 'zh-CN', deviceScaleFactor: 2 })
  await first.context().close()
  await page.waitForFunction(`!!window.${TERMINAL_PROBE}`)
  const restart = async (): Promise<void> => {
    await page.goto('about:blank')
    await stopHost()
    isStopped = false
    // The same port keeps the window's origin, so what the window kept in its storage is still there.
    web = await startCanvasWeb(sandbox, { probe, port: new URL(url).port })
    onTestFinished(stopHost)
    await page.goto(url)
    await verifyBoot(page)
    await page.waitForFunction(`!!window.${TERMINAL_PROBE}`)
  }
  return { page, browser, home: sandbox.home, restart }
}
