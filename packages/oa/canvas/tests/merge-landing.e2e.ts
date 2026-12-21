/** Same-content drops in the whole window (合并落点规格 2–4). */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { openCanvas, storedRecord } from './support/composition-window.ts'

async function boxOf(part: Locator) {
  const box = await part.boundingBox()
  if (!box) throw new Error('Missing merge destination')
  return box
}

async function prepare(page: Page, width: number, notes: string[], incoming: string[], collapsed: boolean, active?: number) {
  const id = await page.evaluate(async (names) => {
    window.__OA_PROBE__.codeViewer()
    return window.__OA_PROBE__.codeCard(names)
  }, notes)
  const card = page.locator(`[data-oa-card="${id}"]`)
  const tabs = card.getByRole('tab')
  await expect.poll(() => tabs.count()).toBe(notes.length)
  const selected = notes.indexOf(incoming.at(-1) ?? '')
  const kept = selected < 0 ? null : await tabs.nth(selected).getAttribute('data-tab')
  const defaultIndex = selected === 0 ? notes.length - 1 : 0
  const initial = tabs.nth(active ?? defaultIndex)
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
    const head = element.closest('[data-oa-card-head]')
    const strip = head?.querySelector('[role="tablist"]')
    return {
      shown: head?.querySelector('[aria-selected="true"]')?.getAttribute('data-tab'),
      fade: strip?.getAttribute('data-fade'), count: head?.querySelector('[data-oa-tabs-more]')?.textContent,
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
  { width: 600, count: 16, collapsed: false },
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
  // The card merged into has one line round it over its own shadow's two layers: no halo.
  const edge = await page.locator('[data-merge-target]').evaluate(el => getComputedStyle(el).boxShadow)
  expect(edge).toContain('rgb(86, 182, 194) 0px 0px 0px 1.5px')
  expect(edge.split('px, ')).toHaveLength(3)
  const ring = await destination.evaluate(el => getComputedStyle(el, '::after').boxShadow)
  expect(ring).toContain('rgb(86, 182, 194)')
  expect(ring).toContain('1.5px')
  const atRelease = await scroll()
  const before = await boxOf(destination)
  const previewCount = await more.allTextContents()
  const initial = await strip.locator('[aria-selected="true"]').getAttribute('data-tab')
  const landed = await release(page, destination)
  expect.soft(landed.shown).toBe(initial)
  if (folded) {
    expect(landed.fill).toBe('rgba(86, 182, 194, 0.14)')
    expect(landed.ring).toContain('1.5px')
    expect(await page.getByRole('menu').count()).toBe(0)
  }
  expect(await more.allTextContents()).toEqual(previewCount)
  await expect.poll(() => storedRecord(sandbox.home, id)?.selected).toBe(kept)
  await expect.poll(() => card.getAttribute('data-merge-landing')).toBeNull()
  expect(await tab.getAttribute('aria-selected')).toBe('true')
  if (width === 600) {
    // Switching from the first to the last item replaces a visible icon with its wider selected label.
    const actual = await strip.evaluate((row) => {
      const edge = row.getBoundingClientRect().left + 20
      return [...row.querySelectorAll('[role="tab"][aria-selected="false"]')].filter((item) => {
        const icon = item.querySelector('svg')
        return icon && icon.getBoundingClientRect().left < edge - 0.5
      }).length
    })
    expect(await number()).toBe(String(actual))
  } else expect(await more.allTextContents()).toEqual(previewCount)
  if (width === 300) {
    expect.soft(landed.fade).toBeNull()
    await expect.poll(() => strip.getAttribute('data-fade')).toBeNull()
    expect(await tab.locator('[data-oa-tab-close]').evaluate(el => getComputedStyle(el).opacity)).toBe('1')
    expect(before.width).toBeGreaterThanOrEqual(30)
    expect(before.width).toBeLessThan(90)
    expect((await boxOf(tab)).width).toBeGreaterThan(before.width)
    expect((await boxOf(tab)).x).toBeLessThan(before.x)
  }
  if (width === 420 && !collapsed) expect((await boxOf(tab)).width).toBeGreaterThanOrEqual(90)
  if (folded) expect(await number()).toBe(String(collapsed ? count - 1 : count))
  if (width === 600) expect(await scroll()).toBe(atRelease)
})

