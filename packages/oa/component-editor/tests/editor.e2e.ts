/**
 * Files in the whole window (headless, a real Host, real files): `ctx.editor` called as another plugin would, one file
 * of each format, a file changed and deleted by someone else, and what is there after a restart.
 */
import { appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright'
import { expect, it } from 'vitest'
import { ANSWER_TIMEOUT, cardOf, LINES, openFilesWindow, shoot } from './support/files-window.ts'

const TIMEOUT = 180_000
/** Starting the converter of Office documents takes a while the first time. */
const CONVERSION_TIMEOUT = 90_000

/** One file of each format, and what its drawing shows. */
const FORMATS: readonly {
  readonly name: string
  readonly type: string
  readonly shows: (card: Locator) => Locator
  readonly timeout?: number
}[] = [
  { name: 'src/main.ts', type: 'typescript', shows: card => card.locator('[data-code-preview]').getByText('line1', { exact: true }) },
  { name: 'readme.md', type: 'markdown', shows: card => card.getByRole('heading', { name: '说明标题' }) },
  { name: 'notes.txt', type: 'other', shows: card => card.locator('[data-textpreview-plain]').getByText('plain words') },
  { name: 'square.png', type: 'image', shows: card => card.locator('[data-image-preview] img') },
  { name: 'page.html', type: 'html', shows: card => card.locator('[data-html-preview]').contentFrame().getByRole('heading', { name: '网页标题' }) },
  { name: 'data.csv', type: 'excel', shows: card => card.locator('[data-excel-preview] canvas').first() },
  { name: 'paper.pdf', type: 'pdf', shows: card => card.locator('[data-pdf-text]').getByText('OpenAtelier') },
  { name: 'blocks.xlsx', type: 'excel', shows: card => card.locator('[data-excel-preview] canvas').first() },
  { name: 'blocks.docx', type: 'word', shows: card => card.locator('[data-pdf-page] canvas').first(), timeout: CONVERSION_TIMEOUT },
  { name: 'blocks.pptx', type: 'ppt', shows: card => card.locator('[data-pdf-page] canvas').first(), timeout: CONVERSION_TIMEOUT },
]

it('shows a file of every format, all as tabs of one card', { timeout: 300_000 }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const cardIds = new Set<string>()
  for (const { name, type, shows, timeout } of FORMATS) {
    const opened = await probe.openFile({ path: join(project, name) })
    expect(opened.status, name).toBe('opened')
    cardIds.add(opened.cardId)
    await expect.poll(async () => (await probe.file(opened.tabId))?.status, { timeout: ANSWER_TIMEOUT }).toBe('ready')
    expect(await probe.file(opened.tabId), name).toMatchObject({ path: join(project, name), title: name.split('/').at(-1), type })
    await shows(cardOf(page, opened.cardId)).waitFor({ timeout: timeout ?? ANSWER_TIMEOUT })
    await shoot(page, `文件-${name.replace('/', '-')}`)
  }
  expect(cardIds.size).toBe(1)
  expect(await probe.tabs('openatelier.editor')).toHaveLength(FORMATS.length)
})

it('is called without the interface: the card named, the line asked for, the file once, and refusals', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const main = join(project, 'src', 'main.ts')
  const first = await probe.openFile({ path: main, line: LINES - 20 })
  const card = cardOf(page, first.cardId)
  const isInView = (line: number): Promise<boolean> => card.getByText(`line${line}`, { exact: true }).first().evaluate((element) => {
    const at = element.getBoundingClientRect()
    const box = element.closest('[data-oa-editor]')?.getBoundingClientRect()
    return box !== undefined && at.top >= box.top && at.bottom <= box.bottom
  }).catch(() => false)
  await expect.poll(() => isInView(LINES - 20), { timeout: ANSWER_TIMEOUT }).toBe(true)
  // Asked for again, the same file goes to its tab and to the line, in whatever card it was asked for.
  const beside = await probe.openTree()
  await expect(probe.openFile({ path: main, line: 5, cardId: beside.cardId })).resolves.toEqual({ ...first, status: 'revealed' })
  await expect.poll(() => isInView(5), { timeout: ANSWER_TIMEOUT }).toBe(true)
  // So does another spelling of its path.
  await expect(probe.openFile({ path: `${project}//src/./main.ts` })).resolves.toEqual({ ...first, status: 'revealed' })
  // Another file goes to the card named.
  await expect(probe.openFile({ path: join(project, 'readme.md'), cardId: beside.cardId })).resolves.toMatchObject({ status: 'opened', cardId: beside.cardId })
  await expect(probe.openFile({ path: 'readme.md' })).resolves.toEqual({ status: 'rejected', reason: 'relative-path' })
  await expect(probe.openFile({ path: main, line: 0 })).resolves.toEqual({ status: 'rejected', reason: 'invalid-line' })
  await expect(probe.openFile({ path: join(project, 'notes.txt'), cardId: 'gone' })).resolves.toEqual({ status: 'rejected', reason: 'no-card' })
  expect(await probe.tabs('openatelier.editor')).toHaveLength(2)
})

