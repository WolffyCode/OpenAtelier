/**
 * The card's state in headless Chromium with real pointer and keys (开发员丁, K9 / K7 / G6; S7, S16): the frame's light,
 * the chip by the card's width, the tabs' marks, an offline card kept read only, and what cannot open. The page is
 * support/card-status-page.client.tsx at 1440 × 900, twice the pixels, in the dark theme; with `OA_STATUS_SHOTS` set to a
 * folder the tests leave their pictures there.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { CANVAS_COLOR, lineColorOf } from './support/theme-probe.ts'
import { build } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/** What the page publishes on `window.oaStatusFixture`. */
interface StatusFixture {
  readonly cards: Readonly<Record<string, string>>
  readonly arrangeHeader: (width: number, several: boolean, linked: boolean, noteName?: string) => Promise<void>
  readonly shareHeaders: (extraCopies?: number) => Promise<void>
  readonly setActivity: (note: string, activity: unknown) => void
  readonly setAvailability: (note: string, availability: unknown) => void
  readonly setLink: (which: 'local' | 'second', status: unknown) => void
  readonly focus: (cardId: string) => void
  readonly setForeground: (isInFront: boolean) => void
  readonly pan: (x: number, y: number) => void
  readonly zoomTo: (zoom: number) => void
  readonly resize: (note: string, width: number, height: number) => Promise<void>
  readonly sends: () => { readonly enter: number; readonly click: number; readonly approve: number }
  readonly reconnects: () => readonly string[]
}

const REPO_ROOT = join(import.meta.dirname, '../../../..')
const ENTRY = join(import.meta.dirname, 'support/card-status-page.client.tsx')
const FIXTURE_URL = 'http://card-status.test/'
const VIEWPORT = { width: 1440, height: 900 }
/** S7's grid card: 320 wide. */
const GRID_CARD_W = 320
/** Below this a card's buttons lie over its icon tabs while it is pointed at or focused. */
const NARROW_CARD_W = 360
/** The read-only strip at a card's foot (S7 cards.css .rbar). */
const STRIP_H = 38
const SHOTS = process.env.OA_STATUS_SHOTS

let browser: Browser | undefined
let page: Page
let html = ''

/** The page as one HTML document: the fixture built in memory, its CSS inlined. */
async function buildPage(): Promise<string> {
  const result = await build({
    configFile: false,
    root: join(import.meta.dirname, '..'),
    logLevel: 'error',
    plugins: [tsconfigPaths({ projects: [join(REPO_ROOT, 'tsconfig.base.json')] })],
    oxc: { jsx: { runtime: 'automatic', development: false } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, minify: false, lib: { entry: ENTRY, name: 'StatusFixture', formats: ['iife'] } },
  })
  if ('on' in result) throw new Error('expected an in-memory build, not a watcher')
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(bundle => bundle.output)
  const script = outputs.flatMap(output => output.type === 'chunk' ? [output.code] : []).join('\n')
  const css = outputs.flatMap((output) => {
    if (output.type !== 'asset' || !output.fileName.endsWith('.css')) return []
    return [typeof output.source === 'string' ? output.source : new TextDecoder().decode(output.source)]
  }).join('\n')
  return `<!doctype html><html lang="zh"><head><style>${css}</style></head>`
    + `<body style="margin:0;background:#21252b"><div id="root" style="position:fixed;inset:0"></div><script>${script}</script></body></html>`
}

function fixture<T, Args extends unknown[]>(read: (canvas: StatusFixture, ...args: Args) => T, ...args: Args): Promise<T> {
  return page.evaluate(`(${read.toString()})(window.oaStatusFixture, ...${JSON.stringify(args)})`) as Promise<T>
}

async function cardIdOf(note: string): Promise<string> {
  const ids = await fixture(canvas => canvas.cards)
  const id = ids[note]
  if (id === undefined) throw new Error(`no card for ${note}`)
  return id
}

const cardOf = async (note: string) => page.locator(`[data-oa-card="${await cardIdOf(note)}"]`)

async function shot(name: string): Promise<void> {
  if (SHOTS === undefined) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

/** Drag a card's right edge with the real mouse until the card is this wide. */
async function dragWidth(note: string, width: number): Promise<void> {
  const card = await cardOf(note)
  const box = await card.boundingBox()
  if (box === null) throw new Error(`no card ${note}`)
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width - 1, y)
  await page.mouse.down()
  await page.mouse.move(box.x + width - 1, y, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => Math.round((await card.boundingBox())?.width ?? 0)).toBe(width)
}

beforeAll(async () => {
  html = await buildPage()
  const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
  browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
})

afterAll(async () => {
  await browser?.close()
})

beforeEach(async () => {
  if (browser === undefined) throw new Error('no browser')
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2, colorScheme: 'dark', locale: 'zh-CN' })
  page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', (line) => { if (line.type() === 'error') errors.push(line.text()) })
  // A real origin gives each isolated context its own localStorage.
  await page.route(FIXTURE_URL, route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
  await page.goto(FIXTURE_URL)
  expect(errors).toEqual([])
  await page.waitForFunction('window.oaStatusFixture !== undefined')
  return async () => {
    await context.close()
    expect(errors.filter(error => !error.includes('fixture: not made'))).toEqual([])
  }
})

/** Put every card of the grid in the state its note names, as S7 一 draws them. */
async function stateTheGrid(): Promise<void> {
  const now = await page.evaluate(() => Date.now())
  await fixture((canvas) => { canvas.focus(canvas.cards.focusRun ?? '') })
  await page.evaluate(`(() => {
    const canvas = window.oaStatusFixture
    canvas.setActivity('focusRun', { kind: 'running', since: ${String(now - 65_000)} })
    canvas.setActivity('running', { kind: 'running', since: ${String(now - 32_000)} })
    canvas.setActivity('approval', { kind: 'approval' })
    canvas.setActivity('replied', { kind: 'replied' })
    canvas.setActivity('error', { kind: 'error' })
    canvas.setAvailability('archived', { kind: 'archived', restore: async () => {} })
    canvas.setAvailability('plugin', { kind: 'needs-plugin', label: () => 'Git' })
    canvas.setAvailability('missing', { kind: 'missing' })
    canvas.setLink('second', { state: 'reconnecting', since: 0 })
  })()`)
}

