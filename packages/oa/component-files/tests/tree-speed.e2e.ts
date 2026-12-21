/**
 * How fast the file tree draws, in the whole window over real folders of a temporary directory (headless, a real Host).
 * It measures and writes the numbers to the file named, and holds nothing to a limit; run it by
 * hand, before and after a change of the tree:
 * `OA_FILES_SPEED=/tmp/tree-speed.txt npx vitest run --config vitest.e2e.config.ts packages/oa/component-files/tests/tree-speed.e2e.ts`
 *
 * - Clock: from the click to the second frame after the last row it brings is in the document, or the row it takes away
 *   is out of it. Work the page does after that frame shows up as a long task.
 * - Each number is the middle of {@link ROUNDS} rounds; the first opening of a folder has one round per folder.
 * - With `OA_FILES_SPEED_GIT=1` the folders are in a Git repository with a changed file in each block, so that every row
 *   is asked for its state.
 * - A letter typed in the search counts to the second frame after what it found is said.
 * - Scrolling moves the tree by {@link SCROLL_STEP} each frame, over and back, and reports the gaps between frames.
 */
import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { loadavg } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { it } from 'vitest'
import { ANSWER_TIMEOUT, cardOf, openFilesWindow, rowOf } from '../../component-editor/tests/support/files-window.ts'

/** Where the numbers go; without it the suite is skipped. */
const REPORT = process.env.OA_FILES_SPEED
const IS_IN_GIT = process.env.OA_FILES_SPEED_GIT === '1'
const TIMEOUT = 300_000
const ROUNDS = 5
const SCROLL_FRAMES = 180
const SCROLL_STEP = 420
const THOUSAND = 1000
const TEN_THOUSAND = 10_000
const BLOCKS = 50

/** What one measured step took. */
interface Step {
  readonly ms: number
  /** The longest the page was busy without a break. */
  readonly longest: number
}

/** Put the measuring functions in the page. */
async function installClock(page: Page): Promise<void> {
  await page.evaluate(`
    window.__speed = {
      frame: () => new Promise(resolve => requestAnimationFrame(resolve)),
      async press(path, isDone) {
        const row = [...document.querySelectorAll('[data-files-path]')].find(item => item.dataset.filesPath === path)
        const longest = []
        const watch = new PerformanceObserver(list => { for (const task of list.getEntries()) longest.push(task.duration) })
        watch.observe({ entryTypes: ['longtask'] })
        const started = performance.now()
        const target = row.querySelector('button, [role]') ?? row
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1 }))
        while (!isDone()) await this.frame()
        await this.frame()
        const ms = performance.now() - started
        await new Promise(resolve => setTimeout(resolve, 300))
        watch.disconnect()
        return { ms, longest: Math.max(0, ...longest) }
      },
      isThere: path => [...document.querySelectorAll('[data-files-path]')].some(item => item.dataset.filesPath === path),
      async scroll(frames, step) {
        const body = document.querySelector('[data-files-body]')
        const gaps = []
        let last = await this.frame()
        for (let at = 0; at < frames; at += 1) {
          body.scrollTop += at < frames / 2 ? step : -step
          const now = await this.frame()
          gaps.push(now - last)
          last = now
        }
        gaps.sort((a, b) => a - b)
        return { p50: gaps[Math.floor(gaps.length / 2)], p95: gaps[Math.floor(gaps.length * 0.95)], worst: gaps.at(-1), height: body.scrollHeight }
      },
      async scrollToRow(index) {
        const body = document.querySelector('[data-files-body]')
        const row = body.querySelector('[data-files-path]')
        body.scrollTop = Math.max(0, index - 2) * row.offsetHeight
        await this.frame()
        await this.frame()
      },
      async type(text) {
        const field = document.querySelector('[data-files-search]')
        const said = document.querySelector('[data-files-search-status]')
        const before = said.textContent
        const started = performance.now()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text)
        field.dispatchEvent(new Event('input', { bubbles: true }))
        const body = document.querySelector('[data-files-body]')
        while (body.getAttribute('aria-busy') !== 'true' && performance.now() - started < 1000) await this.frame()
        while (body.getAttribute('aria-busy') === 'true' || said.textContent === '') await this.frame()
        await this.frame()
        return performance.now() - started
      },
      heap: () => Math.round(performance.memory.usedJSHeapSize / 1048576),
      drawn: () => document.querySelectorAll('[data-files-path]').length,
    }`)
}

function middle(steps: readonly Step[]): Step {
  const byTime = steps.toSorted((first, second) => first.ms - second.ms)
  return byTime[Math.floor(byTime.length / 2)] as Step
}

function told(name: string, step: Step): string {
  return `${name}: ${step.ms.toFixed(1)} ms, longest task ${step.longest.toFixed(0)} ms`
}

/** Fill a folder with small files named in order. */
function fill(folder: string, count: number): void {
  mkdirSync(folder, { recursive: true })
  for (let index = 0; index < count; index += 1) writeFileSync(join(folder, `file-${String(index).padStart(5, '0')}.ts`), '')
}

