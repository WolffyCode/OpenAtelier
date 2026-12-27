/** Who draws the code, Markdown and JSON of a conversation, in the real window: a plugin, the settings, or nobody. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { cards, newChat, openCanvas, openSettingsSection, say, verifyBoot } from '../../canvas/tests/support/composition-window.ts'
import { shoutingViewer, type ShoutingViewer } from './support/shouting-viewer.ts'

declare global {
  interface Window { __SHOUT__: ShoutingViewer }
}

const shots = process.env.OA_FILES_SHOTS
const shoot = async (page: Page, name: string): Promise<void> => {
  if (shots) await page.screenshot({ path: join(shots, `选用谁-${name}.png`) })
}
/** Whether a block has colors; it takes them on once it is in sight. */
const isColored = async (block: Locator): Promise<boolean> => {
  await block.scrollIntoViewIfNeeded()
  return await block.locator('[style*="--dsw-code-"]').count() > 0
}

async function choose(page: Page, row: string, option: string): Promise<void> {
  const settings = await openSettingsSection(page, 'general')
  const line = settings.getByText(row, { exact: true }).locator('xpath=../..')
  await line.scrollIntoViewIfNeeded()
  await line.getByRole('button').click()
  await page.getByRole('menuitem', { name: option, exact: true }).click()
  await expect.poll(() => line.getByRole('button').textContent()).toBe(option)
  await shoot(page, `设置-${option}`)
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'detached' })
}

it('draws quoted code with a plugin, as the settings say, and plain when the viewer breaks or the editor is off', { timeout: 180_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'oa-shouting-viewer-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const { page, allowErrors } = await openCanvas('script', 'dark', [shoutingViewer(root)])
  await newChat(page)
  await say(page, 'scenario-blocks')
  const chat = page.locator(cards).filter({ has: page.locator('[data-composer-input]') })
  await chat.getByText('blocks written').waitFor()
  const code = chat.locator('.md-code-block').nth(0)
  const json = chat.locator('.md-code-block').nth(2)
  const shouted = code.locator('[data-shout]')
  await expect.poll(() => isColored(code)).toBe(true)
  await expect.poll(() => isColored(json)).toBe(true)

  // A plugin's viewer draws the file card and the conversation alike, and both go back when it leaves.
  await chat.locator('[data-turn-process]').click()
  await chat.locator('[data-process-activity]').click()
  await page.locator('[data-chat-call-id="fixture-blocks-2"]').getByText('src/tree.ts').click()
  const file = page.locator(cards).locator('[data-code-preview]')
  await file.waitFor()
  await page.evaluate(() => { window.__SHOUT__.on() })
  await shouted.waitFor()
  await page.locator('[data-shout-file]').waitFor()
  await expect.poll(() => isColored(json)).toBe(true)
  await shoot(page, '插件画的')
  await page.evaluate(() => { window.__SHOUT__.off() })
  await file.waitFor()
  await expect.poll(() => isColored(code)).toBe(true)

  // A viewer that throws leaves its own block plain and whole.
  const text = await code.locator('pre').textContent()
  const broken = /^slot entry crashed in 'document\.fragment': Error: the fixture viewer is broken(?:\n|$)/u
  allowErrors(broken)
  const reported = page.waitForEvent('console', line => broken.test(line.text()))
  await page.evaluate(() => { window.__SHOUT__.on(true) })
  expect((await reported).text()).toMatch(broken)
  await expect.poll(() => isColored(code)).toBe(false)
  expect(await code.locator('pre').textContent()).toBe(text)
  await expect.poll(() => isColored(json)).toBe(true)
  await page.evaluate(() => { window.__SHOUT__.off() })

  // The settings take one kind away from the file editor, and hand another to a viewer it would not start with.
  await choose(page, 'Show JSON in chats with', 'Plain text')
  await expect.poll(() => isColored(json)).toBe(false)
  await expect.poll(() => isColored(code)).toBe(true)
  await page.evaluate(() => { window.__SHOUT__.on() })
  await shouted.waitFor()
  await choose(page, 'Show code in chats with', 'Code')
  await expect.poll(() => isColored(code)).toBe(true)
  expect(await shouted.count()).toBe(0)

  // The choices outlive the window.
  await page.reload()
  await verifyBoot(page)
  await chat.getByText('blocks written').waitFor()
  await expect.poll(() => isColored(code)).toBe(true)
  expect(await isColored(json)).toBe(false)

  // Without the file editor everything is plain, still whole, and can be copied.
  await page.evaluate(() => window.__SHOUT__.stopEditor())
  await expect.poll(() => isColored(code)).toBe(false)
  expect(await code.locator('pre').textContent()).toBe(text)
  expect(await code.getByRole('button', { name: 'Copy', exact: true }).count()).toBe(1)
  await shoot(page, '编辑器停了')
})
