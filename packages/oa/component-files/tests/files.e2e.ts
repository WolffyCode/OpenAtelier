/**
 * The file tree in the whole window (headless, a real Host, real folders): opened empty from the grid, given a folder
 * and another, files opened from it, two trees apart, the search, changes made by others, a card out of sight and a
 * restart; and `ctx.files` called as another plugin would.
 */
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import {
  ANSWER_TIMEOUT, askForAnother, cardOf, newCardAt, openFilesWindow, rootRowOf, rowOf, shoot,
} from '../../component-editor/tests/support/files-window.ts'
import { chooseByPath } from '../../file-picker/tests/support/pick.ts'

const TIMEOUT = 180_000
/** A spot on the empty canvas, clear of the bars. */
const BLANK = { x: 300, y: 300 }
const TREE = '[data-oa-files]'
const CHOOSE = '[data-oa-files-choose]'
const SEARCH = '[data-oa-files-search]'
/** Material's tables, by a path the type check does not follow: they belong to the client's side of it. */
const MATERIAL = join(import.meta.dirname, '../../ui-brand/src/client/file-icons/material-icons.ts')

/** The kinds a card's grid offers, by name. */
async function offered(card: Locator): Promise<string[]> {
  return card.locator('[data-oa-grid] button[data-kind]').evaluateAll(tiles => tiles.map(tile => tile.textContent ?? ''))
}

/** Open a file tree the way a person does: a new card, then its tile. */
async function newTree(page: Page): Promise<Locator> {
  const card = await newCardAt(page, BLANK)
  await card.locator('[data-oa-grid] button[data-kind="openatelier.files"]').click()
  await card.locator(TREE).waitFor()
  return card
}

/** The names of the rows drawn below the directory's own, in their order. */
async function names(tree: Locator): Promise<string[]> {
  return tree.locator('[data-files-body] [data-files-entry] > div > :first-child').allInnerTexts()
}

/** The path of the row the keyboard is on. */
async function focusedPath(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.closest('[data-files-path]')?.getAttribute('data-files-path') ?? null)
}

it('opens empty from the grid, which offers no file, and shows the folder chosen, then another', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other } = await openFilesWindow()
  const card = await newCardAt(page, BLANK)
  const kinds = await offered(card)
  expect(kinds).toContain('目录树')
  expect(kinds).not.toContain('文件')
  await shoot(page, '01-宫格')
  await card.locator('[data-oa-grid] button[data-kind="openatelier.files"]').click()
  await card.getByRole('heading', { name: '打开一个文件夹' }).waitFor()
  expect(await card.locator(CHOOSE).innerText()).toBe('选择文件夹…')
  // Nothing was opened before, so nothing is listed; there is no tree to search either.
  expect(await card.getByText('最近打开的').count()).toBe(0)
  expect(await card.locator(SEARCH).count()).toBe(0)
  await shoot(page, '02-空目录树')
  await card.locator(CHOOSE).click()
  await page.getByRole('dialog').waitFor()
  await shoot(page, '03-选目录')
  await chooseByPath(page, project)
  await expect.poll(() => rootRowOf(card).innerText()).toBe('工作 目录')
  expect(await rootRowOf(card).getAttribute('title')).toBe(project)
  await rowOf(card, join(project, 'readme.md')).waitFor()
  await shoot(page, '04-选好目录')
  const [tab] = await probe.tabs('openatelier.files')
  expect(tab?.state).toEqual({ directory: project })
  await askForAnother(page, card)
  await chooseByPath(page, other)
  await rowOf(card, join(other, 'only.md')).waitFor()
  expect(await names(card)).toEqual(['only.md'])
  // Neither the canvas's menu nor a card's offers the kind; only the tree does what it says.
  await page.mouse.click(1200, 700, { button: 'right' })
  await page.getByRole('menu').waitFor()
  expect((await page.getByRole('menuitem').allInnerTexts()).filter(item => item.trim() === '文件')).toEqual([])
  await page.keyboard.press('Escape')
})