/** Make a repository of the blocks, with one changed file in each. */
async function commitAndChange(root: string, blocks: readonly string[]): Promise<void> {
  const run = promisify(execFile)
  const git = (...args: string[]) => run('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: root })
  await git('init', '-q')
  await git('add', '.')
  await git('commit', '-qm', 'first')
  for (const block of blocks) writeFileSync(join(block, 'file-00500.ts'), 'changed')
}

it.skipIf(REPORT === undefined)('measures the tree over real folders', { timeout: TIMEOUT }, async () => {
  const { page, probe, project, other } = await openFilesWindow()
  const thousands = Array.from({ length: ROUNDS }, (_, index) => join(project, `a${index}`))
  for (const folder of thousands) fill(folder, THOUSAND)
  const tenThousands = Array.from({ length: 3 }, (_, index) => join(project, `b${index}`))
  for (const folder of tenThousands) fill(folder, TEN_THOUSAND)
  const blocks = Array.from({ length: BLOCKS }, (_, index) => join(other, `block-${String(index).padStart(2, '0')}`))
  for (const folder of blocks) fill(folder, THOUSAND)
  if (IS_IN_GIT) await commitAndChange(other, blocks)
  const lines: string[] = [`load ${loadavg().map(value => value.toFixed(1)).join(' ')}`]

  const { cardId } = await probe.openTree({ directory: project })
  const card = cardOf(page, cardId)
  await rowOf(card, join(project, 'a0')).waitFor({ timeout: ANSWER_TIMEOUT })
  await installClock(page)
  const press = (folder: string, first: string, isOpening: boolean): Promise<Step> => page.evaluate(
    `window.__speed.press(${JSON.stringify(folder)}, () => window.__speed.isThere(${JSON.stringify(first)}) === ${String(isOpening)})`,
  )
  const measureFolder = async (name: string, folders: readonly string[]): Promise<void> => {
    const first: Step[] = []
    const closing: Step[] = []
    const again: Step[] = []
    for (const folder of folders) {
      const child = join(folder, 'file-00000.ts')
      first.push(await press(folder, child, true))
      closing.push(await press(folder, child, false))
      again.push(await press(folder, child, true))
      await press(folder, child, false)
    }
    lines.push(told(`${name} first opening`, middle(first)), told(`${name} closing`, middle(closing)), told(`${name} opening again`, middle(again)))
  }
  await measureFolder('1,000', thousands)
  await measureFolder('10,000', tenThousands)

  await probe.setDirectory((await probe.tabs('openatelier.files'))[0]?.id ?? '', other)
  await rowOf(card, blocks[0] ?? '').waitFor({ timeout: ANSWER_TIMEOUT })
  // From the last to the first, so that each folder pressed is still on the screen.
  const opened: Step[] = []
  for (const [index, folder] of [...blocks.entries()].toReversed()) {
    // Only the rows in sight are in the document, so the folder and what comes below it are brought there first.
    await page.evaluate(`window.__speed.scrollToRow(${String(index)})`)
    opened.push(await press(folder, join(folder, 'file-00000.ts'), true))
  }
  lines.push(told('the 50th of 50 folders of 1,000', opened.at(-1) as Step))
  await page.evaluate('document.querySelector("[data-files-body]").scrollTop = 0')
  const scrolled = await page.evaluate<Record<string, number>>(`window.__speed.scroll(${SCROLL_FRAMES}, ${SCROLL_STEP})`)
  lines.push(`50,000 rows scrolling: p50 ${scrolled.p50?.toFixed(1)}, p95 ${scrolled.p95?.toFixed(1)}, worst ${scrolled.worst?.toFixed(1)} ms; height ${scrolled.height}`)
  await page.evaluate('document.querySelector("[data-files-body]").scrollTop = 0')
  const [top] = blocks
  const child = join(top ?? '', 'file-00000.ts')
  const closing: Step[] = []
  const again: Step[] = []
  for (let round = 0; round < ROUNDS; round += 1) {
    closing.push(await press(top ?? '', child, false))
    again.push(await press(top ?? '', child, true))
  }
  lines.push(told('among 50,000 rows, closing 1,000', middle(closing)), told('among 50,000 rows, opening again', middle(again)))
  lines.push(`rows in the document ${await page.evaluate<number>('window.__speed.drawn()')}, page heap ${await page.evaluate<number>('window.__speed.heap()')} MB`)
  await page.locator('[data-oa-files-search]').first().click()
  const typed: Step[] = []
  for (const text of ['f', 'fi', 'fi0', 'fi04', 'fi042', 'blo 042']) {
    typed.push({ ms: await page.evaluate<number>(`window.__speed.type(${JSON.stringify(text)})`), longest: 0 })
  }
  lines.push(`50,000 files, each letter of a search: ${typed.map(step => step.ms.toFixed(0)).join(', ')} ms`)
  writeFileSync(REPORT ?? '', `${lines.join('\n')}\n`)
})