it('follows a file others change and delete, and says when it is gone', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const path = join(project, 'readme.md')
  const { tabId, cardId } = await probe.openFile({ path })
  const card = cardOf(page, cardId)
  await card.getByRole('heading', { name: '说明标题' }).waitFor()
  await probe.watch('editor', tabId)
  appendFileSync(path, '\n## 外面加的一节\n')
  await card.getByRole('heading', { name: '外面加的一节' }).waitFor({ timeout: ANSWER_TIMEOUT })
  rmSync(path)
  await expect.poll(async () => (await probe.file(tabId))?.failure?.reason, { timeout: ANSWER_TIMEOUT }).toBe('missing')
  expect((await probe.heard()).at(-1)?.status).toBe('failed')
  await shoot(page, '文件被删')
  // The file is back: so is its content.
  writeFileSync(path, '# 又有了\n')
  await card.getByRole('heading', { name: '又有了' }).waitFor({ timeout: ANSWER_TIMEOUT })
  // One that was never there says so too, in words.
  const missing = await probe.openFile({ path: join(project, '没有.md') })
  await card.getByText('文件不存在，可能已被移动或删除').waitFor({ timeout: ANSWER_TIMEOUT })
  await expect.poll(async () => (await probe.file(missing.tabId))?.failure?.reason).toBe('missing')
  await shoot(page, '文件不存在')
})

it('shows the same files after the application was started again', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, restart } = await openFilesWindow()
  const readme = await probe.openFile({ path: join(project, 'readme.md') })
  const notes = await probe.openFile({ path: join(project, 'notes.txt') })
  await cardOf(page, notes.cardId).getByText('plain words').waitFor()
  // The Host has the record once the window's write is answered; the next line gives it time to reach the disk.
  await page.waitForTimeout(1000)
  await restart()
  await cardOf(page, notes.cardId).getByText('plain words').waitFor({ timeout: ANSWER_TIMEOUT })
  expect((await probe.tabs('openatelier.editor')).map(tab => [tab.id, tab.state.path]))
    .toEqual([[readme.tabId, join(project, 'readme.md')], [notes.tabId, join(project, 'notes.txt')]])
})

it('puts the lines selected in a file into a conversation, with where they are from', { timeout: TIMEOUT }, async () => {
  const { page, probe, project } = await openFilesWindow()
  const path = join(project, 'src/main.ts')
  const opened = await probe.openFile({ path })
  const card = cardOf(page, opened.cardId)
  const source = card.locator('[data-code-preview]')
  await source.getByText('line3', { exact: true }).click()
  expect(await card.locator('[data-oa-excerpt]').count()).toBe(0)
  await source.getByText('line5', { exact: true }).click({ modifiers: ['Shift'] })
  await card.locator('[data-oa-excerpt]').waitFor()
  await shoot(page, '选中代码')
  await card.locator('[data-oa-excerpt]').click()
  await page.getByRole('menuitem').last().click()
  const quote = page.locator('[data-oa-composer]').getByText('main.ts:3-5').first()
  await quote.waitFor({ timeout: ANSWER_TIMEOUT })
  await shoot(page, '代码进对话')
  // The same from the right button, into the conversation there is now.
  await source.getByText('line7', { exact: true }).dblclick()
  await source.getByText('line7', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem').first().waitFor()
  await shoot(page, '选中代码右键')
})
