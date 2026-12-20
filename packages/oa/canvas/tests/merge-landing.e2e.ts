/** Same-content drops in the whole window (合并落点规格 2–4). */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { openCanvas, storedRecord } from './support/composition-window.ts'

async function boxOf(part: Locator) {
  const box = await part.boundingBox()
  if (!box) throw new Error('Missing merge destination')
  return box
}

async function prepare(page: Page, width: number, notes: string[], incoming: string[], collapsed: boolean) {
  const id = await page.evaluate(async (names) => {
    window.__OA_PROBE__.codeViewer()
    return window.__OA_PROBE__.codeCard(names)
  }, notes)
  const card = page.locator(`[data-oa-card="${id}"]`)
  const tabs = card.getByRole('tab')
  await expect.poll(() => tabs.count()).toBe(notes.length)
  const selected = notes.indexOf(incoming.at(-1) ?? '')
  const kept = selected < 0 ? null : await tabs.nth(selected).getAttribute('data-tab')
  const initial = selected === 0 ? tabs.last() : tabs.first()
  await initial.dispatchEvent('click')
  await expect.poll(() => initial.getAttribute('aria-selected')).toBe('true')
  const edge = await boxOf(card.locator('[data-edge="e"]'))
  const box = await boxOf(card)
  if (width !== box.width) {
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
    await page.mouse.down()
    await page.keyboard.down('Meta')
    await page.mouse.move(edge.x + edge.width / 2 + width - box.width, edge.y + edge.height / 2, { steps: 8 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    await expect.poll(async () => Math.round((await boxOf(card)).width)).toBe(width)
  }
  if (collapsed) {
    await card.locator('[data-oa-head-blank]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Collapse tab strip' }).click()
    await expect.poll(() => tabs.count()).toBe(1)
  }
  const from = await page.evaluate(args => window.__OA_PROBE__.codeCard(args.incoming, args.id), { incoming, id })
  const source = page.locator(`[data-oa-card="${from}"]`)
  if (incoming.length > 1) {
    const last = source.getByRole('tab').last()
    await last.dispatchEvent('click')
    await expect.poll(() => last.getAttribute('aria-selected')).toBe('true')
  }
  const more = card.locator('[data-oa-tabs-more]')
  const strip = card.locator('[role="tablist"]')
  const tab = card.locator(`[data-tab="${kept}"]`)
  const start = async () => {
    await source.locator('[data-oa-head-blank]').hover()
    await page.mouse.down()
    const target = await boxOf(card.locator('[data-oa-head-blank]'))
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 })
    await page.locator('[data-oa-merge-chip]').waitFor()
  }
  return { id, card, tab, more, strip, kept, start }
}

/** Read the flying copy at 100 ms, after it has reached the destination and before the tint starts fading. */
async function release(page: Page, destination: Locator, insertion = false) {
  const before = await boxOf(destination)
  const chip = page.locator('[data-oa-merge-chip]')
  await expect.poll(async () => (await boxOf(chip)).width).toBeCloseTo(196, 0)
  const className = await chip.getAttribute('class')
  await page.mouse.up()
  const target = insertion ? page.locator('body') : destination
  const landed = await target.evaluate((element, name) => {
    const copy = [...document.body.children].find(child => child.className === name)
    const flight = copy?.getAnimations().find(a => a.effect?.getTiming().duration === 160)
    if (!copy || !flight) throw new Error('No chip flying into the header')
    for (const animation of document.getAnimations()) {
      if (animation.effect?.getTiming().duration === 160) animation.currentTime = 100
    }
    const { x, y, width, height } = copy.getBoundingClientRect()
    const at = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      x, y, width, height, opacity: Number(getComputedStyle(copy).opacity), left: at.x, targetWidth: at.width,
      fill: style.backgroundColor, ring: getComputedStyle(element, '::after').boxShadow,
    }
  }, className)
  if (!insertion) {
    expect(landed.left).toBeCloseTo(before.x, 0)
    expect(landed.targetWidth).toBeCloseTo(before.width, 0)
  }
  const width = insertion ? 150 : Math.min(150, before.width)
  const height = insertion ? 26 : Math.min(26, before.height)
  expect(landed.width).toBeCloseTo(width, 0)
  expect(landed.height).toBeCloseTo(height, 0)
  expect(landed.x).toBeCloseTo(before.x, 0)
  expect(landed.y).toBeCloseTo(before.y + (before.height - height) / 2, 0)
  expect(landed.opacity).toBeCloseTo(0.24, 2)
  return landed
}

