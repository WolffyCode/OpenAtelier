/** GitHub references through the real composer, prompt and an offline provider. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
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
  await shoot('search')
  await card.getByText('修复目录树筛选').click()
  await card.getByText(/修复目录树筛选/u).waitFor()
  await shoot('picked')
  await input.press('Enter')
  await card.getByText('script completed').first().waitFor()
  expect(await card.innerText()).toContain('https://github.com/atelier/editor/pull/42')
  expect(JSON.parse(readFileSync(join(sandbox.home, 'received-forge.json'), 'utf8'))).toEqual([{
    type: 'forge_change_request', mimeType: 'application/paseo-forge-change-request', forge: 'github', number: 42,
    title: '修复目录树筛选', url: 'https://github.com/atelier/editor/pull/42', body: 'Filter all rows', baseRefName: 'main', headRefName: 'filter',
  }])
  await shoot('sent')
})