describe('the frame and the chip (K9, G6)', () => {
  it('lights every card by its state as S7 draws them, with a line round the ones to look at', async () => {
    await stateTheGrid()
    const expected: readonly (readonly [string, string | null, string | null, string | null])[] = [
      ['focusRun', 'running', 'flow', '执行中'],
      ['running', 'running', 'flow', '执行中'],
      ['approval', 'approval', 'glow', '等你批准'],
      ['replied', 'replied', 'lit', '回了话'],
      ['error', 'error', 'glow', '出错'],
      ['viewing', null, null, null],
      ['archived', 'archived', 'quiet', '已归档'],
      ['plugin', 'cannot-open', 'quiet', '打不开'],
      ['offline', 'offline', 'quiet', '不在线'],
      ['missing', 'cannot-open', 'quiet', '打不开'],
    ]
    for (const [note, status, light, word] of expected) {
      const card = await cardOf(note)
      await expect.poll(() => card.getAttribute('data-oa-status'), { message: note }).toBe(status)
      expect(await card.getAttribute('data-oa-status-light'), note).toBe(light)
      const chip = card.locator('[data-oa-status-chip] [class*="statusWord"]')
      expect(word === null ? await chip.count() : await chip.textContent(), note).toBe(word ?? 0)
    }
    // A running card's chip counts its time; its line of light goes round its edge.
    expect(await (await cardOf('focusRun')).locator('[data-oa-status-time]').textContent()).toMatch(/^1:0[5-7]$/u)
    expect(await (await cardOf('running')).locator('[data-oa-status-flow]').count()).toBe(1)
    // It turns by transform on a layer of its own, the ring still: nothing animates what must be painted again each
    // frame (审查 1.9).
    const flow = (await cardOf('running')).locator('[data-oa-status-flow]')
    const turning = () => flow.locator('img').first().evaluate((element) => {
      const ring = getComputedStyle(element.closest('[data-oa-status-flow]') ?? element)
      const light = getComputedStyle(element)
      return { ring: ring.animationName, light: light.animationName !== 'none', transform: light.transform, willChange: light.willChange }
    })
    const first = await turning()
    expect([first.ring, first.light, first.willChange]).toEqual(['none', true, 'transform'])
    await expect.poll(async () => (await turning()).transform).not.toBe(first.transform)
    // Each line's kind, color and pace: running goes round in the running tone, what waits for the user in amber and
    // slower, an error and a reply stand still at the top; a grey state has none.
    const lineOf = async (note: string) => {
      const line = (await cardOf(note)).locator('[data-oa-status-flow]')
      if (await line.count() === 0) return undefined
      const light = await line.locator('img').first().evaluate((element) => {
        const style = getComputedStyle(element)
        return style.animationName === 'none' ? 'none' : style.animationDuration
      })
      return [await line.getAttribute('data-oa-status-flow'), await lineColorOf(await cardOf(note)), light]
    }
    expect(await lineOf('focusRun')).toEqual(['running', '#56b6c2', '4.8s'])
    expect(await lineOf('running')).toEqual(['running', '#56b6c2', '4.8s'])
    expect(await lineOf('approval')).toEqual(['waiting', '#d19a66', '8s'])
    expect(await lineOf('replied')).toEqual(['still', '#528bff', 'none'])
    expect(await lineOf('error')).toEqual(['still', '#e06c75', 'none'])
    for (const quiet of ['viewing', 'archived', 'plugin', 'offline', 'missing']) expect(await lineOf(quiet), quiet).toBeUndefined()
    // Running has only its moving light; a static status keeps its neutral edge. Both retain the two shadow layers.
    const edgeOf = async (note: string) => (await cardOf(note)).evaluate(element => getComputedStyle(element).boxShadow)
    for (const note of ['focusRun', 'running', 'approval', 'replied', 'error']) {
      const edge = note === 'running' || note === 'focusRun' ? 'rgba(0, 0, 0, 0)' : 'rgb(52, 58, 69)'
      expect(await edgeOf(note), note).toContain(`${edge} 0px 0px 0px 1px`)
      expect((await edgeOf(note)).split('px, '), note).toHaveLength(3)
    }
    expect(await edgeOf('viewing')).toContain('rgb(24, 26, 31) 0px 0px 0px 1px')
    // The made cards: a sweeping skeleton while making, the failure line once it failed.
    expect(await page.locator('[data-oa-skeleton="creating"]').count()).toBe(1)
    expect(await page.locator('[data-oa-start-failed]').count()).toBe(1)
    await shot('states')
  })

  it('writes the chip by the card\'s width: words and time, words, then its dot alone', async () => {
    await stateTheGrid()
    const card = await cardOf('running')
    const word = card.locator('[data-oa-status-chip] [class*="statusWord"]')
    const time = card.locator('[data-oa-status-time]')
    await dragWidth('running', 400)
    expect([await word.isVisible(), await time.isVisible()]).toEqual([true, true])
    await dragWidth('running', 340)
    expect([await word.isVisible(), await time.isVisible()]).toEqual([true, false])
    await dragWidth('running', 260)
    expect([await word.isVisible(), await time.isVisible()]).toEqual([false, false])
    expect(await card.locator('[data-oa-status-chip]').getAttribute('title')).toBe('执行中')
    // The chip and close button stay inside the selected tab.
    const chip = await card.locator('[data-oa-status-chip]').boundingBox()
    const title = await card.locator('[data-oa-title-tab]').boundingBox()
    const cardBox = await card.boundingBox()
    if (chip === null || title === null || cardBox === null) throw new Error('no layout')
    expect(chip.x).toBeGreaterThan(title.x)
    expect(chip.x + chip.width).toBeLessThan(title.x + title.width)
    expect(chip.x + chip.width).toBeLessThan(cardBox.x + cardBox.width)
    await dragWidth('running', GRID_CARD_W)
  })
})

it('holds all six draft coordinates at 300, moving only add on hover and focus', async () => {
  await fixture((canvas) => { canvas.pan(0, 1160) })
  await page.evaluate("window.oaStatusFixture.setActivity('tabC',{kind:'running',since:Date.now()})")
  const card = await cardOf('multi')
  await card.getByRole('tab').first().click()
  await dragWidth('multi', 560)
  expect((await card.getByRole('tab').last().boundingBox())?.width).toBe(87)
  await dragWidth('multi', 300)
  await page.mouse.click(1200, 700)
  const header = card.locator('[data-oa-card-head]')
  const geometry = () => header.evaluate((head) => {
    const x = head.getBoundingClientRect().left
    const boxes = [...head.querySelectorAll('[role=tab]')].map(tab => tab.getBoundingClientRect())
    const add = head.querySelector('[data-oa-add-tab]')?.getBoundingClientRect()
    const close = head.querySelector('[data-oa-card-close]')?.getBoundingClientRect()
    const pin = head.querySelector('button[aria-pressed]')?.getBoundingClientRect()
    const active = boxes[0]
    if (!active || !add || !close || !pin) throw new Error('Missing header controls')
    return {
      positions: boxes.map(box => box.left - x), width: active.width, add: add.left - x, close: close.left - x,
      clear: active.right <= add.left && add.right <= pin.left,
    }
  })
  // An icon tab's icon stands in the middle of the width the tab has left.
  const offCentre = () => header.locator('[role=tab][aria-selected=false]').evaluateAll(tabs => tabs.map((tab) => {
    const [box, icon] = [tab.getBoundingClientRect(), tab.querySelector('svg')?.getBoundingClientRect()]
    if (!icon) throw new Error('No tab icon')
    return Math.abs(icon.left + icon.width / 2 - box.left - box.width / 2)
  }))
  for (const distance of await offCentre()) expect(distance).toBeLessThanOrEqual(0.5)
  const expected = [6, 134.890625, 177.984375]
  await expect.poll(geometry).toMatchObject({ positions: expected, width: 126.890625, add: 216, close: 268 })
  const body = await card.boundingBox()
  if (!body) throw new Error('Missing card')
  await page.mouse.move(body.x + 90, body.y + 80)
  const hover = await geometry()
  expect(hover.positions).toEqual(expected)
  expect(hover.add).toBeLessThan(216)
  expect(hover.clear).toBe(true)
  await page.mouse.click(body.x + 90, body.y + 80)
  await page.mouse.move(1200, 700)
  await expect.poll(() => card.getAttribute('data-focused')).toBe('')
  expect(await geometry()).toEqual(hover)
})