/** Drag a card's edge until the card is this wide or high, with ⌘ held so it does not snap. */
async function resizeTo(page: Page, card: Locator, edge: 'e' | 's', size: number): Promise<void> {
  const side = edge === 'e' ? 'width' : 'height'
  const box = await card.boundingBox()
  const handle = await card.locator(`[data-edge="${edge}"]`).boundingBox()
  if (box === null || handle === null) throw new Error('No card edge')
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }
  const by = size - box[side]
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.keyboard.down('Meta')
  await page.mouse.move(from.x + (edge === 'e' ? by : 0), from.y + (edge === 's' ? by : 0), { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await expect.poll(async () => Math.round((await card.boundingBox())?.[side] ?? 0)).toBe(size)
}

it('keeps the empty page whole in a wide, a narrow and a low card, with the folders opened last', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other } = await openFilesWindow()
  const opened = await probe.openTree({ directory: other })
  await probe.setDirectory(opened.tabId, project)
  await cardOf(page, opened.cardId).getByRole('button', { name: 'Close card' }).or(cardOf(page, opened.cardId).getByRole('button', { name: '关闭卡片' })).click()
  const card = await newTree(page)
  const button = card.locator(CHOOSE)
  const listed = card.locator('[data-oa-files-empty] li')
  expect(await listed.count()).toBe(2)
  expect(await listed.first().innerText()).toContain('刚刚')
  /** Whether the button is in sight, and nothing reaches past a side of the page or lies over what is beside it. */
  const isWhole = () => card.locator('[data-oa-files-empty]').evaluate((element) => {
    const page = element.getBoundingClientRect()
    const choose = element.querySelector('[data-oa-files-choose]')!.getBoundingClientRect()
    const rows = [...element.querySelectorAll('li > button:first-child')].map(row => [...row.children].map(part => part.getBoundingClientRect()))
    return {
      isButtonInSight: choose.top >= page.top && choose.bottom <= page.bottom,
      isWithinSides: element.scrollWidth <= element.clientWidth,
      isInOrder: rows.every(parts => parts.every((part, index) => index === 0 || part.left >= parts[index - 1]!.right - 0.5)),
    }
  })
  const whole = { isButtonInSight: true, isWithinSides: true, isInOrder: true }
  for (const { name, edge, size } of [
    { name: '宽440', edge: 'e', size: 440 }, { name: '宽260', edge: 'e', size: 260 }, { name: '很矮', edge: 's', size: 180 },
  ] as const) {
    await resizeTo(page, card, edge, size)
    await page.mouse.move(1500, 900)
    expect(await isWhole()).toEqual(whole)
    await shoot(page, `空白页-${name}`)
  }
  await button.click()
  await page.getByRole('dialog').waitFor()
})

it('opens each file pressed in one card, once, and marks the one in front', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const tree = await newTree(page)
  await tree.locator(CHOOSE).click()
  await chooseByPath(page, project)
  await rowOf(tree, join(project, 'readme.md')).click()
  await expect.poll(() => probe.tabs('openatelier.editor'), { timeout: ANSWER_TIMEOUT }).toHaveLength(1)
  const [first] = await probe.tabs('openatelier.editor')
  await page.getByRole('heading', { name: '说明标题' }).waitFor()
  await rowOf(tree, join(project, 'src')).click()
  await rowOf(tree, join(project, 'src', 'main.ts')).click()
  await rowOf(tree, join(project, 'notes.txt')).click()
  await expect.poll(async () => (await probe.tabs('openatelier.editor')).map(tab => tab.state.path), { timeout: ANSWER_TIMEOUT })
    .toEqual([join(project, 'readme.md'), join(project, 'src', 'main.ts'), join(project, 'notes.txt')])
  expect(new Set((await probe.tabs('openatelier.editor')).map(tab => tab.cardId)).size).toBe(1)
  await expect.poll(() => rowOf(tree, join(project, 'notes.txt')).getAttribute('aria-current')).toBe('true')
  await shoot(page, '05-连点三个文件')
  // The first file again: its tab comes forward, and its row is the marked one.
  await rowOf(tree, join(project, 'readme.md')).click()
  await expect.poll(() => rowOf(tree, join(project, 'readme.md')).getAttribute('aria-current')).toBe('true')
  expect(await tree.locator('[aria-current="true"]').count()).toBe(1)
  expect(await probe.tabs('openatelier.editor')).toHaveLength(3)
  expect(await probe.currentFile()).toBe(join(project, 'readme.md'))
  await cardOf(page, first?.cardId ?? '').getByRole('heading', { name: '说明标题' }).waitFor()
})

