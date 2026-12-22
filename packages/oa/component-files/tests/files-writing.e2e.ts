/**
 * Changing files from the tree in the whole window (headless, a real Host, real folders, a folder for a trash): new
 * entries, other names, cutting and copying between two cards, the trash, how far a long copy is, and taking all of it
 * back.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { ANSWER_TIMEOUT, cardOf, openFilesWindow, rowOf, shoot } from '../../component-editor/tests/support/files-window.ts'

const TIMEOUT = 180_000
const NAME = '[data-oa-files-name]'
const NOTICE = '[data-oa-files-notice]'

async function choose(page: Page, row: Locator, item: string): Promise<void> {
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: item }).click()
}

const names = (folder: string): string[] => readdirSync(folder).toSorted()

it('makes, renames and throws away entries in place, and takes each back', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const { cardId } = await probe.openTree({ directory: project })
  const tree = cardOf(page, cardId)
  const row = (...path: string[]): Locator => rowOf(tree, join(project, ...path))
  const field = tree.locator(NAME)
  await row('src').click()
  await row('src', 'main.ts').waitFor()
  await page.keyboard.press('Meta+Alt+KeyN')
  await field.waitFor()
  await page.keyboard.insertText('main.ts')
  await tree.getByText('已存在「main.ts」').waitFor()
  await shoot(page, '20-新建重名')
  await page.keyboard.press('Enter')
  // A name that cannot be used stays to be mended.
  expect(await field.count()).toBe(1)
  await field.fill('lib/tool/new.tsx')
  await tree.getByText('将同时新建 2 层文件夹').waitFor()
  await shoot(page, '21-新建三层')
  await page.keyboard.press('Enter')
  await row('src', 'lib', 'tool', 'new.tsx').waitFor({ timeout: ANSWER_TIMEOUT })
  await expect.poll(() => probe.currentFile(), { timeout: ANSWER_TIMEOUT }).toBe(join(project, 'src', 'lib', 'tool', 'new.tsx'))
  await shoot(page, '22-新建后打开')
  await tree.locator(NOTICE).getByRole('button', { name: '撤销' }).click()
  await expect.poll(() => names(join(project, 'src'))).toEqual(['main.ts', '深 一层'])

  await row('notes.txt').click({ modifiers: ['Meta'] })
  await page.keyboard.press('Enter')
  await expect.poll(() => field.evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0))).toBe('notes')
  await shoot(page, '23-重命名')
  await page.keyboard.insertText('笔记')
  await page.keyboard.press('Enter')
  await row('笔记.txt').waitFor({ timeout: ANSWER_TIMEOUT })
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-files-path]')?.getAttribute('data-files-path'))).toBe(join(project, '笔记.txt'))
  await page.keyboard.press('Meta+KeyZ')
  await row('notes.txt').waitFor({ timeout: ANSWER_TIMEOUT })
  await page.keyboard.press('Meta+Shift+KeyZ')
  await row('笔记.txt').waitFor({ timeout: ANSWER_TIMEOUT })

  await row('paper.pdf').click({ modifiers: ['Meta'] })
  await page.keyboard.press('Meta+Backspace')
  await row('paper.pdf').waitFor({ state: 'detached', timeout: ANSWER_TIMEOUT })
  await tree.locator(NOTICE).getByText('已将 2 项移到废纸篓').waitFor()
  await shoot(page, '24-移到废纸篓')
  await page.keyboard.press('Meta+KeyZ')
  await row('paper.pdf').waitFor({ timeout: ANSWER_TIMEOUT })
  expect(existsSync(join(project, '笔记.txt'))).toBe(true)
  await choose(page, tree.locator('[data-oa-files-folder]'), '新建文件夹…')
  await field.waitFor()
  await page.keyboard.press('Escape')
  await field.waitFor({ state: 'detached' })
})

it('carries files to another card, asks for the names that are taken, and says what failed', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other } = await openFilesWindow()
  writeFileSync(join(other, 'notes.txt'), 'theirs')
  writeFileSync(join(other, 'data.csv'), 'theirs')
  const from = await probe.openTree({ directory: project })
  const to = await probe.openTree({ directory: other })
  const [left, right] = [cardOf(page, from.cardId), cardOf(page, to.cardId)]
  await rowOf(left, join(project, 'data.csv')).click({ modifiers: ['Meta'] })
  await rowOf(left, join(project, 'notes.txt')).click({ modifiers: ['Meta'] })
  await page.keyboard.press('Meta+KeyX')
  await shoot(page, '25-剪切变暗')
  await rowOf(right, join(other, 'only.md')).click({ modifiers: ['Meta'] })
  await page.keyboard.press('Meta+KeyV')
  const question = right.getByRole('alertdialog')
  await question.waitFor({ timeout: ANSWER_TIMEOUT })
  await shoot(page, '26-重名')
  // The other card goes on while this one asks.
  await rowOf(left, join(project, 'src')).click()
  await rowOf(left, join(project, 'src', 'main.ts')).waitFor()
  await question.getByRole('button', { name: '替换' }).click()
  await question.getByText('notes.txt').waitFor()
  await question.getByRole('button', { name: '保留两者' }).click()
  await expect.poll(() => names(other), { timeout: ANSWER_TIMEOUT }).toEqual(['data.csv', 'notes 副本.txt', 'notes.txt', 'only.md'])
  expect([readFileSync(join(other, 'data.csv'), 'utf8'), existsSync(join(project, 'notes.txt'))]).toEqual(['name,count\napple,3\n', false])
  await rowOf(left, join(project, 'data.csv')).waitFor({ state: 'detached', timeout: ANSWER_TIMEOUT })
  await shoot(page, '27-粘贴完')
  await page.keyboard.press('Meta+KeyZ')
  await expect.poll(() => names(other), { timeout: ANSWER_TIMEOUT }).toEqual(['data.csv', 'notes.txt', 'only.md'])
  // The names are right once the copy is gone, before the file that was replaced is back.
  await expect.poll(() => [readFileSync(join(other, 'data.csv'), 'utf8'), readFileSync(join(project, 'notes.txt'), 'utf8')], { timeout: ANSWER_TIMEOUT })
    .toEqual(['theirs', 'plain words\n'])

  // A folder cannot go into itself; the file beside it does.
  await rowOf(left, join(project, 'readme.md')).click({ modifiers: ['Meta'] })
  await page.keyboard.press('Meta+KeyC')
  await rowOf(left, join(project, 'src', '深 一层')).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '粘贴' }).click()
  const notice = left.locator(NOTICE)
  await notice.getByText('1 个失败').waitFor({ timeout: ANSWER_TIMEOUT })
  await notice.getByRole('button', { name: '详情' }).click()
  await shoot(page, '28-有失败的')
})

it('tells how far a long copy is, and stops it without a trace', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const count = 12_000
  mkdirSync(join(project, 'many'))
  for (let index = 0; index < count; index += 1) writeFileSync(join(project, 'many', `file-${String(index)}.ts`), '')
  const { cardId } = await probe.openTree({ directory: project })
  const tree = cardOf(page, cardId)
  const before = names(project)
  await choose(page, rowOf(tree, join(project, 'many')), '制作副本')
  const job = tree.locator('[data-oa-files-job]')
  await job.waitFor({ timeout: ANSWER_TIMEOUT })
  await page.screenshot({ path: join(process.env.OA_FILES_SHOTS ?? '/tmp', '29-进度.png') })
  await job.getByRole('button', { name: '停止' }).click()
  await tree.locator(NOTICE).getByText('已停止').waitFor({ timeout: ANSWER_TIMEOUT })
  await expect.poll(() => names(project), { timeout: ANSWER_TIMEOUT }).toEqual(before)
})
