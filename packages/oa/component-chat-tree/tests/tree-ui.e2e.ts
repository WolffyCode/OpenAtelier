/**
 * The conversation directory in the whole window (headless, the scripted model): a tree tab made from the grid, a
 * project added through the folder chooser, conversations started from the tree, rows opened and folded with the
 * pointer and the keys, as a user does it (对话规格 3.1～3.4, 3.10, 3.11, 6.2). The window is Chinese at 1440 × 900 and
 * 2×, so its shots lie beside the draft's; they go to OA_TREE_SHOTS.
 */
import { existsSync, readFileSync, mkdirSync, rmdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { cards, headerPoint, openAnotherWindow, openCanvas, say } from '../../canvas/tests/support/composition-window.ts'

const SHOTS = process.env.OA_TREE_SHOTS ?? '/tmp/oa-0316/tree/raw'
const WINDOW = { width: 1440, height: 900 } as const
const DPR = 2
/** A spot on the empty canvas, clear of the cards the tests make. */
const BLANK_SPOT = { x: 300, y: 600 } as const
/** The folder added as a project; the chooser shows the sandbox's home first. */
const PROJECT_FOLDER = 'acme-api'
/** The scripted model names every conversation after its reply. */
const SCRIPTED_TITLE = 'script completed'

/** A shot of the window, with the card it is about boxed beside it so the parallel check can crop the same card. */
async function shoot(page: Page, name: string, card?: Locator): Promise<void> {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ animations: 'disabled', path: join(SHOTS, `real-${name}.png`) })
  if (card === undefined) return
  writeFileSync(join(SHOTS, `real-${name}.box.json`), JSON.stringify(await boxOf(card)))
}

/** A Chinese 2× window on a fresh canvas with the scripted model, and the sandbox it runs in. */
async function treeWindow() {
  const { page, sandbox } = await openCanvas('script')
  const zh = await openAnotherWindow(page, WINDOW, { locale: 'zh-CN', deviceScaleFactor: DPR })
  mkdirSync(join(sandbox.home, 'code', PROJECT_FOLDER), { recursive: true })
  return { page: zh, sandbox }
}

/** Make a tree tab the way a user does: 新增卡片 on the empty canvas, then the kind in the grid. */
async function newTreeCard(page: Page, onGrid?: () => Promise<void>): Promise<Locator> {
  await page.mouse.click(BLANK_SPOT.x, BLANK_SPOT.y, { button: 'right' })
  await page.getByRole('menuitem', { name: '新增卡片' }).click()
  await page.getByRole('button', { name: 'agent对话树' }).waitFor()
  await onGrid?.()
  await page.getByRole('button', { name: 'agent对话树' }).click()
  const card = page.locator(cards, { hasText: '对话树目录' }).first()
  await card.getByText('暂无项目').waitFor()
  return card
}

const rowOf = (scope: Locator | Page, words: string): Locator => scope.locator('[data-key]', { hasText: words }).first()

