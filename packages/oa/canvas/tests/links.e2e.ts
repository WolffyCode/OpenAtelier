/**
 * Linkage in the whole window (开发员丙, S9): the panel a card's menu opens, choosing how a conversation opens code
 * files, picking a card, and what a conversation opens landing where the panel says. The probe registers a code
 * viewer, so code files have a card that shows them; the other kinds of content have none and are greyed out.
 */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { cards, openCanvas, newChat, storedRecord } from './support/composition-window.ts'

const panel = '[data-oa-link-panel]'
const CODE = 'openatelier.core/code'

/** The conversation tab and its session, after the probe's code viewer is registered. */
async function conversationWithViewer(page: Page) {
  await newChat(page)
  await page.evaluate('window.__OA_PROBE__.codeViewer()')
  const [[componentId, session]] = await page.evaluate<[[string, string]]>('window.__OA_PROBE__.sessions()')
  // The conversation is the only card yet; the cards it opens come later.
  const cardId = await page.locator(cards).getAttribute('data-oa-card') ?? ''
  return { componentId, session, card: page.locator(`[data-oa-card="${cardId}"]`) }
}

async function openCardPanel(page: Page, card: Locator) {
  // The header's second button (卡片实现规格 5.1); a card wide enough shows it, narrow cards fold it into 「⋯」.
  await card.locator('[data-oa-card-head]').getByRole('button', { name: 'Card links' }).click()
  await page.locator(panel).waitFor()
}

function linkRulesOf(home: string, componentId: string): unknown {
  return (storedRecord(home, componentId) as { linkRules?: unknown } | undefined)?.linkRules
}

it('opens the card\'s linkage panel under its head and chooses how the conversation opens code files', async () => {
  const { page, sandbox } = await openCanvas()
  const { componentId, card } = await conversationWithViewer(page)
  await openCardPanel(page, card)
  const button = await card.locator('[data-oa-card-head]').getByRole('button', { name: 'Card links' }).boundingBox()
  const box = await page.locator(panel).boundingBox()
  if (button === null || box === null) throw new Error('no link button or panel')
  // 卡片实现规格 18: below the head's link button, 9 away, 392 wide; it grows leftwards from the button's right edge, or,
  // with no room for that 8 clear of the window's edge, rightwards from its left edge.
  expect(box.y).toBeCloseTo(button.y + button.height + 9, 0)
  const leftwards = button.x + button.width - 392
  const expectedLeft = leftwards >= 8 ? leftwards : button.x
  expect(box.x).toBeCloseTo(expectedLeft, 0)
  expect(box.width).toBe(392)
  // The current tab starts open: code files have a card that shows them, the rest none.
  const code = page.locator(`[data-oa-link-scene="${CODE}"]`)
  await expect.poll(() => code.getAttribute('data-shown')).toBe('true')
  expect(await page.locator('[data-oa-link-scene="openatelier.core/web"]').getAttribute('data-shown')).toBe('false')
  await expect.poll(() => code.textContent()).toContain('Pinned · not opened yet')

  await code.click()
  const choices = page.locator(`[data-oa-link-choices="${CODE}"]`)
  expect(await choices.locator('[data-oa-link-choice="pin"]').getAttribute('aria-checked')).toBe('true')
  await choices.locator('[data-oa-link-choice="new"]').click()
  await expect.poll(() => linkRulesOf(sandbox.home, componentId)).toEqual({ [CODE]: { choice: 'new' } })
  await expect.poll(() => code.textContent()).toContain('New card each time')

  // 恢复默认 takes the tab back to what its kind does, and nothing is stored for it.
  await page.locator('[data-oa-link-reset]').click()
  await expect.poll(() => linkRulesOf(sandbox.home, componentId)).toBeUndefined()
  await page.keyboard.press('Escape')
  await expect.poll(() => page.locator(panel).count()).toBe(0)
})

