/**
 * Files dragged in while the Host is down, in the whole window (过目单 141, S16 三): a conversation card whose backend
 * is out of reach does not light and takes nothing, wherever the files are let go on it, and letting go says why on the
 * hint bar; 「添加到哪个对话」 still lists it, greyed with 「不在线」 on its right. Once the Host is back the same card
 * takes files again.
 */
import type { JSHandle, Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import { cards, givePaths, newChat, openCanvas, referredFiles, reply, say } from './support/composition-window.ts'

const hintBar = '[data-oa-toast="hint"]'
const OUT_OF_REACH_HINT = 'Backend offline. Add files once it’s back'
/** How long the window takes to see the Host gone (G8: the link notices at once, the retries start). */
const HOST_DOWN_TIMEOUT_MS = 15_000
/** How long the window takes to reach the Host again once it is back (retries 1, 2, 4… seconds apart). */
const HOST_BACK_TIMEOUT_MS = 30_000
/** The hint bar stays 2.2 seconds, then fades. */
const HINT_GONE_TIMEOUT_MS = 5000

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

/** Drag the files over a part of the card and let go there: the card stays dark, and the hint bar says why. */
async function dropRefused(page: Page, card: Locator, part: Locator, transfer: JSHandle<DataTransfer>) {
  await dragOver(part, transfer)
  expect(await card.getAttribute('data-file-drop-target')).toBeNull()
  expect(await card.locator('[data-oa-file-drop-label]').count()).toBe(0)
  await part.dispatchEvent('drop', { dataTransfer: transfer })
  const hint = page.locator(hintBar)
  await expect.poll(() => hint.textContent()).toBe(OUT_OF_REACH_HINT)
  await hint.waitFor({ state: 'detached', timeout: HINT_GONE_TIMEOUT_MS })
}

it('refuses files on a conversation card while the Host is down, greys it in the chooser, and takes them once it is back (过目单 141)', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  await givePaths(page)
  await newChat(page)
  await say(page, '你好')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const card = page.locator(cards).first()
  await stopHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_DOWN_TIMEOUT_MS }).toBe('offline')
  const transfer = await noteTransfer(page)

  await dropRefused(page, card, card.locator('[data-oa-card-head]'), transfer)
  await dropRefused(page, card, card.locator('[data-oa-card-body]'), transfer)
  expect(await card.locator(referredFiles).count()).toBe(0)

  // On the empty canvas: the chooser lists the conversation, greyed with why on its right; picking it does nothing.
  const stage = page.locator('[data-oa-canvas]')
  await dragOver(stage, transfer)
  await stage.dispatchEvent('drop', { dataTransfer: transfer, clientX: 1500, clientY: 900 })
  await page.getByRole('menuitem', { name: 'Add to chat…' }).hover()
  const rows = page.getByRole('menu').nth(1).getByRole('menuitem')
  await expect.poll(() => rows.count()).toBe(2)
  const offlineRow = rows.first()
  expect(await offlineRow.getAttribute('aria-disabled')).toBe('true')
  expect(await offlineRow.innerText()).toContain('Offline')
  // A real press on the greyed row; Playwright would otherwise wait for it to become enabled.
  await offlineRow.click({ force: true })
  expect(await card.locator(referredFiles).count()).toBe(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  await startHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: HOST_BACK_TIMEOUT_MS }).not.toBe('offline')
  const head = card.locator('[data-oa-card-head]')
  await dragOver(head, transfer)
  await expect.poll(() => card.getAttribute('data-file-drop-target')).toBe('')
  await head.dispatchEvent('drop', { dataTransfer: transfer })
  await card.locator(referredFiles).waitFor()
  expect(await card.locator(referredFiles).textContent()).toContain('限流方案.md')
  await transfer.dispose()
})