/** Add a folder of the home as a project: 「项目」's ＋, then the chooser, the way 图 07 and 07b show it. */
async function chooseProject(page: Page, card: Locator): Promise<void> {
  const section = rowOf(card, '项目')
  await section.hover()
  await section.getByRole('button', { name: '添加项目' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('code', { exact: true }).dblclick()
  await dialog.getByText(PROJECT_FOLDER, { exact: true }).click()
  // The picker clears the selection if its child scan fails. Finish that scan before changing the folder.
  await expect.poll(() => dialog.getByRole('button', { name: '打开' }).isEnabled()).toBe(true)
}

async function addProject(page: Page, card: Locator, capture = false): Promise<void> {
  await chooseProject(page, card)
  if (capture) await shoot(page, '07b-选择目录', card)
  await page.getByRole('dialog').getByRole('button', { name: '打开' }).click()
  await rowOf(card, PROJECT_FOLDER).waitFor()
}

/** Start a conversation in the project from its ✎ and send its first message; the draft is not in the tree before. */
async function startInProject(page: Page, card: Locator, text: string): Promise<Locator> {
  const project = rowOf(card, PROJECT_FOLDER)
  await project.hover()
  await project.getByRole('button', { name: '在这个目录新建对话' }).click()
  await say(page, text)
  const row = rowOf(card, SCRIPTED_TITLE)
  await row.waitFor()
  return row
}

/** Press a card's header, rest over a point until the merge chip shows, and let go (canvas composition.e2e.ts). */
async function mergeAt(page: Page, card: Locator, onto: { x: number; y: number }): Promise<void> {
  const from = await headerPoint(card)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(onto.x, onto.y, { steps: 12 })
  await page.locator('[data-oa-merge-chip]').waitFor()
  await page.mouse.up()
}

/** The conversation cards: every card but the tree's. */
const chatCardsOf = (page: Page): Locator => page.locator(cards).filter({ hasNotText: '对话树目录' })

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (box === null) throw new Error('not drawn')
  return box
}

it('makes a tree from the grid, adds a project through the chooser and shows it open and empty (图 02, 07, 07b)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await expect.poll(() => rowOf(card, '对话').locator('button[aria-label="新对话（不放项目）"]').isVisible()).toBe(true)
  await shoot(page, '02-新树', card)
  await addProject(page, card, true)
  await expect.poll(() => card.getByText('暂无对话').count()).toBe(2)
  const project = await boxOf(rowOf(card, PROJECT_FOLDER))
  expect(project.height).toBe(28)
  await shoot(page, '07-添加项目', card)
})

it('lists a conversation under its project once its first message is sent, with its time and state (图 01, 03)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const row = await startInProject(page, card, '补会话过期的测试')
  const project = await boxOf(rowOf(card, PROJECT_FOLDER))
  const icon = await boxOf(row.locator('span').nth(1))
  // A conversation under a project starts its icon in the project name's column (3.2).
  expect(Math.round(icon.x - project.x)).toBe(36)
  await expect.poll(() => row.locator('[data-time]').textContent()).toBe('刚刚')
  expect(await card.getByRole('button', { name: /显示和筛选|搜索/ }).count()).toBe(2)
  expect(await card.getByRole('button', { name: '已归档' }).count()).toBe(0)
  expect(await card.getByRole('button', { name: '新对话', exact: true }).count()).toBe(1)
  await shoot(page, '01-一个项目', card)
})

it('folds a project by a click and by ← →, keeping its most pressing state at its end (图 01, 24)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  await startInProject(page, card, '迁移会话表')
  const project = rowOf(card, PROJECT_FOLDER)
  const conversations = card.locator('[data-key]', { hasText: SCRIPTED_TITLE })
  await project.click()
  await expect.poll(() => conversations.count()).toBe(0)
  await project.click()
  await expect.poll(() => conversations.count()).toBe(1)
  // A click moves the keys' place but shows no ring; the ring comes with the first key (v1).
  expect(await project.getAttribute('data-focused')).toBe('false')
  await page.keyboard.press('ArrowLeft')
  await expect.poll(() => conversations.count()).toBe(0)
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => conversations.count()).toBe(1)
  await expect.poll(() => project.getAttribute('data-focused')).toBe('true')
  await shoot(page, '24-键盘焦点', card)
})

it('opens a conversation from its row: the card it is in takes the focus; ⇧ click opens another (图 22)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const row = await startInProject(page, card, '查限流顺序')
  const chatCards = chatCardsOf(page)
  await expect.poll(() => chatCards.count()).toBe(1)
  await row.click()
  await expect.poll(() => chatCards.count()).toBe(1)
  await expect.poll(() => row.getAttribute('data-opened')).toBe('true')
  await row.click({ modifiers: ['Shift'] })
  await expect.poll(() => chatCards.count()).toBe(2)
  await shoot(page, '22-点一行', card)
  await row.click()
  await page.getByText('去哪一张？', { exact: true }).waitFor()
  expect(await chatCards.count()).toBe(2)
  expect(await page.getByRole('tooltip').filter({ hasText: '对话 ID' }).count()).toBe(0)
  await shoot(page, '22-去哪一张', card)
})