describe('a card\'s state from far away', () => {
  /** Each card's state and the color of its mark; a card with nothing to look at has none. */
  const MARKS = [
    ['approval', 'approval', 'rgb(209, 154, 102)'],
    ['error', 'error', 'rgb(224, 108, 117)'],
    ['replied', 'replied', 'rgb(82, 139, 255)'],
    ['running', 'running', undefined],
    ['viewing', undefined, undefined],
    ['archived', undefined, undefined],
    ['offline', undefined, undefined],
  ] as const

  /** The card's face, its mark's kind and color, and how far the mark is inside the face, in screen pixels. */
  const faceOf = async (note: string) => (await cardOf(note)).evaluate((card) => {
    const face = card.querySelector('[data-oa-summary-face]')
    if (face === null) throw new Error('no face')
    const mark = face.querySelector('[data-oa-tab-mark]')
    // On a summary the mark itself is the dot; on a block it holds a ring or a dot.
    const drawn = mark?.hasAttribute('data-oa-at-icon') ? mark : mark?.firstElementChild
    const icon = face.querySelector('svg')?.getBoundingClientRect()
    const name = face.querySelector('[data-oa-summary-name]')?.getBoundingClientRect()
    const box = face.getBoundingClientRect()
    // Its laid out size around its middle: a turning ring's own box grows and shrinks as it turns.
    const placeOf = (element: HTMLElement) => {
      const turned = element.getBoundingClientRect()
      const [x, y] = [turned.left + turned.width / 2, turned.top + turned.height / 2]
      const [width, height] = [element.offsetWidth, element.offsetHeight]
      return { width, height, left: x - width / 2, right: x + width / 2, top: y - height / 2, bottom: y + height / 2 }
    }
    const at = drawn instanceof HTMLElement ? placeOf(drawn) : undefined
    return {
      kind: mark?.getAttribute('data-oa-tab-mark') ?? undefined,
      dot: drawn == null ? undefined : getComputedStyle(drawn).backgroundColor,
      size: at === undefined ? undefined : [at.width, at.height],
      inset: at === undefined
        ? undefined
        : { top: at.top - box.top, right: box.right - at.right, bottom: box.bottom - at.bottom, left: at.left - box.left },
      fromIcon: at === undefined || icon === undefined ? undefined : { above: icon.top - at.top, beyond: at.right - icon.right },
      toName: at === undefined || name === undefined ? undefined : name.left - at.right,
      cardEdge: getComputedStyle(card).boxShadow,
      lines: card.querySelectorAll('[data-oa-status-flow]').length,
    }
  })

  it.each([['summary', 0.2], ['block', 0.1]] as const)('marks the %s with the mark of a tab not shown, and draws no colored edge', async (tier, zoom) => {
    await stateTheGrid()
    await fixture((canvas, to) => { canvas.zoomTo(to) }, zoom)
    await expect.poll(async () => (await cardOf('approval')).getAttribute('data-oa-face')).toBe(tier)
    for (const [note, kind, color] of MARKS) {
      const face = await faceOf(note)
      expect(face.kind, note).toBe(kind)
      expect(face.cardEdge, note).toBe('none')
      expect(face.lines, note).toBe(0)
      if (kind === undefined) continue
      // A 7px dot in the state's color, as an icon tab has it; a block's running mark is the 10px ring of a tab.
      const isRing = tier === 'block' && kind === 'running'
      expect(face.size, note).toEqual(isRing ? [10, 10] : [7, 7])
      if (color !== undefined) expect(face.dot, note).toBe(color)
      // On the icon's top right corner on a summary, clear of the name; 4 in from the top right corner on a block.
      if (tier === 'summary') {
        expect(face.fromIcon, note).toEqual({ above: 3, beyond: 4 })
        expect(face.toName, note).toBeGreaterThan(0)
      }
      else expect([Math.round(face.inset?.top ?? 0), Math.round(face.inset?.right ?? 0)], note).toEqual([4, 4])
    }
    await shot(`far-${tier}`)
    if (SHOTS !== undefined) {
      const clip = { x: 0, y: 0, width: VIEWPORT.width * zoom, height: VIEWPORT.height * zoom }
      await page.screenshot({ path: join(SHOTS, `far-${tier}-near.png`), clip })
    }
  })

  it.each([320, 480])('leaves a %ipx card\'s name on the summary the room it has without a state', async (width) => {
    await fixture((canvas, w) => canvas.resize('approval', w, 250), width)
    await fixture((canvas) => { canvas.zoomTo(0.2) })
    const face = (await cardOf('approval')).locator('[data-oa-summary-face]')
    /** The room: from the name's start to the end of its row. The name is made too long for it, so it fills it. */
    const roomOf = () => face.locator('[data-oa-summary-name]').evaluate((name) => {
      const words = name.textContent
      name.textContent = words.repeat(20)
      const [box, row] = [name.getBoundingClientRect(), name.parentElement?.getBoundingClientRect()]
      name.textContent = words
      return { start: box.left, width: box.width, short: (row?.right ?? 0) - box.right }
    })
    await face.waitFor()
    const without = await roomOf()
    expect(without.width).toBeGreaterThan(0)
    expect(without.short).toBe(0)
    for (const kind of ['approval', 'error', 'replied', 'running']) {
      await fixture((canvas, state) => { canvas.setActivity('approval', { kind: state, since: 0 }) }, kind)
      await expect.poll(() => face.locator('[data-oa-tab-mark]').getAttribute('data-oa-tab-mark')).toBe(kind)
      expect(await roomOf(), kind).toEqual(without)
    }
  })

  it('keeps the mark inside the smallest block: a card of the least size at the farthest zoom', async () => {
    await stateTheGrid()
    for (const note of ['approval', 'error', 'replied', 'running']) await fixture(async (canvas, name) => { await canvas.resize(name, 260, 180) }, note)
    await fixture((canvas) => { canvas.zoomTo(0.1) })
    await expect.poll(async () => (await cardOf('approval')).getAttribute('data-oa-face')).toBe('block')
    // The dot's ring reaches 2 past it.
    const DOT_RING_PX = 2
    for (const note of ['approval', 'error', 'replied', 'running']) {
      const { inset } = await faceOf(note)
      for (const side of ['top', 'right', 'bottom', 'left'] as const) expect(inset?.[side], `${note} ${side}`).toBeGreaterThanOrEqual(DOT_RING_PX)
    }
    if (SHOTS !== undefined) await page.screenshot({ path: join(SHOTS, 'far-block-smallest.png'), clip: { x: 0, y: 0, width: 160, height: 100 } })
  })
})