it('opens what a conversation opens where its rule says: pinned into one card beside it, or a new card each time', async () => {
  const { page } = await openCanvas()
  const { session, card: source } = await conversationWithViewer(page)
  await page.evaluate(`window.__OA_PROBE__.openIn(${JSON.stringify(session)}, '/w/a.ts')`)
  await page.evaluate(`window.__OA_PROBE__.openIn(${JSON.stringify(session)}, '/w/b.ts')`)
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const sourceBox = await source.boundingBox()
  const target = page.locator(cards).filter({ hasText: 'Code' }).first()
  const targetBox = await target.boundingBox()
  if (sourceBox === null || targetBox === null) throw new Error('no cards')
  // K10: right of the source, top edges aligned, 12 apart.
  expect(targetBox.x).toBeCloseTo(sourceBox.x + sourceBox.width + 12, 0)
  expect(targetBox.y).toBeCloseTo(sourceBox.y, 0)
  expect(await target.getByRole('tab').count()).toBe(2)

  await openCardPanel(page, source)
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  await page.locator(`[data-oa-link-choices="${CODE}"] [data-oa-link-choice="new"]`).click()
  await page.keyboard.press('Escape')
  await page.evaluate(`window.__OA_PROBE__.openIn(${JSON.stringify(session)}, '/w/c.ts')`)
  await expect.poll(() => page.locator(cards).count()).toBe(3)
})

it('picks the card code files open into with a real click, shaking the hint on a click beside every card', async () => {
  const { page, sandbox } = await openCanvas()
  const { componentId, session, card } = await conversationWithViewer(page)
  await page.evaluate(`window.__OA_PROBE__.openIn(${JSON.stringify(session)}, '/w/a.ts')`)
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const target = page.locator(cards).filter({ hasText: 'Code' }).first()
  const targetId = await target.getAttribute('data-oa-card')
  await openCardPanel(page, card)
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  await page.locator(`[data-oa-link-choices="${CODE}"] [data-oa-link-choice="existing"]`).click()
  // The panel steps aside; the hint stays until the pick ends.
  await expect.poll(() => page.locator(panel).count()).toBe(0)
  const hint = page.getByText(/Pick a card for/u)
  await hint.waitFor()
  await page.mouse.click(1600, 900)
  await hint.waitFor()
  const targetBox = await target.boundingBox()
  if (targetBox === null) throw new Error('no target')
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 6 })
  await page.locator(`[data-oa-link-pick-target="${targetId ?? ''}"]`).waitFor()
  await page.mouse.down()
  await page.mouse.up()
  await expect.poll(() => linkRulesOf(sandbox.home, componentId)).toEqual({ [CODE]: { choice: 'existing', cardId: targetId } })
  // The panel the pick came from opens again and says where code files go now.
  await page.locator(panel).waitFor()
  await expect.poll(() => hint.count()).toBe(0)
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  await expect.poll(() => page.locator(`[data-oa-link-choices="${CODE}"]`).textContent()).toContain('→ “')
})

it('stops picking on Esc and changes nothing', async () => {
  const { page, sandbox } = await openCanvas()
  const { componentId, card } = await conversationWithViewer(page)
  await openCardPanel(page, card)
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  await page.locator(`[data-oa-link-choices="${CODE}"] [data-oa-link-choice="existing"]`).click()
  const hint = page.getByText(/Pick a card for/u)
  await hint.waitFor()
  await page.keyboard.press('Escape')
  await expect.poll(() => hint.count()).toBe(0)
  expect(linkRulesOf(sandbox.home, componentId)).toBeUndefined()
})

/** An element's box, read in the page. */
async function sizeOf(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox()
  if (box === null) throw new Error('no ' + selector)
  return box
}

