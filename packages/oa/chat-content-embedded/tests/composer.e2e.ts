/** Card composer, in the actual canvas with the isolated scripted host. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
type Page = Awaited<ReturnType<typeof openCanvas>>['page']
import { expect, it, onTestFinished } from 'vitest'
import { editor, newChat, openCanvas, say, scriptedReply } from '../../canvas/tests/support/composition-window.ts'
import { chooseByPath } from '../../file-picker/tests/support/pick.ts'

const surface = '[data-oa-composer] [data-composer-card]'
const shots = process.env.OA_COMPOSER_SHOTS
const viewport = { width: 1440, height: 900 }

/** The product's other CLI, which this computer does not have, and one that nothing serves. */
const others = [{ id: 'canvas-agent', config: { line: scriptedReply, codex: true } }, { id: 'oa-agent-directory', config: { agents: [
  { id: 'claude-code', label: 'Claude', icon: 'claude' }, { id: 'codex', label: 'Codex', icon: 'codex' }, { id: 'other', label: 'Other', icon: 'other' },
] } }]

async function openChat(locale = 'zh-CN') {
  const { page, sandbox } = await openCanvas('script', 'dark', others)
  const browser = page.context().browser()
  if (!browser) throw new Error('The canvas has no browser')
  const context = await browser.newContext({
    viewport, locale, colorScheme: 'dark', deviceScaleFactor: 2, storageState: await page.context().storageState(),
  })
  onTestFinished(() => context.close())
  const chat = await context.newPage()
  await chat.goto(page.url())
  await chat.locator('[data-oa-canvas]').first().waitFor()
  await newChat(chat)
  await chat.locator(surface).waitFor()
  return { chat, sandbox }
}

async function capture(page: Page, name: string) {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const metrics = await page.locator(surface).evaluate((box) => {
    const measured = [box, ...box.querySelectorAll('[data-composer-input], button, [data-trigger-menu], [role=option], [role=group], img, [data-measure], [role=menu]')]
    return measured.map((node) => {
      const { x, y, width, height } = node.getBoundingClientRect()
      const { fontSize, color, backgroundColor, borderRadius, padding, gap } = getComputedStyle(node)
      return { label: node.getAttribute('aria-label') ?? node.getAttribute('class'), x, y, width, height, fontSize, color, backgroundColor, borderRadius, padding, gap }
    })
  })
  writeFileSync(join(shots, name + '.json'), JSON.stringify(metrics))
  await page.screenshot({ path: join(shots, name + '.png') })
}

