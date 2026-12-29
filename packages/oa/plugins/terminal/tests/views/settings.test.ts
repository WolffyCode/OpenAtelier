import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { PNG } from 'pngjs'
import { capture, openPage } from '../browser.ts'
import { count } from '../pixels.ts'
import { solarizedDark, type TerminalSettings } from '@openatelier/contracts-backend'

async function settings(t: TestContext, saved: Partial<TerminalSettings> = {}) {
  const page = await openPage()
  t.after(() => page.close())
  await page.setViewportSize({ width: 894, height: 750 })
  await page.evaluate((saved) => { Object.assign(window, { mounted: window.mountSettings(saved) }) }, saved)
  await page.waitForSelector('.oa-terminal-preview .xterm-screen')
  const preview = page.locator('.oa-terminal-preview')
  const choose = async (label: string, name: string) => {
    await page.getByRole('button', { name: label, exact: true }).click()
    await page.getByRole('menuitemradio', { name, exact: true }).click()
  }
  return { page, preview, choose }
}

test('font, size, palette and contrast update the live preview and restore independently', async (t) => {
  const { page, preview, choose } = await settings(t)
  const image = async () => PNG.sync.read(await preview.screenshot())
  const base = await image()
  assert.ok(count(base, '002b36', 0, 0, base.width, base.height) > base.width * base.height / 2)
  assert.ok(count(base, '335e69', 0, 0, base.width, base.height) > 0)
  assert.equal(await page.getByRole('button', { name: '恢复默认' }).count(), 0)
  await capture(page, '01-default')
  await choose('字体', 'Menlo')
  const font = await image()
  assert.notDeepEqual(font.data, base.data)
  assert.equal(await page.evaluate(() => window.settings.font), 'Menlo')
  const size = page.getByRole('spinbutton', { name: '字号' })
  await size.fill('18')
  await size.press('Enter')
  const enlarged = await image()
  assert.ok(enlarged.height > font.height)
  await choose('配色', '跟软件一样')
  const themed = await image()
  assert.ok(count(themed, '21252b', 0, 0, themed.width, themed.height) > themed.width * themed.height / 2)
  assert.ok(count(themed, '8cc265', 0, 0, themed.width, themed.height) > 0)
  const app = await page.evaluate(() => window.settings.colors)
  assert.deepEqual([app.background, app.indexed[2], app.indexed[8]], ['#21252b', '#8cc265', '#4f5666'])
  await capture(page, '02-changed')
  const reset = page.getByRole('button', { name: '恢复默认' })
  assert.equal(await reset.count(), 3)
  for (let i = 0; i < 3; i++) await reset.first().click()
  assert.deepEqual((await image()).data, base.data)
  assert.deepEqual(await page.evaluate(() => window.settings.colors), solarizedDark)
  await page.getByRole('switch', { name: '暗色字提亮' }).click()
  const light = await image()
  assert.equal(count(light, '335e69', 0, 0, light.width, light.height), 0)
  assert.notDeepEqual(light.data, base.data)
  await reset.click()
  assert.equal(await reset.count(), 0)
  assert.deepEqual((await image()).data, base.data)
})

test('shell, scrollback and copy settings reset without changing the preview', async (t) => {
  const { page, preview, choose } = await settings(t)
  const before = await preview.screenshot()
  await choose('用哪个 shell', '/bin/bash')
  await page.getByRole('spinbutton', { name: '往上能翻多少' }).press('ArrowUp')
  await page.getByRole('switch', { name: '选中就复制' }).click()
  assert.deepEqual(await page.evaluate(() => [window.settings.shell, window.settings.history, window.settings.copyOnSelect]),
    ['/bin/bash', 11000, false])
  assert.ok(before.equals(await preview.screenshot()))
  const reset = page.getByRole('button', { name: '恢复默认' })
  assert.equal(await reset.count(), 3)
  await capture(page, '03-new-sessions')
  for (let i = 0; i < 3; i++) await reset.first().click()
  assert.deepEqual(await page.evaluate(() => [window.settings.shell, window.settings.history, window.settings.copyOnSelect]),
    [null, 10000, true])
  assert.equal(await reset.count(), 0)
  assert.equal(await page.locator('.oa-setting').count(), 7)
  await page.getByRole('button', { name: '字体', exact: true }).click()
  await page.evaluate(() => Reflect.get(window, 'mounted').dispose())
  assert.equal(await page.locator('.oa-menu,.xterm,.oa-setting').count(), 0)
  assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length), 0)
})

for (const [label, saved, kept, installed] of [
  ['字体', { font: 'Gone Mono' }, 'Gone Mono', 'PT Mono'],
  ['用哪个 shell', { shell: '/gone/bash' }, '/gone/bash', '/bin/zsh'],
] as const) {
  test(`${label}: a saved choice that is no longer installed keeps its name and can be left`, async (t) => {
    const { page, choose } = await settings(t, saved)
    assert.equal(await page.locator('.oa-setting').count(), 7)
    const field = page.getByRole('button', { name: label, exact: true })
    assert.equal(await field.textContent(), kept)
    await field.click()
    assert.equal(await page.getByRole('menuitemradio').last().textContent(), kept)
    assert.equal(await page.getByRole('menuitemradio', { checked: true }).textContent(), kept)
    await page.keyboard.press('Escape')
    await choose(label, installed)
    assert.equal(await field.textContent(), installed)
  })
}

test('scrollback moves by a thousand, keeps an exact number typed in and stops at its limits', async (t) => {
  const { page } = await settings(t)
  const field = page.getByRole('spinbutton', { name: '往上能翻多少' })
  const saved = () => page.evaluate(() => window.settings.history)
  await field.fill('12345')
  await field.press('Enter')
  assert.equal(await saved(), 12345)
  await field.press('ArrowUp')
  assert.equal(await saved(), 13345)
  await page.locator('.oa-setting-number', { has: field }).getByRole('button', { name: '减少' }).click()
  assert.equal(await saved(), 12345)
  await field.fill('1500')
  await field.press('ArrowDown')
  assert.equal(await saved(), 1000)
  await field.fill('49500')
  await field.press('ArrowUp')
  assert.equal(await saved(), 50000)
})

test('a page opened with dim text already brightened draws it so', async (t) => {
  const { preview } = await settings(t, { brightenDimText: true })
  const image = PNG.sync.read(await preview.screenshot())
  assert.equal(count(image, '335e69', 0, 0, image.width, image.height), 0)
  assert.ok(count(image, '859900', 0, 0, image.width, image.height) > 0)
})

test('the largest font in a narrow panel stays inside the page and shows every preview line', async (t) => {
  const { page } = await settings(t, { fontSize: 32 })
  await page.setViewportSize({ width: 420, height: 900 })
  await page.evaluate(() => window.nextFrame())
  const measured = await page.evaluate(() => {
    const preview = document.querySelector('.oa-terminal-preview')!.getBoundingClientRect()
    const grid = document.querySelector('.oa-terminal-preview .xterm-screen')!.getBoundingClientRect()
    return { overflow: document.documentElement.scrollWidth - innerWidth, below: Math.round(grid.bottom - preview.bottom) }
  })
  await capture(page, '04-narrow')
  assert.equal(measured.overflow, 0)
  assert.ok(measured.below <= 0, 'preview cut by ' + String(measured.below))
})
