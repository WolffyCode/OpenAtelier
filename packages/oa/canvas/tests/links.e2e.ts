/**
 * Linkage in the whole window (开发员丙, S9): the panel a card's menu opens, choosing how a conversation opens code
 * files, picking a card, and what a conversation opens landing where the panel says. The probe registers a code
 * viewer that takes code links before the product's own file component.
 */
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { absoluteFileAddress } from '@deepseek-ai/dsh-util-workspace-path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { NOTE_SCENE, ORPHAN_SCENE, addSecondCard, cards, openAnotherWindow, openCanvas, newChat, storedRecord, bringHeadDown } from './support/composition-window.ts'

const panel = '[data-oa-link-panel]'
const CODE = CHAT_SCENES.code

/** Files the Host finds: a link to a file that is not there opens nothing. */
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'oa-links-')))
for (const name of ['a.ts', 'b.ts', 'c.ts', 'source.ts']) writeFileSync(join(folder, name), '')

/** Open one of those files as a link of the Session does, by its rule or beside. */
async function openFile(page: Page, session: string, name: string, how: 'openIn' | 'openBeside' = 'openIn') {
  await page.evaluate(`window.__OA_PROBE__.${how}(${JSON.stringify(session)}, ${JSON.stringify(absoluteFileAddress(join(folder, name)))})`)
}

/** The conversation tab and its session, after the probe's code viewer is registered. */
async function conversationWithViewer(page: Page, withNotes = false) {
  await newChat(page)
  await page.evaluate(`window.__OA_PROBE__.codeViewer(${String(withNotes)})`)
  const [[componentId, session]] = await page.evaluate<[[string, string]]>('window.__OA_PROBE__.sessions()')
  // The conversation is the only card yet; the cards it opens come later.
  const cardId = await page.locator(cards).getAttribute('data-oa-card') ?? ''
  return { componentId, session, cardId, card: page.locator(`[data-oa-card="${cardId}"]`) }
}

/** Open a card's link panel the way a person does: the button shows once the pointer is on the card. */
async function openCardPanel(page: Page, card: Locator) {
  await hoverHead(page, card)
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
  // The current tab starts open, and code files have a card that shows them.
  const code = page.locator(`[data-oa-link-scene="${CODE}"]`)
  await expect.poll(() => code.getAttribute('data-shown')).toBe('true')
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
  await openFile(page, session, 'a.ts')
  await openFile(page, session, 'b.ts')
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
  await openFile(page, session, 'c.ts')
  await expect.poll(() => page.locator(cards).count()).toBe(3)
})

it('picks the card code files open into with a real click, shaking the hint on a click beside every card', async () => {
  const { page, sandbox } = await openCanvas()
  const { componentId, session, card } = await conversationWithViewer(page)
  await openFile(page, session, 'a.ts')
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
  await page.locator(`[data-oa-card="${targetId ?? ''}"][data-oa-link-mark="pick-target"]`).waitFor()
  await page.mouse.down()
  await page.mouse.up()
  await expect.poll(() => linkRulesOf(sandbox.home, componentId)).toEqual({ [CODE]: { choice: 'existing', cardId: targetId } })
  // The panel the pick came from opens again and says where code files go now.
  await page.locator(panel).waitFor()
  await expect.poll(() => hint.count()).toBe(0)
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  await expect.poll(() => page.locator(`[data-oa-link-choices="${CODE}"]`).textContent()).toContain('→ “')
})

it('draws a plugin-defined Note row and the line in its registered colour', async () => {
  const { page } = await openCanvas()
  const chat = await conversationWithViewer(page, true)
  await openFile(page, chat.session, 'source.ts')
  const source = page.locator(cards).filter({ hasText: 'Code' }).first()
  await openCardPanel(page, source)
  const row = page.locator(`[data-oa-link-scene="${NOTE_SCENE}"]`)
  await expect.poll(() => row.textContent()).toContain('Note')
  const noteColour = 'var(--oa-hue-apricot-light)'
  const lineColour = (locator: Locator) => locator.evaluate(element => element.getAttribute('style'))
  expect(await lineColour(row)).toContain(noteColour)
  await row.click()
  await page.locator(`[data-oa-link-choices="${NOTE_SCENE}"] [data-oa-link-choice="existing"]`).click()
  await chat.card.locator('[data-oa-card-head]').click()
  await page.locator(panel).waitFor()
  await page.keyboard.press('Escape')
  await source.locator('[data-oa-card-head]').hover()
  const outgoing = page.locator(`[data-oa-link-line$=">${chat.cardId}"]`)
  await expect.poll(() => lineColour(outgoing)).toContain(noteColour)
})

it('says so where no card can show what a tab opens, and greys its choices out', async () => {
  const { page } = await openCanvas()
  const { session } = await conversationWithViewer(page, true)
  await openFile(page, session, 'source.ts')
  await openCardPanel(page, page.locator(cards).filter({ hasText: 'Code' }))
  // A kind nothing shows: the attention strip, and its choices greyed out and dead.
  await page.locator(`[data-oa-link-scene="${ORPHAN_SCENE}"]`).click()
  const orphans = page.locator(`[data-oa-link-choices="${ORPHAN_SCENE}"]`)
  const warn = orphans.locator('[data-oa-link-warn="no-receiver"]')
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
  const greyed = orphans.locator('[data-oa-link-choice="new"]')
  expect(await greyed.getAttribute('aria-disabled')).toBe('true')
  expect(await greyed.evaluate(element => getComputedStyle(element).opacity)).toBe('0.42')
  // A real press on it: Playwright's own click refuses a disabled control, the user's pointer does not.
  const greyedBox = await greyed.boundingBox()
  if (greyedBox === null) throw new Error('no greyed choice')
  await page.mouse.click(greyedBox.x + greyedBox.width / 2, greyedBox.y + greyedBox.height / 2)
  expect(await greyed.getAttribute('aria-checked')).toBe('false')
})

