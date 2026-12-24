/**
 * Finding by name, the rules, Git's colors, files under others, the card that tells of an item and the settings, in the
 * whole window (headless, a real Host, a real repository in a temporary folder).
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { ANSWER_TIMEOUT, cardOf, openFilesWindow, rootRowOf, rowOf, shoot, type FilesWindow } from '../../component-editor/tests/support/files-window.ts'

const TIMEOUT = 180_000
const FIELD = '[data-files-search]'
const SAID = '[data-files-search-status]'
const LETTER = '[data-files-letter]'

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' })
}

/** A repository with one of everything: committed, changed, new, staged, renamed and ignored. */
function makeRepository(project: string): void {
  const write = (path: string, text = path): void => {
    mkdirSync(join(project, path, '..'), { recursive: true })
    writeFileSync(join(project, path), text)
  }
  write('.gitignore', 'dist/\nnode_modules/\n*.log\n')
  for (const path of ['web/FilePickerMenu.tsx', 'web/FilePickerMenu.test.tsx', 'web/old.ts', 'web/app.ts', 'web/app.test.ts', '说明/登录流程.md', 'package.json', 'pnpm-lock.yaml']) write(path)
  git(project, 'init', '-q')
  git(project, 'add', '.')
  git(project, 'commit', '-qm', 'first')
  appendFileSync(join(project, 'web/app.ts'), 'changed')
  git(project, 'mv', 'web/old.ts', 'web/new.ts')
  write('web/staged.ts')
  git(project, 'add', 'web/staged.ts')
  write('web/untracked.ts')
  write('dist/index.js')
  write('node_modules/lodash/app.js')
  write('web/run.log')
}

async function openRepository(): Promise<FilesWindow & { readonly card: Locator; readonly row: (path: string) => Locator }> {
  const opened = await openFilesWindow()
  makeRepository(opened.project)
  const { cardId } = await opened.probe.openTree({ directory: opened.project })
  const card = cardOf(opened.page, cardId)
  // The whole line of an item, with what stands beside its button.
  const row = (path: string): Locator => card.locator(`[data-files-path="${join(opened.project, path)}"]`)
  await row('web').waitFor({ timeout: ANSWER_TIMEOUT })
  return { ...opened, card, row }
}

async function find(card: Locator, text: string): Promise<void> {
  if (await card.locator(FIELD).count() === 0) await card.locator('[data-oa-files-search]').click()
  await card.locator(FIELD).fill(text)
}

/** Choose a row of a submenu of the directory's menu. */
async function chooseView(page: Page, card: Locator, name: string): Promise<void> {
  await rootRowOf(card).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '显示选项' }).hover()
  await page.getByRole('menuitem', { name }).or(page.getByRole('menuitemradio', { name })).click()
}

it('finds by humps, by pinyin and in several pieces, says where, and goes to what was chosen', { timeout: TIMEOUT }, async () => {
  const { page, card, row } = await openRepository()
  await find(card, 'fpm')
  await row('web/FilePickerMenu.tsx').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(await card.locator(SAID).textContent()).toBe('2 个结果')
  expect(await row('web/FilePickerMenu.tsx').locator('mark').allTextContents()).toEqual(['F', 'P', 'M'])
  await shoot(page, '60-查找')
  await find(card, 'dllc')
  await row('说明/登录流程.md').waitFor({ timeout: ANSWER_TIMEOUT })
  // What was installed is never looked into.
  await find(card, 'app web')
  await expect.poll(() => card.locator(SAID).textContent()).toBe('2 个结果')
  await card.locator(FIELD).press('ArrowUp')
  await card.locator(FIELD).press('Escape')
  await expect.poll(() => card.locator(FIELD).count()).toBe(0)
  await expect.poll(() => page.evaluate('document.activeElement?.closest("[data-files-path]")?.dataset.filesPath ?? ""')).toMatch(/app(\.test)?\.ts$/u)
  await page.keyboard.type('dl')
  // Typed on the tree itself: the folder is closed, so nothing of it is found.
  await card.locator('[data-files-typed]').waitFor()
  await shoot(page, '62-直接打字')
})

