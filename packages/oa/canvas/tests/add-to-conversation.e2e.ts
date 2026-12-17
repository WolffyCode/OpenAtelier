/**
 * 「添加到对话…」 in the whole window (开发员丙, S9 七, L4): a file link in one conversation, right-clicked, offers every
 * conversation on the canvas; the file goes into the picked one's input, unsent, and that conversation gets the
 * keyboard. The scripted model answers 「scenario-link」 with a link to a file.
 */
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { addSecondCard, cards, editor, newChat, openCanvas, say } from './support/composition-window.ts'

const chip = '[data-composer-chip]'

/** Right-click the file link and point at 「Add to chat…」: its submenu, and its rows. */
async function submenuOfAddToChat(page: Page) {
  await page.getByRole('button', { name: 'Read the note' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add to chat…' }).hover()
  const menus = page.getByRole('menu')
  await expect.poll(() => menus.count()).toBe(2)
  const submenu = menus.nth(1)
  return { submenu, rows: submenu.getByRole('menuitem') }
}

/** A card's input holds the note's chip, and has the keyboard. */
async function holdsTheNote(card: Locator) {
  await expect.poll(() => card.locator(`${editor} ${chip}`).textContent()).toContain('canvas-note.txt')
  await expect.poll(() => card.locator(editor).evaluate(element => element === document.activeElement)).toBe(true)
}

it('offers the canvas\'s conversations for a file link and puts the file into the picked one, unsent (L4)', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-link')
  await page.getByRole('button', { name: 'Read the note' }).waitFor()
  const { first, second } = await addSecondCard(page)
  await say(page, 'second conversation')
  // The second conversation's reply; the first one's is the link.
  const replies = () => page.locator('p').filter({ hasText: 'script completed' }).count()
  await expect.poll(replies).toBe(1)

  // The conversation right-clicked in is the one being looked at: first; the other next; a new one last, apart.
  const opened = await submenuOfAddToChat(page)
  await expect.poll(() => opened.rows.count()).toBe(3)
  expect(await opened.rows.nth(2).textContent()).toBe('New conversation')
  expect(await opened.submenu.getByRole('separator').count()).toBe(1)
  await opened.rows.nth(1).click()
  await holdsTheNote(second)
  expect(await first.locator(`${editor} ${chip}`).count()).toBe(0)
  // Not sent: no new message, the chip waits in the input.
  expect(await replies()).toBe(1)

  // The one that took the file is listed first next time, whatever is looked at.
  const again = await submenuOfAddToChat(page)
  await again.rows.nth(0).click()
  await expect.poll(() => second.locator(`${editor} ${chip}`).count()).toBe(2)

  // 新开一个对话: a third card beside the focused one, with the file in its input.
  const last = await submenuOfAddToChat(page)
  await last.rows.nth(2).click()
  await expect.poll(() => page.locator(cards).count()).toBe(3)
  const third = page.locator(cards).filter({ hasNot: page.getByRole('button', { name: 'Read the note' }) })
    .filter({ hasNotText: 'second conversation' })
  await holdsTheNote(third)
})