it('lets the very next click open another panel when a second window closes the source', async () => {
  const { page } = await openCanvas()
  const { card, cardId } = await conversationWithViewer(page)
  const { second: target } = await addSecondCard(page)
  const other = await openAnotherWindow(page, { width: 1680, height: 1000 })
  await openCardPanel(page, card)
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  await page.locator(`[data-oa-link-choices="${CODE}"] [data-oa-link-choice="existing"]`).click()
  const hint = page.getByText(/Pick a card for/u)
  await hint.waitFor()
  await target.hover()
  await page.locator('[data-oa-link-mark="pick-target"]').waitFor()
  const remote = other.locator(`[data-oa-card="${cardId}"]`)
  await remote.getByRole('button', { name: 'Close card', exact: true }).click()
  await card.waitFor({ state: 'detached' })
  await hint.waitFor({ state: 'detached' })
  expect(await page.locator('[data-oa-link-mark="pick-target"]').count()).toBe(0)
  await openCardPanel(page, target)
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

it('lays the panel out as S9 draws it: header, tab heads, choices, the together list and the footer', async () => {
  const { page } = await openCanvas()
  const { card } = await conversationWithViewer(page)
  // A second conversation on the canvas: its scenes are 「别的卡」 for the first one's together list.
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  await openCardPanel(page, card)
  // 卡片实现规格 20: a 36 header with the chain, the bold title, the source, a 22 「?」 telling the keys, and ×.
  expect((await sizeOf(page, '[data-oa-link-header]')).height).toBe(36)
  const help = page.locator('[data-oa-link-help]')
  expect(await help.boundingBox()).toMatchObject({ width: 22, height: 22 })
  // Its keys show in the shared tooltip when the pointer rests on it.
  await help.hover()
  await expect.poll(() => page.getByRole('tooltip').textContent()).toContain('⌥')
  await page.mouse.move(0, 0)
  await expect.poll(() => page.getByRole('tooltip').count()).toBe(0)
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
  await factory.hover()
  await expect.poll(() => page.getByRole('tooltip').textContent()).toBe('Default')
  const mates = choices.locator('[data-oa-link-mate]')
  expect(await mates.count()).toBe(6)
  expect(await mates.evaluateAll(items => items.every(item => item.getAttribute('aria-checked') === 'true'))).toBe(true)
  await choices.getByRole('button', { name: /^Other cards: 7$/u }).click()
  expect(await mates.count()).toBe(13)
  // Untick web: it goes into a group of its own and says so.
  await mates.filter({ hasText: 'Web addresses' }).first().click()
  await expect.poll(() => mates.filter({ hasText: 'Web addresses' }).first().getAttribute('aria-checked')).toBe('false')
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
  expect(await dots.count()).toBe(7)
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
  const { componentId, cardId, card } = await conversationWithViewer(page)
  await card.locator('[data-oa-card-head]').getByRole('button', { name: 'Add another tab', exact: true }).click()
  await expect.poll(() => card.getByRole('tab').count()).toBe(2)
  // The grid tab is current and opens nothing: every tab head starts closed, the grid's says 不联动 and does not open.
  await openCardPanel(page, card)
  // The header names the card by the card's name (卡片实现规格 8.1), which does not count the grid tab: the conversation's
  // title alone.
  const name = await page.evaluate(id => window.__OA_PROBE__.cardName(id) ?? '', cardId)
  const conversationTitle = await card.locator(`[data-tab="${componentId}"]`).innerText()
  expect(name).toBe(conversationTitle.trim())
  await expect.poll(() => page.locator('[data-oa-link-header]').textContent()).toContain(name)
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
  await openFile(page, session, 'a.ts')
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
  // The card is linked: closing it asks first (审查 1.1).
  await page.getByRole('alertdialog').getByRole('button', { name: 'Close', exact: true }).click()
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

/** A conversation and the code card it opened, both on screen, the code card on its right. */
async function linkedPair(page: Page) {
  const linked = await conversationWithViewer(page)
  await openFile(page, linked.session, 'a.ts')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const target = page.locator(cards).filter({ hasText: 'Code' }).first()
  const targetId = await target.getAttribute('data-oa-card') ?? ''
  return { ...linked, target, targetId, line: page.locator(`[data-oa-link-line="${linked.componentId}>${targetId}"]`) }
}

/** ⇧⌘ + wheel over the empty canvas until the cards are summaries (below 30%). */
async function zoomOutToSummary(page: Page) {
  await page.mouse.move(1400, 900)
  await page.keyboard.down('Shift')
  await page.keyboard.down('Meta')
  for (let notch = 0; notch < 40; notch += 1) {
    if (await page.locator('[data-oa-canvas]').getAttribute('data-oa-tier') === 'summary') break
    await page.mouse.wheel(0, 200)
  }
  await page.keyboard.up('Meta')
  await page.keyboard.up('Shift')
  await expect.poll(() => page.locator('[data-oa-canvas]').getAttribute('data-oa-tier')).toBe('summary')
}

/** The middle of the head's stretch without a tab or a button: a press there takes the card, not a tab's × or the +. */
async function headGrip(card: Locator) {
  const box = await card.locator('[data-oa-head-blank]').boundingBox()
  if (box === null) throw new Error('no blank in the head')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function hoverHead(page: Page, card: Locator) {
  const grip = await headGrip(card)
  await page.mouse.move(grip.x, grip.y, { steps: 4 })
}

it('draws no line unless asked: on the target\'s head, with ⌥ held, and while the source\'s panel is open (L2)', async () => {
  const { page } = await openCanvas()
  const { card, target, targetId, line } = await linkedPair(page)
  // The new code card is focused, and a focused target shows the lines into it; focus the conversation first.
  await hoverHead(page, card)
  await page.mouse.down()
  await page.mouse.up()
  await page.mouse.move(1500, 900)
  await expect.poll(() => line.count()).toBe(0)
  // Opening by the rule taught ⇧ first; the bar holds one hint, so the ⌥ one waits until that has gone.
  await page.getByText('⇧-click always opens a new card').waitFor({ state: 'hidden' })
  await hoverHead(page, target)
  await expect.poll(() => line.count()).toBe(1)
  // The first time lines show, the hint teaches ⌥.
  await page.getByText('Hold ⌥ to see every link line').waitFor()
  await page.mouse.move(1500, 900)
  await expect.poll(() => line.count()).toBe(0)
  await page.keyboard.down('Alt')
  await expect.poll(() => line.count()).toBe(1)
  await page.keyboard.up('Alt')
  await expect.poll(() => line.count()).toBe(0)
  await openCardPanel(page, card)
  // The panel opens from the head's link button; off every head, its line shows only for the open panel.
  await page.mouse.move(1500, 900)
  await expect.poll(() => line.count()).toBe(1)
  await page.locator(`[data-oa-card="${targetId}"][data-oa-link-mark="panel-target"]`).waitFor()
  await page.keyboard.press('Escape')
  await expect.poll(() => line.count()).toBe(0)
})

it('runs a line from the source\'s right edge 56 below its top to the target\'s left edge, the 56 shrinking with the zoom and the width not', async () => {
  const { page } = await openCanvas()
  const { card, target, line } = await linkedPair(page)
  await page.keyboard.down('Alt')
  await line.waitFor()
  const stage = await page.locator('[data-oa-canvas]').boundingBox()
  const [from, to] = [await card.boundingBox(), await target.boundingBox()]
  if (stage === null || from === null || to === null) throw new Error('no boxes')
  const d = await line.locator('path').first().getAttribute('d') ?? ''
  const [startX, startY] = (/^M(-?[\d.]+),(-?[\d.]+)/u.exec(d) ?? []).slice(1).map(Number)
  expect(startX).toBeCloseTo(from.x + from.width - stage.x, 0)
  expect(startY).toBeCloseTo(from.y + 56 - stage.y, 0)
  expect(d.endsWith(`${String(to.x - stage.x)},${String(to.y + 56 - stage.y)}`)).toBe(true)
  // Zoomed far out, to the summary tier (⇧⌘ + wheel): the line still leaves 56 world units below the card's top, inside
  // its head, and is still drawn 1.5 wide.
  await page.keyboard.up('Alt')
  await zoomOutToSummary(page)
  await page.keyboard.down('Alt')
  await line.waitFor()
  const small = await card.boundingBox()
  if (small === null) throw new Error('no card')
  const zoom = small.height / from.height
  const smallD = await line.locator('path').first().getAttribute('d') ?? ''
  const smallStartY = Number((/^M-?[\d.]+,(-?[\d.]+)/u.exec(smallD) ?? [])[1])
  expect(smallStartY).toBeCloseTo(small.y + 56 * zoom - stage.y, 0)
  expect(smallStartY - (small.y - stage.y)).toBeLessThan(small.height / 2)
  expect(await line.locator('path').first().evaluate(path => getComputedStyle(path).strokeWidth)).toBe('1.5px')
  await page.keyboard.up('Alt')
})

it('lays the lines on the canvas under the cards: seen in the gap between two cards, cut under the bars (S9, A5)', async () => {
  const { page } = await openCanvas()
  const { card, target, line } = await linkedPair(page)
  await page.keyboard.down('Alt')
  await line.waitFor()
  // The stage draws the layer under the cards, the world of cards, then the layer over them, all in the layer the bars cut.
  expect(await page.locator('[data-oa-canvas] > [data-oa-clipped]').evaluate((clipped) => {
    return [...clipped.children].flatMap((child) => {
      if (child.hasAttribute('data-oa-under-cards')) return ['under']
      if (child.hasAttribute('data-oa-world')) return ['world']
      if (child.hasAttribute('data-oa-over-cards')) return ['over']
      return []
    })
  })).toEqual(['under', 'world', 'over'])
  expect(await page.locator('[data-oa-under-cards] [data-oa-link-lines]').count()).toBe(1)
  const [from, to] = [await card.boundingBox(), await target.boundingBox()]
  if (from === null || to === null) throw new Error('no boxes')
  const lineY = from.y + 56
  const hitAt = (x: number, y: number) => page.evaluate(([pointX, pointY]) => {
    const hit = document.elementFromPoint(pointX ?? 0, pointY ?? 0)
    if (hit?.closest('[data-oa-link-line]') !== null && hit?.closest('[data-oa-link-line]') !== undefined) return 'line'
    return hit?.closest('[data-oa-card]')?.getAttribute('data-oa-card') ?? 'other'
  }, [x, y])
  // In the gap between the source and the card it opened, the line is what the pointer meets.
  expect(await hitAt((from.x + from.width + to.x) / 2, lineY)).toBe('line')
  // Just inside the source card where the line leaves it, the card is on top.
  expect(await hitAt(from.x + from.width - 3, lineY)).toBe(await card.getAttribute('data-oa-card'))
  await page.keyboard.up('Alt')
})

it('lights the card a link opens into in its kind\'s colour for 900ms, and says 「已开着 · 切过来了」 when it was there already (S9, A3)', async () => {
  const { page } = await openCanvas()
  const { target, targetId, session } = await linkedPair(page)
  const glow = page.locator(`[data-oa-card="${targetId}"] [data-oa-link-arrival]`)
  expect(await glow.getAttribute('data-oa-link-arrival')).toBe(CODE)
  expect(await glow.evaluate(element => getComputedStyle(element).animationDuration)).toBe('0.9s')
  // Past the 900ms it is gone, and a card drawn again does not light up a second time.
  await expect.poll(() => glow.evaluate(element => getComputedStyle(element).opacity), { timeout: 3000 }).toBe('0')
  // The card shows whole, so switching to it by the link only takes the focus: the camera stays (镜头过渡规格 8).
  const before = await target.boundingBox()
  await openFile(page, session, 'a.ts')
  await page.getByText('Already open · switched to it').waitFor()
  expect(await page.locator(cards).count()).toBe(2)
  await page.waitForTimeout(400)
  expect(await target.boundingBox()).toEqual(before)
  await expect.poll(() => target.getAttribute('data-focused')).toBe('')
  await expect.poll(() => target.locator('[data-oa-link-arrival]').evaluate(element => getComputedStyle(element).opacity)).toBe('1')
})

it('asks 「去哪一张」 where the pointer is when the user opens what two cards show, goes to the one picked, and gives up on Esc or a press outside (S9, A2)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const [[, session]] = await page.evaluate<[[string, string]]>('window.__OA_PROBE__.sessions()')
  expect(await page.evaluate((id: string) => window.__OA_PROBE__.openAgain(id), session)).toBe('opened')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const byLayer = () => page.locator(cards).evaluateAll(list => list
    .map(card => ({ id: card.getAttribute('data-oa-card') ?? '', z: Number(getComputedStyle(card).zIndex) }))
    .toSorted((left, right) => left.z - right.z).map(card => card.id))
  const [lowerId] = await byLayer()
  const focusedCard = () => page.locator(`${cards}[data-focused]`).getAttribute('data-oa-card')
  const chooser = page.locator('[data-oa-open-chooser]')
  const ask = async () => {
    await page.mouse.move(1200, 700)
    expect(await page.evaluate((id: string) => window.__OA_PROBE__.openSession(id), session)).toBe('choosing')
    await chooser.waitFor()
  }
  await ask()
  // Under the pointer, 2 below it, as a right-click menu opens (卡片实现规格 18).
  await expect.poll(async () => {
    const box = await chooser.boundingBox()
    return box && { x: Math.round(box.x), y: Math.round(box.y) }
  }).toEqual({ x: 1200, y: 702 })
  expect(await chooser.innerText()).toContain('Which card?')
  expect(await chooser.locator('[data-oa-open-choice]').count()).toBe(2)
  // The card on top is listed first and picked first; 2 goes straight to the other one.
  expect(await chooser.locator('[data-oa-open-choice][data-selected]').getAttribute('data-oa-open-choice')).toBe('0')
  await page.keyboard.press('2')
  await expect.poll(() => chooser.count()).toBe(0)
  await expect.poll(focusedCard).toBe(lowerId)
  // Esc gives up and moves nothing; so does a press outside it.
  await ask()
  await page.keyboard.press('Escape')
  await expect.poll(() => chooser.count()).toBe(0)
  expect(await focusedCard()).toBe(lowerId)
  await ask()
  await page.mouse.click(1500, 950)
  await expect.poll(() => chooser.count()).toBe(0)
  // ↓ and ↩ go to the second row: the card that is under the other one now.
  const [lowerNow] = await byLayer()
  await ask()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect.poll(() => chooser.count()).toBe(0)
  await expect.poll(focusedCard).toBe(lowerNow)
})

it('selects a drawn line with a click, shows its bar and tip, and 断开 it so the next open makes a new card (L2)', async () => {
  const { page, sandbox } = await openCanvas()
  const { componentId, session, targetId, line } = await linkedPair(page)
  // The code card is focused: the line into it stays drawn while it is.
  await line.waitFor()
  const box = await line.locator('path').first().boundingBox()
  if (box === null) throw new Error('no line')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 })
  await page.locator('[data-oa-link-line-tip]').waitFor()
  await expect.poll(() => page.locator('[data-oa-link-line-tip]').textContent()).toContain('Code files')
  // A flat line has no height for Playwright's own click; the user's pointer presses it where it runs.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect.poll(() => line.getAttribute('data-selected')).toBe('')
  const bar = page.locator('[data-oa-link-line-bar]')
  await expect.poll(() => bar.textContent()).toContain('Disconnect')
  await bar.locator('[data-oa-link-line-cut]').click()
  await expect.poll(() => line.count()).toBe(0)
  const rules = () => (storedRecord(sandbox.home, componentId) as { linkRules?: Record<string, { choice: string }> } | undefined)?.linkRules
  await expect.poll(() => rules()?.[CODE]?.choice).toBe('pin')
  await openFile(page, session, 'b.ts')
  await expect.poll(() => page.locator(cards).count()).toBe(3)
  expect(await page.locator(`[data-oa-card="${targetId}"]`).count()).toBe(1)
})

it('draws no line while a card is maximized, back between the cards where they are on restore, and previews a line while picking', async () => {
  const { page } = await openCanvas()
  const { card, target, line } = await linkedPair(page)
  await line.waitFor()
  const lineBox = () => line.locator('path').first().boundingBox()
  const drawn = await lineBox()
  await target.locator('[data-oa-card-head]').getByRole('button', { name: 'Maximize', exact: true }).click()
  await expect.poll(() => line.count()).toBe(0)
  await page.keyboard.down('Alt')
  await expect.poll(() => line.count()).toBe(0)
  await page.keyboard.up('Alt')
  // A maximized card with one tab keeps its head above the window until the pointer is at the top edge (卡片实现规格 7).
  await bringHeadDown(page)
  await target.locator('[data-oa-card-head]').getByRole('button', { name: 'Restore', exact: true }).click()
  // Restored, the line comes back between the two cards where they are drawn, not where the maximized card was.
  await line.waitFor()
  await expect.poll(lineBox).toEqual(drawn)
  await openCardPanel(page, card)
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  await page.locator(`[data-oa-link-choices="${CODE}"] [data-oa-link-choice="existing"]`).click()
  const box = await target.boundingBox()
  if (box === null) throw new Error('no target')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 })
  await page.locator('[data-oa-link-pick-line]').waitFor()
  await page.keyboard.press('Escape')
  await expect.poll(() => page.locator('[data-oa-link-pick-line]').count()).toBe(0)
})