it('offers archive and more while showing the detail card (图 04)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const row = await startInProject(page, card, '整理发版说明')
  await row.hover()
  expect(await row.locator('button:visible').count()).toBe(2)
  const detail = page.locator('[role="tooltip"]', { hasText: '对话 ID' })
  await detail.waitFor()
  const detailBox = await boxOf(detail)
  const treeBox = await boxOf(card)
  expect(detailBox.width).toBe(260)
  expect(Math.round(detailBox.x - treeBox.x - treeBox.width)).toBe(18)
  expect(Math.round((await boxOf(row)).y - detailBox.y)).toBe(40)
  await shoot(page, '04-悬停', card)
})

it('offers the tree in the grid under its kind 甲: the list glyph in sky (图 23)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page, () => shoot(page, '23-宫格'))
  await expect.poll(() => card.locator('[role="tab"], [data-oa-card-head]').first().textContent()).toContain('对话树目录')
  await shoot(page, '23-页签', card)
})

it('sits as a tab beside a conversation in one card, the conversation tab keeping its state (图 20)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  await startInProject(page, card, '修登录被踢出')
  const chat = chatCardsOf(page).first()
  await mergeAt(page, chat, await headerPoint(card))
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  const merged = page.locator(cards).first()
  const tabs = merged.locator('[role="tab"]')
  await expect.poll(() => tabs.count()).toBe(2)
  await tabs.filter({ hasText: '对话树目录' }).click()
  await rowOf(merged, PROJECT_FOLDER).waitFor()
  await expect.poll(() => merged.evaluate(node => node.getAnimations({ subtree: true })
    .some(animation => animation.playState === 'running' && animation.effect?.getComputedTiming().endTime !== Infinity))).toBe(false)
  await shoot(page, '20-多页签', merged)
})

it('shows the project path and creation time at the project anchor (图 09)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const project = rowOf(card, PROJECT_FOLDER)
  await project.hover()
  const tip = page.getByRole('tooltip').filter({ hasText: '创建于' })
  await tip.waitFor()
  expect(await tip.textContent()).toContain(PROJECT_FOLDER)
  const bounds = await boxOf(tip)
  const row = await boxOf(project)
  expect(Math.round(bounds.x - row.x)).toBe(120)
  expect(Math.round(bounds.y - row.y)).toBe(30)
  expect(await tip.evaluate(node => getComputedStyle(node).fontFamily)).toContain('system-ui')
  await shoot(page, '09-悬停项目', card)
})

it('reports one failed project addition when the chosen folder disappears (图 07)', async () => {
  const { page, sandbox } = await treeWindow()
  const card = await newTreeCard(page)
  await chooseProject(page, card)
  rmdirSync(join(sandbox.home, 'code', PROJECT_FOLDER))
  await page.getByRole('dialog').getByRole('button', { name: '打开' }).click()
  const notice = card.getByRole('alert')
  await expect.poll(() => notice.count()).toBe(1)
  expect(await notice.textContent()).toContain('没能添加这个目录：找不到这个目录')
  expect(await notice.textContent()).not.toContain('Error:')
  await shoot(page, '07-添加失败', card)
  await notice.getByRole('button', { name: '知道了' }).click()
  await expect.poll(() => notice.count()).toBe(0)
})

async function pick(page: Page, row: Locator, name: RegExp): Promise<void> {
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name }).first().click({ timeout: 4000 })
}

