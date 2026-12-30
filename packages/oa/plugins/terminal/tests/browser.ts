/** Serve the browser bundle with the web application's document and security headers. */
import { after, before } from 'node:test'
import { createServer, type RequestListener } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { TerminalScreen } from '../src/client/views/screen/index.ts'

declare global {
  interface Window {
    TerminalScreen: typeof TerminalScreen
    screenView: TerminalScreen
    nextFrame: () => Promise<number>
  }
}

let browser: Browser
let address: string
const server = createServer()
const root = mkdtempSync(join(tmpdir(), 'terminal-web-'))

before(async () => {
  const output = join(root, 'lib')
  const assets = join(output, 'public')
  mkdirSync(join(assets, 'fonts'), { recursive: true })
  mkdirSync(join(assets, 'chunks'))
  const entry = join(output, 'static.mjs')
  buildSync({
    stdin: { contents: 'export { staticFiles } from \'./static.ts\'; export { fonts } from \'./assets.ts\'',
      resolveDir: '../../../../openatelier/apps/web/src' },
    bundle: true, platform: 'node', format: 'esm', outfile: entry,
  })
  const { staticFiles, fonts }: { staticFiles: () => RequestListener; fonts: string[] } = await import(pathToFileURL(entry).href)
  for (const name of fonts) writeFileSync(join(assets, 'fonts', name), '')
  buildSync({ entryPoints: ['tests/page.ts'], bundle: true, format: 'esm', loader: { '.css': 'text' }, outfile: join(assets, 'chat.js') })
  server.on('request', staticFiles())
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const host = server.address()
  if (!host || typeof host === 'string') throw new Error('Missing browser test port')
  address = `http://127.0.0.1:${host.port}`
  browser = await chromium.launch({ headless: true, args: ['--force-device-scale-factor=2', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist'] })
})

after(async () => {
  await browser?.close()
  server.close()
  rmSync(root, { recursive: true })
})

/** @returns An empty, high-density terminal surface. */
export async function openPage() {
  const page = await browser.newPage({ viewport: { width: 871, height: 616 }, deviceScaleFactor: 2 })
  const response = await page.goto(address)
  const policy = response?.headers()['content-security-policy']?.split('; ')
  for (const directive of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self'"]) {
    if (!policy?.includes(directive)) throw new Error('Unexpected page policy: ' + policy)
  }
  await page.evaluate(() => { document.body.style.height = '100vh' })
  const symbols = process.env.TERMINAL_SYMBOLS
  if (symbols) {
    await page.route('**/symbols.ttf', route => route.fulfill({ path: symbols }))
    await page.evaluate(async () => {
      const face = new FontFace('Symbols Nerd Font Mono', 'url(/symbols.ttf)')
      document.fonts.add(await face.load())
    })
  }
  return page
}

/** @param page - Rendered surface. @param name - Artifact basename. @returns Lossless pixels. */
export async function capture(page: Page, name: string) {
  const folder = process.env.TERMINAL_SCREENSHOTS
  return page.screenshot({ path: folder && join(folder, name + '.png') })
}