/** A tab's 联动设置…, from its menu, opened with a real right click on the tab. */
async function openTabPanel(page: Page, card: Locator) {
  await card.locator('[data-tab]').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Link settings…' }).click()
  await page.locator(panel).waitFor()
}

it('leads back from a tab a link opened to the tab it came from, restoring a maximized card first (L3)', async () => {
  const { page } = await openCanvas()
  const { card, session, target } = await linkedPair(page)
  const sourceId = await card.getAttribute('data-oa-card') ?? ''
  // A second file goes into the same card, so its tabs show in a strip and each has its own menu.
  await openFile(page, session, 'b.ts')
  await expect.poll(() => target.locator('[data-tab]').count()).toBe(2)
  // The code tab opens nothing, yet a link opened it: its menu has 联动设置…, whose panel only leads back.
  await target.locator('[data-oa-card-head]').getByRole('button', { name: 'Maximize', exact: true }).click()
  await expect.poll(() => target.getAttribute('data-maximized')).toBe('')
  await openTabPanel(page, target)
  expect(await page.locator('[data-oa-link-tab-head]').getAttribute('data-linking')).toBe('false')
  expect(await page.locator('[data-oa-link-opened-into]').count()).toBe(0)
  const chip = page.locator('[data-oa-link-opened-from] [data-oa-link-source]')
  await expect.poll(() => chip.textContent()).toMatch(/^Opened from “.+”$/u)
  // Its tooltip says what a click does: the camera takes the source to the middle and gives it the focus.
  await chip.hover()
  await expect.poll(() => page.getByRole('tooltip').textContent()).toMatch(/^Go to “.+”Centres it and gives it the focus$/u)
  await chip.click()
  await expect.poll(() => page.locator(panel).count()).toBe(0)
  await expect.poll(() => target.getAttribute('data-maximized')).toBeNull()
  await expect.poll(() => page.locator(`[data-oa-card="${sourceId}"]`).getAttribute('data-focused')).toBe('')
  // The source in the middle of the canvas the bars leave free (镜头过渡规格: 跳回来源 centres it; the default right bar).
  const middle = await page.locator('[data-oa-canvas]').evaluate((element) => {
    const area = element.getBoundingClientRect()
    const inset = (name: string) => Number.parseFloat(getComputedStyle(element).getPropertyValue(name)) || 0
    return area.left + inset('--oa-bar-left') + (area.width - inset('--oa-bar-left') - inset('--oa-bar-right')) / 2
  })
  await expect.poll(async () => {
    const now = await card.boundingBox()
    return now === null ? Number.NaN : Math.round(now.x + now.width / 2 - middle)
  }).toBeCloseTo(0, -1)
})

