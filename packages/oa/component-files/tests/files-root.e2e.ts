/**
 * The first row of a file tree, which is its directory's own (目录树规格 2.1), in the whole window (headless, a real Host,
 * real folders): how it opens, stays in sight, takes what is dragged and changes the directory, in a wide and a narrow card.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { ANSWER_TIMEOUT, cardOf, openFilesWindow, rootRowOf, rowOf, type FilesWindow } from '../../component-editor/tests/support/files-window.ts'

const TIMEOUT = 180_000
/** The widths the rows are looked at in. */
const WIDTHS = [440, 260] as const
const SHOTS = process.env.OA_FILES_SHOTS ?? '/tmp/oa-0322-tree-drag/shots'
/** What moves has come to rest by then. */
const SETTLE_MS = 500
const BODY = '[data-files-body]'

interface Tree {
  readonly card: Locator
  readonly root: Locator
  readonly row: (path: string) => Locator
  /** Draw the card this wide. */
  readonly draw: (width: number) => Promise<void>
}

/** A tree with enough in it to scroll. */
async function openTree({ page, probe, project }: FilesWindow): Promise<Tree> {
  const components = join(project, 'src', 'components')
  mkdirSync(components)
  for (let index = 0; index < 30; index += 1) writeFileSync(join(components, `Panel${String(index).padStart(2, '0')}.tsx`), '')
  const { cardId } = await probe.openTree({ directory: project })
  const card = cardOf(page, cardId)
  await rowOf(card, join(project, 'src')).waitFor({ timeout: ANSWER_TIMEOUT })
  return {
    card, root: rootRowOf(card), row: path => rowOf(card, join(project, path)),
    draw: async (width) => {
      await page.addStyleTag({ content: `[data-oa-card="${cardId}"] { width: ${String(width)}px !important; height: 560px !important; }` })
      await page.waitForTimeout(SETTLE_MS)
    },
  }
}

async function shootCard(page: Page, { card }: Tree, name: string): Promise<void> {
  await page.waitForTimeout(SETTLE_MS)
  const box = await card.boundingBox()
  if (box === null) throw new Error('the card is not drawn')
  // A menu may reach out of the card.
  await page.screenshot({ path: join(SHOTS, `${name}.png`), clip: { x: Math.max(0, box.x - 40), y: box.y - 8, width: box.width + 180, height: box.height + 16 } })
}

async function boxOf(target: Locator) {
  const box = await target.boundingBox()
  if (box === null) throw new Error('nothing is drawn there')
  return box
}

async function scrollTo(tree: Tree, top: number): Promise<void> {
  await tree.card.locator(BODY).evaluate((body, to) => { body.scrollTop = to }, top)
}

it('is a row like the others: it opens and closes, is walked to, and is no part of what is selected', { timeout: TIMEOUT }, async () => {
  const window = await openFilesWindow()
  const { page, project, restart } = window
  const tree = await openTree(window)
  const { root, row } = tree
  // Sample both rows in one layout, even while the canvas is still moving the card.
  const measurements = await root.or(row('src')).evaluateAll(([first, child]) => {
    if (!first || !child) throw new Error('Missing root or first directory')
    const a = first.getBoundingClientRect()
    const b = child.getBoundingClientRect()
    return [a.height, b.y - a.y, b.x - a.x].map(Math.round)
  })
  expect(measurements).toEqual([28, 28, 0])
  const indentOf = (target: Locator): Promise<number> => target.evaluate(button => Number.parseFloat(getComputedStyle(button).paddingLeft))
  expect(await indentOf(row('src')) - await indentOf(root)).toBe(14)
  expect(await root.locator('span').first().evaluate(name => getComputedStyle(name).fontWeight)).toBe('600')

  // The keys go to it and from it, and everything selected is without it.
  await row('src').click()
  await page.keyboard.press('Home')
  await expect.poll(() => root.evaluate(button => button === document.activeElement)).toBe(true)
  await page.keyboard.press('Meta+KeyA')
  const selected = (): Promise<string[]> => tree.card.locator('[aria-selected="true"]').evaluateAll(all => all.map(each => each.closest('[data-files-path]')?.getAttribute('data-files-path') ?? ''))
  await expect.poll(async () => (await selected()).length).toBeGreaterThan(5)
  expect(await selected()).not.toContain(project)

  // Its menu is the directory's, with nothing that would change the row itself.
  await root.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '更换目录…' }).waitFor()
  for (const name of ['重命名', '剪切', '移到废纸篓']) expect(await page.getByRole('menuitem', { name }).count()).toBe(0)
  await page.keyboard.press('Escape')

  // Closed, it is all there is, after a restart too; it opens as it was.
  await row('src/components').waitFor({ timeout: ANSWER_TIMEOUT })
  await root.click()
  await expect.poll(() => tree.card.locator('[data-files-path]').count()).toBe(1)
  for (const width of WIDTHS) {
    await tree.draw(width)
    await shootCard(page, tree, `${String(width)}-收起`)
  }
  // The place is written down once the tree has rested.
  await expect.poll(async () => (await window.probe.tabs('openatelier.files'))[0]?.state, { timeout: ANSWER_TIMEOUT }).toMatchObject({ isRootClosed: true })
  await restart()
  await root.waitFor({ timeout: ANSWER_TIMEOUT })
  expect(await tree.card.locator('[data-files-path]').count()).toBe(1)
  await root.click()
  await row('src/components').waitFor({ timeout: ANSWER_TIMEOUT })
})

