/** Card composer, in the actual canvas with the isolated scripted host. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
type Page = Awaited<ReturnType<typeof openCanvas>>['page']
import { expect, it, onTestFinished } from 'vitest'
import { editor, newChat, openCanvas, say } from '../../canvas/tests/support/composition-window.ts'

const surface = '[data-oa-composer] [data-composer-card]'
const shots = process.env.OA_COMPOSER_SHOTS
const viewport = { width: 1440, height: 900 }

async function openChat() {
  const { page, sandbox } = await openCanvas('script')
  const browser = page.context().browser()
  if (!browser) throw new Error('The canvas has no browser')
  const context = await browser.newContext({
    viewport, locale: 'zh-CN', colorScheme: 'dark', deviceScaleFactor: 2, storageState: await page.context().storageState(),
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

it('uses the draft and live editor heights, opens only the two file choices and sends through the card', async () => {
  const { chat, sandbox } = await openChat()
  const input = chat.locator(editor)
  await expect.poll(() => input.getAttribute('data-placeholder')).toBe('说说要做什么')
  await capture(chat, '01')
  expect(await input.evaluate(node => node.getBoundingClientRect().height)).toBe(60)
  expect(await chat.locator(surface).evaluate(node => node.getBoundingClientRect().height)).toBe(101)
  await say(chat, 'scenario-hold 0')
  await chat.getByText('waiting on the card', { exact: false }).first().waitFor()
  await chat.getByText('↩ 插话 · ⌃↩ 排队 · Esc 停止').waitFor()
  expect(await input.evaluate(node => node.getBoundingClientRect().height)).toBe(36)
  expect(await chat.locator(surface).evaluate(node => node.getBoundingClientRect().height)).toBe(77)
  await capture(chat, '05')
  const plus = chat.getByRole('button', { name: '附件', exact: true })
  await plus.click()
  expect(await chat.getByRole('menuitem').allTextContents()).toEqual(['从电脑选图片…', '从电脑选文件…'])
  await chat.keyboard.press('Escape')
  await chat.getByRole('menu').waitFor({ state: 'hidden' })
  await chat.getByText('↩ 插话 · ⌃↩ 排队 · Esc 停止').waitFor()
  await input.click()
  await chat.keyboard.press('Escape')
  await expect.poll(() => chat.getByText('↩ 插话 · ⌃↩ 排队 · Esc 停止').count()).toBe(0)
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
  const choosing = chat.waitForEvent('filechooser')
  await chat.getByRole('menuitem').last().click()
  const chooser = await choosing
  await chooser.setFiles([{ name: 'error.log', mimeType: 'text/plain', buffer: Buffer.from('example') }])
  await chat.getByText('error.log', { exact: true }).first().waitFor()
  await input.click()
  const imageChooser = chat.waitForEvent('filechooser')
  await plus.click()
  await chat.getByRole('menuitem').first().click()
  const preview = await chat.screenshot({ clip: { x: 0, y: 0, width: 56, height: 56 } })
  await (await imageChooser).setFiles([{ name: 'preview.png', mimeType: 'image/png', buffer: preview }])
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
  const picker = chat.locator('[data-oa-composer] button[title="目录"]')
  await picker.click()
  await chat.getByPlaceholder('搜目录').waitFor()
  await capture(chat, '03')
  await chat.getByRole('menuitem', { name: '从本机选别的目录…' }).click()
  await chat.getByRole('button', { name: '编辑路径' }).click()
  const path = chat.getByRole('textbox', { name: '编辑路径' })
  await path.fill(directory)
  await path.press('Enter')
  await chat.getByRole('button', { name: '打开', exact: true }).click()
  await expect.poll(() => picker.textContent()).toContain('acme-api')
  const input = chat.locator(editor)
  await expect.poll(() => input.textContent()).toContain('看一下这个项目')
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
  const starter = chat.getByRole('button', { name: '最近改了什么' })
  await starter.hover()
  await capture(chat, '02-starters')
  await starter.click()
  await expect.poll(() => input.textContent()).toContain('最近 7 天')
  await picker.click()
  await chat.getByPlaceholder('搜目录').waitFor()
  await capture(chat, '03-project')
})