it('opens a link asked for beside in a new card without changing the rule, and teaches ⇧ the first times (L3)', async () => {
  const { page, sandbox } = await openCanvas()
  const { componentId, session, targetId } = await linkedPair(page)
  // Opening by the rule taught ⇧ once already.
  await page.getByText('⇧-click always opens a new card').waitFor()
  await openFile(page, session, 'b.ts', 'openBeside')
  await expect.poll(() => page.locator(cards).count()).toBe(3)
  expect(linkRulesOf(sandbox.home, componentId)).toBeUndefined()
  // An open by the rule into the card it already pinned teaches ⇧ again: that is where ⇧ helps most.
  await page.getByText('⇧-click always opens a new card').waitFor({ state: 'hidden' })
  await openFile(page, session, 'c.ts')
  await expect.poll(() => page.locator(`[data-oa-card="${targetId}"] [data-tab]`).count()).toBe(2)
  await page.getByText('⇧-click always opens a new card').waitFor()
  expect(await page.locator(cards).count()).toBe(3)
})

it('draws the line a pointed link goes along while the pointer is on it (L3)', async () => {
  const { page } = await openCanvas()
  const { card, session, line } = await linkedPair(page)
  // The code card is focused, which draws the line into it; focus the conversation and move away first.
  await hoverHead(page, card)
  await page.mouse.down()
  await page.mouse.up()
  await page.mouse.move(1500, 900)
  await expect.poll(() => line.count()).toBe(0)
  await page.evaluate(`window.__OA_PROBE__.pointAt(${JSON.stringify(session)}, 'dsh-resource://file/session/x//w/z.ts')`)
  await expect.poll(() => line.count()).toBe(1)
  // An address of no kind the tab opens goes along no line.
  await page.evaluate(`window.__OA_PROBE__.pointAt(${JSON.stringify(session)}, 'dsh-resource://elsewhere/x')`)
  await expect.poll(() => line.count()).toBe(0)
  // Out of the box every kind is pinned into one card, so a web address would open along the same line.
  await page.evaluate(`window.__OA_PROBE__.pointAt(${JSON.stringify(session)}, 'https://example.com/')`)
  await expect.poll(() => line.count()).toBe(1)
  await page.evaluate(`window.__OA_PROBE__.pointAt(${JSON.stringify(session)}, undefined)`)
  await expect.poll(() => line.count()).toBe(0)
})