it('keeps two trees apart, and both after a restart', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other, restart } = await openFilesWindow()
  const first = await probe.openTree({ directory: project })
  const second = await probe.openTree({ directory: project })
  const [left, right] = [cardOf(page, first.cardId), cardOf(page, second.cardId)]
  await rowOf(left, join(project, 'src')).click()
  await rowOf(left, join(project, 'src', 'main.ts')).waitFor()
  await rowOf(right, join(project, 'src')).waitFor()
  expect(await rowOf(right, join(project, 'src')).getAttribute('aria-expanded')).toBe('false')
  await expect(probe.setDirectory(second.tabId, other)).resolves.toEqual({ status: 'changed' })
  await rowOf(right, join(other, 'only.md')).waitFor()
  await rowOf(left, join(project, 'src', 'main.ts')).waitFor()
  await shoot(page, '06-两个目录树')
  await page.waitForTimeout(1000)
  await restart()
  await rowOf(left, join(project, 'readme.md')).waitFor({ timeout: ANSWER_TIMEOUT })
  await rowOf(right, join(other, 'only.md')).waitFor({ timeout: ANSWER_TIMEOUT })
})

it('finds files in folders never opened, and follows what others change', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const { cardId } = await probe.openTree({ directory: project })
  const tree = cardOf(page, cardId)
  await rowOf(tree, join(project, 'readme.md')).waitFor()
  await tree.locator(SEARCH).click()
  // The keyboard is in the field at once.
  await page.keyboard.insertText('深处')
  await rowOf(tree, join(project, 'src', '深 一层', '深处.md')).waitFor({ timeout: ANSWER_TIMEOUT })
  await shoot(page, '07-搜索')
  await page.keyboard.press('Escape')
  await rowOf(tree, join(project, 'readme.md')).waitFor()
  writeFileSync(join(project, '新来的.md'), '')
  await rowOf(tree, join(project, '新来的.md')).waitFor({ timeout: ANSWER_TIMEOUT })
  rmSync(join(project, '新来的.md'))
  await rowOf(tree, join(project, '新来的.md')).waitFor({ state: 'detached', timeout: ANSWER_TIMEOUT })
})

it('comes back as it was left after its tab was behind another', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  for (let index = 0; index < 60; index += 1) mkdirSync(join(project, `folder-${String(index).padStart(2, '0')}`))
  const { cardId, tabId } = await probe.openTree({ directory: project })
  const card = cardOf(page, cardId)
  await rowOf(card, join(project, 'src')).click()
  await rowOf(card, join(project, 'src', 'main.ts')).waitFor()
  const scroller = card.locator('[data-files-body]')
  await scroller.evaluate((element) => { element.scrollTop = 300 })
  await page.waitForTimeout(200)
  const behind = await probe.openTree({ cardId })
  await card.getByRole('heading', { name: '打开一个文件夹' }).waitFor()
  // The tree is not drawn at all now.
  expect(await card.locator('[data-files-body]').count()).toBe(0)
  expect((await probe.tabs('openatelier.files')).map(tab => tab.id).toSorted()).toEqual([tabId, behind.tabId].toSorted())
  await card.getByRole('tab').first().click()
  await rowOf(card, join(project, 'src', 'main.ts')).waitFor({ state: 'attached' })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(300)
})