it('leaves out of the search what is written and what is ignored, and nothing of the tree', { timeout: TIMEOUT }, async () => {
  const { page, card, row } = await openRepository()
  await row('web').getByRole('treeitem').click()
  await row('web/app.ts').getByRole('treeitem').click({ modifiers: ['Meta'] })
  await shoot(page, '50-平时')
  await find(card, 'app')
  const said = card.locator(SAID)
  await expect.poll(() => said.textContent(), { timeout: ANSWER_TIMEOUT }).toBe('2 个结果')
  await shoot(page, '51-搜索')
  await card.locator('[data-files-exclude-toggle]').click()
  await card.locator('[data-files-excluded]').fill('dist, *.test.ts, [')
  await expect.poll(() => said.textContent()).toBe('1 个结果')
  await card.locator('[data-files-excluded]').fill('dist, *.test.ts')
  await shoot(page, '52-点开排除')
  await card.locator('[data-files-use-ignore-files]').click()
  await row('node_modules/lodash/app.js').waitFor({ timeout: ANSWER_TIMEOUT })
  await page.mouse.move(0, 0)
  await shoot(page, '53-不用忽略文件')
  await card.locator('[data-files-exclude-toggle]').click()
  await page.mouse.move(0, 0)
  await card.locator('[data-in-effect]').waitFor()
  await shoot(page, '54-收起但在生效')
  await card.locator(FIELD).press('Escape')
  await row('web').waitFor()
})

it('colors names by Git and follows a change of a file and of the repository', { timeout: TIMEOUT }, async () => {
  const { page, card, row, project } = await openRepository()
  await row('web').getByRole('treeitem').click()
  const letterOf = (path: string): Promise<string | null> => row(path).locator(LETTER).textContent({ timeout: ANSWER_TIMEOUT })
  expect([await letterOf('web/app.ts'), await letterOf('web/new.ts'), await letterOf('web/staged.ts'), await letterOf('web/untracked.ts')]).toEqual(['M', 'R', 'A', 'U'])
  expect(await row('dist').locator('[class*="faint"]').count()).toBe(1)
  await shoot(page, '64-Git状态')
  const startedAt = Date.now()
  appendFileSync(join(project, 'package.json'), ' ')
  expect(await letterOf('package.json')).toBe('M')
  console.info(`a change shows after ${String(Date.now() - startedAt)} ms`)
  git(project, 'add', '.')
  git(project, 'commit', '-qm', 'second')
  await expect.poll(() => card.locator(LETTER).count(), { timeout: ANSWER_TIMEOUT }).toBe(0)
  await chooseView(page, card, '显示被忽略的文件')
  await expect.poll(() => row('dist').count()).toBe(0)
})

it('lists files under others, tells of an item, and keeps what is chosen in the settings for every tree', { timeout: TIMEOUT }, async () => {
  const { page, card, row, probe, project } = await openRepository()
  await row('web').getByRole('treeitem').click()
  await row('web/app.test.ts').waitFor({ timeout: ANSWER_TIMEOUT })
  await chooseView(page, card, '文件嵌套')
  await expect.poll(() => row('web/app.test.ts').count()).toBe(0)
  await row('web/app.ts').locator('[data-files-arrow]').click()
  await row('web/app.test.ts').waitFor()
  await shoot(page, '65-文件嵌套')
  await row('web').getByRole('treeitem').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '显示简介' }).click()
  const about = page.locator('[data-oa-files-about]')
  await about.getByRole('button', { name: '计算' }).click()
  await about.getByText('个文件').waitFor()
  await shoot(page, '66-显示简介')
  await page.keyboard.press('Escape')
  expect(await about.count()).toBe(0)
  await chooseView(page, card, '目录树设置…')
  await page.locator('[data-oa-settings-page="files"]').waitFor()
  await probe.openTreeSettings()
  const settings = page.locator('[data-oa-files-settings]')
  await settings.getByRole('switch', { name: '显示隐藏文件' }).click()
  await shoot(page, '67-设置')
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
  const second = await probe.openTree({ directory: project })
  await rowOf(cardOf(page, second.cardId), join(project, 'web')).waitFor({ timeout: ANSWER_TIMEOUT })
  expect(await rowOf(cardOf(page, second.cardId), join(project, '.gitignore')).count()).toBe(0)
  expect(await page.getByRole('tree').count()).toBe(2)
  expect(await page.getByRole('treeitem', { name: /^\.gitignore/u }).count()).toBe(0)
})