it('renames a project and conversation, rejects an empty name and copies the new title (图 05, 06, 08)', async () => {
  const { page } = await treeWindow()
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const card = await newTreeCard(page)
  await addProject(page, card)
  const row = await startInProject(page, card, '补会话过期的测试')
  const project = rowOf(card, PROJECT_FOLDER)
  await project.click({ button: 'right' })
  await page.getByRole('menuitem', { name: /重命名项目/ }).waitFor({ timeout: 4000 })
  const copyPath = page.getByRole('menuitem', { name: /拷贝路径/ })
  expect(await copyPath.textContent()).toBe('拷贝路径C')
  await shoot(page, '06-项目菜单', card)
  await page.getByRole('menuitem', { name: /重命名项目/ }).click()
  const input = card.getByRole('textbox')
  await input.fill('')
  await card.getByText('名字不能是空的').waitFor({ timeout: 4000 })
  expect(await input.getAttribute('aria-invalid')).toBe('true')
  await shoot(page, '08-空名', card)
  await input.fill('会话服务')
  await shoot(page, '08-改名', card)
  await input.press('Enter')
  await rowOf(card, '会话服务').waitFor({ timeout: 4000 })
  await row.click({ button: 'right' })
  expect(await page.getByRole('menuitem', { name: /分叉/ }).count()).toBe(0)
  const menu = page.getByRole('menu').first()
  await menu.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)))
  expect((await boxOf(menu)).width).toBeGreaterThanOrEqual(230)
  expect((await boxOf(menu.getByRole('menuitem').first())).height).toBe(27)
  await shoot(page, '05-对话菜单', card)
  await page.getByRole('menuitem', { name: /重命名/ }).click()
  await input.fill('查限流顺序')
  await input.press('Enter')
  const renamed = rowOf(card, '查限流顺序')
  await renamed.click({ button: 'right', timeout: 4000 })
  await page.getByRole('menuitem', { name: /拷贝/ }).first().hover()
  const title = page.getByRole('menuitem', { name: /对话标题/ })
  await title.waitFor({ timeout: 4000 })
  const pathLabel = page.getByText('目录路径', { exact: true })
  expect(await pathLabel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await shoot(page, '05-拷贝', card)
  await title.click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('查限流顺序')
})

it('withdraws a plugin contribution from an open menu and dispatches its replacement (图 18)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const row = await startInProject(page, card, '查限流顺序')
  await page.evaluate(() => {
    window.__OA_PROBE__.legacyTreeItem()
    window.__OA_PROBE__.treeItem(true)
  })
  await row.click({ button: 'right' })
  const legacy = page.getByRole('menuitem', { name: 'Legacy ' + SCRIPTED_TITLE })
  await legacy.waitFor({ timeout: 4000 })
  const action = page.getByRole('menuitem', { name: /Linear LIN-57/ })
  await action.waitFor({ timeout: 4000 })
  expect((await boxOf(legacy)).y).toBeGreaterThan((await boxOf(action)).y)
  await shoot(page, '18-插件增补', card)
  await page.evaluate(() => window.__OA_PROBE__.treeItem(false))
  await expect.poll(() => action.count()).toBe(0)
  // Withdrawal is live. New providers participate on the next opening (MenuRegistry.register).
  expect(await page.getByRole('menu').count()).toBe(1)
  await legacy.click()
  await expect.poll(() => page.getByRole('menu').count()).toBe(0)
  expect(await page.evaluate(() => document.body.dataset.legacySession)).toBeTruthy()
  await page.evaluate(() => window.__OA_PROBE__.treeItem(true))
  await row.click({ button: 'right' })
  await action.waitFor({ timeout: 4000 })
  expect(await action.evaluate(node => getComputedStyle(node, '::before').width)).toBe('2px')
  expect(await action.evaluate(node => node.closest('[role=menu]') === document.activeElement)).toBe(true)
  await page.keyboard.press('l')
  await expect.poll(() => page.evaluate(() => document.body.dataset.treePlugin)).toBe('selected')
})

it('rejects a busy project, cancels then stops and archives a run, and undoes the archive (图 05b, 10)', async () => {
  const { page, sandbox } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const project = rowOf(card, PROJECT_FOLDER)
  await project.hover()
  await project.getByRole('button', { name: '在这个目录新建对话' }).click()
  await say(page, 'scenario-hold 0')
  await page.locator('p').filter({ hasText: 'waiting on the card' }).waitFor()
  await pick(page, project, /归档这个目录/)
  await card.getByText(/还有 1 个在跑/).waitFor({ timeout: 4000 })
  await shoot(page, '10-拒绝', card)
  await card.getByRole('button', { name: '知道了' }).click()
  const running = card.locator('[data-key]').filter({ has: page.getByRole('img', { name: '运行中' }) }).last()
  await pick(page, running, /停止并归档/)
  const stop = card.getByRole('button', { name: '停止并归档' })
  await expect.poll(() => stop.evaluate(node => node === document.activeElement)).toBe(true)
  expect(await stop.evaluate(node => getComputedStyle(node).outlineWidth)).toBe('2px')
  await shoot(page, '05b-停止确认', card)
  await page.keyboard.press('Escape')
  await expect.poll(() => stop.count()).toBe(0)
  const record = join(sandbox.home, 'stopped-runs')
  expect(existsSync(record)).toBe(false)
  await pick(page, running, /停止并归档/)
  await stop.click()
  const undo = card.getByRole('button', { name: '撤销' })
  await undo.waitFor({ timeout: 7000 })
  expect(readFileSync(record, 'utf8')).toContain('0')
  await shoot(page, '05b-撤销', card)
  await undo.click()
  await expect.poll(() => card.locator('[data-under-project=true]').count()).toBe(1)
  expect(await running.count()).toBe(0)
})

