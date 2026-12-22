/**
 * How fast finding by name is, in the whole window over a folder of 200,000 files (headless, a real Host). It measures and
 * writes the numbers to the file named, and holds nothing to a limit; run it by hand, before and after a change of the search:
 * `OA_SEARCH_SPEED=/tmp/search-speed.txt npx vitest run --config vitest.e2e.config.ts
 * packages/oa/component-files/tests/search-speed.e2e.ts`
 *
 * Each round is a window of its own, so that its first letter finds nothing listed. A letter is followed from its event in
 * the field: until the request leaves, until the first answer is there, until the rows it brings are in the document,
 * until they are on the screen, until the rows in sight are the ones that stay there, and until the search has ended. How
 * many times the rows in sight changed after they first came is told too. The longest task is the longest the page was busy without
 * a break meanwhile. With `OA_SEARCH_PAUSE_MS` a round rests that long with the search open before its first letter.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { loadavg, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, describe, it } from 'vitest'
import { ANSWER_TIMEOUT, cardOf, openFilesWindow } from '../../component-editor/tests/support/files-window.ts'

const REPORT = process.env.OA_SEARCH_SPEED
const PAUSE_MS = Number(process.env.OA_SEARCH_PAUSE_MS ?? 0)
const ROUNDS = 5
const FILES = 200_000
const FILES_PER_FOLDER = 16
const DEEPEST = 8
const QUERIES = ['m', 'me', 'men', 'menu', 'fpm', 'dllc', 'x', 'qzx']
const WORDS = [
  'app', 'file', 'picker', 'menu', 'search', 'index', 'token', 'store', 'canvas', 'card', 'agent', 'login', 'panel', 'route', 'model',
  'schema', 'theme', 'editor', 'client', 'server',
]
const CHINESE = ['登录流程', '目录树规格', '发版计划', '画布设计', '会议记录']
const EXTENSIONS = ['ts', 'tsx', 'md', 'json', 'css', 'png']

/** Milliseconds from the letter's event. */
interface Followed {
  readonly sent: number
  readonly answered: number
  readonly drawn: number
  readonly shown: number
  readonly settled: number
  readonly whole: number
  readonly longest: number
  /** Not a time: how often. */
  readonly changes: number
  /** Every task longer than 50 ms, as when it began and how long it took. */
  readonly busyAt: readonly string[]
  readonly said: string
}

function capital(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** Fill a folder with empty files up to eight folders deep, the same every time. */
function fill(root: string): void {
  let seed = 20261222
  const pick = (list: readonly string[]): string => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return list[Math.floor(seed / 2147483648 * list.length)] ?? ''
  }
  const nameOf = (at: number): string => {
    const shape = at % 10
    if (shape === 0) return `${pick(CHINESE)}${at}.${pick(EXTENSIONS)}`
    if (shape < 5) return `${capital(pick(WORDS))}${capital(pick(WORDS))}${capital(pick(WORDS))}${at}.${pick(EXTENSIONS)}`
    return `${pick(WORDS)}-${pick(WORDS)}-${at}.${pick(EXTENSIONS)}`
  }
  for (let made = 0, folderAt = 0; made < FILES; folderAt += 1) {
    const parts: string[] = []
    for (let level = 0, at = folderAt; level <= folderAt % DEEPEST; level += 1) {
      parts.push(`${WORDS[at % WORDS.length] ?? ''}${level}${at % 7}`)
      at = Math.floor(at / 3) + level
    }
    const folder = join(root, ...parts, `d${folderAt}`)
    mkdirSync(folder, { recursive: true })
    for (let each = 0; each < FILES_PER_FOLDER && made < FILES; each += 1, made += 1) writeFileSync(join(folder, nameOf(made)), '')
  }
}