it('throws away what was found one by one, and never the folder it is in', { timeout: TIMEOUT }, async () => {
  const { page, card, row, project } = await openRepository()
  const kept = readdirSync(join(project, 'web')).length
  await find(card, 'app')
  // A click on a file opens it, and the keyboard goes with it.
  await row('web/app.ts').getByRole('treeitem').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '移到废纸篓' }).click()
  await expect.poll(() => existsSync(join(project, 'web/app.ts')), { timeout: ANSWER_TIMEOUT }).toBe(false)
  // The results follow, with the other one selected and the keyboard on it.
  await expect.poll(() => row('web/app.ts').count(), { timeout: ANSWER_TIMEOUT }).toBe(0)
  await expect.poll(() => page.evaluate('document.activeElement?.closest("[data-files-path]")?.dataset.filesPath ?? ""')).toBe(join(project, 'web/app.test.ts'))
  await shoot(page, '68-筛选时删掉一个')
  await page.keyboard.press('Meta+Backspace')
  await expect.poll(() => existsSync(join(project, 'web/app.test.ts')), { timeout: ANSWER_TIMEOUT }).toBe(false)
  await expect.poll(() => card.locator(SAID).textContent(), { timeout: ANSWER_TIMEOUT }).toBe('未找到结果')
  // Nothing is left to go on to, so the key means nothing now.
  await page.keyboard.press('Meta+Backspace')
  await page.keyboard.press('Meta+Backspace')
  await new Promise((resolve) => { setTimeout(resolve, 500) })
  expect(readdirSync(join(project, 'web'))).toHaveLength(kept - 2)
})

it('is for the files put away under another too, and says how many', { timeout: TIMEOUT }, async () => {
  const { page, card, row, project } = await openRepository()
  await row('web').getByRole('treeitem').click()
  await row('web/app.test.ts').waitFor({ timeout: ANSWER_TIMEOUT })
  await chooseView(page, card, '文件嵌套')
  await expect.poll(() => row('web/app.test.ts').count()).toBe(0)
  await row('web/app.ts').getByRole('treeitem').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '剪切（2 项）' }).waitFor()
  await shoot(page, '69-嵌套收着时的菜单')
  await page.getByRole('menuitem', { name: '移到废纸篓（2 项）' }).click()
  await card.getByText('已将 2 项移到废纸篓').waitFor({ timeout: ANSWER_TIMEOUT })
  expect([existsSync(join(project, 'web/app.ts')), existsSync(join(project, 'web/app.test.ts'))]).toEqual([false, false])
  await shoot(page, '70-嵌套收着时删掉')
  await page.keyboard.press('Meta+KeyZ')
  await expect.poll(() => existsSync(join(project, 'web/app.test.ts')), { timeout: ANSWER_TIMEOUT }).toBe(true)
  // Shown, each is for itself: the arrow selects its row alone.
  await row('web/app.ts').locator('[data-files-arrow]').click()
  await row('web/app.test.ts').waitFor({ timeout: ANSWER_TIMEOUT })
  await page.keyboard.press('Meta+Backspace')
  await card.getByText('已将「app.ts」移到废纸篓').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(existsSync(join(project, 'web/app.test.ts'))).toBe(true)
})

it('leaves the reader where they are when more is found above', { timeout: TIMEOUT }, async () => {
  const { card, row, project } = await openRepository()
  const make = (folder: string, count: number): void => {
    mkdirSync(join(project, folder), { recursive: true })
    for (let at = 0; at < count; at += 1) writeFileSync(join(project, folder, `needle-${String(at).padStart(3, '0')}.ts`), '')
  }
  make('m-many', 400)
  await find(card, 'needle')
  await expect.poll(() => card.locator(SAID).textContent(), { timeout: ANSWER_TIMEOUT }).toBe('400 个结果')
  const body = card.locator('[data-files-body]')
  await body.hover()
  await card.page().mouse.wheel(0, 100)
  await body.evaluate((element) => { element.scrollTop = 160 * (element.querySelector('[data-files-path]')?.clientHeight ?? 0) })
  await row('m-many/needle-160.ts').waitFor({ timeout: ANSWER_TIMEOUT })
  const topOf = async (): Promise<number | undefined> => (await row('m-many/needle-160.ts').boundingBox())?.y
  const before = await topOf()
  make('a-above', 50)
  await expect.poll(() => card.locator(SAID).textContent(), { timeout: ANSWER_TIMEOUT }).toBe('450 个结果')
  await expect.poll(topOf).toBe(before)
  // Put away by the reader, a folder stays so while more comes.
  await body.evaluate((element) => { element.scrollTop = 0 })
  await row('a-above').getByRole('treeitem').click()
  await expect.poll(() => row('a-above/needle-000.ts').count()).toBe(0)
  make('z-below', 5)
  await expect.poll(() => card.locator(SAID).textContent(), { timeout: ANSWER_TIMEOUT }).toBe('455 个结果')
  expect(await row('a-above/needle-000.ts').count()).toBe(0)
})

