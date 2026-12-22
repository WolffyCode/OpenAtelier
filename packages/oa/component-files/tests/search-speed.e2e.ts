/**
 * How fast finding by name is, in the whole window over a real folder (headless, a real Host). It measures and writes the
 * numbers to the file named, and holds nothing to a limit; run it by hand, before and after a change of the search:
 * `OA_SEARCH_SPEED=/tmp/search-speed.txt OA_SEARCH_TREE=/tmp/a-large-folder npx vitest run --config vitest.e2e.config.ts
 * packages/oa/component-files/tests/search-speed.e2e.ts`
 *
 * Clock: from the letter to the first frame that says something else of what was found, and to the second frame after the
 * search ended.
 * The longest task is the longest the page was busy without a break meanwhile.
 */
import { writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { it } from 'vitest'
import { ANSWER_TIMEOUT, cardOf, openFilesWindow } from '../../component-editor/tests/support/files-window.ts'

const REPORT = process.env.OA_SEARCH_SPEED
const TREE = process.env.OA_SEARCH_TREE ?? ''
const QUERIES = ['m', 'me', 'men', 'menu', 'fpm', 'dllc', 'e', 'x', '']

interface Typed {
  readonly first: number
  readonly whole: number
  readonly longest: number
  readonly said: string
  readonly rows: number
}

it.skipIf(REPORT === undefined)('measures finding by name over a real folder', { timeout: 240_000 }, async () => {
  const { page, probe } = await openFilesWindow()
  const { cardId } = await probe.openTree({ directory: TREE })
  const card = cardOf(page, cardId)
  await card.locator('[data-files-path] button').nth(3).waitFor({ timeout: ANSWER_TIMEOUT })
  await page.evaluate(`
    window.__find = async (text) => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      const field = document.querySelector('[data-files-search]')
      const body = document.querySelector('[data-files-body]')
      const longest = []
      const watch = new PerformanceObserver(list => { for (const task of list.getEntries()) longest.push(task.duration) })
      watch.observe({ entryTypes: ['longtask'] })
      const before = document.querySelector('[data-files-search-status]').textContent
      const started = performance.now()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text)
      field.dispatchEvent(new Event('input', { bubbles: true }))
      let first
      const said = document.querySelector('[data-files-search-status]')
      const isFound = () => said.textContent !== before
      if (text !== '') {
        while (body.getAttribute('aria-busy') !== 'true' && performance.now() - started < 500) { await frame(); if (first === undefined && isFound()) first = performance.now() - started }
        while (body.getAttribute('aria-busy') === 'true') { await frame(); if (first === undefined && isFound()) first = performance.now() - started }
      }
      await frame()
      await frame()
      const whole = performance.now() - started
      await new Promise(resolve => setTimeout(resolve, 200))
      watch.disconnect()
      return {
        first: first ?? whole, whole, longest: Math.max(0, ...longest),
        said: document.querySelector('[data-files-search-status]')?.textContent ?? '', rows: document.querySelectorAll('[data-files-path]').length,
      }
    }`)
  const lines = [`load ${loadavg().map(value => value.toFixed(1)).join(' ')}`]
  await card.locator('[data-oa-files-search]').first().click()
  await card.locator('[data-files-search]').waitFor()
  for (const query of QUERIES) {
    const { first, whole, longest, said, rows } = await page.evaluate<Typed>(`window.__find(${JSON.stringify(query)})`)
    lines.push(`"${query}": first ${first.toFixed(0)} ms, whole ${whole.toFixed(0)} ms, longest task ${longest.toFixed(0)} ms; ${said}; ${rows} rows in the document`)
  }
  writeFileSync(REPORT ?? '', `${lines.join('\n')}\n`)
})