it('is walked with the keyboard, which stays in the tree when Space opens a file', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const { cardId } = await probe.openTree({ directory: project })
  const tree = cardOf(page, cardId)
  await rowOf(tree, join(project, 'src')).click()
  await rowOf(tree, join(project, 'src', 'main.ts')).waitFor()
  await page.keyboard.press('ArrowLeft')
  await rowOf(tree, join(project, 'src', 'main.ts')).waitFor({ state: 'detached' })
  await page.keyboard.press('ArrowRight')
  await rowOf(tree, join(project, 'src', 'main.ts')).waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => focusedPath(page)).toBe(join(project, 'src', 'main.ts'))
  await page.keyboard.press('Space')
  await expect.poll(() => probe.currentFile(), { timeout: ANSWER_TIMEOUT }).toBe(join(project, 'src', 'main.ts'))
  await expect.poll(() => focusedPath(page)).toBe(join(project, 'src', 'main.ts'))
  // Typing a name goes to it; Shift takes the rows between.
  await page.keyboard.type('no')
  await expect.poll(() => focusedPath(page)).toBe(join(project, 'notes.txt'))
  await page.keyboard.press('Shift+ArrowDown')
  await page.keyboard.press('Shift+ArrowDown')
  await expect.poll(() => tree.locator('[data-files-entry]:has([class*="picked"])').count()).toBe(3)
  await shoot(page, '09-键盘多选')
})

it('answers a right click on a file, on several, on a folder and beside the rows', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  // The computer's clipboard is not written: the page's own stands for it.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (text: string) => { Object.assign(window, { oaWritten: text }); return Promise.resolve() } } })
  })
  const { cardId } = await probe.openTree({ directory: project })
  const tree = cardOf(page, cardId)
  await rowOf(tree, join(project, 'readme.md')).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '拷贝相对路径' }).waitFor()
  await shoot(page, '10-右键文件')
  await page.getByRole('menuitem', { name: '拷贝相对路径' }).click()
  await expect.poll(() => page.evaluate(() => (window as { oaWritten?: string }).oaWritten)).toBe('readme.md')
  // The same by key; the web adds nothing to a key that has ⌥ already.
  await page.keyboard.press('Meta+Alt+KeyC')
  await expect.poll(() => page.evaluate(() => (window as { oaWritten?: string }).oaWritten)).toBe(join(project, 'readme.md'))
  await page.keyboard.press('Meta+Alt+Shift+KeyC')
  await expect.poll(() => page.evaluate(() => (window as { oaWritten?: string }).oaWritten)).toBe('readme.md')
  await rowOf(tree, join(project, 'notes.txt')).click({ modifiers: ['Meta'] })
  await rowOf(tree, join(project, 'notes.txt')).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '拷贝 2 个路径' }).waitFor()
  await shoot(page, '11-右键多选')
  await page.keyboard.press('Escape')
  await rowOf(tree, join(project, 'src')).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '在访达中显示' }).waitFor()
  await shoot(page, '12-右键文件夹')
  await page.keyboard.press('Escape')
  const body = await tree.locator('[data-files-body]').boundingBox()
  await page.mouse.click((body?.x ?? 0) + 40, (body?.y ?? 0) + (body?.height ?? 0) - 8, { button: 'right' })
  await page.getByRole('menuitem', { name: '显示选项' }).hover()
  await shoot(page, '13-右键空白处')
  await page.getByRole('menuitemradio', { name: '紧凑文件夹' }).waitFor()
  await page.getByRole('menuitem', { name: '排序方式' }).hover()
  await page.getByRole('menuitemradio', { name: '倒序' }).waitFor()
  await shoot(page, '16-排序方式')
  await page.getByRole('menuitemradio', { name: '倒序' }).click()
  await expect.poll(async () => (await names(tree)).slice(0, 2)).toEqual(['src', 'square.png'])
  await page.mouse.click((body?.x ?? 0) + 40, (body?.y ?? 0) + (body?.height ?? 0) - 8, { button: 'right' })
  await page.getByRole('menuitem', { name: '显示选项' }).waitFor()
  expect(await page.getByRole('menuitem', { name: '文件图标' }).count()).toBe(0)
})