it.each([
  { width: 420, count: 2, collapsed: false },
  { width: 600, count: 7, collapsed: false },
  { width: 300, count: 3, collapsed: false },
  { width: 260, count: 6, collapsed: false },
  { width: 420, count: 3, collapsed: true },
])('lands on the visible destination at $width with $count tabs, collapsed=$collapsed', async ({ width, count, collapsed }) => {
  const { page, sandbox } = await openCanvas()
  const names = Array.from({ length: count }, (_, i) => String(i))
  const incoming = width === 420 && !collapsed ? ['0'] : [String(count - 1)]
  const { id, card, tab, more, strip, kept, start } = await prepare(page, width, names, incoming, collapsed)
  const folded = width === 260 || collapsed
  const destination = folded ? more : tab
  const scroll = () => strip.evaluate(el => el.scrollLeft)
  const number = () => more.getAttribute('data-oa-tabs-more')
  const original = await scroll()
  await start()
  if (width === 600) {
    const end = () => strip.evaluate(el => el.scrollWidth - el.clientWidth)
    expect(original).toBeLessThan(await end())
    await expect.poll(scroll).toBe(await end())
    await page.mouse.move(800, 650, { steps: 5 })
    await expect.poll(scroll).toBe(original)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await start()
    await expect.poll(scroll).toBe(await end())
  }
  if (folded) expect(await number()).toBe(String(collapsed ? count - 1 : count))
  const ring = await destination.evaluate(el => getComputedStyle(el, '::after').boxShadow)
  expect(ring).toContain('rgb(61, 214, 195)')
  expect(ring).toContain('1.5px')
  const atRelease = await scroll()
  const before = await boxOf(destination)
  const previewCount = await more.allTextContents()
  const landed = await release(page, destination)
  if (folded) {
    expect(landed.fill).toBe('rgba(61, 214, 195, 0.14)')
    expect(landed.ring).toContain('1.5px')
    expect(await page.getByRole('menu').count()).toBe(0)
  }
  expect(await more.allTextContents()).toEqual(previewCount)
  await expect.poll(() => storedRecord(sandbox.home, id)?.selected).toBe(kept)
  await expect.poll(() => card.getAttribute('data-merge-landing')).toBeNull()
  expect(await tab.getAttribute('aria-selected')).toBe('true')
  expect(await more.allTextContents()).toEqual(previewCount)
  if (width === 300) {
    expect(before.width).toBe(30)
    expect((await boxOf(tab)).width).toBeGreaterThan(before.width)
    expect((await boxOf(tab)).x).toBeLessThan(before.x)
  }
  if (width === 420 && !collapsed) expect((await boxOf(tab)).width).toBeLessThan(before.width)
  if (folded) expect(await number()).toBe(String(collapsed ? count - 1 : count))
  if (width === 600) expect(await scroll()).toBe(atRelease)
})

it('keeps the unseen count when a merge replaces the selection scrolled out of sight', async () => {
  const { page } = await openCanvas()
  const { card, strip, more, start } = await prepare(page, 600, ['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['g'], false)
  await strip.evaluate((el) => { el.scrollLeft = el.scrollWidth })
  await start()
  const count = () => more.getAttribute('data-oa-tabs-more')
  const preview = await count()
  await page.mouse.up()
  const landing = await count()
  await expect.poll(() => card.getAttribute('data-merge-landing')).toBeNull()
  const done = await count()
  expect([preview, landing]).toEqual([done, done])
})

it('uses the insertion line at full size when a tab moves in and a folded tab merges', async () => {
  const { page } = await openCanvas()
  const { start, card, more } = await prepare(page, 420, ['a', 'b', 'c'], ['c', 'new'], true)
  await start()
  expect(await more.evaluate(el => getComputedStyle(el, '::after').boxShadow)).toContain('1.5px')
  await release(page, card.locator('[data-oa-merge-insert]'), true)
})

it('selects the last survivor of a whole card and lands on it even if another survivor comes first', async () => {
  const { page } = await openCanvas()
  const { start, tab } = await prepare(page, 600, ['a', 'b', 'c'], ['a', 'c'], false)
  await start()
  await release(page, tab)
  expect(await tab.getAttribute('aria-selected')).toBe('true')
})

it.each(['press', 'reduced motion'])('releases the narrow strip immediately on a new %s', async (mode) => {
  const { page } = await openCanvas()
  const { start, tab } = await prepare(page, 300, ['a', 'b', 'c'], ['c'], false)
  await start()
  const chip = page.locator('[data-oa-merge-chip]')
  await expect.poll(async () => (await boxOf(chip)).width).toBeCloseTo(196, 0)
  await page.mouse.up()
  await tab.evaluate((el) => {
    const lock = el.getAnimations().find(a => a.effect?.getTiming().duration === 160)
    if (!lock) throw new Error('No width lock')
    lock.pause()
  })
  if (mode === 'press') await page.mouse.down()
  else await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(async () => (await boxOf(tab)).width).toBeGreaterThan(30)
  if (mode === 'press') await page.mouse.up()
})
