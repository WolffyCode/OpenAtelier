import { join } from 'node:path'
import { expect, it } from 'vitest'
import { resizeCard } from '../../canvas/tests/support/card-size.ts'
import { cards, editor, newChat, openAnotherWindow, openCanvas, say } from '../../canvas/tests/support/composition-window.ts'

it('opens a path in prose and zooms an image from the composer', async () => {
  const { page } = await openCanvas('script', 'dark')
  const chat = await openAnotherWindow(page, { width: 1280, height: 840 }, { locale: 'zh-CN', deviceScaleFactor: 1 })
  await newChat(chat)
  const card = chat.locator(cards).first()
  await resizeCard(chat, card, { width: 620, height: 650 })
  const shot = async (name: string) => {
    const root = process.env.OA_PREVIEW_SHOTS
    if (root) await chat.screenshot({ path: join(root, name + '.png'), animations: 'disabled' })
  }
  await card.locator(editor).click()
  await say(chat, 'scenario-paths')
  await card.getByText(/没有找到/u).first().waitFor()
  await chat.waitForTimeout(700)
  await shot('paths')
  const pixels = await card.locator('[data-chat-flow]').screenshot()
  await card.locator(editor).evaluate((node, data) => {
    const transfer = new DataTransfer()
    const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0))
    transfer.items.add(new File([bytes], 'preview.png', { type: 'image/png' }))
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
  }, pixels.toString('base64'))
  await card.locator('[data-composer-card] img').first().click()
  const image = chat.getByRole('dialog').locator('img')
  await image.waitFor()
  await shot('preview')
  expect(await image.isVisible()).toBe(true)
})
