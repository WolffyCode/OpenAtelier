/**
 * Dragging, pasting from other programs, bringing folders together, colors and an empty tab, in the whole window
 * (headless, a real Host, real folders). What only the desktop application can do stands in the page as a list of what it
 * was asked: no file leaves the window, and nobody's clipboard is touched.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { ANSWER_TIMEOUT, cardOf, newCardAt, openFilesWindow, rootRowOf, rowOf, shoot } from '../../component-editor/tests/support/files-window.ts'

const TIMEOUT = 180_000
const NOTICE = '[data-oa-files-notice]'
const WORDS = '[data-oa-files-drag]'
const names = (folder: string): string[] => readdirSync(folder).toSorted()

interface Point { readonly x: number; readonly y: number }

async function middleOf(target: Locator): Promise<Point> {
  const box = await target.boundingBox()
  if (box === null) throw new Error('nothing is drawn there')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** Take hold of a row and move to a place, without letting go. */
async function dragTo(page: Page, from: Locator, to: Point): Promise<void> {
  const start = await middleOf(from)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + 8, start.y + 4, { steps: 2 })
  await page.mouse.move(to.x, to.y, { steps: 6 })
  // The page is told where a drag is only once it moves on from there.
  await page.mouse.move(to.x + 1, to.y)
}

/** Move what is dragged over a row. */
async function hover(page: Page, row: Locator): Promise<void> {
  const { x, y } = await middleOf(row)
  await page.mouse.move(x, y, { steps: 3 })
  await page.mouse.move(x + 1, y)
}

/** Files another program holds, with the places the desktop application would tell. */
interface Theirs { readonly path: string; readonly type?: string; readonly base64?: string }

/** Let another program's files go over a place, or paste them, as the system would. */
async function bring(target: Locator, kind: 'dragover' | 'drop' | 'paste', files: readonly Theirs[]): Promise<void> {
  await target.evaluate((element, { eventKind, brought }) => {
    const transfer = new DataTransfer()
    const paths = new Map<File, string>()
    for (const { path, type = '', base64 = '' } of brought) {
      const file = new File([Uint8Array.from(atob(base64), letter => letter.charCodeAt(0))], path.split('/').at(-1) || 'image.png', { type })
      transfer.items.add(file)
      paths.set(file, path)
    }
    // Each reading of the transfer makes its files anew, so they are known by their names.
    Object.assign(window, { __DSH_HOST_PATHS__: { pathFor: (file: File) => [...paths].find(([known]) => known.name === file.name)?.[1] ?? '' } })
    const box = element.getBoundingClientRect()
    const at = { clientX: box.x + 40, clientY: box.y + box.height / 2 }
    const event = eventKind === 'paste'
      ? new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
      : new DragEvent(eventKind, { dataTransfer: transfer, bubbles: true, cancelable: true, ...at })
    element.dispatchEvent(event)
  }, { eventKind: kind, brought: files })
}