it('archives only sent conversations when an unsent draft shares their project (图 10)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const row = await startInProject(page, card, '迁移会话表')
  const project = rowOf(card, PROJECT_FOLDER)
  await project.hover()
  await project.getByRole('button', { name: '在这个目录新建对话' }).click()
  await expect.poll(() => chatCardsOf(page).count()).toBe(2)
  await pick(page, project, /归档这个目录/)
  await card.getByText(/里的 1 个对话/).waitFor({ timeout: 4000 })
  await shoot(page, '10-确认', card)
  await card.getByRole('button', { name: '归档', exact: true }).click()
  await expect.poll(() => row.count()).toBe(0)
  await card.getByRole('button', { name: '撤销' }).click({ timeout: 4000 })
  await expect.poll(() => row.count()).toBe(1)
})

it('shares pins and reading state between tree tabs and shows the tab menu (图 21)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const row = await startInProject(page, card, '交叉核对置顶')
  await card.getByRole('button', { name: '新增页签' }).click()
  await card.getByRole('button', { name: 'agent对话树' }).click()
  await card.getByText('暂无项目').waitFor()
  await addProject(page, card)
  const tabs = card.getByRole('tab').filter({ hasText: '对话树目录' })
  await expect.poll(() => tabs.count()).toBe(2)
  await tabs.last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /全部展开/ }).first().waitFor({ timeout: 4000 })
  await shoot(page, '21-页签菜单', card)
  await page.keyboard.press('Escape')
  await pick(page, row, /^置顶/)
  await tabs.first().click()
  await card.getByText('置顶', { exact: true }).waitFor({ timeout: 4000 })
  await pick(page, row, /标为未读/)
  await tabs.last().click()
  const mark = row.getByRole('img', { name: '待查看' })
  await expect.poll(() => mark.count()).toBe(1)
  await pick(page, row, /标为已读/)
  await pick(page, row, /取消置顶/)
  await tabs.first().click()
  await expect.poll(() => mark.count()).toBe(0)
  await expect.poll(() => row.getAttribute('data-under-project')).toBe('true')
})

it('finds a conversation by title, project and ID and keeps only the title hits marked (图 17)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  await startInProject(page, card, '会话检索样本')
  const id = await page.evaluate(() => window.__OA_PROBE__.sessions().find(([, session]) => session)?.[1])
  if (!id) throw new Error('Missing scripted conversation')
  await card.getByRole('button', { name: '搜索', exact: true }).click()
  const input = card.getByRole('searchbox')
  await expect.poll(() => input.evaluate(el => document.activeElement === el)).toBe(true)
  await input.fill('script')
  const row = rowOf(card, SCRIPTED_TITLE)
  await expect.poll(() => row.locator('mark').allTextContents()).toEqual(['script'])
  await shoot(page, '17-搜索', card)
  await row.click({ button: 'right' })
  await page.getByRole('menu').first().waitFor()
  expect(await page.getByRole('menuitem', { name: /选择|分叉/ }).count()).toBe(0)
  await shoot(page, '17-右键', card)
  await page.keyboard.press('Escape')
  await input.fill(PROJECT_FOLDER)
  await expect.poll(() => card.locator('mark').allTextContents()).toContain(PROJECT_FOLDER)
  await input.fill(id)
  await row.waitFor()
  await expect.poll(() => row.locator('mark').count()).toBe(0)
  await input.fill('zzz')
  await card.getByText('没有找到「zzz」').waitFor()
  await shoot(page, '17-没命中', card)
  await input.press('Escape')
  await expect.poll(() => input.inputValue()).toBe('')
  await input.press('Escape')
  await expect.poll(() => input.count()).toBe(0)
  await card.locator('[data-key]').first().click()
  await page.keyboard.press('Meta+f')
  await input.waitFor()
  await input.fill('script')
  await card.getByRole('button', { name: '退出搜索' }).click()
  await expect.poll(() => input.count()).toBe(0)
})