it('stays in sight with its buttons, above the directories held below it and the search bar', { timeout: TIMEOUT }, async () => {
  const window = await openFilesWindow()
  const { page, probe, project, other } = window
  const tree = await openTree(window)
  const { card, root, row } = tree
  await row('src').click()
  await row('src/components').click()
  await row('src/components/Panel03.tsx').waitFor({ timeout: ANSWER_TIMEOUT })
  const change = card.locator('[data-oa-files-change]')
  for (const width of WIDTHS) {
    await tree.draw(width)
    await scrollTo(tree, 0)
    await shootCard(page, tree, `${String(width)}-平常`)
    const before = await boxOf(root)
    await scrollTo(tree, 14)
    expect(await boxOf(root)).toEqual(before)
    await scrollTo(tree, 300)
    const held = card.locator('[data-files-stuck] button')
    await expect.poll(() => held.allInnerTexts()).toEqual(['src', 'components'])
    expect([await boxOf(root), (await boxOf(held.first())).y]).toEqual([before, before.y + before.height])
    await shootCard(page, tree, `${String(width)}-滚下去`)
    // Both buttons are whole however long the name is, and are pressed while the tree is scrolled.
    for (const button of [change, card.locator('[data-oa-files-search]')]) {
      const { width: wide, height } = await boxOf(button)
      expect([wide, height]).toEqual([24, 24])
    }
    await card.locator('[data-oa-files-search]').click()
    const field = card.locator('[data-files-search]')
    await field.waitFor()
    expect((await boxOf(field)).y).toBeGreaterThan(before.y + before.height)
    await field.fill('Panel1')
    await row('src/components/Panel10.tsx').waitFor({ timeout: ANSWER_TIMEOUT })
    expect(await boxOf(root)).toEqual(before)
    await shootCard(page, tree, `${String(width)}-搜索开着`)
    await page.keyboard.press('Escape')
    await field.waitFor({ state: 'detached' })
    // The keyboard is on a row again, not on all that scrolls; nor is there a ring around that once it is pressed beside the rows.
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-files-path]') !== null)).toBe(true)
    await card.locator(BODY).evaluate((body: HTMLElement) => { body.focus() })
    expect(await card.locator(BODY).evaluate(body => [body === document.activeElement, getComputedStyle(body).outlineStyle])).toEqual([true, 'none'])
  }

  // The button changes the directory: by a menu once there is another to go back to.
  const [tab] = await probe.tabs('openatelier.files')
  await probe.setDirectory(tab?.id ?? '', other)
  await row('src').waitFor({ state: 'detached' })
  for (const width of WIDTHS) {
    await tree.draw(width)
    await change.click()
    const menu = page.getByRole('menu')
    await menu.waitFor()
    await shootCard(page, tree, `${String(width)}-菜单开着`)
    const [button, list] = [await boxOf(change), await boxOf(menu)]
    // In the narrow card, which is at the window's edge, the menu has no room to end where the button does.
    if (width === WIDTHS[0]) expect(button.x + button.width - list.x - list.width).toBeCloseTo(0, 0)
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
  }
  await change.click()
  await page.keyboard.press('Enter')
  await row('src').waitFor({ timeout: ANSWER_TIMEOUT })
  // Another directory starts open, and so does one come back to.
  expect(await root.getAttribute('aria-expanded')).toBe('true')
  await root.click()
  await row('src').waitFor({ state: 'detached' })
  await probe.setDirectory(tab?.id ?? '', other)
  await rowOf(card, join(other, 'only.md')).waitFor({ timeout: ANSWER_TIMEOUT })
  await probe.setDirectory(tab?.id ?? '', project)
  await row('src').waitFor({ timeout: ANSWER_TIMEOUT })

  // What is pressed in the menu is not for what is selected in the tree, and Escape closes the menu alone.
  await row('src').click()
  await card.locator('[data-oa-files-search]').click()
  await change.click()
  await page.getByRole('menu').waitFor()
  await page.keyboard.press('Meta+Backspace')
  await page.keyboard.press('Meta+KeyX')
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
  await page.waitForTimeout(SETTLE_MS)
  expect([existsSync(join(project, 'src')), await card.locator('[data-oa-files-notice]').count()]).toEqual([true, 0])
  expect(await card.locator('[data-files-search]').count()).toBe(1)
})

