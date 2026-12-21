/**
 * The file icons outside the tree, on the application's own surfaces: a file attached to a message, the files a turn
 * changed, and those it hands over (headless, a real Host, a scripted model, the sandbox's own folders).
 */
import type { Page } from 'playwright'
import { expect, it } from 'vitest'
import { editor, newChat, openCanvas, say } from '../../canvas/tests/support/composition-window.ts'
import { ANSWER_TIMEOUT, shoot } from '../../component-editor/tests/support/files-window.ts'

const TIMEOUT = 120_000

/** How many icons of the theme are drawn beside a name; the fallback icons are drawn in place, without an image. */
function themedBeside(page: Page, name: string) {
  return expect.poll(() => page.getByText(name, { exact: true }).evaluateAll(labels => labels.some((label) => {
    const around = label.closest('button, li, a, [role="listitem"], [class*="card" i], [class*="chip" i]') ?? label.parentElement
    return around?.querySelector('img[src^="data:image/svg"], [data-file-icon]') != null
  })), { timeout: ANSWER_TIMEOUT })
}

it('draws the theme\'s icons on attachments, changed files and files handed over', { timeout: TIMEOUT }, async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await page.getByRole('button', { name: 'Attachments', exact: true }).click()
  const choosing = page.waitForEvent('filechooser')
  await page.getByRole('menuitem').last().click()
  await (await choosing).setFiles([
    { name: 'App.tsx', mimeType: 'text/plain', buffer: Buffer.from('export {}') },
    { name: 'data.json', mimeType: 'application/json', buffer: Buffer.from('{}') },
  ])
  await themedBeside(page, 'data.json').toBe(true)
  await shoot(page, '30-对话附件')
  await page.locator(editor).click()
  await say(page, 'scenario-files')
  await page.getByText('script completed').waitFor({ timeout: ANSWER_TIMEOUT })
  await themedBeside(page, 'readme.md').toBe(true)
  await shoot(page, '31-交付物')
  await page.locator('li').filter({ hasText: 'package.json' }).last().scrollIntoViewIfNeeded()
  await shoot(page, '32-改动列表')
})