it('switches groups, scope and presentation through the display menu of the current tree (图 17b)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  await startInProject(page, card, '筛选样本')
  const display = card.getByRole('button', { name: '显示和筛选' })
  const submenu = async (title: string) => {
    await display.click()
    await page.getByText(title, { exact: true }).filter({ visible: true }).last().hover()
    await expect.poll(() => page.getByRole('menu').count()).toBe(2)
  }
  await submenu('分组')
  await expect.poll(() => page.getByRole('menuitemcheckbox', { name: /按位置/ }).getAttribute('aria-checked')).toBe('true')
  await shoot(page, '17b-显示', card)
  await page.getByRole('menuitemcheckbox', { name: /按状态/ }).click()
  await rowOf(card, '已完成').waitFor()
  await shoot(page, '17b-状态', card)
  await display.click()
  expect(await page.getByRole('menuitem', { name: /排序/ }).count()).toBe(0)
  await page.keyboard.press('Escape')
  await submenu('项目')
  await page.getByRole('menuitemcheckbox', { name: /对话/ }).click()
  await expect.poll(() => display.locator('i').count()).toBe(1)
})

it('opens archived conversations by project and restores them to the tree (图 16)', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const row = await startInProject(page, card, '归档样本')
  await pick(page, row, /^归档/)
  const archived = card.getByRole('button', { name: '已归档', exact: true })
  await expect.poll(() => archived.textContent()).toBe('1')
  await shoot(page, '01-归档入口', card)
  await pick(page, rowOf(card, PROJECT_FOLDER), /查看已归档/)
  await card.getByText('只看 acme-api').waitFor()
  await shoot(page, '16-只看项目', card)
  await card.getByRole('button', { name: '看全部' }).click()
  await row.click({ button: 'right' })
  await page.getByText('只读打开', { exact: true }).waitFor()
  expect(await page.getByRole('menuitem', { name: /删除/ }).count()).toBe(0)
  await shoot(page, '16-已归档', card)
  await page.getByText('恢复到原位置', { exact: true }).click()
  await card.getByText('没有归档的对话').waitFor()
  await shoot(page, '16-空', card)
  await card.getByRole('button', { name: /已归档 0 个/ }).click()
  await row.waitFor()
  expect(await archived.count()).toBe(0)
})

it('routes Option commands by physical key to the focused tree row, before the global conversation handler', async () => {
  const { page } = await treeWindow()
  const card = await newTreeCard(page)
  await addProject(page, card)
  const row = await startInProject(page, card, '检验按键目标')
  await pick(page, row, /重命名/)
  const field = card.getByRole('textbox')
  await field.fill('树上目标')
  await field.press('Enter')
  const target = rowOf(card, '树上目标')
  await target.waitFor()
  await startInProject(page, card, '另一个对话')
  const other = rowOf(card, SCRIPTED_TITLE)
  await rowOf(card, PROJECT_FOLDER).click()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => target.getAttribute('data-focused')).toBe('true')
  const dispatch = (code: string, key: string) => page.evaluate(({ code, key }) => {
    const event = new KeyboardEvent('keydown', { code, key, metaKey: true, altKey: true, bubbles: true, cancelable: true })
    let bubbled = false
    const observe = () => { bubbled = true }
    window.addEventListener('keydown', observe)
    document.activeElement?.dispatchEvent(event)
    window.removeEventListener('keydown', observe)
    return { bubbled, consumed: event.defaultPrevented }
  }, { code, key })
  expect(await dispatch('KeyG', '©')).toEqual({ bubbled: false, consumed: true })
  await expect.poll(() => field.inputValue()).toBe('树上目标')
  await field.fill('只改焦点行')
  await field.press('Enter')
  await rowOf(card, '只改焦点行').waitFor()
  expect(await other.count()).toBe(1)
})
