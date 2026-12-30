import { setTimeout as delay } from 'node:timers/promises'
import { terminal } from './actions.ts'
import type { Page } from './pair.ts'

/** Let the running shell show its PID and actual PTY size in the visible terminal title. */
export async function measure(page: Page, other: Page, turn: number) {
  await page.bringToFront()
  await page.locator(terminal).click()
  await delay(250)
  if (turn === 1) {
    await page.keyboard.type(`while read -r n; do printf '\\033]2;size-%s-%s-%s\\007' "$n" "$$" "$(stty size)"; done`)
    await page.keyboard.press('Enter')
  }
  await page.keyboard.type(String(turn))
  await page.keyboard.press('Enter')
  const title = '.shownCardTab .title'
  const match = new RegExp('^size-' + turn + '-(\\d+)-(\\d+) (\\d+)$')
  const label = page.locator(title).filter({ hasText: match })
  await label.waitFor()
  const text = await label.innerText()
  await other.locator(title).filter({ hasText: text }).waitFor()
  const [, pid, rows, cols] = text.match(match)!
  return { pid, rows: Number(rows), cols: Number(cols) }
}