it('asks before it opens more than ten files, and is told where to look for another folder by key', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  for (let index = 0; index < 8; index += 1) writeFileSync(join(project, `more-${String(index)}.txt`), '')
  const { cardId } = await probe.openTree({ directory: project })
  const tree = cardOf(page, cardId)
  await rowOf(tree, join(project, 'readme.md')).click()
  await expect.poll(() => probe.tabs('openatelier.editor'), { timeout: ANSWER_TIMEOUT }).toHaveLength(1)
  await rowOf(tree, join(project, 'readme.md')).click({ modifiers: ['Meta'] })
  await page.keyboard.press('Meta+KeyA')
  await page.keyboard.press('Meta+ArrowDown')
  const question = page.getByText(/打开 \d+ 个文件？/u)
  await question.waitFor()
  await shoot(page, '17-打开很多先问')
  await page.keyboard.press('Escape')
  await question.waitFor({ state: 'detached' })
  expect(await probe.tabs('openatelier.editor')).toHaveLength(1)
  // On the web the key has ⌥ too, as a browser keeps ⌘O.
  await page.keyboard.press('Meta+Alt+KeyO')
  await page.locator('[data-oa-file-picker]').waitFor()
})

it('says what is special about an entry: joined folders, links, hidden, read-only and closed ones', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  mkdirSync(join(project, 'java', 'com', 'example'), { recursive: true })
  writeFileSync(join(project, 'java', 'com', 'example', 'App.java'), '')
  writeFileSync(join(project, '.env'), '')
  writeFileSync(join(project, 'locked.txt'), '', { mode: 0o444 })
  mkdirSync(join(project, 'closed'))
  symlinkSync(join(project, 'src'), join(project, 'link-to-src'))
  symlinkSync(join(project, 'nowhere'), join(project, 'broken'))
  chmodSync(join(project, 'closed'), 0)
  try {
    const { cardId } = await probe.openTree({ directory: project })
    const tree = cardOf(page, cardId)
    const joined = rowOf(tree, join(project, 'java', 'com', 'example'))
    await joined.waitFor({ timeout: ANSWER_TIMEOUT })
    expect((await joined.innerText()).replaceAll('\n', '')).toBe('java/com/example')
    await joined.click()
    await rowOf(tree, join(project, 'java', 'com', 'example', 'App.java')).waitFor()
    await rowOf(tree, join(project, '.env')).waitFor()
    await rowOf(tree, join(project, 'locked.txt')).locator('[title="只读"]').waitFor()
    await rowOf(tree, join(project, 'closed')).click()
    await tree.locator('[data-files-row="failed"]').waitFor()
    await shoot(page, '14-特殊的行')
  } finally {
    chmodSync(join(project, 'closed'), 0o755)
  }
})

it('draws only the rows in sight of a large folder, reaches its end, and is where it was after a restart', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, restart } = await openFilesWindow()
  const count = 3000
  mkdirSync(join(project, 'many'))
  for (let index = 0; index < count; index += 1) writeFileSync(join(project, 'many', `file-${String(index).padStart(4, '0')}.ts`), '')
  const { cardId } = await probe.openTree({ directory: project })
  const tree = cardOf(page, cardId)
  await rowOf(tree, join(project, 'many')).click()
  await rowOf(tree, join(project, 'many', 'file-0000.ts')).waitFor({ timeout: ANSWER_TIMEOUT })
  // The rest of the listing comes after its first page, far below what is in sight.
  const scroller = tree.locator('[data-files-body]')
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight), { timeout: ANSWER_TIMEOUT }).toBeGreaterThan(count * 20)
  expect(await tree.locator('[data-files-entry]').count()).toBeLessThan(150)
  await page.keyboard.type('file-2500')
  await expect.poll(() => focusedPath(page)).toBe(join(project, 'many', 'file-2500.ts'))
  await shoot(page, '15-三千个文件')
  const scrolled = await scroller.evaluate(element => element.scrollTop)
  expect(scrolled).toBeGreaterThan(count * 10)
  await page.waitForTimeout(1500)
  await restart()
  await rowOf(tree, join(project, 'many', 'file-2500.ts')).waitFor({ timeout: ANSWER_TIMEOUT })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(scrolled)
})

