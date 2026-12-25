/**
 * Files dragged in from the system, in the whole window (开发员丙, S9 拖文件进卡, L6): only the conversation card under
 * the pointer lights, saying where the files go; letting go on its head puts them into its input as letting go on its
 * content does; letting go on the empty canvas asks which conversation, then puts them there.
 */
import type { JSHandle, Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { addSecondCard, cards, givePaths, newChat, openCanvas, referredFiles } from './support/composition-window.ts'

async function noteTransfer(page: Page): Promise<JSHandle<DataTransfer>> {
  return page.evaluateHandle(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['one'], '限流方案.md', { type: 'text/markdown' }))
    return transfer
  })
}

async function dragOver(target: Locator, transfer: JSHandle<DataTransfer>) {
  for (const type of ['dragenter', 'dragover']) await target.dispatchEvent(type, { dataTransfer: transfer })
}

it('lights only the conversation card under a file drag, and a drop on its head goes into its input (L6)', async () => {
  const { page } = await openCanvas()
  await givePaths(page)
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const transfer = await noteTransfer(page)
  await dragOver(first.locator('[data-oa-card-head]'), transfer)
  await expect.poll(() => first.getAttribute('data-file-drop-target')).toBe('')
  expect(await second.getAttribute('data-file-drop-target')).toBeNull()
  const label = first.locator('[data-oa-file-drop-label]')
  expect(await label.textContent()).toBe('Into the input of “New session”')
  // One line round the card over its own shadow's two layers: no halo, no glow.
  const edge = await first.evaluate(element => getComputedStyle(element).boxShadow)
  expect(edge).toContain('rgb(86, 182, 194) 0px 0px 0px 1.5px')
  expect(edge.split('px, ')).toHaveLength(3)
  // At the card's foot, 12 in from the left and 16 up from the bottom (S9 .droplbl), in the merge tone.
  const [box, card] = [await label.boundingBox(), await first.boundingBox()]
  if (box === null || card === null) throw new Error('no label')
  expect(box.x - card.x).toBeCloseTo(12, 0)
  expect(card.y + card.height - (box.y + box.height)).toBeCloseTo(16, 0)
  // Moving on to the other card's content lights that one instead; the empty canvas lights none.
  await dragOver(second.locator('[data-oa-card-body]'), transfer)
  await expect.poll(() => second.getAttribute('data-file-drop-target')).toBe('')
  expect(await first.getAttribute('data-file-drop-target')).toBeNull()
  await dragOver(page.locator('[data-oa-canvas]'), transfer)
  await expect.poll(() => page.locator('[data-file-drop-target]').count()).toBe(0)

  await dragOver(first.locator('[data-oa-card-head]'), transfer)
  await first.locator('[data-oa-card-head]').dispatchEvent('drop', { dataTransfer: transfer })
  await first.locator(referredFiles).waitFor()
  expect(await first.locator(referredFiles).textContent()).toContain('限流方案.md')
  expect(await second.locator(referredFiles).count()).toBe(0)
  await expect.poll(() => page.locator('[data-file-drop-target]').count()).toBe(0)
  await transfer.dispose()
})

it('asks which conversation files let go on the empty canvas go into, then puts them there (L6)', async () => {
  const { page } = await openCanvas()
  await givePaths(page)
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const transfer = await noteTransfer(page)
  const stage = page.locator('[data-oa-canvas]')
  await dragOver(stage, transfer)
  await stage.dispatchEvent('drop', { dataTransfer: transfer, clientX: 600, clientY: 760 })
  await page.getByRole('menuitem', { name: 'Add to chat…' }).hover()
  const submenu = page.getByRole('menu').nth(1)
  const rows = submenu.getByRole('menuitem')
  await expect.poll(() => rows.count()).toBe(3)
  expect(await rows.nth(2).textContent()).toBe('New conversation')
  // The second card is focused, so it is the one being looked at: listed first; pick the other.
  await rows.nth(1).click()
  await first.locator(referredFiles).waitFor()
  expect(await first.locator(referredFiles).textContent()).toContain('限流方案.md')
  expect(await second.locator(referredFiles).count()).toBe(0)
  expect(await page.locator(cards).count()).toBe(2)
  await transfer.dispose()
})
