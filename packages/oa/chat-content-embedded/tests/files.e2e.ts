import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { resizeCard } from '../../canvas/tests/support/card-size.ts'
import { expect, it } from 'vitest'
import { addSecondCard, editor, newChat, openAnotherWindow, openCanvas } from '../../canvas/tests/support/composition-window.ts'

it('selects a CSV in the chat card and sends it', { timeout: 120_000 }, async () => {
  const { page, sandbox } = await openCanvas('script', 'dark', [{ id: 'oa-agent-directory', config: { agents: [
    { id: 'fixture-agent', label: 'Claude', icon: 'claude' },
  ] } }])
  const chat = await openAnotherWindow(page, { width: 1440, height: 900 }, { locale: 'zh-CN', deviceScaleFactor: 2 })
  await newChat(chat)
  const card = chat.locator('[data-oa-card]').first()
  await resizeCard(chat, card, { width: 620, height: 730 })
  const input = chat.locator(editor)
  await input.click()
  await chat.keyboard.insertText('汇总本月销售额')
  const name = '销售明细.csv'
  const path = join(sandbox.home, name)
  const csv = '日期,金额\n12-01,100'
  writeFileSync(path, csv)
  await chat.getByRole('button', { name: '附件', exact: true }).click()
  await chat.getByRole('menuitem', { name: /选文件/u }).click()
  const picker = chat.locator('[data-oa-file-picker]')
  const search = picker.locator('label input')
  await search.fill(path)
  await search.press('Enter')
  await picker.locator('[data-oa-picker-target]').getByText(name, { exact: false }).waitFor()
  await picker.locator('[data-oa-picker-confirm]').click()
  await picker.waitFor({ state: 'detached' })
  await chat.getByText(name, { exact: false }).first().waitFor()
  const shoot = async (suffix: string) => {
    if (!process.env.OA_FILE_SHOTS) return
    await chat.evaluate(() => document.fonts.ready.then(() => undefined))
    await chat.screenshot({ path: join(process.env.OA_FILE_SHOTS, 'files' + suffix + '.png'), animations: 'disabled' })
  }
  // The file name is visible during upload. Enter at that point leaves the draft unsent.
  const send = card.locator('[data-action=send]')
  await expect.poll(() => send.isEnabled()).toBe(true)
  await input.press('End')
  await shoot('-draft')
  await chat.keyboard.press('Enter')
  await chat.getByText('script completed').first().waitFor()
  await card.getByText(name, { exact: true }).first().waitFor()
  const received = () => JSON.parse(readFileSync(join(sandbox.home, 'canvas-agent.json'), 'utf8')) as {
    rows: { item: { update?: { sessionUpdate: string; attachments?: { type: string; fileName: string; path: string }[] } } }[]
  }[]
  const filesSent = () => received().flatMap(talk => talk.rows.flatMap(({ item }) =>
    item.update?.sessionUpdate === 'user_message_chunk' ? item.update.attachments ?? [] : []))
  await expect.poll(filesSent).toMatchObject([{ type: 'uploaded_file', fileName: name }])
  expect(readFileSync(filesSent()[0]!.path, 'utf8')).toBe(csv)
  await shoot('-sent')
  const drop = async (files: [string, number][]) => {
    await input.evaluate((node, items) => {
      const dataTransfer = new DataTransfer()
      for (const [title, size] of items) dataTransfer.items.add(new File([new Uint8Array(size)], title, { type: 'text/csv' }))
      for (const type of ['dragenter', 'dragover', 'drop']) node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }))
    }, files)
  }
  await drop([['明细.csv', 16], ['retry.csv', 16]])
  const retry = card.getByRole('button', { name: /重试上传.*retry/u })
  await retry.waitFor()
  await retry.hover()
  await chat.waitForTimeout(600)
  await shoot('-retry')
  await retry.click()
  await retry.waitFor({ state: 'detached' })
  await send.click()
  await expect.poll(() => filesSent().map(file => file.fileName)).toEqual([name, '明细.csv', 'retry.csv'])
  await card.getByText('retry.csv', { exact: true }).first().waitFor()
  await input.click()
  await chat.waitForTimeout(800)
  await drop([['大文件.csv', 50 * 1024 * 1024 + 1], ['保留.csv', 27]])
  await chat.getByText(/50 MiB/u).first().waitFor()
  await card.getByText('保留.csv', { exact: true }).waitFor()
  await card.getByText('大文件.csv', { exact: true }).waitFor({ state: 'detached' })
  await shoot('-limit')
  const { second } = await addSecondCard(chat)
  expect(await second.locator(editor).textContent()).toBe('')
  expect(await second.getByText(/销售明细|保留.csv|retry.csv/u).count()).toBe(0)
})