it('draws the icon a name has in its folder, also in a compact row, and those of names only a language tells', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const root = join(project, 'icons')
  const github = join(root, '.github', 'workflows')
  const plain = join(root, 'workflows')
  for (const folder of [github, plain]) {
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'ci.yml'), '')
  }
  const names = ['app.service', 'paper.tex', 'solve.m', 'nothing-known']
  for (const name of names) writeFileSync(join(root, name), '')
  const { cardId } = await probe.openTree({ directory: root })
  const tree = cardOf(page, cardId)
  const { MATERIAL_ICONS } = await import(MATERIAL) as { readonly MATERIAL_ICONS: string }
  const { icons } = JSON.parse(MATERIAL_ICONS) as { readonly icons: Readonly<Record<string, string>> }
  const draws = (path: string, icon: string) => expect.poll(async () => (
    decodeURIComponent(await rowOf(tree, path).locator('img[data-file-icon]').getAttribute('src') ?? '')
  ), { timeout: ANSWER_TIMEOUT, message: path }).toBe(`data:image/svg+xml,${icons[icon] ?? ''}`)
  await draws(github, 'folder-gh-workflows')
  expect(await rowOf(tree, github).textContent()).toBe('.github/workflows')
  await draws(plain, 'folder')
  for (const [at, icon] of ['systemd', 'tex', 'objective-c', 'file'].entries()) await draws(join(root, names[at] ?? ''), icon)
  await rowOf(tree, github).click()
  await draws(github, 'folder-gh-workflows-open')
  await shoot(page, '40-按上级的图标')
})

it('is called without the interface: empty or at a folder, in the card named, moved, heard of, and refused', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other } = await openFilesWindow()
  const empty = await probe.openTree()
  expect(await probe.tree(empty.tabId)).toEqual({ tabId: empty.tabId })
  await probe.watch('files', empty.tabId)
  await expect(probe.setDirectory(empty.tabId, project)).resolves.toEqual({ status: 'changed' })
  await rowOf(cardOf(page, empty.cardId), join(project, 'readme.md')).waitFor()
  expect((await probe.heard()).map(snapshot => snapshot?.directory)).toEqual([project])
  await expect(probe.openTree({ directory: other, cardId: empty.cardId })).resolves.toMatchObject({ status: 'opened', cardId: empty.cardId })
  await rowOf(cardOf(page, empty.cardId), join(other, 'only.md')).waitFor()
  // The first tab is behind now, and moves all the same.
  await expect(probe.setDirectory(empty.tabId, other)).resolves.toEqual({ status: 'changed' })
  expect(await probe.tree(empty.tabId)).toEqual({ tabId: empty.tabId, directory: other })
  await expect(probe.openTree({ directory: 'src' })).resolves.toEqual({ status: 'rejected', reason: 'relative-directory' })
  await expect(probe.openTree({ cardId: 'gone' })).resolves.toEqual({ status: 'rejected', reason: 'no-card' })
  await expect(probe.setDirectory('gone', other)).resolves.toEqual({ status: 'rejected', reason: 'no-tab' })
  // A folder that is not there opens, and says so.
  const missing = await probe.openTree({ directory: join(project, '没有') })
  await cardOf(page, missing.cardId).locator('[data-files-row="failed"]').waitFor({ timeout: ANSWER_TIMEOUT })
  await shoot(page, '08-目录不存在')
})