it('aligns both edges of the chat and composer across the card breakpoints', async () => {
  const { chat } = await openChat()
  await chat.setViewportSize({ width: 1600, height: 1080 })
  const card = chat.locator('[data-oa-card]').first()
  const content = card.locator('[data-conversation-content]')
  const resize = async (width: number, height: number) => {
    await card.evaluate((node, size) => {
      node.style.setProperty('width', String(size.width) + 'px', 'important')
      node.style.setProperty('height', String(size.height) + 'px', 'important')
      node.style.setProperty('translate', '20px 20px', 'important')
    }, { width, height })
    await chat.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  const shot = async (label: string) => {
    if (!shots) return
    mkdirSync(shots, { recursive: true })
    await card.screenshot({ path: join(shots, label + '.png'), animations: 'disabled' })
  }
  for (const width of [1100, 440, 400]) {
    await resize(width, 720)
    await content.click({ position: { x: 16, y: 30 } })
    await shot('empty' + String(width))
    await card.locator('[data-model-picker]').click()
    await checkColumns(chat)
    await shot('picker' + String(width))
    await chat.keyboard.press('Escape')
  }
  await chat.locator(editor).click()
  await say(chat, 'scenario-hold 0')
  await chat.getByText('waiting on the card', { exact: false }).first().waitFor()
  for (const width of [1100, 440, 400, 800, 855, 856, 857, 858]) {
    await resize(width, 880)
    const metrics = await content.evaluate((node) => {
      const rect = node.getBoundingClientRect()
      const bounds = (selector: string) => {
        const box = node.querySelector(selector)?.getBoundingClientRect()
        return box && [box.left - rect.left, box.right - rect.left]
      }
      return { width: rect.width, chat: bounds('[data-chat-flow]'), composer: bounds('[data-composer-card]') }
    })
    const size = metrics.width >= 856 ? 768 : Math.min(640, metrics.width - 32)
    await shot('running' + String(width))
    expect.soft(metrics.composer, JSON.stringify(metrics)).toEqual(metrics.chat)
    expect.soft(metrics.chat, JSON.stringify(metrics)).toEqual([(metrics.width - size) / 2, (metrics.width + size) / 2])
  }
})

it('uses the draft and live editor heights, opens only the two file choices and sends through the card', async () => {
  const { chat, sandbox } = await openChat()
  const input = chat.locator(editor)
  await expect.poll(() => input.getAttribute('data-placeholder')).toBe('说说要做什么，用 @ 加文件，用 / 选命令')
  for (const label of ['看懂这个项目', '修一个报错', '补上测试', '整理改动']) {
    await chat.getByRole('button', { name: label, exact: true }).waitFor()
  }
  await chat.getByRole('button', { name: '选择项目', exact: true }).waitFor()
  expect(await chat.getByRole('heading').evaluate(node => getComputedStyle(node).color)).toBe('rgb(228, 231, 236)')
  expect(await chat.locator('[data-oa-card-head]').first().innerText()).toContain('新对话')
  await capture(chat, '01')
  expect(await input.evaluate(node => node.getBoundingClientRect().height)).toBe(66)
  expect(await chat.locator(surface).evaluate(node => node.getBoundingClientRect().height)).toBe(113)
  await say(chat, 'scenario-hold 0')
  await chat.getByText('waiting on the card', { exact: false }).first().waitFor()
  await chat.getByText('↩ 插话 · ⌘↩ 排队 · Esc 停止').waitFor({ state: 'attached' })
  expect(await input.evaluate(node => node.getBoundingClientRect().height)).toBe(37)
  expect(await chat.locator(surface).evaluate(node => node.getBoundingClientRect().height)).toBe(81)
  expect(await chat.locator('[data-composer-dock]').count()).toBe(0)
  await chat.locator('[data-context-ring]').click()
  await chat.locator('[data-context-panel]').waitFor()
  await chat.keyboard.press('Escape')
  await capture(chat, '05')
  const plus = chat.getByRole('button', { name: '附件', exact: true })
  await plus.click()
  expect(await chat.getByRole('menuitem', { exact: false, name: /从电脑/u }).allTextContents()).toEqual(['从电脑选图片…', '从电脑选文件…'])
  await chat.keyboard.press('Escape')
  await chat.getByRole('menu').waitFor({ state: 'hidden' })
  await chat.getByText('↩ 插话 · ⌘↩ 排队 · Esc 停止').waitFor({ state: 'attached' })
  await input.click()
  await chat.keyboard.press('Escape')
  await expect.poll(() => chat.getByText('↩ 插话 · ⌘↩ 排队 · Esc 停止').count()).toBe(0)
  await plus.click()
  await chat.getByRole('menuitem').first().hover()
  await capture(chat, '04')
  await chat.keyboard.press('Escape')
  await input.click()
  await chat.keyboard.insertText('/')
  await chat.getByRole('listbox').waitFor()
  await capture(chat, '15')
  await chat.keyboard.press('Escape')
  await chat.keyboard.press('Backspace')
  await plus.click()
  const picker = chat.locator('[data-oa-file-picker]')
  const attach = async (name: string) => {
    const path = join(sandbox.home, name)
    const search = picker.locator('label input')
    await search.fill(path)
    await search.press('Enter')
    await picker.locator('[data-oa-picker-target]').getByText(name, { exact: false }).waitFor()
    await picker.locator('[data-oa-picker-confirm]').click()
    await picker.waitFor({ state: 'detached' })
  }
  writeFileSync(join(sandbox.home, 'error.log'), 'example')
  await chat.getByRole('menuitem', { name: /选文件/u }).click()
  await attach('error.log')
  await chat.getByText('error.log', { exact: true }).first().waitFor()
  await input.click()
  await chat.screenshot({ path: join(sandbox.home, 'preview.png'), clip: { x: 0, y: 0, width: 56, height: 56 } })
  await plus.click()
  await chat.getByRole('menuitem', { name: /选图片/u }).click()
  await attach('preview.png')
  await chat.locator(surface).locator('img').first().waitFor()
  await capture(chat, '15-attachments')
  await input.click()
  writeFileSync(join(sandbox.home, 'session.ts'), 'export {}')
  await chat.keyboard.insertText('@')
  await chat.getByRole('listbox').waitFor({ state: 'visible' })
  await capture(chat, '15-files')
})

it('opens just the directory flow and moves the existing draft into the chosen project', async () => {
  const { chat, sandbox } = await openChat()
  const directory = join(sandbox.home, 'acme-api')
  mkdirSync(directory)
  writeFileSync(join(directory, 'session.ts'), 'export {}')
  await chat.keyboard.insertText('看一下这个项目')
  const picker = chat.locator('[data-oa-composer] button[aria-label="选择项目"]')
  await picker.click()
  await chat.getByRole('menuitem', { name: '选别的文件夹…' }).waitFor()
  const laptop = chat.getByRole('menuitem').locator('svg').first()
  expect(await laptop.evaluate(node => node.getBoundingClientRect().width)).toBe(15)
  await capture(chat, '03')
  await chat.getByRole('menuitem', { name: '选别的文件夹…' }).click()
  await chat.locator('[data-oa-file-picker]').waitFor()
  await capture(chat, '03-addOnly')
  await chooseByPath(chat, directory)
  await expect.poll(() => picker.textContent()).toContain('acme-api')
  const input = chat.locator(editor)
  await expect.poll(() => input.textContent()).toContain('看一下这个项目')
  expect(await picker.locator('span[title]').getAttribute('title')).toContain('acme-api')
  await capture(chat, '02')
  await input.click()
  await chat.keyboard.press('End')
  await chat.keyboard.insertText(' @sess')
  await chat.getByRole('option').filter({ hasText: 'session.ts' }).first().waitFor()
  await capture(chat, '15-project')
  await chat.keyboard.press('Escape')
  await input.click()
  await chat.keyboard.press('Meta+a')
  await chat.keyboard.press('Backspace')
  const starter = chat.getByRole('button', { name: '整理改动' })
  await starter.hover()
  await capture(chat, '02-starters')
  await starter.click()
  await expect.poll(() => input.textContent()).toContain('整理改动：')
  await picker.click()
  await chat.getByRole('menuitem', { name: '选别的文件夹…' }).waitFor()
  await capture(chat, '03-project')
})

it('browses the narrow CLI list and the full model picker without committing unavailable rows', async () => {
  const { chat } = await openChat()
  const cli = chat.locator('[data-model-picker]')
  await cli.click()
  const lists = chat.locator('[data-list]')
  await expect.poll(() => lists.count()).toBe(4)
  expect(await chat.getByRole('menu').locator('input').count()).toBe(0)
  const rows = chat.locator('[data-list=cli]').getByRole('menuitemradio')
  await expect.poll(() => rows.filter({ hasText: 'Codex' }).isDisabled()).toBe(true)
  expect(await rows.filter({ hasText: 'Other' }).isDisabled()).toBe(true)
  const refresh = chat.locator('[data-list=cli] button[title]:not([role])')
  await expect.poll(() => refresh.evaluateAll(buttons => buttons.map(button => button.getAttribute('title')))).toEqual(['没有安装', '没接上，点一下重新检测'])
  const centers = await rows.locator('svg').evaluateAll(icons => icons.map((icon) => {
    const rect = icon.getBoundingClientRect()
    return rect.left + rect.width / 2
  }))
  expect.soft(new Set(centers).size, JSON.stringify(centers)).toBe(1)
  const starts = await rows.locator('span').evaluateAll(labels => labels.map(label => label.getBoundingClientRect().left))
  expect(new Set(starts).size, JSON.stringify(starts)).toBe(1)
  await refresh.first().click()
  await chat.keyboard.press('ArrowDown')
  expect(await chat.locator('[data-list=cli] [aria-current=true]').textContent()).toContain('Claude')
  await chat.keyboard.press('ArrowUp')
  expect(await chat.locator('[data-list=cli] [aria-current=true]').textContent()).toContain('Claude')
  await capture(chat, '09')
  await rows.filter({ hasText: 'Claude' }).first().click()
  await chat.locator('[data-list=supplier]').waitFor()
  await capture(chat, '09-next')
  await chat.keyboard.press('Escape')
  await chat.locator(editor).click()
  await chat.keyboard.press('Meta+Shift+Enter')
  await expect.poll(() => chat.locator(surface).evaluate(node => node.clientWidth)).toBeGreaterThanOrEqual(610)
  await cli.click()
  await expect.poll(() => lists.count()).toBe(4)
  await capture(chat, '07')
  await chat.keyboard.press('ArrowRight')
  await capture(chat, '18')
  await chat.keyboard.press('Escape')
  await expect.poll(() => lists.count()).toBe(0)
})

/** Leave the mode new conversations start in, which asks for nothing, for the first one that asks. */
async function chooseAskingMode(page: Page) {
  const mode = page.locator('[data-mode]')
  await mode.click()
  await page.locator('[role=menuitem][data-danger=false]').first().click()
  await expect.poll(() => mode.getAttribute('data-danger')).toBe('false')
}

it('confirms a dangerous mode only after explicit acknowledgement and lets Escape cancel first', async () => {
  const { chat } = await openChat()
  const mode = chat.locator('[data-mode]')
  expect(await mode.getAttribute('data-danger')).toBe('true')
  await chooseAskingMode(chat)
  const original = await mode.getAttribute('title')
  await mode.click()
  const danger = chat.locator('[role=menuitem][data-danger=true]').first()
  await danger.waitFor()
  await capture(chat, '14')
  await danger.click()
  const dialog = chat.getByRole('dialog')
  await dialog.waitFor()
  expect(await dialog.evaluate(node => node.getBoundingClientRect().width)).toBe(440)
  expect(await chat.evaluate(() => document.activeElement?.textContent)).toBe('切换')
  expect(await dialog.locator('p').textContent()).toContain('什么都不问')
  expect(await dialog.locator('h2').textContent()).toBe('切到「完全访问」？')
  await capture(chat, '21')
  await chat.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  expect(await mode.getAttribute('title')).toBe(original)
  await mode.click()
  await danger.click()
  await chat.keyboard.press('Enter')
  await expect.poll(() => mode.getAttribute('title')).toBe('完全访问')
  await capture(chat, '14-danger')
})

it('offers copying below a reply, and no rating of it or command for feedback', async () => {
  const { chat } = await openChat()
  await say(chat, '你好')
  await chat.locator('p').filter({ hasText: 'script completed' }).waitFor()
  await chat.locator('[data-turn-process]').filter({ hasText: /已完成，用时 \d+秒/u }).waitFor()
  await chat.locator('[data-turn-tail] [data-clock=end]').filter({ hasText: /\d{2}:\d{2}/u }).waitFor()
  const copy = chat.locator('[data-turn-tail]').getByRole('button', { name: '复制', exact: true })
  await copy.waitFor()
  const names = await copy.evaluate(button => [...button.parentElement?.querySelectorAll('button') ?? []].map(each => each.getAttribute('aria-label')))
  expect(names).toEqual(['复制'])
  await capture(chat, '0327-回答底下')
  await chat.locator(editor).click()
  await chat.keyboard.insertText('/')
  await chat.locator('[data-trigger-menu]').waitFor()
  expect(await chat.locator('[data-trigger-menu]').innerText()).not.toMatch(/反馈|feedback/iu)
})

it('renders the host language on the default English canvas', async () => {
  const { chat: page } = await openChat('en-US')
  await page.getByRole('button', { name: 'Choose a project' }).waitFor()
  expect(await page.getByText('↩ Send · ⇧↩ New line').count()).toBe(0)
  expect(await page.locator(editor).getAttribute('data-placeholder')).toBe('What would you like to do?')
  await page.getByRole('button', { name: 'Attachments', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Choose images from computer…' }).waitFor()
  await capture(page, '01-en')
  const heights = await page.getByRole('menuitem', { name: /computer/u }).evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))
  expect(heights).toEqual([30, 30])
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Choose a project' }).click()
  await page.getByText('Choose another directory on this computer…').waitFor()
  await capture(page, '03-en')
  await page.keyboard.press('Escape')
  await page.locator('[data-model-picker]').click()
  await page.locator('[data-list=cli]').waitFor()
  await checkColumns(page)
  await capture(page, '09-en')
  await page.keyboard.press('Escape')
  await chooseAskingMode(page)
  await page.locator('[data-mode]').click()
  const danger = page.locator('[role=menuitem][data-danger=true]').first()
  await danger.waitFor()
  await capture(page, '14-en')
  await danger.click()
  await page.getByRole('dialog').waitFor()
  await capture(page, '21-en')
  await page.keyboard.press('Escape')
  await resizeComposer(page, 260)
  await capture(page, '01-en-260')
  await page.locator(editor).click()
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(() => page.locator(surface).evaluate(node => node.clientWidth)).toBeGreaterThanOrEqual(610)
  await page.locator('[data-model-picker]').click()
  await expect.poll(() => page.locator('[data-list]').count()).toBe(4)
  const names = page.locator('[data-list=cli] button:disabled')
  const row = names.filter({ hasText: 'Codex' })
  expect(await row.getAttribute('title')).toBeTruthy()
  const label = row.getByText('Codex', { exact: true })
  expect(await label.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await capture(page, '07-en')
})

it('cancels the dangerous confirmation with Escape without interrupting a running reply', async () => {
  const { chat, sandbox } = await openChat()
  await chooseAskingMode(chat)
  await chat.locator(editor).click()
  await say(chat, 'scenario-hold 0')
  const reply = chat.getByText('waiting on the card', { exact: false }).first()
  await reply.waitFor()
  await chat.locator('[data-mode]').click()
  await chat.locator('[role=menuitem][data-danger=true]').first().click()
  await chat.getByRole('dialog').waitFor()
  await chat.keyboard.press('Escape')
  await chat.getByRole('dialog').waitFor({ state: 'hidden' })
  await chat.locator(editor).click()
  await chat.keyboard.insertText('暂不发送')
  await expect.poll(() => chat.locator(editor).textContent()).toContain('暂不发送')
  expect(await reply.isVisible()).toBe(true)
  expect(existsSync(join(sandbox.home, 'stopped-runs'))).toBe(false)
})

it('tabs through the wide draft in visual order and keeps the location visible when resizing', async () => {
  const { chat } = await openChat()
  await chat.keyboard.press('Meta+Shift+Enter')
  await expect.poll(() => chat.locator(surface).evaluate(node => node.clientWidth)).toBeGreaterThanOrEqual(610)
  const host = chat.getByRole('button', { name: '选择项目', exact: true })
  await host.focus()
  await capture(chat, '01-wide')
  await chat.locator(editor).click()
  await chat.keyboard.insertText('示例')
  await host.focus()
  await chat.keyboard.press('Tab')
  await expect.poll(() => chat.evaluate(() => document.activeElement?.textContent)).toBe('接手终端里开的对话…')
  const order = [
    '[data-composer-input]', 'button[aria-label="附件"]', '[data-mode]', '[data-model-picker]',
    'button[aria-label="展开输入框"]', '[data-action=send]',
  ]
  for (const [index, selector] of order.entries()) {
    await chat.keyboard.press('Tab')
    await expect.poll(() => chat.evaluate(value => document.activeElement?.matches(value), selector)).toBe(true)
    await capture(chat, '18-tab-' + String(index))
  }
  await chat.locator(editor).click()
  await chat.keyboard.press('Meta+Shift+Enter')
  await expect.poll(() => chat.locator(surface).evaluate(node => node.clientWidth)).toBeLessThan(610)
  for (const target of [630, 600, 545, 460, 405, 350, 300, 260]) {
    await resizeComposer(chat, target)
    expect(await host.locator('svg').first().evaluate(node => node.getBoundingClientRect().width)).toBe(16)
    await capture(chat, '01-' + String(target))
  }
})

async function resizeComposer(chat: Page, target: number) {
  const grip = chat.locator('[data-oa-card] [data-edge=se]').first()
  const rect = await grip.boundingBox()
  if (!rect) throw new Error('No resize handle')
  const width = await chat.locator(surface).evaluate(node => node.clientWidth)
  const x = rect.x + rect.width / 2
  const y = rect.y + rect.height / 2
  await chat.mouse.move(x, y)
  await chat.mouse.down()
  await chat.mouse.move(x + target - width, y, { steps: 8 })
  await chat.mouse.up()
  await expect.poll(() => chat.locator(surface).evaluate(node => node.clientWidth)).toBe(target)
}

it('shows the German draft hint on a narrow card', async () => {
  const { chat } = await openChat('de-DE')
  await resizeComposer(chat, 260)
  await capture(chat, '01-de-260')
  await chat.locator('[data-model-picker]').click()
  await checkColumns(chat)
  await capture(chat, '09-de-260')
})

async function checkColumns(page: Page) {
  const panel = page.getByRole('menu')
  await panel.waitFor()
  const menu = await panel.boundingBox()
  const card = await page.locator('[data-oa-card]').first().boundingBox()
  if (!menu || !card) throw new Error('Missing picker or card')
  const lists = panel.locator('[data-list]')
  const starts = await lists.evaluateAll(items => items.map(item => item.getBoundingClientRect().top))
  expect(starts).toHaveLength(4)
  // In a narrow card the efforts lie below the three other columns.
  const [first = 0, ...others] = starts
  const efforts = others.pop() ?? 0
  expect(others).toEqual([first, first])
  if (card.width > 340) expect(efforts).toBe(first)
  else expect(efforts).toBeGreaterThan(first)
  expect(menu.x).toBeGreaterThanOrEqual(card.x)
  expect(menu.x + menu.width).toBeLessThanOrEqual(card.x + card.width)
}