describe('a card with a state that something is dropped into', () => {
  const MERGE_LINE = 'rgb(86, 182, 194) 0px 0px 0px 1.5px'
  const STATED = ['approval', 'error', 'replied', 'running', 'focusRun'] as const

  const isLineShown = async (note: string) => (await cardOf(note)).locator('[data-oa-status-flow]').isVisible()

  /** Its edge is the merge line alone over the card's own two shadows: no grey line of the state's, no line of light. */
  const expectMergeLine = async (note: string) => {
    const edge = await (await cardOf(note)).evaluate(element => getComputedStyle(element).boxShadow)
    expect(edge, note).toContain(MERGE_LINE)
    expect(edge.split('px, '), note).toHaveLength(3)
    expect(await isLineShown(note), note).toBe(false)
  }

  it.each(STATED)('keeps the merge line round %s while a card is held over its head', async (note) => {
    await stateTheGrid()
    await expect.poll(() => isLineShown(note)).toBe(true)
    const [from, onto] = [await (await cardOf('viewing')).boundingBox(), await (await cardOf(note)).boundingBox()]
    if (from === null || onto === null) throw new Error('no card')
    const HEAD_MIDDLE = 19
    await page.mouse.move(from.x + from.width * 0.6, from.y + HEAD_MIDDLE)
    await page.mouse.down()
    await page.mouse.move(onto.x + onto.width * 0.6, onto.y + HEAD_MIDDLE, { steps: 8 })
    const target = await cardOf(note)
    await expect.poll(() => target.getAttribute('data-merge-target')).toBe('')
    await expectMergeLine(note)
    await shot(`merge-target-${note}`)
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect.poll(() => isLineShown(note)).toBe(true)
  })

  it('keeps the merge line round each while files are held over it', async () => {
    await stateTheGrid()
    const transfer = await page.evaluateHandle(() => {
      const data = new DataTransfer()
      data.items.add(new File(['one'], '限流方案.md', { type: 'text/markdown' }))
      return data
    })
    for (const note of STATED) {
      const target = await cardOf(note)
      for (const type of ['dragenter', 'dragover']) await target.locator('[data-oa-card-head]').dispatchEvent(type, { dataTransfer: transfer })
      await expect.poll(() => target.getAttribute('data-file-drop-target')).toBe('')
      await expectMergeLine(note)
      await shot(`file-target-${note}`)
    }
    await transfer.dispose()
  })
})