it('asks before closing a linked card, listing the line it breaks, Cancel first; undone, card and line come back (S9 五, 审查 1.1)', async () => {
  const { page } = await openCanvas()
  const { card, target, line } = await linkedPair(page)
  const dialog = page.getByRole('alertdialog')
  await card.locator('[data-oa-card-close]').click()
  await dialog.waitFor()
  const lines = dialog.locator('[data-oa-confirm-line]')
  expect(await lines.count()).toBe(1)
  // The pinned group carries every kind a conversation opens: one line for the card, its kinds in S9's order.
  expect(await lines.first().innerText()).toBe('Code files, Documents, Images, Folders, Commands, Web addresses, Sub-agents → “Code”')
  // One card: the singular form of the sentence (S9 规则表「关有联动的卡」).
  expect(await dialog.innerText()).toContain('Linked cards: 1. Closing it breaks this line; that card stays:')
  // Cancel has the keyboard: ↩ keeps the card (S9 规则表「关有联动的卡」).
  expect(await page.evaluate(() => document.activeElement?.textContent)).toMatch(/^Cancel/u)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  expect(await card.count()).toBe(1)
  await card.locator('[data-oa-card-close]').click()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await card.waitFor({ state: 'detached' })
  expect(await target.count()).toBe(1)
  await page.locator('[data-oa-toast="undo"]').getByRole('button', { name: 'Undo' }).click()
  await card.waitFor()
  await page.keyboard.down('Alt')
  await line.waitFor()
  await page.keyboard.up('Alt')
})

it('draws the lines from where the cards are drawn on a one-screen canvas the window shrank (审查 5.1)', async () => {
  const { page } = await openCanvas()
  const { card, target, line } = await linkedPair(page)
  await page.evaluate(() => window.__OA_PROBE__.setMode('fixed'))
  await expect.poll(() => page.locator('[data-oa-zoom-chip]').getAttribute('aria-label')).toBe('Zoom fixed at 100%')
  // Smaller than the range: the cards are drawn scaled down from where they are stored (S14 五, C8b).
  const before = await target.boundingBox()
  await page.setViewportSize({ width: 1000, height: 640 })
  await expect.poll(async () => (await target.boundingBox())?.width).toBeLessThan(before?.width ?? 0)
  await page.keyboard.down('Alt')
  await line.waitFor()
  const [from, to, drawnLine] = [await card.boundingBox(), await target.boundingBox(), await line.boundingBox()]
  await page.keyboard.up('Alt')
  if (from === null || to === null || drawnLine === null) throw new Error('no boxes')
  // The card it opened is right of the source: the line goes across the gap between them as they are drawn, not
  // between where they are stored (before the fix it ran some 190 pixels to the right, over the card).
  const SLACK = 12
  const gap = (from.x + from.width + to.x) / 2
  expect(Math.abs(drawnLine.x + drawnLine.width / 2 - gap)).toBeLessThan(SLACK)
  expect(drawnLine.y).toBeGreaterThanOrEqual(from.y)
  expect(drawnLine.y + drawnLine.height).toBeLessThanOrEqual(Math.min(from.y + from.height, to.y + to.height))
})