it('lays the panel out as S9 draws it: header, tab heads, choices, the together list, greyed kinds and the footer', async () => {
  const { page } = await openCanvas()
  const { card } = await conversationWithViewer(page)
  // A second conversation on the canvas: its scenes are 「别的卡」 for the first one's together list.
  await page.keyboard.press('Meta+Alt+KeyN')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  await openCardPanel(page, card)
  // 卡片实现规格 20: a 36 header with the chain, the bold title, the source, a 22 「?」 telling the keys, and ×.
  expect((await sizeOf(page, '[data-oa-link-header]')).height).toBe(36)
  const help = page.locator('[data-oa-link-help]')
  expect(await help.boundingBox()).toMatchObject({ width: 22, height: 22 })
  expect(await help.getAttribute('title')).toContain('⌥')
  // The current tab's head is 30 and says 当前; it starts open.
  const head = page.locator('[data-oa-link-tab-head]').first()
  expect((await head.boundingBox())?.height).toBe(30)
  await expect.poll(() => head.textContent()).toContain('Current')
  const code = page.locator(`[data-oa-link-scene="${CODE}"]`)
  await code.click()
  const choices = page.locator(`[data-oa-link-choices="${CODE}"]`)
  for (const choice of ['new', 'pin', 'existing']) {
    expect((await choices.locator(`[data-oa-link-choice="${choice}"]`).boundingBox())?.height).toBe(28)
  }
  // Out of the box: a 6 hollow dot after 新增后固定, which is chosen, and every other scene of the tab ticked with it.
  const factory = choices.locator('[data-oa-link-choice="pin"] [data-oa-link-factory]')
  expect(await factory.boundingBox()).toMatchObject({ width: 6, height: 6 })
  expect(await factory.getAttribute('title')).toBe('Default')
  const mates = choices.locator('[data-oa-link-mate]')
  expect(await mates.count()).toBe(4)
  expect(await mates.evaluateAll(items => items.map(item => item.getAttribute('aria-checked')))).toEqual(['true', 'true', 'true', 'true'])
  await choices.getByRole('button', { name: /^Other cards: 5$/u }).click()
  expect(await mates.count()).toBe(9)
  // Untick web: it goes into a group of its own and says so.
  await mates.filter({ hasText: 'Web addresses' }).first().click()
  await expect.poll(() => mates.filter({ hasText: 'Web addresses' }).first().getAttribute('aria-checked')).toBe('false')
  // A kind nothing shows: the attention strip, and its choices greyed out and dead.
  await page.locator('[data-oa-link-scene="openatelier.core/document"]').click()
  const documents = page.locator('[data-oa-link-choices="openatelier.core/document"]')
  const warn = documents.locator('[data-oa-link-warn="no-receiver"]')
  await expect.poll(() => warn.textContent()).toContain('No card can show it')
  const strip = await warn.evaluate((element) => {
    const probe = element.ownerDocument.createElement('span')
    probe.style.background = 'var(--oa-attention-bg)'
    element.append(probe)
    const expected = getComputedStyle(probe).backgroundColor
    probe.remove()
    return { actual: getComputedStyle(element).backgroundColor, expected }
  })
  expect(strip.actual).toBe(strip.expected)
  const greyed = documents.locator('[data-oa-link-choice="new"]')
  expect(await greyed.getAttribute('aria-disabled')).toBe('true')
  expect(await greyed.evaluate(element => getComputedStyle(element).opacity)).toBe('0.42')
  // A real press on it: Playwright's own click refuses a disabled control, the user's pointer does not.
  const greyedBox = await greyed.boundingBox()
  if (greyedBox === null) throw new Error('no greyed choice')
  await page.mouse.click(greyedBox.x + greyedBox.width / 2, greyedBox.y + greyedBox.height / 2)
  expect(await greyed.getAttribute('aria-checked')).toBe('false')
  // The footer: nothing opens into a conversation yet.
  await expect.poll(() => page.locator('[data-oa-link-opened-into]').textContent()).toContain('None yet')
})

it('shrinks to the window less 16 in a narrow window, keeps the list alone scrolling, and collapses a tab head into dots', async () => {
  const { page } = await openCanvas()
  const { card } = await conversationWithViewer(page)
  await openCardPanel(page, card)
  // A closed tab head shows one 7px dot per scene, 4 apart.
  await page.locator('[data-oa-link-tab-head]').first().click()
  const dots = page.locator('[data-oa-link-dot]')
  expect(await dots.count()).toBe(5)
  const [first, second] = [await dots.nth(0).boundingBox(), await dots.nth(1).boundingBox()]
  expect(first).toMatchObject({ width: 7, height: 7 })
  expect((second?.x ?? 0) - ((first?.x ?? 0) + 7)).toBe(4)
  await page.setViewportSize({ width: 360, height: 420 })
  await expect.poll(async () => (await sizeOf(page, panel)).width).toBe(360 - 16)
  const box = await sizeOf(page, panel)
  expect(box.x).toBeGreaterThanOrEqual(8)
  expect(box.x + box.width).toBeLessThanOrEqual(352)
  expect(box.y + box.height).toBeLessThanOrEqual(420 - 8)
})

