/**
 * The file icons outside the tree, on the application's own surfaces: a file attached to a message, the files a turn
 * changed (headless, a real Host, a stand-in for Claude, the sandbox's own folders).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it, vi } from 'vitest'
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

it('draws the theme\'s icons on attachments and changed files', { timeout: TIMEOUT }, async () => {
  const { page, sandbox } = await openCanvas('script')
  const directory = join(sandbox.home, 'attachments')
  mkdirSync(directory)
  writeFileSync(join(directory, 'App.tsx'), 'export {}')
  writeFileSync(join(directory, 'data.json'), '{}')
  await newChat(page)
  const native = vi.fn()
  page.on('filechooser', native)
  await page.getByRole('button', { name: 'Attachments', exact: true }).click()
  await page.getByRole('menuitem', { name: /Choose files/u }).click()
  const picker = page.locator('[data-oa-file-picker]')
  const search = picker.locator('label input')
  await search.fill(directory)
  await search.press('Enter')
  await picker.locator('[data-oa-picker-item$="/App.tsx"]').click()
  await picker.locator('[data-oa-picker-item$="/data.json"]').click({ modifiers: ['Meta'] })
  await picker.locator('[data-oa-picker-confirm]').click()
  await picker.waitFor({ state: 'detached' })
  page.off('filechooser', native)
  expect(native).not.toHaveBeenCalled()
  await themedBeside(page, 'App.tsx').toBe(true)
  await themedBeside(page, 'data.json').toBe(true)
  await shoot(page, '30-对话附件')
  await page.locator(editor).click()
  await say(page, 'scenario-files')
  await page.getByRole('paragraph').filter({ hasText: /^script completed$/u }).waitFor({ timeout: ANSWER_TIMEOUT })
  const changed = page.locator('[data-changed-files]')
  const paths = changed.locator('li')
  await expect.poll(() => paths.count(), { timeout: ANSWER_TIMEOUT }).toBe(3)
  for (const name of ['readme.md', 'package.json', 'src/App.tsx']) await paths.getByText(name, { exact: true }).waitFor()
  await changed.scrollIntoViewIfNeeded()
  await shoot(page, '32-改动列表')
  // Only a single-file summary uses the file's icon. A group has a generic code icon.
  await page.locator(editor).click()
  await say(page, 'scenario-files single')
  await changed.filter({ hasText: 'Edited readme.md' }).waitFor({ timeout: ANSWER_TIMEOUT })
  await themedBeside(page, 'Edited readme.md').toBe(true)
  await shoot(page, '31-改动')
})