/** Where a line's ends and a card are drawn in one frame, in the canvas's own pixels. */
interface LineFrame {
  readonly start: readonly [number, number]
  readonly end: readonly [number, number]
  readonly card: { readonly left: number; readonly top: number; readonly right: number }
}

declare global {
  interface Window {
    __lineFrames?: { readonly frames: LineFrame[]; isSampling: boolean }
  }
}

/** Below a card's top, in pixels at 100%, where its lines leave it and come into it (S9 三). */
const LINE_DROP = 56
/** How far apart a line's end and the side of the card it is on may be drawn in one frame: rounding. */
const ENDS_MEET_PX = 1

/**
 * Sample, every frame of a motion, where a line's ends are drawn and where a card is.
 * @param page - the page.
 * @param lineSelector - the line.
 * @param cardId - the card measured against.
 * @param motion - what moves.
 * @returns a sample for each frame the line was drawn in.
 */
async function lineFramesDuring(page: Page, lineSelector: string, cardId: string, motion: () => Promise<void>): Promise<LineFrame[]> {
  await page.evaluate(({ line, card }) => {
    const frames: LineFrame[] = []
    const state = { frames, isSampling: true }
    window.__lineFrames = state
    const tick = (): void => {
      const d = document.querySelector(`[data-oa-link-line="${line}"] path`)?.getAttribute('d') ?? ''
      const stage = document.querySelector('[data-oa-canvas]')?.getBoundingClientRect()
      const box = document.querySelector(`[data-oa-card="${card}"]`)?.getBoundingClientRect()
      const numbers = (d.match(/-?[\d.]+/gu) ?? []).map(Number)
      if (stage !== undefined && box !== undefined && numbers.length >= 4) {
        frames.push({
          start: [numbers[0] ?? 0, numbers[1] ?? 0],
          end: [numbers.at(-2) ?? 0, numbers.at(-1) ?? 0],
          card: { left: box.left - stage.left, top: box.top - stage.top, right: box.right - stage.left },
        })
      }
      if (state.isSampling) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }, { line: lineSelector, card: cardId })
  await motion()
  return page.evaluate(() => {
    const state = window.__lineFrames
    if (state === undefined) throw new Error('The line frames are not sampled')
    state.isSampling = false
    return state.frames
  })
}

/** A card's header held and moved by a distance in steps, one frame each, then let go. */
async function dragHeadBy(page: Page, card: Locator, by: { readonly x: number; readonly y: number }) {
  const from = await headGrip(card)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  // ⌘ moves the card freely: no snapping to the other card in between.
  await page.keyboard.down('Meta')
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 20 })
  await page.keyboard.up('Meta')
  await page.mouse.up()
}

it('keeps a line\'s ends on the cards every frame while either card is dragged or resized, and where the release left them (主人 12-19)', async () => {
  const { page } = await openCanvas()
  const { card, target, targetId, componentId } = await linkedPair(page)
  const cardId = await card.getAttribute('data-oa-card') ?? ''
  const lineKey = `${componentId}>${targetId}`
  await page.keyboard.down('Alt')
  await page.locator(`[data-oa-link-line="${lineKey}"]`).waitFor()
  const endOff = (frame: LineFrame) => Math.hypot(frame.end[0] - frame.card.left, frame.end[1] - frame.card.top - LINE_DROP)
  const startOff = (frame: LineFrame) => Math.hypot(frame.start[0] - frame.card.right, frame.start[1] - frame.card.top - LINE_DROP)
  const expectMet = (frames: readonly LineFrame[], offOf: (frame: LineFrame) => number, what: string) => {
    const moved = frames.filter((frame, index) => index > 0 && frame.card.left !== frames[0]?.card.left)
    expect(moved.length, what).toBeGreaterThan(5)
    expect(Math.max(...frames.map(offOf)), `${what}: ${JSON.stringify(frames.map(frame => Math.round(offOf(frame))))}`).toBeLessThanOrEqual(ENDS_MEET_PX)
  }

  // The card the line goes into, dragged down and right: the arrow stays on its left side, 56 below its top.
  const targetDrag = await lineFramesDuring(page, lineKey, targetId, () => dragHeadBy(page, target, { x: 160, y: 120 }))
  expectMet(targetDrag, endOff, 'dragging the target')
  // The card it comes from, dragged up: the line leaves its right side, 56 below its top.
  const sourceDrag = await lineFramesDuring(page, lineKey, cardId, () => dragHeadBy(page, card, { x: -40, y: -60 }))
  expectMet(sourceDrag, startOff, 'dragging the source')
  // The source's right side dragged out: the line leaves the side as it moves.
  const right = await card.boundingBox()
  if (right === null) throw new Error('no card')
  const resize = await lineFramesDuring(page, lineKey, cardId, async () => {
    await page.mouse.move(right.x + right.width - 2, right.y + right.height / 2)
    await page.mouse.down()
    await page.keyboard.down('Meta')
    await page.mouse.move(right.x + right.width + 80, right.y + right.height / 2, { steps: 20 })
    await page.keyboard.up('Meta')
    await page.mouse.up()
  })
  const widened = resize.filter((frame, index) => index > 0 && frame.card.right !== resize[0]?.card.right)
  expect(widened.length, 'resizing the source').toBeGreaterThan(5)
  expect(Math.max(...resize.map(startOff)), 'resizing the source').toBeLessThanOrEqual(ENDS_MEET_PX)
  // Let go, the line is drawn from the records the releases wrote: still on both cards.
  const settled = await lineFramesDuring(page, lineKey, targetId, () => page.waitForTimeout(200))
  expect(Math.max(...settled.map(endOff))).toBeLessThanOrEqual(ENDS_MEET_PX)
  await page.keyboard.up('Alt')
})

/** Hide the layer over the cards for one picture: what the window shows with only the lines under the cards. */
async function withoutOverCards<T>(page: Page, look: () => Promise<T>): Promise<T> {
  await page.evaluate(() => {
    const hidden = document.createElement('style')
    hidden.id = 'hide-over-cards'
    hidden.textContent = '[data-oa-over-cards] { visibility: hidden }'
    document.head.append(hidden)
  })
  try {
    return await look()
  } finally {
    await page.evaluate(() => { document.getElementById('hide-over-cards')?.remove() })
  }
}