it('drags within a tree and to another card, says what letting go does, and opens a folder rested on', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other } = await openFilesWindow()
  mkdirSync(join(other, 'inbox'))
  const from = await probe.openTree({ directory: project })
  const to = await probe.openTree({ directory: other })
  const [left, right] = [cardOf(page, from.cardId), cardOf(page, to.cardId)]
  const [mine, theirs] = [(name: string) => rowOf(left, join(project, name)), (name: string) => rowOf(right, join(other, name))]
  await theirs('inbox').waitFor()
  await dragTo(page, mine('notes.txt'), await middleOf(mine('src')))
  await expect.poll(() => page.locator(WORDS).textContent()).toBe('notes.txt移动到「src」')
  // Rested on, the folder opens.
  await mine('src/main.ts').waitFor({ timeout: ANSWER_TIMEOUT })
  await shoot(page, '40-拖到文件夹')
  await page.keyboard.down('Alt')
  await hover(page, mine('src'))
  await expect.poll(() => page.locator(WORDS).textContent()).toBe('notes.txt拷贝到「src」')
  await page.keyboard.up('Alt')
  await hover(page, mine('readme.md'))
  await expect.poll(() => page.locator(WORDS).textContent()).toBe('notes.txt已经在这里')
  await shoot(page, '41-拖回原处')
  await hover(page, mine('src'))
  await page.mouse.up()
  await mine('src/notes.txt').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(await page.locator(WORDS).count()).toBe(0)
  expect(existsSync(join(project, 'notes.txt'))).toBe(false)

  // What was moved is still selected. Two at once to the other card, beside its rows: its directory takes them.
  await mine('data.csv').click({ modifiers: ['Meta'] })
  const body = await right.locator('[data-files-body]').boundingBox()
  await dragTo(page, mine('data.csv'), { x: (body?.x ?? 0) + 100, y: (body?.y ?? 0) + (body?.height ?? 0) - 40 })
  await expect.poll(() => page.locator(WORDS).textContent()).toBe('2 项移动到「other」')
  await shoot(page, '42-拖到另一张卡')
  await page.mouse.up()
  await expect.poll(() => names(other), { timeout: ANSWER_TIMEOUT }).toEqual(['data.csv', 'inbox', 'notes.txt', 'only.md'])
  await right.locator(NOTICE).getByRole('button', { name: '撤销' }).click()
  await expect.poll(() => names(other), { timeout: ANSWER_TIMEOUT }).toEqual(['inbox', 'only.md'])
  // Escape lets go of nothing.
  await dragTo(page, mine('readme.md'), await middleOf(mine('src')))
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect.poll(() => page.locator(WORDS).count()).toBe(0)
  expect(existsSync(join(project, 'readme.md'))).toBe(true)
})

declare global {
  interface Window {
    /** What the page last asked the desktop application to drag. */
    __oaDragged?: readonly string[]
  }
}

/** Stand in for the desktop application, which has the system drag files and says nothing of what became of them. */
async function standInForTheDesktop(page: Page): Promise<void> {
  await page.evaluate(() => {
    const startDrag = (paths: readonly string[]): void => { window.__oaDragged = paths }
    Object.assign(window, { dshDesktop: { hostFiles: { startDrag, paste: () => {} } } })
  })
}

/** What the page hears as a drag leaves the window, or comes into it over a row. */
async function cross(row: Locator, kind: 'dragenter' | 'dragleave'): Promise<void> {
  await row.evaluate((element, type) => {
    element.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, relatedTarget: null }))
  }, kind)
}

