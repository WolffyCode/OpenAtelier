/** The composer gallery uses the shipped views, without an application or model connection. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright'
import { build } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'
import { expect, it, onTestFinished } from 'vitest'

const scenes = ['07', '08', '10', '11', '11-missing', '12', '12-model', '12-empty', '13', '17', '19', '19-locked', '20', 'claude1100', 'claude400']
const shots = process.env.OA_COMPOSER_SHOTS

/** Build the gallery page. */
async function gallery() {
  const result = await build({
    configFile: false, root: join(import.meta.dirname, '..'), logLevel: 'error',
    plugins: [tsconfigPaths({ projects: [join(import.meta.dirname, '../../../../tsconfig.base.json')] })],
    oxc: { jsx: { runtime: 'automatic', development: false } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, minify: false, lib: {
      entry: join(import.meta.dirname, 'gallery/gallery.client.tsx'), name: 'ComposerGallery', formats: ['iife'],
    } },
  })
  if ('on' in result) throw new Error('Expected the gallery bundle')
  const bundles = Array.isArray(result) ? result : [result]
  const outputs = bundles.flatMap(bundle => bundle.output)
  const script = outputs.flatMap(item => item.type === 'chunk' ? [item.code] : []).join('\n')
  const css = outputs.flatMap((item) => {
    if (item.type !== 'asset' || !item.fileName.endsWith('.css')) return []
    return [typeof item.source === 'string' ? item.source : new TextDecoder().decode(item.source)]
  }).join('\n')
  return { css, script }
}

/** Shows one scene. The page has an address of its own, without which it has no storage. */
async function show(page: Page, { css, script }: Awaited<ReturnType<typeof gallery>>, scene: string): Promise<void> {
  const address = 'http://gallery.test/'
  await page.unroute(address)
  await page.route(address, route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<html lang="zh-CN"><style>' + css + '</style><body data-scene="' + scene + '" style="margin:0;background:var(--dsw-alias-bg-layer-1)">'
      + '<div id="root"></div><script>' + script + '</script></body>',
  }))
  await page.goto(address)
}