/** Put the measuring function in the page. It hears the page's own connection to the Host. */
async function installClock(page: Page): Promise<void> {
  await page.evaluate(`
    window.__sockets = new Set()
    window.__heard = () => {}
    const send = WebSocket.prototype.send
    WebSocket.prototype.send = function (data) {
      if (!window.__sockets.has(this)) {
        window.__sockets.add(this)
        this.addEventListener('message', event => { window.__heard('answered', event.data) })
      }
      window.__heard('sent', data)
      return send.call(this, data)
    }
    // A search that answers once is a request of its own.
    const ask = window.fetch
    window.fetch = async (input, init) => {
      const said = words(init?.body)
      if (!said.includes('"query"')) return ask(input, init)
      window.__heard('sent', String(input) + ' ' + said)
      const response = await ask(input, init)
      window.__heard('answered', await response.clone().text())
      return response
    }
    const words = data => typeof data === 'string' ? data : data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? new TextDecoder().decode(data) : ''
    window.__follow = async (text) => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      const painted = async () => { await frame(); await new Promise(resolve => setTimeout(resolve, 0)) }
      const field = document.querySelector('[data-files-search]')
      const body = document.querySelector('[data-files-body]')
      const bar = document.querySelector('[data-files-search-status]')
      const at = {}
      const longest = []
      const tasks = new PerformanceObserver(list => { for (const task of list.getEntries()) longest.push([task.duration, task.startTime]) })
      tasks.observe({ entryTypes: ['longtask'] })
      const started = performance.now()
      const mark = name => { at[name] ??= performance.now() - started }
      window.__heard = (what, data) => {
        const said = words(data)
        if (what === 'sent' && said.includes('workspaceFiles') && said.includes('search') && said.includes('"query"')) mark('sent')
        if (what === 'answered' && at.sent !== undefined && said.includes('"matches"')) mark('answered')
      }
      let shown
      const inSight = () => {
        const { top, bottom } = body.getBoundingClientRect()
        return [...body.querySelectorAll('[data-files-path]')].filter(row => {
          const box = row.getBoundingClientRect()
          return box.bottom > top && box.top < bottom
        }).map(row => row.getAttribute('data-files-path') + '@' + Math.round(row.getBoundingClientRect().top)).sort().join('|')
      }
      let seen
      let changes = 0
      let isWatching = true
      const watchSight = () => {
        if (!isWatching) return
        if (at.shown !== undefined) {
          const now = inSight()
          if (now !== seen) {
            if (seen !== undefined) changes += 1
            seen = now
            at.settled = performance.now() - started
          }
        }
        requestAnimationFrame(watchSight)
      }
      watchSight()
      const look = new MutationObserver(() => {
        if (at.answered === undefined || at.drawn !== undefined) return
        mark('drawn')
        shown = painted().then(() => { mark('shown') })
      })
      look.observe(body, { childList: true, subtree: true, characterData: true })
      look.observe(bar, { childList: true, subtree: true, characterData: true })
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text)
      field.dispatchEvent(new Event('input', { bubbles: true }))
      while (at.drawn === undefined && performance.now() - started < 30000) await frame()
      while (body.getAttribute('aria-busy') === 'true') await frame()
      await painted()
      mark('whole')
      await shown
      await new Promise(resolve => setTimeout(resolve, 250))
      isWatching = false
      look.disconnect()
      tasks.disconnect()
      window.__heard = () => {}
      return { ...at, longest: Math.max(0, ...longest.map(([ms]) => ms)), busyAt: longest.map(([ms, from]) => Math.round(from - started) + '+' + Math.round(ms)), changes, said: bar.textContent }
    }`)
}

const middle = (values: readonly number[]): number => values.toSorted((first, second) => first - second)[Math.floor(values.length / 2)] ?? 0

describe.skipIf(REPORT === undefined)('finding by name over a large folder', () => {
  let tree: string
  const rounds: Followed[][] = []
  const loads: string[] = []
  beforeAll(() => {
    tree = mkdtempSync(join(tmpdir(), 'oa-search-speed-'))
    fill(tree)
  }, 300_000)
  afterAll(() => {
    rmSync(tree, { recursive: true })
    const lines = [`load before each round: ${loads.join(' ')}`, 'ms from the letter: middle (each round)']
    for (const [index, query] of QUERIES.entries()) {
      const each = rounds.flatMap(round => round[index] ?? [])
      const told = (key: Exclude<keyof Followed, 'said' | 'busyAt'>): string => (
        `${key} ${middle(each.map(followed => followed[key])).toFixed(0)} (${each.map(followed => followed[key].toFixed(0)).join(' ')})`
      )
      const parts = (['sent', 'answered', 'drawn', 'shown', 'settled', 'changes', 'whole', 'longest'] as const).map(told)
      lines.push(`"${query}" ${each[0]?.said ?? ''}`, ...parts.map(part => `    ${part}`), `    busy ${each.map(({ busyAt }) => busyAt.join(',') || '-').join(' ')}`)
    }
    writeFileSync(REPORT ?? '', `${lines.join('\n')}\n`)
  }, 120_000)

  it.each(Array.from({ length: ROUNDS }, (_, round) => round + 1))('round %i', { timeout: 120_000 }, async () => {
    const { page, probe } = await openFilesWindow()
    const { cardId } = await probe.openTree({ directory: tree })
    const card = cardOf(page, cardId)
    await card.locator('[data-files-path] button').nth(3).waitFor({ timeout: ANSWER_TIMEOUT })
    await installClock(page)
    loads.push((loadavg()[0] ?? 0).toFixed(0))
    await card.locator('[data-oa-files-search]').first().click()
    await card.locator('[data-files-search]').waitFor()
    await page.waitForTimeout(PAUSE_MS)
    const round: Followed[] = []
    for (const query of QUERIES) round.push(await page.evaluate<Followed>(`window.__follow(${JSON.stringify(query)})`))
    rounds.push(round)
  })
})