it('knows its own drag until it leaves the window, and by its files after that', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other } = await openFilesWindow()
  const { cardId } = await probe.openTree({ directory: project })
  const row = (name: string): Locator => rowOf(cardOf(page, cardId), join(project, name))
  await row('src').waitFor()
  await standInForTheDesktop(page)
  const words = (): Promise<string | null> => page.locator(WORDS).textContent()
  /** Take hold of a file, which the system drags from there on. */
  const take = async (name: string): Promise<void> => {
    await dragTo(page, row(name), await middleOf(row('src')))
    await expect.poll(() => page.evaluate(() => window.__oaDragged)).toEqual([join(project, name)])
    await cross(row(name), 'dragenter')
  }
  const theirs = [{ path: join(other, 'only.md') }]

  // Within the window: its name, and what is refused before it is let go.
  await take('notes.txt')
  await bring(row('src'), 'dragover', [{ path: join(project, 'notes.txt') }])
  await expect.poll(words).toBe('notes.txt移动到「src」')
  await bring(row('readme.md'), 'dragover', [{ path: join(project, 'notes.txt') }])
  await expect.poll(words).toBe('notes.txt已经在这里')

  // Let go over another program, which the page is not told; what comes next is another file.
  await cross(row('src'), 'dragleave')
  await cross(row('src'), 'dragenter')
  await bring(row('src'), 'dragover', theirs)
  await expect.poll(words).toBe('1 项放到「src」')
  await bring(row('readme.md'), 'dragover', theirs)
  await expect.poll(words).toBe('1 项放到「工作 目录」')
  expect(await cardOf(page, cardId).locator('[data-files-root-row] [data-files-drop="into"]').count()).toBe(1)
  await bring(row('readme.md'), 'drop', theirs)
  await row('only.md').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(existsSync(join(other, 'only.md'))).toBe(true)

  // The same file again, from the other program: the pointer was over this window in between with nothing held.
  await page.mouse.up()
  await take('notes.txt')
  await cross(row('src'), 'dragleave')
  await page.mouse.up()
  await hover(page, row('readme.md'))
  await cross(row('src'), 'dragenter')
  await bring(row('src'), 'dragover', [{ path: join(project, 'notes.txt') }])
  await expect.poll(words).toBe('1 项拷贝到「src」')
  await bring(row('src'), 'drop', [{ path: join(project, 'notes.txt') }])
  await row('src/notes.txt').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(existsSync(join(project, 'notes.txt'))).toBe(true)

  // Out of the window and back in one drag: moved. Back where it was, it says why nothing came of it.
  const own = [{ path: join(project, 'data.csv') }]
  for (const [place, isMoved] of [['readme.md', false], ['src', true]] as const) {
    await take('data.csv')
    await cross(row('src'), 'dragleave')
    await cross(row(place), 'dragenter')
    await bring(row(place), 'dragover', own)
    await expect.poll(words).toBe(`1 项放到「${isMoved ? 'src' : '工作 目录'}」`)
    await page.mouse.up()
    await bring(row(place), 'drop', own)
    if (!isMoved) await expect.poll(() => page.locator(NOTICE).textContent()).toContain('已经在这里')
  }
  await row('src/data.csv').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(existsSync(join(project, 'data.csv'))).toBe(false)
})

it('takes files from other programs, a screenshot, and brings folders of one name together', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other } = await openFilesWindow()
  mkdirSync(join(other, 'src'))
  writeFileSync(join(other, 'src', 'main.ts'), 'theirs')
  writeFileSync(join(other, 'src', 'extra.ts'), '')
  const { cardId } = await probe.openTree({ directory: project })
  const tree = cardOf(page, cardId)
  const row = (name: string): Locator => rowOf(tree, join(project, name))
  await bring(row('src'), 'dragover', [{ path: join(other, 'only.md') }])
  await expect.poll(() => page.locator(WORDS).textContent()).toBe('1 项拷贝到「src」')
  await bring(row('src'), 'drop', [{ path: join(other, 'only.md') }])
  await row('src/only.md').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(existsSync(join(other, 'only.md'))).toBe(true)

  // What was dropped is selected, so the picture goes beside it.
  const picture = readFileSync(join(project, 'square.png')).toString('base64')
  await bring(row('src/only.md'), 'paste', [{ path: '', type: 'image/png', base64: picture }])
  const field = tree.locator('[data-oa-files-name]')
  await field.waitFor({ timeout: ANSWER_TIMEOUT })
  expect(await field.inputValue()).toMatch(/^截屏 \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.png$/u)
  await shoot(page, '43-粘贴截图')
  await page.keyboard.insertText('封面')
  await page.keyboard.press('Enter')
  await row('src/封面.png').waitFor({ timeout: ANSWER_TIMEOUT })
  // Enter gave the name, and pressed nothing.
  expect(await probe.tabs('openatelier.editor')).toEqual([])

  // The menu pastes too, where the desktop application lets the page ask; here it only holds what this window copied.
  const both = await probe.openTree({ directory: other })
  const theirs = cardOf(page, both.cardId)
  await rowOf(theirs, join(other, 'src')).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^拷贝\s*⌘C/u }).click()
  await rootRowOf(tree).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '粘贴' }).click()
  const question = tree.getByRole('alertdialog')
  await question.waitFor({ timeout: ANSWER_TIMEOUT })
  await shoot(page, '44-合并文件夹')
  await question.getByRole('button', { name: '合并' }).click()
  await question.getByText('main.ts').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(await question.getByRole('button', { name: '合并' }).count()).toBe(0)
  await question.getByRole('button', { name: '保留两者' }).click()
  await expect.poll(() => names(join(project, 'src')), { timeout: ANSWER_TIMEOUT }).toEqual(['extra.ts', 'main 副本.ts', 'main.ts', 'only.md', '封面.png', '深 一层'])
})