it('searches no more than once for what was typed while nobody types and no file changes', { timeout: TIMEOUT }, async () => {
  const { page, probe, card, project } = await openRepository()
  let searches = 0
  await page.exposeFunction('oaSearched', () => { searches += 1 })
  await page.evaluate(`
    const send = WebSocket.prototype.send
    WebSocket.prototype.send = function (data) {
      const said = typeof data === 'string' ? data : new TextDecoder().decode(data)
      if (said.includes('workspaceFiles') && said.includes('"query"')) window.oaSearched()
      return send.call(this, data)
    }`)
  const { cardId } = await probe.openTree({ directory: project })
  const other = cardOf(page, cardId)
  for (const each of [card, other]) {
    await find(each, 'app')
    await each.locator('[data-files-path$="/web/app.ts"]').waitFor({ timeout: ANSWER_TIMEOUT })
  }
  // A listing under way when the search began may be told of after it, and what was written before may still be heard of.
  await page.waitForTimeout(8000)
  const before = searches
  expect(before).toBeGreaterThanOrEqual(2)
  // The watches of a card end with it, after which the files are listed again.
  await other.getByRole('button', { name: '关闭卡片' }).click()
  await other.waitFor({ state: 'detached' })
  await page.waitForTimeout(15_000)
  expect(searches).toBe(before)
})

it('has a first row as high as the others, whose two icons are as large as each other', { timeout: TIMEOUT }, async () => {
  const { card, row } = await openRepository()
  const rootButton = rootRowOf(card)
  const [first, other] = [await rootButton.boundingBox(), await row('web').getByRole('treeitem').boundingBox()]
  // The canvas may put the card between two pixels.
  expect(first?.height).toBeCloseTo(other?.height ?? 0, 1)
  /** What is drawn of an icon; both are drawn with the same line. */
  const inkOf = (button: string): Promise<{ readonly width: number; readonly height: number }> => (
    card.locator(`${button} svg`).evaluate((svg) => {
      const boxes = [...svg.querySelectorAll('path, circle')].map(shape => shape.getBoundingClientRect())
      return {
        width: Math.max(...boxes.map(box => box.right)) - Math.min(...boxes.map(box => box.left)),
        height: Math.max(...boxes.map(box => box.bottom)) - Math.min(...boxes.map(box => box.top)),
      }
    })
  )
  const [change, search] = [await inkOf('[data-oa-files-change]'), await inkOf('[data-oa-files-search]')]
  expect(Math.abs(change.width - search.width), JSON.stringify([change, search])).toBeLessThanOrEqual(0.5)
  expect(Math.abs(change.height - search.height), JSON.stringify([change, search])).toBeLessThanOrEqual(0.5)
})

it('lets the folders of what was found go with it, and keeps them in sight in the tree', { timeout: TIMEOUT }, async () => {
  const { page, card, row, project } = await openRepository()
  mkdirSync(join(project, 'web/deep/er'), { recursive: true })
  for (let at = 0; at < 60; at += 1) writeFileSync(join(project, 'web/deep/er', `needle-${String(at).padStart(2, '0')}.ts`), '')
  const stuck = card.locator('[data-files-stuck] button')
  const scrollTo = (rows: number): Promise<void> => card.locator('[data-files-body]').evaluate((body, count) => {
    body.scrollTop = count * (body.querySelector('[data-files-path]')?.clientHeight ?? 0)
  }, rows)
  await find(card, 'needle')
  await expect.poll(() => card.locator(SAID).textContent(), { timeout: ANSWER_TIMEOUT }).toBe('60 个结果')
  await scrollTo(20)
  await row('web/deep/er/needle-25.ts').waitFor()
  expect(await stuck.count()).toBe(0)
  await shoot(page, '55-搜索滚到中间')
  await card.locator(FIELD).press('Escape')
  await row('web').getByRole('treeitem').click()
  await row('web/deep/er').getByRole('treeitem').click()
  await row('web/deep/er/needle-00.ts').waitFor({ timeout: ANSWER_TIMEOUT })
  await scrollTo(25)
  await expect.poll(() => stuck.count()).toBeGreaterThan(0)
})
