/** The composer gallery uses the shipped views, without an application or model connection. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { build } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'
import { expect, it, onTestFinished } from 'vitest'

const scenes = ['07', '08', '10', '11', '11-missing', '12', '12-model', '12-empty', '13', '17', '19', '19-locked', '20']
const shots = process.env.OA_COMPOSER_SHOTS

it('fits every configured path and preserves the selected rows in the composer gallery', async () => {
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
  const browser = await chromium.launch({ headless: true })
  onTestFinished(() => browser.close())
  for (const scene of scenes) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' })
    const errors: string[] = []
    page.on('pageerror', (error) => { errors.push(error.message) })
    await page.setContent('<style>' + css + '</style><body data-scene="' + scene + '" style="margin:0;background:var(--dsw-alias-bg-layer-1)">'
      + '<div id="root"></div><script>' + script + '</script></body>')
    expect(errors).toEqual([])
    const cards = page.locator('[data-composer-card]')
    await cards.first().waitFor()
    const metrics = await cards.evaluateAll(nodes => nodes.map((node) => {
      const { width, height, x, y } = node.getBoundingClientRect()
      const buttons = Array.from(node.querySelectorAll<HTMLElement>('button')).filter(item => !item.closest('[role=menu]'))
      const rects = buttons.map(item => item.getBoundingClientRect()).filter(rect => rect.width > 0)
      const overlaps = rects.some((rect, index) => rect.right > (rects[index + 1]?.left ?? x + width))
      return { width, height, x, y, overlaps }
    }))
    if (scene.startsWith('12')) {
      expect(await page.getByText('重新检测').count()).toBe(0)
      expect(metrics[0]?.height).toBe(77)
    }
    if (scene === '17') expect(metrics).toHaveLength(8)
    if (scene === '07') expect(await page.locator('[aria-current=true]').count()).toBe(4)
    if (scene === '13') {
      await page.locator('[data-column=model]').focus()
      await page.keyboard.press('Tab')
      expect(await page.locator('[data-column=strength]:focus').count()).toBe(1)
      await page.keyboard.press('Tab')
      expect(await page.locator('[data-mode]:focus').count()).toBe(1)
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
