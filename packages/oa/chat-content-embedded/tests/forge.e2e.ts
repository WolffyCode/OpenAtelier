/** GitHub references through the real composer, prompt and an offline provider. */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { chooseByPath } from '../../file-picker/tests/support/pick.ts'
import { resizeCard } from '../../canvas/tests/support/card-size.ts'
import { editor, newChat, openAnotherWindow, openCanvas } from '../../canvas/tests/support/composition-window.ts'

it('sends the selected change request, distinct from the issue of the same number', { timeout: 90_000 }, async () => {
  const { page, sandbox } = await openCanvas('script', 'dark', [{ id: 'oa-agent-directory', config: { agents: [
    { id: 'fixture-agent', label: 'Claude', icon: 'claude' },
  ] } }])
  const chat = await openAnotherWindow(page, { width: 1440, height: 960 }, { locale: 'zh-CN', deviceScaleFactor: 2 })
  await newChat(chat)
  const card = chat.locator('[data-oa-card]').first()
  await resizeCard(chat, card, { width: 720, height: 740 })
  const input = card.locator(editor)
  await input.click()
  await chat.keyboard.insertText('请核对目录树的改动。')
  const shoot = async (name: string) => {
    if (!process.env.OA_FORGE_SHOTS) return
    await chat.evaluate(() => document.fonts.ready.then(() => undefined))
    await card.screenshot({ path: join(process.env.OA_FORGE_SHOTS, name + '.png'), animations: 'disabled' })
  }
  await card.getByRole('button', { name: '附件', exact: true }).click()
  await card.getByRole('menuitem', { name: /选文件/u }).waitFor()
  await shoot('menu')
  await card.getByRole('menuitem', { name: /GitHub/u }).click()
  await card.getByRole('searchbox').fill('目录树')
  await card.getByText('修复目录树筛选').waitFor()
  const search = card.getByRole('searchbox')
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
  expect(await search.isVisible()).toBe(true)
  await search.press('Escape')
  await expect.poll(() => input.evaluate(node => node === document.activeElement)).toBe(true)
  await card.getByRole('button', { name: '附件', exact: true }).click()
  await card.getByRole('menuitem', { name: /GitHub/u }).click()
  await search.fill('临时')
  await card.locator('[data-oa-forge-picker]').getByRole('button', { name: '清空' }).click()
  expect(await search.inputValue()).toBe('')
  expect(await search.evaluate(node => node === document.activeElement)).toBe(true)
  await shoot('empty')
  await search.fill('目录树')
  await card.getByText('修复目录树筛选').waitFor()
  await chat.mouse.move(2, 2)
  const active = card.locator('[data-oa-forge-picker] [data-active]')
  await search.press('ArrowUp')
  expect(await active.innerText()).toContain('修复目录树筛选')
  await search.press('ArrowDown')
  expect(await active.innerText()).toContain('目录树筛选结果不全')
  await search.press('ArrowDown')
  expect(await active.innerText()).toContain('修复目录树筛选')
  await shoot('keyboard')
  await search.press('Enter')
  await card.getByText(/修复目录树筛选/u).waitFor()
  await shoot('picked')
  await input.press('Enter')
  await card.getByText('script completed').first().waitFor()
  expect(await card.innerText()).not.toContain('https://github.com/atelier/editor/pull/42')
  await card.locator('[data-oa-sent-forge]').getByRole('link', { name: /合并请求.*atelier\/editor#42.*修复目录树筛选/u }).waitFor()
  expect(JSON.parse(readFileSync(join(sandbox.home, 'received-forge.json'), 'utf8'))).toEqual([{
    type: 'forge_change_request', mimeType: 'application/paseo-forge-change-request', forge: 'github', number: 42,
    title: '修复目录树筛选', url: 'https://github.com/atelier/editor/pull/42', body: 'Filter all rows', baseRefName: 'main', headRefName: 'filter',
  }])
  expect(await card.locator('[data-oa-sent-forge] a').getAttribute('href')).toBe('https://github.com/atelier/editor/pull/42')
  await shoot('sent')
  await chat.reload()
  await card.getByText('script completed').first().waitFor()
  expect(await card.innerText()).not.toContain('https://github.com/atelier/editor/pull/42')
  await card.locator('[data-oa-sent-forge]').getByRole('link', { name: /合并请求.*atelier\/editor#42.*修复目录树筛选/u }).waitFor()
  const issue = 'https://github.com/atelier/editor/issues/42'
  const other = 'https://github.com/atelier/other/issues/42'
  await input.click()
  await chat.keyboard.insertText(`${other} ${issue} ${issue}#comment`)
  const references = card.locator('[data-oa-forge]')
  await references.first().waitFor()
  expect(await references.count()).toBe(1)
  expect(await references.first().getAttribute('data-oa-forge')).toBe(issue)
  await references.first().hover()
  await references.getByRole('button').click()
  await input.click()
  await chat.keyboard.press('End')
  await chat.keyboard.insertText(' 继续核对')
  await card.getByRole('button', { name: '附件', exact: true }).click()
  await card.getByRole('menuitem', { name: /GitHub/u }).click()
  await card.getByRole('searchbox').fill('目录树')
  await card.getByText('目录树筛选结果不全').waitFor()
  expect(await references.count()).toBe(0)
  await search.press('Enter')
  await references.first().waitFor()
  expect(await references.count()).toBe(1)
  const typed = await input.innerText()
  await input.press('Enter')
  await card.getByText('script completed').last().waitFor()
  await expect.poll((): unknown => JSON.parse(readFileSync(join(sandbox.home, 'received-forge.json'), 'utf8'))).toMatchObject([
    { type: 'forge_issue', url: issue },
  ])
  await expect.poll(() => card.locator('[data-message-bubble]').last().innerText()).toBe(typed)
})

it('resolves an unmatched link on choosing a repository, and leaves a removed one out', { timeout: 90_000 }, async () => {
  const { page, sandbox } = await openCanvas('script', 'dark', [{ id: 'oa-agent-directory', config: { agents: [
    { id: 'fixture-agent', label: 'Claude', icon: 'claude' },
  ] } }])
  const chat = await openAnotherWindow(page, { width: 1440, height: 960 }, { locale: 'zh-CN' })
  await newChat(chat)
  const input = chat.locator(editor)
  await input.click()
  await chat.keyboard.insertText('https://github.com/atelier/editor/issues/73')
  const label = chat.locator('[data-oa-forge]')
  const picker = chat.locator('[data-oa-composer] button[aria-label="选择项目"]')
  const select = async (folder: string) => {
    const directory = join(sandbox.home, folder)
    mkdirSync(directory)
    await picker.click()
    await chat.getByRole('menuitem', { name: '选别的文件夹…' }).click()
    await chooseByPath(chat, directory)
    await expect.poll(() => picker.textContent()).toContain(folder)
  }
  const log = join(sandbox.home, 'searched-forge')
  await expect.poll(() => existsSync(log) && readFileSync(log, 'utf8')).toContain('73')
  expect(await label.count()).toBe(0)
  await select('editor-project')
  await label.waitFor()
  expect(await label.innerText()).toContain('editor#73')
  await label.hover()
  await label.getByRole('button').click()
  await input.click()
  await chat.keyboard.press('End')
  await chat.keyboard.insertText(' https://github.com/atelier/editor/issues/42')
  await chat.locator('[data-oa-forge$="/42"]').waitFor()
  expect(await label.count()).toBe(1)
})