it('fits every configured path and preserves the selected rows in the composer gallery', async () => {
  const built = await gallery()
  const browser = await chromium.launch({ headless: true })
  onTestFinished(() => browser.close())
  for (const scene of scenes) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' })
    const errors: string[] = []
    page.on('pageerror', (error) => { errors.push(error.message) })
    await show(page, built, scene)
    expect(errors).toEqual([])
    const cards = page.locator('[data-composer-card]')
    await expect.poll(async () => errors.length || await cards.count()).toBeGreaterThan(0)
    expect(errors).toEqual([])
    const metrics = await cards.evaluateAll(nodes => nodes.map((node) => {
      const { width, height, x, y } = node.getBoundingClientRect()
      const buttons = Array.from(node.querySelectorAll<HTMLElement>('button')).filter(item => !item.closest('[role=menu]'))
      const rects = buttons.map(item => item.getBoundingClientRect()).filter(rect => rect.width > 0)
      const overlaps = rects.some((rect, index) => rect.right > (rects[index + 1]?.left ?? x + width))
      const parts = node.querySelectorAll<HTMLElement>('[data-model-picker] [data-column], [data-model-picker] svg')
      const trigger = node.querySelector('[data-model-picker]')?.getBoundingClientRect()
      const overflow = Array.from(parts).some((item) => {
        const part = item.getBoundingClientRect()
        return trigger && part.width > 0 && (part.right > trigger.right || part.left < trigger.left)
      })
      return { width, height, x, y, overlaps, overflow }
    }))
    if (scene.startsWith('12')) {
      expect(await page.getByText('重新检测').count()).toBe(0)
      expect(metrics[0]?.height).toBe(81)
    }
    if (scene === '17') {
      expect(metrics).toHaveLength(9)
      expect.soft(metrics.filter(item => item.overflow)).toEqual([])
      expect.soft(await cards.last().locator('[data-column=model]').isVisible()).toBe(false)
      if (shots) {
        for (const sample of await page.locator('[data-gallery-card]').all()) {
          const width = await sample.evaluate(node => node.clientWidth)
          if (width <= 320) await sample.screenshot({ path: join(shots, String(width) + '.png') })
        }
      }
    }
    if (scene === '11') {
      const unavailable = page.locator('[data-list=cli] button:disabled').first()
      expect.soft(await unavailable.locator('..').evaluate(row => row.clientHeight)).toBe(27)
      const retry = page.locator('[data-list=cli] button[title="未安装"]:enabled')
      expect.soft(await retry.count()).toBe(1)
    }
    if (scene.startsWith('claude')) {
      const offsets = await page.locator('[data-list=cli] [role=menuitemradio], [data-model-picker]').evaluateAll(nodes =>
        nodes.map((node) => {
          const icon = node.querySelector('svg')!.getBoundingClientRect()
          const text = node.querySelector('b, span:last-child')!.getBoundingClientRect()
          return (icon.top + icon.bottom - text.top - text.bottom) / 2
        }))
      expect.soft(offsets).toEqual([0, 0, 0, 0])
      expect(await page.locator('[data-list=supplier] button').count()).toBe(4)
      expect(await page.locator('[data-list=model] button').count()).toBe(5)
      expect(await page.locator('[data-list=strength] button').count()).toBe(5)
      const frame = page.locator('[data-gallery-card]')
      if (shots) {
        const file = (part: string) => join(shots, scene + '-' + part + '.png')
        await frame.screenshot({ path: file('picker') })
        await page.locator('[data-agent-switches]').click()
        await frame.screenshot({ path: file('off') })
        const toggle = page.getByRole('switch')
        await toggle.click({ timeout: 2500 })
        const travel = await toggle.evaluate(async (node) => {
          const track = node.getBoundingClientRect()
          const thumb = node.querySelector('span')!
          const right = () => track.right - thumb.getBoundingClientRect().right
          const initial = right()
          const animations = thumb.getAnimations()
          await Promise.all(animations.map(animation => animation.finished))
          return { initial, animations: animations.length, final: right() }
        })
        writeFileSync(join(shots, scene + '-travel.json'), JSON.stringify(travel))
        expect(travel.final).toBe(2)
        await frame.screenshot({ path: file('on') })
        await page.keyboard.press('Escape')
        await page.locator('[data-context-ring]').click()
        const panel = page.locator('[data-context-panel]')
        expect(await panel.innerText()).toContain('3 轮 15 步')
        const inset = await panel.evaluate((node) => {
          const bounds = node.closest('[data-gallery-card]')!.getBoundingClientRect()
          const rect = node.getBoundingClientRect()
          return Math.min(rect.left - bounds.left, bounds.right - rect.right)
        })
        expect(inset).toBeGreaterThanOrEqual(8)
        await frame.screenshot({ path: file('usage') })
        writeFileSync(join(shots, scene + '-offsets.json'), JSON.stringify(offsets))
      }
    }
    if (scene === '07') expect(await page.locator('[aria-current=true]').count()).toBe(4)
    if (scene === '13') {
      expect(await page.locator('[data-model-picker]').count()).toBe(1)
    }
    if (shots) {
      mkdirSync(shots, { recursive: true })
      const name = join(shots, scene + '-gallery')
      writeFileSync(name + '.json', JSON.stringify(metrics))
      await page.screenshot({ path: name + '.png', animations: 'disabled' })
    }
    expect(metrics.every(item => !item.overlaps), scene + JSON.stringify(metrics)).toBe(true)
    await page.close()
  }
})

it('keeps the open picker still, whichever column is the tallest and however little room there is', async () => {
  const built = await gallery()
  const browser = await chromium.launch({ headless: true })
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' })
  page.on('pageerror', (error) => { throw error })
  const columns = ['1 1 1 1', '3 1 3 4', '8 1 1 1', '1 8 1 1', '1 1 8 1', '1 1 1 8', '4 6 7 5']
  // The body of the smallest card, of a new one, of one in between and of a large one; the last number is the room above the composer.
  const bodies = ['260 142 30', '440 322 194.1875', '440 322 60.5', '440 322 240', '660 420 205.5', '1000 682 520']
  const moving: string[] = []
  for (const rows of columns) {
    for (const body of bodies) {
      const scene = ['steady', rows, body].join(' ')
      await show(page, built, scene)
      const menu = page.locator('[role=menu]')
      await menu.waitFor({ timeout: 3000 })
      const places = await menu.evaluate(async (element: HTMLElement) => {
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
        // Once it is laid out and its size has been answered to.
        for (let index = 0; index < 4; index++) await frame()
        const seen = new Set<string>()
        for (let index = 0; index < 12; index++) {
          await frame()
          const { style, offsetTop, offsetHeight } = element
          seen.add([offsetTop, offsetHeight, style.getPropertyValue('--choices'), style.getPropertyValue('--shift')].join(' '))
        }
        return [...seen]
      })
      if (places.length > 1) moving.push(scene + ': ' + places.join(' | '))
    }
  }
  expect(moving).toEqual([])
})