it('keeps the unseen count when a merge replaces the selection scrolled out of sight', async () => {
  const { page } = await openCanvas()
  const { card, strip, more, start } = await prepare(page, 340, ['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['g'], false)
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
  const { start, card, more } = await prepare(page, 420, ['a', 'b', 'c'], ['c', 'new', 'a'], true, 0)
  await start()
  expect(await more.evaluate(el => getComputedStyle(el, '::after').boxShadow)).toContain('1.5px')
  await release(page, card.locator('[data-oa-merge-insert]'), true)
  expect(await more.getAttribute('data-oa-tab-merged')).toBeNull()
  expect(await card.getByRole('tab').getAttribute('data-oa-tab-merged')).toBe('')
})

it('lights the visible survivor when another survivor is folded away', async () => {
  const { page } = await openCanvas()
  const { start, tab, more } = await prepare(page, 420, ['a', 'b', 'c'], ['c', 'a'], true, 0)
  await start()
  expect(await more.getAttribute('data-oa-tab-merging')).toBe('')
  await release(page, tab)
  expect(await more.getAttribute('data-oa-tab-merged')).toBeNull()
  expect(await tab.getAttribute('data-oa-tab-merged')).toBe('')
})

it('keeps the selected icon and close button inside their own tab on an overflowing narrow card', async () => {
  const { page } = await openCanvas()
  const { strip, more } = await prepare(page, 300, ['a', 'b', 'c', 'd', 'e', 'f'], ['b'], false)
  await more.waitFor()
  const selected = strip.locator('[aria-selected="true"]')
  const box = await boxOf(selected)
  expect.soft(box.width).toBeGreaterThanOrEqual(90)
  const icon = await boxOf(selected.locator('svg').first())
  const close = await boxOf(selected.locator('[data-oa-tab-close]'))
  expect(icon.x).toBeGreaterThanOrEqual(box.x)
  expect(icon.x + icon.width).toBeLessThanOrEqual(close.x)
  expect(close.x + close.width).toBeLessThanOrEqual(box.x + box.width)
})

it('keeps the count while a visible icon in an overflowing narrow strip becomes selected', async () => {
  const { page } = await openCanvas()
  const { start, card, tab, more, strip } = await prepare(page, 300, ['a', 'b', 'c', 'd', 'e', 'f'], ['f'], false, 4)
  await start()
  await expect.poll(() => strip.evaluate(el => el.scrollWidth - el.clientWidth - el.scrollLeft)).toBe(0)
  const before = await more.textContent()
  const initial = await strip.locator('[aria-selected="true"]').getAttribute('data-tab')
  const fade = await strip.getAttribute('data-fade')
  expect(fade).toBe('left')
  expect((await boxOf(tab)).x).toBeGreaterThanOrEqual((await boxOf(strip)).x + 20)
  expect((await boxOf(tab)).width).toBe(30)
  const landed = await release(page, tab)
  expect.soft(landed.shown).toBe(initial)
  expect.soft(landed.fade).toBe(fade)
  await expect.poll(() => card.getAttribute('data-merge-landing')).toBeNull()
  await expect.poll(() => tab.evaluate(el => el.getAnimations().length)).toBe(0)
  expect([landed.count, await more.textContent()]).toEqual([before, before])
  const bounds = await boxOf(strip)
  const selected = await boxOf(tab)
  expect(selected.width).toBeGreaterThanOrEqual(90)
  expect(selected.x).toBeGreaterThanOrEqual(bounds.x + 20 - 0.5)
  expect(selected.x + selected.width).toBeLessThanOrEqual(bounds.x + bounds.width + 0.5)
})

it('selects the last survivor of a whole card and lands on it even if another survivor comes first', async () => {
  const { page } = await openCanvas()
  const { start, tab } = await prepare(page, 600, ['a', 'b', 'c'], ['a', 'c'], false)
  await start()
  const landed = await release(page, tab)
  expect(landed.shown).not.toBe(await tab.getAttribute('data-tab'))
  await expect.poll(() => tab.getAttribute('aria-selected')).toBe('true')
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

it('keeps three tabs fixed at 300 when the body reveals controls and the top drag band moves the card', async () => {
  const { page } = await openCanvas()
  const { card, strip, more } = await prepare(page, 300, ['session.ts', 'middleware.ts', 'terminal'], ['terminal'], false)
  const header = card.locator('[data-oa-card-head]')
  const pin = header.locator('button[aria-pressed]')
  const latinTitle = strip.locator('[aria-selected="true"] [class*="title"]')
  expect(await latinTitle.innerText()).toMatch(/[A-Za-z]/u)
  expect(await latinTitle.evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/^["']?Inter/u)
  const positions = () => strip.getByRole('tab').evaluateAll(tabs => tabs.map((tab) => {
    const box = tab.getBoundingClientRect()
    return [box.x, box.width]
  }))
  await page.mouse.move(10, 10)
  await expect.poll(() => pin.evaluate(el => getComputedStyle(el).opacity)).toBe('0')
  expect(await more.count()).toBe(0)
  const before = await positions()
  expect(before).toHaveLength(3)
  const box = await boxOf(card)
  await page.mouse.move(box.x + 80, box.y + 80)
  await expect.poll(() => pin.evaluate(el => getComputedStyle(el).opacity)).toBe('1')
  expect(await positions()).toEqual(before)
  const left = (await boxOf(pin)).x
  for (const part of await header.locator('[aria-selected=true] [class*="title"], [aria-selected=true] [data-oa-tab-close], [data-oa-add-tab], [data-oa-tabs-more]').all()) {
    const button = await boxOf(part)
    expect(button.x + button.width).toBeLessThanOrEqual(left + 0.5)
  }
  const blank = await boxOf(header.locator('[data-oa-head-blank]'))
  await page.mouse.move(blank.x + blank.width / 2, blank.y + blank.height / 2)
  await page.mouse.down()
  await page.mouse.move(blank.x + blank.width / 2, blank.y + 80, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await boxOf(card)).y - box.y).toBeGreaterThan(50)
})

it('finishes the middle icon reveal during the slide, with no jump at 360ms or faded close button at 580ms', async () => {
  const { page } = await openCanvas()
  const { start, strip, more, tab } = await prepare(page, 300, ['a', 'b', 'c', 'd', 'e', 'f'], ['c'], false)
  await strip.hover()
  const pin = await boxOf(strip.locator('..').getByRole('button', { name: 'Pin to screen' }))
  await start()
  await expect.poll(() => tab.getAttribute('data-oa-tab-merging')).toBe('')
  await expect.poll(() => strip.evaluate(row => row.scrollLeft)).toBeGreaterThan(0)
  await page.waitForFunction(() => !document.querySelector('[data-oa-merge-chip]')?.getAnimations().length)
  const before = await boxOf(tab)
  for (const part of [more, strip.locator('..').locator('[data-oa-add-tab]')]) {
    const box = await boxOf(part)
    expect(box.x + box.width).toBeLessThanOrEqual(pin.x + 0.5)
  }
  await page.mouse.up()
  const samples = await tab.evaluate(async (el) => {
    const row = el.parentElement
    if (!row) throw new Error('No tab list')
    const frames = []
    const start = performance.now()
    do {
      await new Promise(requestAnimationFrame)
      const elapsed = performance.now() - start
      const rect = row.getBoundingClientRect()
      const close = el.querySelector('[data-oa-tab-close]')
      const title = el.querySelector('[class*="title"]')
      const fade = row.getAttribute('data-fade')
      const left = rect.left + (fade === 'left' || fade === 'both' ? 20 : 0)
      const right = rect.right - (fade === 'right' || fade === 'both' ? 28 : 0)
      frames.push({
        elapsed, scroll: row.scrollLeft, x: el.getBoundingClientRect().x, fade,
        left, right, closeEdge: close?.getBoundingClientRect().right,
        count: row.parentElement?.querySelector('[data-oa-tabs-more]')?.textContent,
        clear: close && title && title.getBoundingClientRect().width > 0 && title.getBoundingClientRect().left >= left - 0.5
          && close.getBoundingClientRect().right <= right + 0.5 && getComputedStyle(close).opacity === '1',
      })
    } while (performance.now() - start < 590)
    return frames
  })
  const first = samples[0]
  expect(first?.x).toBeCloseTo(before.x, 0)
  expect(new Set(samples.map(frame => frame.scroll)).size).toBeGreaterThan(2)
  expect(new Set(samples.filter(frame => frame.elapsed > 380).map(frame => frame.scroll)).size).toBe(1)
  expect(new Set(samples.filter(frame => frame.elapsed < 120).map(frame => frame.count)).size).toBe(1)
  expect(samples.at(-1)?.clear, JSON.stringify(samples.at(-1))).toBe(true)
})

it('keeps the add button 6 clear of the last tab while that is the shown one, at 300 pixels', async () => {
  const { page } = await openCanvas()
  const { card, strip } = await prepare(page, 300, ['a', 'b', 'c'], ['a'], false, 2)
  const last = strip.getByRole('tab').last()
  await last.click()
  await page.mouse.move(10, 10)
  const tab = await boxOf(last)
  const button = await boxOf(card.locator('[data-oa-add-tab]'))
  expect(button.x - tab.x - tab.width).toBeCloseTo(6, 1)
  // Both in the middle of the header.
  expect(button.y + button.height / 2).toBeCloseTo(tab.y + tab.height / 2, 1)
  const shots = process.env.OA_CARD_SHOTS
  if (shots) await card.screenshot({ path: `${shots}/last-selected.png` })
})