describe('the line of light on a card\'s edge (主人 12-21)', () => {
  /** How far round the line is, read from its turn, and whether it is playing. */
  const lineState = async (note: string) => (await cardOf(note)).locator('[data-oa-status-flow] img').first().evaluate(async (element) => {
    const [light] = element.getAnimations()
    // A pause or a play asked for takes effect in the next frame.
    await light?.ready
    return { transform: getComputedStyle(element).transform, playState: light?.playState ?? 'none' }
  })
  /** The line's turn twice, some frames apart. */
  const isTurning = async (note: string) => {
    const before = await lineState(note)
    await page.waitForTimeout(200)
    return (await lineState(note)).transform !== before.transform
  }

  it('goes round the focused card in the canvas\'s color, in the state\'s once it has one, and leaves the card let go', async () => {
    const card = await cardOf('viewing')
    await fixture((canvas) => { canvas.focus(canvas.cards.viewing ?? '') })
    const line = card.locator('[data-oa-status-flow]')
    await expect.poll(() => line.getAttribute('data-oa-status-flow')).toBe('focused')
    expect(await lineColorOf(card)).toBe(CANVAS_COLOR.purple)
    expect(await isTurning('viewing')).toBe(true)
    await fixture((canvas) => { canvas.setActivity('viewing', { kind: 'approval' }) })
    await expect.poll(() => lineColorOf(card)).toBe('#d19a66')
    await fixture((canvas) => { canvas.setActivity('viewing', undefined) })
    await expect.poll(() => lineColorOf(card)).toBe(CANVAS_COLOR.purple)
    await fixture((canvas) => { canvas.focus(canvas.cards.running ?? '') })
    await expect.poll(() => line.count()).toBe(0)
  })

  it('stops while the window is out of front and goes on from there', async () => {
    await fixture((canvas) => { canvas.focus(canvas.cards.viewing ?? '') })
    await expect.poll(async () => (await lineState('viewing')).playState).toBe('running')
    await fixture((canvas) => { canvas.setForeground(false) })
    await expect.poll(async () => (await lineState('viewing')).playState).toBe('paused')
    expect(await isTurning('viewing')).toBe(false)
    await fixture((canvas) => { canvas.setForeground(true) })
    await expect.poll(async () => (await lineState('viewing')).playState).toBe('running')
    expect(await isTurning('viewing')).toBe(true)
  })

  it('stops while the card is out of the viewport though it is still drawn', async () => {
    await fixture((canvas) => { canvas.focus(canvas.cards.viewing ?? '') })
    await expect.poll(async () => (await lineState('viewing')).playState).toBe('running')
    await fixture((canvas) => { canvas.pan(-5000, 0) })
    await expect.poll(async () => (await lineState('viewing')).playState).toBe('paused')
    await fixture((canvas) => { canvas.pan(0, 0) })
    await expect.poll(async () => (await lineState('viewing')).playState).toBe('running')
  })

  it('stands still at the top with reduced motion', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await fixture((canvas) => { canvas.focus(canvas.cards.viewing ?? '') })
    const line = (await cardOf('viewing')).locator('[data-oa-status-flow]')
    await line.waitFor({ state: 'attached' })
    expect((await lineState('viewing')).playState).toBe('none')
    // No turn: its bright half is over the card's top edge.
    expect((await lineState('viewing')).transform).toBe('none')
  })

  it('is drawn again in the new color when the canvas or the state changes it, also during a camera flight', async () => {
    const card = await cardOf('viewing')
    await fixture((canvas) => { canvas.focus(canvas.cards.viewing ?? '') })
    const light = card.locator('[data-oa-status-flow] img').first()
    const pictureNow = () => light.getAttribute('src')
    await expect.poll(pictureNow).toMatch(/^data:image\/png/u)
    const seen = [await pictureNow()]
    const expectNewPicture = async () => {
      await expect.poll(async () => seen.includes(await pictureNow())).toBe(false)
      seen.push(await pictureNow())
    }
    await page.evaluate((color) => { document.body.style.setProperty('--oa-canvas-tone', color) }, CANVAS_COLOR.teal)
    await expectNewPicture()
    await card.evaluate((element) => { element.dataset.oaFlight = 'arriving' })
    await page.evaluate((color) => { document.body.style.setProperty('--oa-canvas-tone', color) }, CANVAS_COLOR.rose)
    await expectNewPicture()
    await fixture((canvas) => { canvas.setActivity('viewing', { kind: 'approval' }) })
    await expectNewPicture()
    // Every part of the ring shows the same picture.
    expect(new Set(await card.locator('[data-oa-status-flow] img').evaluateAll(all => all.map(part => part.getAttribute('src')))).size).toBe(1)
  })

  /** A layer the compositor keeps, in the page's pixels. */
  interface KeptLayer { readonly width: number; readonly height: number }

  /** The layers the compositor keeps now, once the page has come to rest. */
  const layersNow = async (): Promise<readonly KeptLayer[]> => {
    const session = await page.context().newCDPSession(page)
    let layers: readonly (KeptLayer & { readonly drawsContent: boolean })[] = []
    session.on('LayerTree.layerTreeDidChange', (tree) => { layers = tree.layers ?? layers })
    await session.send('LayerTree.enable')
    await page.waitForTimeout(300)
    await session.detach()
    return layers.filter(layer => layer.drawsContent).map(({ width, height }) => ({ width, height }))
  }

  // Resizing a card paints every layer of its size again on each frame, the old beside the new: four more of them, one much
  // larger than the card, took more memory than the compositor has, and whole frames came out without a card (0323).
  describe('takes little of the compositor\'s memory, whatever the card\'s size (0323)', () => {
    const CARD = { width: 1200, height: 700 }
    const SHARE_OF_CARD = 0.9
    const areaOf = (layers: readonly KeptLayer[]) => layers.reduce((total, layer) => total + layer.width * layer.height, 0)
    const asLargeAsCard = (layers: readonly KeptLayer[]) => layers.filter(layer =>
      layer.width >= CARD.width * SHARE_OF_CARD && layer.height >= CARD.height * SHARE_OF_CARD)

    beforeEach(async () => {
      await fixture(async (canvas, size) => { await canvas.resize('viewing', size.width, size.height) }, CARD)
      await expect.poll(async () => (await (await cardOf('viewing')).boundingBox())?.width).toBe(CARD.width)
    })

    it('lights the edge with layers that cover a small part of the card', async () => {
      const LIGHT_AREA_AT_MOST = 0.25
      const dark = await layersNow()
      await fixture((canvas) => { canvas.focus(canvas.cards.viewing ?? '') })
      const line = (await cardOf('viewing')).locator('[data-oa-status-flow]')
      await expect.poll(() => line.evaluate(element => element.getAnimations({ subtree: true }).some(light => light.playState === 'running'))).toBe(true)
      const lit = await layersNow()
      const report = JSON.stringify({ dark, lit })
      expect(asLargeAsCard(lit).length, report).toBe(asLargeAsCard(dark).length)
      expect(areaOf(lit) - areaOf(dark), report).toBeLessThan(CARD.width * CARD.height * LIGHT_AREA_AT_MOST)
    })

    it('rounds the corners over content that scrolls on the compositor without a mask as large as the card', async () => {
      const still = await layersNow()
      await (await cardOf('viewing')).locator('[data-oa-card-body]').evaluate((body) => {
        const scroller = document.createElement('div')
        scroller.style.cssText = 'position:absolute;inset:0;overflow:auto;background:#282c34'
        const long = document.createElement('div')
        long.style.height = '4000px'
        long.textContent = 'long'
        scroller.append(long)
        body.append(scroller)
      })
      const scrolling = await layersNow()
      // One for what scrolls and one for what the card draws over it, its rim and the edges to resize it by; no mask.
      expect(asLargeAsCard(scrolling).length - asLargeAsCard(still).length, JSON.stringify({ still, scrolling })).toBe(2)
    })
  })
})