/** One screen pixel high along a line, from one x to another. */
function stripAlong(y: number, fromX: number, toX: number) {
  return { x: fromX, y: y - 1, width: toX - fromX, height: 3 }
}

it('shows a line on the card that covers it, fainter, and only there: one line in the gaps, none while maximized, no press taken (主人 12-20)', async () => {
  const { page } = await openCanvas()
  const { card: source, target, componentId, targetId } = await linkedPair(page)
  const sourceId = await source.getAttribute('data-oa-card') ?? ''
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  await expect.poll(() => page.locator(cards).count()).toBe(3)
  const middle = page.locator(`${cards}:not([data-oa-card="${sourceId}"]):not([data-oa-card="${targetId}"])`)
  const boxOf = async (card: Locator) => {
    const box = await card.boundingBox()
    if (box === null) throw new Error('no card')
    return box
  }
  // Three in a row like the owner's: the new card out of the way, the target far right, the new card between them.
  await dragHeadBy(page, middle, { x: 0, y: 450 })
  await dragHeadBy(page, target, { x: 990 - (await boxOf(target)).x, y: 0 })
  const parked = await boxOf(middle)
  const sourceBox = await boxOf(source)
  await dragHeadBy(page, middle, { x: sourceBox.x + sourceBox.width + 12 - parked.x, y: sourceBox.y - 4 - parked.y })
  await hoverHead(page, middle)
  await page.mouse.down()
  await page.mouse.up()
  await page.mouse.move(1500, 900)
  const [over, to] = [await boxOf(middle), await boxOf(target)]
  const lineY = sourceBox.y + 56
  expect(over.x).toBeLessThan(sourceBox.x + sourceBox.width + 20)
  expect(over.y).toBeLessThan(lineY - 20)
  expect(over.y + over.height).toBeGreaterThan(lineY)
  expect(to.x).toBeGreaterThan(over.x + over.width + 20)

  await page.keyboard.down('Alt')
  const lineKey = `${componentId}>${targetId}`
  await page.locator(`[data-oa-link-line="${lineKey}"]`).waitFor()
  const copy = page.locator(`[data-oa-over-cards] [data-oa-link-line-over-cards="${lineKey}"]`)
  await copy.waitFor()
  // Fainter than the line in the gaps: the copy as a whole takes a share of the same dashes' strength.
  const strengths = await page.evaluate((key) => {
    const opacityOf = (selector: string) => {
      const element = document.querySelector(selector)
      if (element === null) throw new Error(`Missing link element: ${selector}`)
      return Number(getComputedStyle(element).opacity)
    }
    const under = opacityOf(`[data-oa-link-line="${key}"] > path:first-child`)
    const copied = opacityOf(`[data-oa-link-line-over-cards="${key}"] > path:first-child`) * opacityOf('[data-oa-link-lines-over-cards] > g')
    return { under, copied }
  }, lineKey)
  expect(strengths).toEqual({ under: 1, copied: 0.45 })
  // On the card in the middle the line shows; in the gap past it only the line under the cards does, so the two never
  // add up there; inside the card, clear of its edges, the faint copy is all there is of the line.
  const onCard = stripAlong(lineY, over.x + 40, over.x + over.width - 40)
  const inGap = stripAlong(lineY, over.x + over.width + 12, to.x - 12)
  const [cardWithout, gapWithout] = await withoutOverCards(page, async () => [
    await page.screenshot({ clip: onCard }), await page.screenshot({ clip: inGap }),
  ])
  expect((await page.screenshot({ clip: onCard })).equals(cardWithout), 'the line shows on the card that covers it').toBe(false)
  expect((await page.screenshot({ clip: inGap })).equals(gapWithout), 'one line in the gap').toBe(true)
  // The copy takes no press: on the line where it crosses the card, the card is what the pointer meets, and a click
  // there selects no line.
  const crossing = { x: over.x + over.width / 2, y: lineY }
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-oa-card]')?.getAttribute('data-oa-card'), crossing))
    .toBe(await middle.getAttribute('data-oa-card'))
  await page.mouse.click(crossing.x, crossing.y)
  expect(await page.locator('[data-oa-link-line-bar]').count()).toBe(0)
  // Selected from the gap, both glow and flow together: the copy's dashes keep the same phase as the line's.
  await page.mouse.click((over.x + over.width + to.x) / 2, lineY)
  await page.locator('[data-oa-link-line-bar]').waitFor()
  // An animation has no start time until its first frame.
  const startsOf = () => page.evaluate(key => [`[data-oa-link-line="${key}"]`, `[data-oa-link-line-over-cards="${key}"]`]
    .map(group => document.querySelector(`${group}[data-selected] > path`)?.getAnimations()[0]?.startTime ?? null), lineKey)
  await expect.poll(async () => (await startsOf()).every(start => start !== null)).toBe(true)
  const [lineStart, copyStart] = await startsOf()
  expect(copyStart).toBe(lineStart)
  await page.keyboard.press('Escape')
  // Maximized, no line at all, over the cards or under them, ⌥ held or not.
  await page.keyboard.up('Alt')
  await hoverHead(page, middle)
  await page.mouse.down()
  await page.mouse.up()
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(() => page.locator('[data-oa-canvas][data-oa-maximized]').count()).toBe(1)
  await page.keyboard.down('Alt')
  await expect.poll(() => page.locator('[data-oa-link-lines], [data-oa-link-lines-over-cards]').count()).toBe(0)
  await page.keyboard.up('Alt')
})

const MARK_SHOTS = process.env.OA_LINK_MARK_SHOTS
/** The square around a point compared before and after a mark shows: the outline is well inside it. */
const MARK_PROBE_PX = 8

async function markShot(page: Page, name: string): Promise<void> {
  if (MARK_SHOTS === undefined) return
  mkdirSync(MARK_SHOTS, { recursive: true })
  await page.screenshot({ path: join(MARK_SHOTS, `${name}.png`) })
}

