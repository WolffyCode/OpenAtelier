/**
 * The tree's gallery in a real browser (headless): each scene of gallery/scenes.client.ts drawn by the real tab body, shot at
 * 1440 × 900 and 2× like the draft's pages, with the draft's sizes pinned by geometry (对话规格 3.2: a row 28 high,
 * round 8, the words' column at 36, hover buttons 22, the detail card 260 wide, the narrow tree's rules at ≤ 260). The
 * shots go to OA_TREE_SHOTS for laying beside the draft; the page itself is built in memory and is no part of src.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { build } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO_ROOT = join(import.meta.dirname, '../../../..')
const ENTRY = join(import.meta.dirname, 'gallery/gallery.client.tsx')
/** Where the shots go; the parallel-check script reads them from there. */
const SHOTS = process.env.OA_TREE_SHOTS ?? '/tmp/oa-0316/tree/raw'
/** 2026-12-20 12:00 local: the page's clock stands here, and the scenes count their times back from it. */
const GALLERY_NOW = new Date(2026, 11, 20, 12, 0).getTime()
const PAGE = { width: 1440, height: 900 } as const
const DPR = 2
/** The detail card shows after the pointer rests this long (3.4); the test waits a little past it. */
const DETAIL_REST_MS = 600
const REST_MARGIN_MS = 200

let browser: Browser | undefined
let html = ''

async function buildGallery(): Promise<string> {
  const result = await build({
    configFile: false,
    root: join(import.meta.dirname, '..'),
    logLevel: 'error',
    plugins: [tsconfigPaths({ projects: [join(REPO_ROOT, 'tsconfig.base.json')] })],
    oxc: { jsx: { runtime: 'automatic', development: false } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, minify: false, lib: { entry: ENTRY, name: 'TreeGallery', formats: ['iife'] } },
  })
  if ('on' in result) throw new Error('expected an in-memory build, not a watcher')
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(bundle => bundle.output)
  const script = outputs.flatMap(output => output.type === 'chunk' ? [output.code] : []).join('\n')
  const css = outputs.flatMap((output) => {
    if (output.type !== 'asset' || !output.fileName.endsWith('.css')) return []
    return [typeof output.source === 'string' ? output.source : new TextDecoder().decode(output.source)]
  }).join('\n')
  return `<!doctype html><html><head><style>${css}</style></head>`
    + `<body style="margin:0;background:var(--dsw-alias-bg-base);-webkit-font-smoothing:antialiased"><div id="root"></div><script>${script}</script></body></html>`
}

async function openScene(name: string): Promise<Page> {
  if (browser === undefined) throw new Error('no browser')
  const page = await browser.newPage({ viewport: PAGE, deviceScaleFactor: DPR, colorScheme: 'dark' })
  const errors: string[] = []
  page.on('pageerror', (error) => { errors.push(error.message) })
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  await page.clock.setFixedTime(GALLERY_NOW)
  // An init script does not reach content set on the blank page, so the scene goes in ahead of the bundle.
  await page.setContent(html.replace('<script>', `<script>window.__TREE_SCENE__=${JSON.stringify(name)}</script><script>`))
  await page.waitForFunction('window.oaTreeGallery !== undefined').catch((reason: unknown) => {
    throw new Error(`the gallery did not draw ${name}: ${errors.join(' | ') || String(reason)}`)
  })
  expect(errors).toEqual([])
  return page
}

async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `gallery-${name}.png`) })
}

const rowNamed = (page: Page, title: string): Locator => page.locator('[data-key]', { hasText: title }).first()

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('not drawn')
  return box
}

beforeAll(async () => {
  html = await buildGallery()
  const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
  browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
})

afterAll(async () => {
  await browser?.close()
})

describe('main list (图 01)', () => {
  it('draws sections, projects and conversations at v1 sizes, folding a project by a real click', async () => {
    const page = await openScene('01-主列表')
    await rowNamed(page, 'web-app').click()
    await page.mouse.move(PAGE.width - 10, PAGE.height - 10)
    const conversation = await boxOf(rowNamed(page, '迁移会话表'))
    expect(conversation.height).toBe(28)
    const project = await boxOf(rowNamed(page, 'acme-api'))
    const projectTitle = await boxOf(rowNamed(page, 'acme-api').locator('span', { hasText: 'acme-api' }))
    // The words' column: left pad 10, icon 16, gap 10 (3.2); a conversation under a project starts its icon there.
    expect(Math.round(projectTitle.x - project.x)).toBe(36)
    const icon = await boxOf(rowNamed(page, '迁移会话表').locator('span').nth(1))
    expect(Math.round(icon.x - conversation.x)).toBe(36)
    await expect.poll(() => rowNamed(page, '显示更多').textContent()).toContain('4')
    await shoot(page, '01-主列表')
    await page.close()
  })

  it('swaps the time for 「归档 + ⋯」 on hover and shows the detail card after resting (图 04)', async () => {
    const page = await openScene('01-主列表')
    const row = rowNamed(page, '查限流顺序')
    await row.hover()
    const buttons = row.locator('button')
    await expect.poll(() => buttons.count()).toBe(2)
    const more = await boxOf(buttons.last())
    expect([more.width, more.height]).toEqual([22, 22])
    await page.waitForTimeout(DETAIL_REST_MS + REST_MARGIN_MS)
    const card = page.locator('[role="tooltip"]', { hasText: '对话 ID' })
    expect((await boxOf(card)).width).toBe(260)
    await shoot(page, '04-悬停')
    await page.close()
  })
})

describe('states (图 03)', () => {
  it('marks each state before the time, and a folded header with the most pressing inside it', async () => {
    const page = await openScene('03-状态五档')
    await rowNamed(page, 'web-app').click()
    await rowNamed(page, '对话').click()
    await page.mouse.move(PAGE.width - 10, PAGE.height - 10)
    const stateOf = (title: string) => rowNamed(page, title).locator('[role="img"]').getAttribute('aria-label')
    await expect.poll(() => stateOf('迁移会话表')).toBe('需要输入')
    await expect.poll(() => stateOf('把 Redis 客户端换成连接池')).toBe('失败')
    await expect.poll(() => stateOf('补会话过期的测试')).toBe('运行中')
    await expect.poll(() => stateOf('整理发版说明')).toBe('待查看')
    expect(await rowNamed(page, '查限流顺序').locator('[role="img"]').count()).toBe(0)
    await expect.poll(() => stateOf('web-app')).toBe('需要输入')
    await expect.poll(() => stateOf('对话')).toBe('待查看')
    await shoot(page, '03-状态五档')
    await page.close()
  })
})

describe('empty and loading (图 02, 19)', () => {
  for (const name of ['02-新树', '19-启动中', '19-连不上']) {
    it(`draws ${name}`, async () => {
      const page = await openScene(name)
      await page.waitForTimeout(DETAIL_REST_MS)
      await shoot(page, name)
      await page.close()
    })
  }
})

describe('narrow tree (图 20)', () => {
  it('hides the times and keeps only 「⋯」 on hover at 260', async () => {
    const page = await openScene('20-窄卡260')
    await expect.poll(() => page.locator('[data-time]').first().isVisible()).toBe(false)
    const row = rowNamed(page, '查限流顺序')
    await row.hover()
    await expect.poll(() => row.locator('button:visible').count()).toBe(1)
    await shoot(page, '20-窄卡260')
    await page.close()
  })
})
