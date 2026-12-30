import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { board, cards, until, type Page } from './pair.ts'

export const tabs = '[data-tab]'
export const zoom = '[data-id="oa:canvas.zoom"]'
export const draft = (page: Page) => page.getByLabel('输入消息', { exact: true })
export const byId = (id: string) => '[data-oa-card="' + id + '"]'

/** Observe the entire durable document, including its version. Ignore independent view saves. */
export function archive(root: string) {
  const dir = root + '/layout/'
  const names = readdirSync(dir).filter(name => name.endsWith('.json') && name !== 'last-view.json')
  assert.equal(names.length, 1, '需要唯一一份画布存档')
  return dir + names[0]
}

export const saved = (root: string) => readFileSync(archive(root), 'utf8')

export async function newCard(page: Page) {
  await page.keyboard.press('Meta+Shift+KeyD')
  await page.locator(cards + '[data-focused]').waitFor()
}

export async function newChat(page: Page) {
  await page.keyboard.press('Meta+Shift+Alt+KeyN')
  await draft(page).waitFor({ timeout: 8000 })
}

export async function createBoard(page: Page) {
  await page.locator(board).click()
  await page.getByText('新建画布…').click()
  await page.locator('.oa-name-field').fill('画布乙')
  await page.keyboard.press('Enter')
  await page.locator(board).filter({ hasText: '画布乙' }).waitFor()
}

export async function selectBoard(page: Page, name: string) {
  await page.locator(board).click()
  await page.locator('.oa-cv-rowTitle').filter({ hasText: name }).click()
  await page.locator(board).filter({ hasText: name }).waitFor()
}

export async function openBoardEditor(page: Page) {
  await page.locator(board).click()
  await page.locator('.oa-cv-row[data-shown]').click({ button: 'right' })
  await page.getByText('改名字和颜色…', { exact: true }).click()
}

export async function editBoard(page: Page, name: string) {
  await openBoardEditor(page)
  await page.locator('.oa-name-field').fill(name)
}

export async function fixed(page: Page) {
  await page.locator('[data-id="oa:app.settings"]').click({ button: 'right' })
  await page.getByText('画布设计…', { exact: true }).click()
  await page.getByRole('button', { name: /^画布模式/ }).click()
  await page.getByRole('menuitemradio', { name: '固定一屏' }).click()
  const changed = performance.now()
  await page.keyboard.press('Escape')
  await page.locator(zoom + '[data-locked]').waitFor()
  return changed
}

export async function box(page: Page, selector = cards) {
  const rect = await page.locator(selector).boundingBox()
  assert.ok(rect, '看不到卡片')
  return rect
}

export async function drag(page: Page, dx: number, dy: number, selector = cards) {
  const rect = await box(page, selector + ' [data-oa-head-blank]')
  const x = rect.x + rect.width / 2
  const y = rect.y + rect.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 4 })
}

export async function seeded(page: Page) {
  await newCard(page)
  await delay(300)
}

/** The next window starts with this card focused, once the first one has stored where it looks. */
export async function seededView(page: Page, root: string) {
  await newCard(page)
  const id = await page.locator(cards).getAttribute('data-oa-card')
  assert.ok(id)
  const file = root + '/layout/last-view.json'
  await until('没有记下上次看到哪', () => existsSync(file) && readFileSync(file, 'utf8').includes(id), 3000)
}

export async function sharedCard(a: Page, b: Page) {
  const id = await a.locator(cards).getAttribute('data-oa-card')
  assert.ok(id)
  await until('两边没有打开同一张卡', () => b.locator(byId(id)).isVisible(), 3000)
  return byId(id)
}

/** The fixture's model must be displayed before typing, or its later arrival legitimately completes the draft. */
export function readyToType(a: Page, b: Page) {
  return Promise.all([a, b].map(page => page.locator('.segment b').filter({ hasText: /^Test$/ }).waitFor({ timeout: 15_000 })))
}

export const terminal = '.xterm-screen'

export async function newTerminal(page: Page) {
  await newCard(page)
  await page.locator('.gridTile').filter({ hasText: '终端' }).click()
  await page.locator(terminal).waitFor()
  await page.locator('.shownCardTab').filter({ hasText: '~' }).waitFor({ timeout: 8000 })
  await delay(400)
}