it('draws the open panel\'s outline and the pick marks on their own card, so a card in front hides them (主人 12-19)', async () => {
  const { page } = await openCanvas()
  const { card, target, targetId } = await linkedPair(page)
  const cardId = await card.getAttribute('data-oa-card') ?? ''
  const [sourceAt, targetAt] = [await card.boundingBox(), await target.boundingBox()]
  if (sourceAt === null || targetAt === null) throw new Error('no cards')
  // The target slid left and down under the source, whose middle its left side now runs under.
  await dragHeadBy(page, target, { x: sourceAt.x + sourceAt.width / 2 - targetAt.x, y: 60 })
  // The source in front: focusing a card raises it.
  await hoverHead(page, card)
  await page.mouse.down()
  await page.mouse.up()
  await page.mouse.move(1500, 900)
  const [source, behind] = [await card.boundingBox(), await target.boundingBox()]
  if (source === null || behind === null) throw new Error('no cards')
  expect(behind.x).toBeGreaterThan(source.x)
  expect(behind.x).toBeLessThan(source.x + source.width)
  // On the target's left side, low in the stretch the source covers, clear of the panel under the source's head; and
  // on its right side, out from under the source.
  const coveredY = Math.min(source.y + source.height, behind.y + behind.height) - 40
  const covered = { x: behind.x - MARK_PROBE_PX / 2, y: coveredY, width: MARK_PROBE_PX, height: MARK_PROBE_PX }
  const shown = { x: behind.x + behind.width - MARK_PROBE_PX / 2, y: coveredY, width: MARK_PROBE_PX, height: MARK_PROBE_PX }
  const [coveredBefore, shownBefore] = [await page.screenshot({ clip: covered }), await page.screenshot({ clip: shown })]
  await markShot(page, '01-overlapping')

  await openCardPanel(page, card)
  // Folded, the panel ends above the square looked at under the source; unfolded, its seven rows would cover it.
  await page.locator('[data-oa-link-tab-head]').first().click()
  await expect.poll(async () => {
    const { y, height } = await sizeOf(page, panel)
    return y + height
  }).toBeLessThan(covered.y - 40)
  await page.mouse.move(1500, 900)
  const outline = page.locator(`[data-oa-card="${targetId}"][data-oa-link-mark="panel-target"]`)
  await outline.waitFor()
  // The mark is drawn in a frame after its attribute lands: once it shows where nothing covers it, look under the card.
  const isShownAsBefore = async () => (await page.screenshot({ clip: shown })).equals(shownBefore)
  await expect.poll(isShownAsBefore, { message: 'the outline is drawn where nothing covers it' }).toBe(false)
  await markShot(page, '02-panel-open')
  expect((await page.screenshot({ clip: covered })).equals(coveredBefore), 'the outline shows through the card in front').toBe(true)
  // The outline is the target's own: the source carries no mark.
  expect(await card.getAttribute('data-oa-link-mark')).toBeNull()
  // A status light on the target (出错, 等批准, not focused) does not take the outline off: the mark comes after every
  // status light's rule and weighs as much (审查 0313 link-target-layer 复审).
  const shadowOf = () => outline.evaluate(element => getComputedStyle(element).boxShadow)
  const outlined = await shadowOf()
  // One line over the card's own shadow's two layers: no halo, no glow (主人 12-21).
  expect(outlined).toContain('0px 0px 0px 1px')
  expect(outlined.split('px, ')).toHaveLength(3)
  await outline.evaluate((element) => {
    element.setAttribute('data-oa-status', 'error')
    element.setAttribute('data-oa-status-light', 'glow')
  })
  expect(await shadowOf(), 'a target with a state keeps its outline').toBe(outlined)
  await outline.evaluate((element) => {
    element.removeAttribute('data-oa-status')
    element.removeAttribute('data-oa-status-light')
  })

  // Picking the card code files open into: the target, not under the pointer, is dimmed on its own card too.
  await page.locator('[data-oa-link-tab-head]').first().click()
  await page.locator(`[data-oa-link-scene="${CODE}"]`).click()
  await page.locator(`[data-oa-link-choices="${CODE}"] [data-oa-link-choice="existing"]`).click()
  await page.mouse.move(1500, 900)
  const dim = page.locator(`[data-oa-card="${targetId}"][data-oa-link-mark="pick-dim"]`)
  await dim.waitFor()
  await markShot(page, '03-picking')
  expect(await page.locator(`[data-oa-card="${cardId}"]`).getAttribute('data-oa-link-mark')).toBeNull()
  expect((await page.screenshot({ clip: covered })).equals(coveredBefore), 'the shade shows through the card in front').toBe(true)

  // The pointer on the part of the target the source leaves: the target is outlined. The line is its own shadow, so
  // the source still covers it (审查 0313 link-target-layer).
  await page.mouse.move((source.x + source.width + behind.x + behind.width) / 2, behind.y + behind.height / 2, { steps: 6 })
  const lit = page.locator(`[data-oa-card="${targetId}"][data-oa-link-mark="pick-target"]`)
  await lit.waitFor()
  await lit.locator('[data-oa-link-pick-chip]').waitFor()
  // The mark is drawn in the frame after the attribute lands; two frames on, the picture is the one that stays.
  await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve) }) }))
  await markShot(page, '05-picking-edge')
  expect((await page.screenshot({ clip: covered })).equals(coveredBefore), 'the outline shows through the card in front').toBe(true)
  expect(await isShownAsBefore(), 'the target picked is outlined').toBe(false)
  const picked = await lit.evaluate(element => getComputedStyle(element).boxShadow)
  expect(picked).toContain('0px 0px 0px 1.5px')
  expect(picked.split('px, ')).toHaveLength(3)
  await page.keyboard.press('Escape')
  await expect.poll(() => page.locator(`[data-oa-card="${targetId}"][data-oa-link-mark]`).count()).toBe(0)
  // The other way round: the target focused by the part of its head the source leaves, now in front over the overlap;
  // ⌥ shows the line, and the source's frame stays under the target.
  const head = await target.locator('[data-oa-card-head]').boundingBox()
  if (head === null) throw new Error('no head')
  await page.mouse.click(source.x + source.width + 20, head.y + head.height / 2)
  await page.mouse.move(1500, 900)
  const inFront = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-oa-card]')?.getAttribute('data-oa-card'), {
    x: behind.x + 20, y: coveredY,
  })
  expect(inFront).toBe(targetId)
  await page.keyboard.down('Alt')
  await page.locator('[data-oa-link-lines] g').first().waitFor()
  await markShot(page, '04-target-in-front')
  await page.keyboard.up('Alt')
})