it('opens one tab\'s panel from its menu, without the footer; a grid tab opens nothing and the panel starts closed on it', async () => {
  const { page } = await openCanvas()
  const { componentId, card } = await conversationWithViewer(page)
  await card.locator('[data-oa-card-head]').getByRole('button', { name: 'Add another tab', exact: true }).click()
  await expect.poll(() => card.getByRole('tab').count()).toBe(2)
  // The grid tab is current and opens nothing: every tab head starts closed, the grid's says 不联动 and does not open.
  await openCardPanel(page, card)
  // The header names the card as its name rule says: its first tab that is not a grid, and how many tabs it has.
  await expect.poll(() => page.locator('[data-oa-link-header]').textContent()).toContain('New session and 2 tabs')
  expect(await page.locator('[data-oa-link-scene]').count()).toBe(0)
  const grid = page.locator('[data-oa-link-tab-head][data-linking="false"]')
  await expect.poll(() => grid.textContent()).toContain('No links')
  await grid.click()
  expect(await page.locator('[data-oa-link-scene]').count()).toBe(0)
  await page.keyboard.press('Escape')
  await card.locator(`[data-tab="${componentId}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Link settings…' }).click()
  await page.locator(panel).waitFor()
  expect(await page.locator('[data-oa-link-tab]').count()).toBe(1)
  expect(await page.locator('[data-oa-link-opened-into]').count()).toBe(0)
  expect(await page.locator(`[data-oa-link-scene="${CODE}"]`).count()).toBe(1)
})

it('keeps a changed rule through a restart, and says a picked card was closed until 知道了', async () => {
  const { page, sandbox, restart } = await openCanvas()
  const { componentId, session, card } = await conversationWithViewer(page)
  await page.evaluate(`window.__OA_PROBE__.openIn(${JSON.stringify(session)}, '/w/a.ts')`)
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const target = page.locator(cards).filter({ hasText: 'Code' }).first()
  const targetId = await target.getAttribute('data-oa-card') ?? ''
  await openCardPanel(page, card)
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  await page.locator(`[data-oa-link-choices="${CODE}"] [data-oa-link-choice="existing"]`).click()
  const targetBox = await target.boundingBox()
  if (targetBox === null) throw new Error('no target')
  await page.mouse.click(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2)
  await expect.poll(() => linkRulesOf(sandbox.home, componentId)).toEqual({ [CODE]: { choice: 'existing', cardId: targetId } })
  await page.keyboard.press('Escape')
  await restart()
  await page.evaluate('window.__OA_PROBE__.codeViewer()')
  await openCardPanel(page, page.locator(`[data-oa-card="${await card.getAttribute('data-oa-card') ?? ''}"]`))
  await expect.poll(() => page.locator(`[data-oa-link-scene="${CODE}"]`).textContent()).toContain('→ “')
  await page.keyboard.press('Escape')
  await page.locator(`[data-oa-card="${targetId}"] [data-oa-card-head]`).getByRole('button', { name: 'Close card', exact: true }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await openCardPanel(page, page.locator(cards).first())
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  const closed = page.locator('[data-oa-link-warn="closed-pick"]')
  await expect.poll(() => closed.textContent()).toContain('The picked card was closed')
  expect(await page.locator(`[data-oa-link-choices="${CODE}"] [data-oa-link-choice="pin"]`).getAttribute('aria-checked')).toBe('true')
  await closed.getByRole('button', { name: 'Got it' }).click()
  await expect.poll(() => closed.count()).toBe(0)
  await expect.poll(() => linkRulesOf(sandbox.home, componentId)).toEqual({ [CODE]: { choice: 'pin', group: `${componentId}#${CODE}` } })
})