it('colors folders, opens everything in one, and names the programs for a file', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, restart } = await openFilesWindow()
  mkdirSync(join(project, 'java', 'com', 'example'), { recursive: true })
  writeFileSync(join(project, 'java', 'com', 'example', 'App.java'), '')
  const { cardId } = await probe.openTree({ directory: project })
  const tree = cardOf(page, cardId)
  const row = (name: string): Locator => rowOf(tree, join(project, name))
  const paint = async (name: string, color: string): Promise<void> => {
    await row(name).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '颜色' }).hover()
    await page.getByRole('menuitemradio', { name: color }).click()
  }
  await row('java/com/example').waitFor({ timeout: ANSWER_TIMEOUT })
  await row('src').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '颜色' }).hover()
  await page.getByRole('menuitemradio', { name: '绿色' }).waitFor()
  await shoot(page, '45-颜色菜单')
  await page.getByRole('menuitemradio', { name: '绿色' }).click()
  await row('src').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '全部展开' }).click()
  await row('src/深 一层/深处.md').waitFor({ timeout: ANSWER_TIMEOUT })
  await paint('src/深 一层', '橙色')
  // One with ⌥ on the row as well.
  await row('java/com/example').click({ modifiers: ['Alt'] })
  await row('java/com/example/App.java').waitFor({ timeout: ANSWER_TIMEOUT })
  await page.mouse.move(1200, 800)
  await shoot(page, '46-文件夹颜色')
  await page.waitForTimeout(1000)
  await restart()
  await expect.poll(() => row('src').locator('..').locator('[class*="colorBar"]').count(), { timeout: ANSWER_TIMEOUT }).toBe(1)
  await row('readme.md').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '打开方式' }).hover()
  await page.locator('[role="menu"]').nth(1).waitFor()
  await page.waitForTimeout(1500)
  await shoot(page, '47-打开方式')
})

it('opens a folder let go over an empty tab, and offers it again in the next', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other } = await openFilesWindow()
  const first = await probe.openTree()
  const empty = cardOf(page, first.cardId).locator('[data-oa-files-empty]')
  // A page's own files are never folders, so a tree of this window brings one.
  const source = await probe.openTree({ directory: join(project, '..') })
  await dragTo(page, rowOf(cardOf(page, source.cardId), other), await middleOf(empty))
  await cardOf(page, first.cardId).getByText('松开后打开这个文件夹').waitFor()
  await shoot(page, '48-拖到空页签')
  await page.mouse.up()
  await rowOf(cardOf(page, first.cardId), join(other, 'only.md')).waitFor({ timeout: ANSWER_TIMEOUT })
  await probe.setDirectory(first.tabId, project)
  // High enough to be in sight as a whole: a pick in a card does not move the canvas.
  const card = await newCardAt(page, { x: 1100, y: 320 })
  await card.locator('[data-oa-grid] button[data-kind="openatelier.files"]').click()
  await card.getByText('最近打开的').waitFor()
  await shoot(page, '49-最近打开的')
  await card.getByRole('button', { name: /工作 目录/u }).click()
  await rowOf(card, join(project, 'readme.md')).waitFor({ timeout: ANSWER_TIMEOUT })
})