describe('tabs (K9 多页签)', () => {
  it('marks tabs where their × is, gives the × back under the pointer, and frames the card by the most urgent tab', async () => {
    await fixture((canvas) => { canvas.pan(0, 1160) })
    await page.evaluate(`(() => {
      const canvas = window.oaStatusFixture
      canvas.setActivity('tabA', { kind: 'running', since: Date.now() })
      canvas.setActivity('tabB', { kind: 'approval' })
    })()`)
    const card = await cardOf('multi')
    await expect.poll(() => card.getAttribute('data-oa-status')).toBe('approval')
    // The selected third tab is idle. Give the other two room for their titles.
    await dragWidth('multi', 560)
    expect(await card.locator('[data-oa-status-chip]').count()).toBe(0)
    const tabs = card.locator('[role="tab"]')
    expect(await tabs.nth(0).locator('[data-oa-tab-mark]').getAttribute('data-oa-tab-mark')).toBe('running')
    expect(await tabs.nth(1).locator('[data-oa-tab-mark]').getAttribute('data-oa-tab-mark')).toBe('approval')
    expect(await tabs.nth(2).locator('[data-oa-tab-mark]').count()).toBe(0)
    await shot('tabs')
    const marked = tabs.nth(1)
    const close = marked.locator('button[aria-label]')
    expect(await close.isVisible()).toBe(false)
    const box = await marked.boundingBox()
    if (box === null) throw new Error('no tab')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await expect.poll(() => close.isVisible()).toBe(true)
    expect(await marked.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('color(srgb 1 1 1 / 0.045)')
    expect(await marked.locator('[data-oa-tab-mark]').isVisible()).toBe(false)
    // The mark sits where the × is.
    const closeBox = await close.boundingBox()
    await page.mouse.move(10, 10)
    const markBox = await marked.locator('[data-oa-tab-mark]').boundingBox()
    if (closeBox === null || markBox === null) throw new Error('no mark')
    expect(Math.abs(closeBox.x + closeBox.width / 2 - (markBox.x + markBox.width / 2))).toBeLessThanOrEqual(1)
    await shot('tabs-hover-off')
  })

  // 300: the narrow card, whose icon tabs keep the width of their names; 420: icon tabs of one width.
  it.each([300, 420])('shows each state on an icon tab of a %ipx card as a dot at the icon\'s corner, and none without', async (width) => {
    await fixture((canvas) => { canvas.pan(0, 1160) })
    const card = await cardOf('multi')
    await card.getByRole('tab').first().click()
    await fixture((canvas, w) => canvas.resize('multi', w, 250), width)
    const icons = card.locator('[role=tab][data-icon-only]')
    await expect.poll(() => icons.count()).toBe(2)
    // On a narrow card the focused or pointed card's buttons lie over the icon tabs: look at it as it rests.
    await page.mouse.click(1200, 700)
    await expect.poll(() => card.getAttribute('data-focused')).toBeNull()
    const veil = () => card.locator('[class*="headActions"]').evaluate(actions => getComputedStyle(actions, '::before').opacity)
    await expect.poll(veil).toBe('0')
    /** Each icon tab's width and its dot: its color, its size, its place past the icon's corner, whether it is whole and uncovered. */
    const read = () => icons.evaluateAll(tabs => tabs.map((tab) => {
      const box = tab.getBoundingClientRect()
      const icon = tab.querySelector('svg')?.getBoundingClientRect()
      const mark = tab.querySelector('[data-oa-tab-mark]')
      if (icon === undefined) throw new Error('no icon')
      if (mark === null) return { width: box.width, dot: undefined }
      const at = mark.getBoundingClientRect()
      return {
        width: box.width,
        dot: {
          color: getComputedStyle(mark).backgroundColor, size: [at.width, at.height],
          above: icon.top - at.top, beyond: at.right - icon.right,
          isWhole: at.left >= box.left && at.right <= box.right && at.top >= box.top && at.bottom <= box.bottom,
          isUncovered: document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2) === mark,
        },
      }
    }))
    const without = await read()
    expect(without.map(tab => tab.dot)).toEqual([undefined, undefined])
    const STATES = [
      ['approval', 'rgb(209, 154, 102)'], ['error', 'rgb(224, 108, 117)'], ['replied', 'rgb(82, 139, 255)'], ['running', 'rgb(86, 182, 194)'],
    ] as const
    for (const [kind, color] of STATES) {
      await fixture((canvas, state) => { for (const note of ['tabB', 'tabC']) canvas.setActivity(note, { kind: state, since: 0 }) }, kind)
      const dot = { color, size: [7, 7], above: 3, beyond: 4, isWhole: true, isUncovered: true }
      // The dot takes no room: the tab is as wide as without a state.
      const marked = without.map(tab => ({ width: tab.width, dot }))
      await expect.poll(read, { message: kind }).toEqual(marked)
      await shot(`icon-tabs-${String(width)}-${kind}`)
      if (width < NARROW_CARD_W) continue
      // It stays under the pointer.
      await icons.first().hover()
      expect(await read(), `${kind} hovered`).toEqual(marked)
      await page.mouse.move(1200, 700)
    }
    await fixture((canvas) => { for (const note of ['tabB', 'tabC']) canvas.setActivity(note, undefined) })
    await expect.poll(read).toEqual(without)
  })
})

describe('an offline card (S16 三、四)', () => {
  it('stays read only under its strip: no ↩, no clicks on its buttons; retry asks the host, and it comes back as it was', async () => {
    const card = await cardOf('offline')
    const input = card.locator('[data-fixture-input]')
    await input.click()
    await page.keyboard.type('草稿')
    await fixture((canvas) => { canvas.setLink('second', { state: 'reconnecting', since: 0 }) })
    await expect.poll(() => card.getAttribute('data-oa-status')).toBe('offline')
    const strip = card.locator('[data-oa-status-strip="offline"]')
    expect(await strip.textContent()).toBe('后台不在线 · 正在重连')
    // The strip covers the input at the card's foot.
    const stripBox = await strip.boundingBox()
    const cardBox = await card.boundingBox()
    if (stripBox === null || cardBox === null) throw new Error('no layout')
    expect(Math.round(stripBox.height)).toBe(STRIP_H)
    expect(Math.abs(stripBox.y + stripBox.height - (cardBox.y + cardBox.height))).toBeLessThanOrEqual(1)
    // What was typed stays; ↩ and a click on the content's button do nothing.
    await page.keyboard.press('Enter')
    await card.locator('[data-fixture-approve]').click()
    expect(await fixture(canvas => canvas.sends())).toEqual({ enter: 0, click: 0, approve: 0 })
    expect(await input.inputValue()).toBe('草稿')
    // The content can still be selected to copy.
    const line = await card.getByText('过期时间只在登录时写了一次').boundingBox()
    if (line === null) throw new Error('no line')
    await page.mouse.move(line.x + 2, line.y + line.height / 2)
    await page.mouse.down()
    await page.mouse.move(line.x + line.width - 2, line.y + line.height / 2, { steps: 6 })
    await page.mouse.up()
    expect((await page.evaluate(() => window.getSelection()?.toString() ?? '')).length).toBeGreaterThan(0)
    await shot('offline-reconnecting')
    await fixture((canvas) => { canvas.setLink('second', { state: 'failed', since: 0, atStart: false }) })
    await expect.poll(() => strip.textContent()).toContain('连不上后台')
    await shot('offline-failed')
    await strip.getByRole('button', { name: '重试' }).click()
    expect(await fixture(canvas => canvas.reconnects())).toEqual(['host-second'])
    await fixture((canvas) => { canvas.setLink('second', { state: 'connected', since: 1 }) })
    await expect.poll(() => strip.count()).toBe(0)
    expect(await card.getAttribute('data-oa-status')).toBeNull()
    await input.click()
    await page.keyboard.press('Enter')
    expect((await fixture(canvas => canvas.sends())).enter).toBe(1)
  })
})

describe('tabs that cannot open (K7)', () => {
  it('keeps the card where it was with a plate, two lines and closing it', async () => {
    await stateTheGrid()
    const plugin = await cardOf('plugin')
    await expect.poll(() => plugin.locator('[data-oa-cannot-open]').getAttribute('data-oa-cannot-open')).toBe('needs-plugin')
    expect(await plugin.locator('[data-oa-cannot-open]').innerText()).toContain('「Git」插件被卸掉了')
    const missing = await cardOf('missing')
    expect(await missing.locator('[data-oa-cannot-open]').innerText()).toContain('对话找不到了')
    const close = missing.getByRole('button', { name: '关掉卡' })
    await close.click()
    await expect.poll(() => missing.count()).toBe(0)
  })
})