it('takes what is dragged onto it into the directory, and cannot be dragged', { timeout: TIMEOUT }, async () => {
  const window = await openFilesWindow()
  const { page, project } = window
  const tree = await openTree(window)
  const { card, root, row } = tree
  await row('src').click()
  await row('src/main.ts').waitFor({ timeout: ANSWER_TIMEOUT })
  const words = page.locator('[data-oa-files-drag]')
  const dragToRoot = async (from: Locator): Promise<void> => {
    const [start, end] = [await boxOf(from), await boxOf(root)]
    await page.mouse.move(start.x + 60, start.y + 14)
    await page.mouse.down()
    await page.mouse.move(start.x + 68, start.y + 18, { steps: 2 })
    await page.mouse.move(end.x + 90, end.y + 12, { steps: 6 })
    await page.mouse.move(end.x + 91, end.y + 12)
  }
  for (const width of WIDTHS) {
    await tree.draw(width)
    await dragToRoot(row('src/main.ts'))
    await expect.poll(() => words.textContent()).toBe('main.ts移动到「工作 目录」')
    expect(await card.locator('[data-files-drop="into"]').count()).toBe(1)
    await shootCard(page, tree, `${String(width)}-拖到根这一行`)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect.poll(() => words.count()).toBe(0)
  }
  await dragToRoot(row('src/main.ts'))
  await page.mouse.up()
  await row('main.ts').waitFor({ timeout: ANSWER_TIMEOUT })
  expect([existsSync(join(project, 'main.ts')), existsSync(join(project, 'src', 'main.ts'))]).toEqual([true, false])

  const { x, y } = await boxOf(root)
  await page.mouse.move(x + 60, y + 14)
  await page.mouse.down()
  await page.mouse.move(x + 80, y + 80, { steps: 6 })
  expect(await words.count()).toBe(0)
  await page.mouse.up()
})

it('says that the directory was not changed until that is put away, or another is shown', { timeout: TIMEOUT }, async () => {
  const window = await openFilesWindow()
  const { page, probe, project, other } = window
  const tree = await openTree(window)
  const { card, row } = tree
  const [tab] = await probe.tabs('openatelier.files')
  await probe.setDirectory(tab?.id ?? '', other)
  await row('src').waitFor({ state: 'detached' })
  // The Host refuses to write to a tab it does not know.
  const refusing = '**/*'
  await page.route(refusing, async (route) => {
    const said = route.request().postData()
    await (said?.includes('"component-state"') === true && tab !== undefined ? route.continue({ postData: said.replaceAll(tab.id, 'nobody') }) : route.fallback())
  })
  const notice = card.getByRole('alert')
  const change = async (): Promise<void> => {
    await card.locator('[data-oa-files-change]').click()
    await page.getByRole('menu').getByText(project.split('/').at(-1) ?? '').click()
  }
  await change()
  await notice.waitFor({ timeout: ANSWER_TIMEOUT })
  await tree.draw(280)
  await shootCard(page, tree, '57-换目录失败')
  await card.locator('[data-oa-files-notice-close]').click()
  await expect.poll(() => notice.count()).toBe(0)
  await change()
  await notice.waitFor({ timeout: ANSWER_TIMEOUT })
  await page.unroute(refusing)
  await change()
  await row('src').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(await notice.count()).toBe(0)
  await card.locator('[data-oa-files-search]').click()
  await card.locator('[data-files-search]').fill('Panel1')
  await card.locator('[data-files-exclude-toggle]').click()
  await card.locator('[data-files-excluded]').fill('Panel10.tsx, *.md')
  await row('src/components/Panel11.tsx').waitFor({ timeout: ANSWER_TIMEOUT })
  await row('src/components/Panel10.tsx').waitFor({ state: 'detached' })
  await shootCard(page, tree, '56-窄卡280')
})