it('fades the three controls at their own positions while the card close stays clear', async () => {
  const card = await cardOf('running')
  const head = card.locator('[data-oa-card-head]')
  const group = head.locator('[data-oa-head-actions]')
  await page.mouse.click(20, 20)
  await card.hover()
  const controls = group.locator('button')
  const positions = () => controls.evaluateAll(all => all.map(button => button.getBoundingClientRect().x))
  await expect.poll(() => controls.first().evaluate(el => getComputedStyle(el).opacity)).toBe('1')
  const before = await positions()
  expect(before).toHaveLength(4)
  await page.mouse.move(20, 20)
  const transitions = await group.evaluateHandle(el => el.getAnimations({ subtree: true }).filter((motion) => {
    if (!(motion instanceof CSSTransition)) return false
    motion.pause()
    return true
  }))
  const durations = await transitions.evaluate(list => list.filter(motion =>
    motion instanceof CSSTransition && motion.transitionProperty === 'opacity').map(motion => motion.effect?.getTiming().duration))
  expect(durations).toEqual([120, 120, 120, 120])
  let previous = 1
  for (const ms of [0, 30, 60, 90, 120]) {
    await transitions.evaluate((list, elapsed) => { for (const motion of list) motion.currentTime = elapsed }, ms)
    if (ms < 120) expect(await positions()).toEqual(before)
    const values = await controls.evaluateAll(all => all.map(button => Number(getComputedStyle(button).opacity)))
    expect(values[3]).toBe(1)
    const fading = values[0] ?? -1
    expect(values.slice(0, 3)).toEqual([fading, fading, fading])
    if (ms > 0) expect(fading).toBeLessThan(previous)
    previous = fading
    if (SHOTS) await head.screenshot({ path: join(SHOTS, `fade-${ms}.png`) })
  }
  expect(previous).toBe(0)
  await transitions.dispose()
})

it('keeps pinned and counted actions in sight away from the unfocused card', async () => {
  await fixture(canvas => canvas.shareHeaders())
  const pinned = await cardOf('focusRun')
  const linked = await cardOf('running')
  await pinned.hover()
  await pinned.locator('button[aria-pressed]').click()
  await page.mouse.click(30, 850)
  const actions = (card: Locator) => card.locator('[data-oa-head-actions] button')
    .evaluateAll(all => all.map(button => getComputedStyle(button).opacity))
  for (const card of [pinned, linked]) {
    expect(await card.getAttribute('data-focused')).toBeNull()
    expect(await card.locator('[data-oa-sync-badge]').textContent()).toBe('2')
  }
  const count = linked.locator('[data-oa-link-count]')
  expect(await count.textContent()).toBe('1')
  expect(await count.evaluate(el => getComputedStyle(el).boxShadow)).toBe('rgb(40, 44, 52) 0px 0px 0px 1.5px')
  expect(await linked.locator('[data-oa-link-button]').evaluate(el => getComputedStyle(el).color)).toBe('rgb(142, 147, 157)')
  await expect.poll(() => actions(pinned)).toEqual(['1', '0', '0', '1'])
  await expect.poll(() => actions(linked)).toEqual(['0', '1', '0', '1'])
})

it.each([
  { width: 300, several: false }, { width: 560, several: false },
  { width: 300, several: true }, { width: 560, several: true },
])('packs idle controls against close at $width, multiple tabs=$several', async ({ width, several }) => {
  const card = await cardOf('running')
  const header = card.locator('[data-oa-card-head]')
  const coordinates = () => header.evaluate((head) => {
    const left = head.getBoundingClientRect().left
    return [...head.querySelectorAll('[data-oa-head-actions] button')].map((button) => {
      const rect = button.getBoundingClientRect()
      return rect.width ? rect.left - left : null
    })
  })
  const close = width - 32
  const reveal = [close - 84, close - 56, close - 28, close]
  const pin = header.locator('button[aria-pressed]')
  const check = async (expected: (number | null)[], label: string) => {
    await card.hover()
    await expect.poll(coordinates).toEqual(reveal)
    await page.mouse.click(1200, 740)
    await expect.poll(() => card.getAttribute('data-focused')).toBeNull()
    await expect.poll(coordinates).toEqual(expected)
    if (!await header.getByRole('tablist').count()) {
      const add = await header.locator('[data-oa-add-tab]').boundingBox()
      const box = await header.boundingBox()
      const first = expected.find(value => value !== null)
      if (!add || !box || !first) throw new Error('No visible action')
      expect(first - (add.x + add.width - box.x)).toBeGreaterThanOrEqual(24)
    }
    if (SHOTS) await header.screenshot({ path: join(SHOTS, `actions-${width}-${label}.png`) })
  }
  const name = several ? 'multi' : 'single'
  await fixture((scene, w, multi) => scene.arrangeHeader(w, multi, false), width, several)
  await card.hover()
  await pin.click()
  await check([close - 28, null, null, close], name + '-pin')
  await fixture((scene, w) => scene.arrangeHeader(w, false, true), width)
  await check([close - 56, close - 28, null, close], name + '-both')
  await card.hover()
  await pin.click()
  await check([null, close - 28, null, close], name + '-link')
})

it.each(['single', 'multi'])('keeps add clear of fading buttons in the narrow %s header', async (kind) => {
  const several = kind === 'multi'
  if (several) {
    await fixture((canvas) => { canvas.pan(0, 1160) })
    await (await cardOf('multi')).getByRole('tab').first().click()
  } else {
    await fixture(canvas => canvas.arrangeHeader(300, false, false))
    await fixture((canvas) => { canvas.setActivity('running', { kind: 'running', since: Date.now() }) })
  }
  const note = several ? 'multi' : 'running'
  if (several) await dragWidth(note, 300)
  const card = await cardOf(note)
  const head = card.locator('[data-oa-card-head]')
  const read = () => head.evaluate((el) => {
    const origin = el.getBoundingClientRect().left
    const button = el.querySelector('[data-oa-add-tab]')
    if (!button) throw new Error('Add button missing')
    const add = button.getBoundingClientRect()
    // A transition serializes even a held color in Oklab. Compare the painted sRGB pixel.
    const paint = document.createElement('canvas').getContext('2d')
    if (!paint) throw new Error('No color readback')
    paint.fillStyle = getComputedStyle(button).backgroundColor
    paint.fillRect(0, 0, 1, 1)
    const background = [...paint.getImageData(0, 0, 1, 1).data]
    const controls = [...el.querySelectorAll('[data-oa-head-actions] button')].filter(button =>
      Number(getComputedStyle(button).opacity) > 0 && button.getClientRects().length > 0)
    return {
      background,
      x: add.left - origin, clear: controls.every(button => button.getBoundingClientRect().left >= add.right),
      width: el.querySelector('[data-oa-title-tab]')?.getBoundingClientRect().width,
    }
  })
  await page.mouse.click(1200, 740)
  const idle = several ? 216 : 208
  await expect.poll(async () => (await read()).x).toBe(idle)
  if (!several) expect((await read()).width).toBe(196)
  await card.hover()
  await expect.poll(() => head.locator('button[aria-pressed]').evaluate(el => getComputedStyle(el).opacity)).toBe('1')
  const over = await read()
  expect(over.clear).toBe(true)
  expect(over.x).toBeLessThan(idle)
  await page.mouse.move(1200, 740)
  const motions = await head.evaluateHandle(el => el.getAnimations({ subtree: true }).filter((motion) => {
    if (!(motion instanceof CSSTransition)) return false
    motion.pause()
    return true
  }))
  for (const ms of [0, 30, 60, 90, 120]) {
    await motions.evaluate((all, elapsed) => { for (const animation of all) animation.currentTime = elapsed }, ms)
    const frame = await read()
    expect(frame.clear).toBe(true)
    if (several && ms < 120) expect(frame.background).toEqual([40, 44, 52, 255])
    expect(frame.x).toBe(ms < 120 ? over.x : idle)
    if (SHOTS) await head.screenshot({ path: join(SHOTS, `fade-${kind}-${ms}.png`) })
  }
  await motions.dispose()
})

describe.each(['running', 'approval', 'offline'])('maximized %s chip', (note) => {
  it.each([false, true])('keeps its text, fill and outline with several tabs=%s', async (several) => {
    await fixture(async (canvas, name, multiple) => {
      await canvas.arrangeHeader(640, multiple, false, name)
      if (name === 'offline') canvas.setLink('second', { state: 'reconnecting', since: 0 })
      else canvas.setActivity(name, { kind: name, since: Date.now() - 72_000 })
      // A maximized card is focused; its shown tab is compared with the focused card's.
      canvas.focus(canvas.cards[name] ?? '')
    }, note, several)
    const card = await cardOf(note)
    const head = card.locator('[data-oa-card-head]')
    const active = head.locator(several ? '[role=tab][aria-selected=true]' : '[data-oa-title-tab]')
    const chip = active.locator('[data-oa-status-chip]')
    await expect.poll(() => chip.getAttribute('data-oa-status-chip')).toBe(note)
    const appearance = () => chip.evaluate((el) => {
      const { color, backgroundColor, boxShadow } = getComputedStyle(el)
      return { color, backgroundColor, boxShadow }
    })
    const titleColor = () => active.locator('[class*="title"]').evaluate(el => getComputedStyle(el).color)
    const normal = await appearance()
    const title = await titleColor()
    expect(normal.backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
    expect(normal.boxShadow).not.toBe('none')
    if (note === 'offline' && !several) expect(title).toBe('rgb(150, 154, 164)')
    const blank = head.locator('[data-oa-head-blank]')
    await blank.dblclick()
    await expect.poll(() => card.getAttribute('data-maximized')).toBe('')
    await page.mouse.move(340, 2)
    await expect.poll(async () => (await head.boundingBox())?.y).toBe(0)
    expect(await appearance()).toEqual(normal)
    expect(await titleColor()).toBe(title)
    expect(await head.evaluate(el => getComputedStyle(el).backgroundImage)).toBe('none')
    expect(await card.evaluate(el => getComputedStyle(el, '::after').boxShadow)).toBe('none')
    if (SHOTS) await head.screenshot({ path: join(SHOTS, 'F1-' + note + (several ? '-multi.png' : '-single.png')) })
    await blank.dblclick()
    await expect.poll(() => card.getAttribute('data-maximized')).toBeNull()
    // The header stays the card's plain surface whatever the state.
    expect(await head.evaluate(el => getComputedStyle(el).backgroundImage)).toBe('none')
    if (note === 'running') await expect.poll(() => card.locator('[data-oa-status-flow]').count()).toBe(1)
  })
})

it('keeps the running mark but drops the card light in the window bar until restore', async () => {
  await fixture((canvas) => {
    canvas.pan(0, 1160)
    canvas.setActivity('tabC', { kind: 'running', since: Date.now() })
  })
  const card = await cardOf('multi')
  const flow = card.locator('[data-oa-status-flow]')
  await card.getByRole('tab').first().click()
  await expect.poll(() => flow.count()).toBe(1)
  const head = card.locator('[data-oa-card-head]')
  await head.locator('[data-oa-head-blank]').dblclick()
  await expect.poll(() => card.getAttribute('data-maximized')).toBe('')
  expect(await flow.count()).toBe(0)
  expect(await card.evaluate(el => getComputedStyle(el, '::after').boxShadow)).toBe('none')
  expect(await head.evaluate(el => getComputedStyle(el).backgroundImage)).toBe('none')
  expect(await head.locator('[data-oa-tab-mark=running]').isVisible()).toBe(true)
  await head.locator('[data-oa-head-blank]').dblclick()
  await expect.poll(() => flow.count()).toBe(1)
})

it('reserves the measured width of a two-digit sync count beside the running title', async () => {
  await fixture(async (canvas) => {
    await canvas.arrangeHeader(340, true, false)
    await canvas.shareHeaders(10)
  })
  const card = await cardOf('running')
  const selected = card.locator('[role=tab][aria-selected=true]')
  await expect.poll(() => selected.locator('[data-oa-sync-badge]').innerText()).toBe('12')
  const title = selected.locator('[class*="title"]')
  await expect.poll(() => title.evaluate(el => el.clientWidth >= 3 * Number.parseFloat(getComputedStyle(el).fontSize))).toBe(true)
  const close = selected.locator('[data-oa-tab-close]')
  expect(await close.evaluate(el => el.getBoundingClientRect().right <= (el.parentElement?.getBoundingClientRect().right ?? 0))).toBe(true)
})

it('keeps the complete running terminal title at 300, folding other tabs before clipping its second character', async () => {
  await fixture((canvas) => {
    canvas.pan(0, 1160)
    canvas.setActivity('tabC', { kind: 'running', since: Date.now() })
  })
  const card = await cardOf('multi')
  await card.getByRole('tab').last().click()
  await dragWidth('multi', 300)
  const selected = card.locator('[role=tab][aria-selected=true]')
  const label = selected.locator('[class*="title"]')
  await expect.poll(() => label.innerText()).toBe('终端')
  await expect.poll(() => label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  const more = card.locator('[data-oa-tabs-more]')
  await expect.poll(() => more.getAttribute('data-oa-tabs-more')).toBe('2')
  expect(await selected.locator('[data-oa-tab-close]').isVisible()).toBe(true)
  await expect.poll(() => selected.evaluate((el) => {
    const strip = el.parentElement?.getBoundingClientRect()
    const tab = el.getBoundingClientRect()
    return strip && [tab.left - strip.left, strip.right - tab.right]
  })).toEqual([0, 0])
  await dragWidth('multi', 330)
  await expect.poll(() => more.count()).toBe(0)
})
