/**
 * The frames of moving a card into another as a tab and of dragging a tab off its card (0313 第六单, 卡片实现规格 11), and
 * of the press that starts a card move at 40% (0313 审查 1.3): two cards with long chats, or many cards zoomed out. One
 * test times every frame the page draws; another follows, frame by frame, where the moving parts are drawn, to see that
 * each motion starts where the last left off and ends where the next begins. With OA_FRAMES_OUT=<directory> the timing
 * tests write what they measured there, and a Chrome trace of each motion.
 * @module
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { cards, newChat, addSecondCard, say, reply, headerPoint, openCanvas } from './support/composition-window.ts'

const OUT = process.env.OA_FRAMES_OUT
/** Turns in each chat: enough that laying a card out again each frame shows. */
const CHAT_TURNS = 20
/** Long after the last animation of a release (the longest is 110 + 220). */
const SETTLE_MS = 700
/**
 * Two frames at 60 Hz: a gap longer than this is a frame the user sees dropped. Recorded, not judged: how long a gap is
 * depends on how busy the machine is (负责人 12-19); a long animation frame, the page's own work, is what is judged.
 */
const DROPPED_FRAME_MS = 32
/**
 * The long frames a release may take: the one that mounts the moved content in its card (a chat of 20 turns is some
 * 1500 elements to style and lay out, C11 mounts it once, on release).
 */
const MOUNT_FRAMES = 1
/** Cards made for the press at 40% (the review's probe had 42), and how many of them at least are in sight there. */
const MANY_CARDS = 24
const MANY_CARDS_IN_SIGHT = 10
/** ⇧⌘− steps from 100% down to 40%. */
const ZOOM_OUT_STEPS = 6
/** Pixels by which a drawn box may differ from the one it should meet: rounding. */
const MEETS_PX = 2
/** The chip a dragged-out tab opens from: the tab's width and 12 more, a header high (卡片实现规格 11.3 脱出). */
const DETACHED_CHIP = { extra: 12, height: 36 }
/** How many times the pointer goes into a card and out again. */
const EDGE_CROSSINGS = 3
/** A crossing of a card's edge restyles less than this share of the card: what comes under the pointer, some 60 here. */
const EDGE_RESTYLE_CARD_SHARE = 0.1
/** A press restyles less than this many cards' worth of elements: the card it moves, with what the press draws. */
const RESTYLED_CARDS_AT_MOST = 2
/** No single frame moves a box by more than this share of the whole way it moves. */
const LARGEST_STEP_SHARE = 0.5
/** How far apart two scales of one element may be and still draw it the same both ways: rounding. */
const SAME_SCALE = 0.001
/** What a conversation says while its history loads (ui-chat chat.loadingHistory, en-US). */
const LOADING_HISTORY = 'Loading history…'
/** Frames after a release in which no card may be loading what it shows: a sixth of a second at 60 Hz. */
const SETTLED_FRAMES = 10

/** What the page saw between two marks. */
interface FrameReport {
  /** The longest time between two frames, in ms. */
  readonly longestFrame: number
  /** Frames that took longer than two at 60 Hz. */
  readonly framesOver32: number
  readonly frames: number
  /** The long animation frames (over 50 ms) the browser reported ending between the marks, and their total time. */
  readonly longAnimationFrames: number
  readonly longAnimationFrameMs: number
}

/** A box drawn in a frame, and how opaque it was. */
interface Drawn {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly opacity: number
}

/** An element drawn wider than high by its transform or scale, or the other way round. */
interface Stretched {
  readonly element: string
  readonly across: number
  readonly down: number
}

/** Where the moving parts were drawn in one frame. */
interface Sample {
  readonly time: number
  readonly cards: Record<string, Drawn>
  readonly chip?: Drawn
  readonly flying: Drawn[]
  /** The copies of a tab flying over everything: one closing where a tab left its strip. */
  readonly flyingTabs: Drawn[]
  readonly detached?: Drawn
  readonly tabs: Record<string, Drawn>
  /** What an animation or a flight draws stretched out of shape: its words, icons and ring with it (测试员 12-19). */
  readonly stretched: Stretched[]
  /** The cards whose body says its history is loading. */
  readonly loading: string[]
}

declare global {
  interface Window {
    __frameLog?: { stamps: number[]; loaf: Array<{ start: number; duration: number }>; samples: Sample[] }
  }
}

/**
 * Watch every frame from now on: when it was drawn, the long animation frames, and, when sampling, where the moving
 * parts were drawn. Sampling reads the layout each frame, so a sampled run says nothing about time.
 * @param page - the page.
 * @param isSampling - whether to sample the moving parts.
 * @returns the evaluation.
 */
function watchFrames(page: Page, isSampling: boolean) {
  return page.evaluate(({ sampling, sameScale, loadingHistory }) => {
    const log = { stamps: [] as number[], loaf: [] as Array<{ start: number; duration: number }>, samples: [] as Sample[] }
    window.__frameLog = log
    const drawnOf = (element: Element): Drawn => {
      const box = element.getBoundingClientRect()
      return { left: box.left, top: box.top, width: box.width, height: box.height, opacity: Number(getComputedStyle(element).opacity) }
    }
    const byMark = (selector: string, mark: string) => Object.fromEntries([...document.querySelectorAll<HTMLElement>(selector)]
      .map(element => [element.getAttribute(mark) ?? '', drawnOf(element)]))
    // The scales a computed transform draws with, across and down: the lengths of its first two columns.
    const scalesOfTransform = (transform: string): [number, number] => {
      if (transform === 'none') return [1, 1]
      const values = (transform.match(/-?[\d.e]+/g) ?? []).map(Number)
      if (transform.startsWith('matrix3d')) return [Math.hypot(values[1] ?? 0, values[2] ?? 0, values[3] ?? 0), Math.hypot(values[5] ?? 0, values[6] ?? 0, values[7] ?? 0)]
      return [Math.hypot(values[0] ?? 0, values[1] ?? 0), Math.hypot(values[2] ?? 0, values[3] ?? 0)]
    }
    const scalesOfScale = (scale: string): [number, number] => {
      if (scale === 'none') return [1, 1]
      const [across = 1, down = across] = scale.split(/\s+/).map(Number)
      return [across, down]
    }
    const stretchedOf = (element: Element): Stretched | undefined => {
      const style = getComputedStyle(element)
      const [transformAcross, transformDown] = scalesOfTransform(style.transform)
      const [scaleAcross, scaleDown] = scalesOfScale(style.scale)
      const across = transformAcross * scaleAcross
      const down = transformDown * scaleDown
      if (Math.abs(across - down) <= sameScale * Math.max(across, down)) return undefined
      return { element: `${element.tagName.toLowerCase()}.${element.className}`, across, down }
    }
    const sample = (time: number): Sample => {
      const chip = document.querySelector('[data-oa-merge-chip]')
      const detached = document.querySelector('[data-oa-detached-tab]')
      const flying = [...document.body.children].filter(child => (child as HTMLElement).style.zIndex === '2147483647')
      const animated = document.getAnimations()
        .map(animation => (animation.effect as KeyframeEffect | null)?.target)
        .filter(target => target instanceof Element)
      return {
        time,
        cards: byMark('[data-oa-card]', 'data-oa-card'),
        ...chip === null ? {} : { chip: drawnOf(chip) },
        flying: flying.map(drawnOf),
        flyingTabs: flying.filter(element => element.getAttribute('role') === 'tab').map(drawnOf),
        ...detached === null ? {} : { detached: drawnOf(detached) },
        tabs: byMark('[data-oa-card] [role="tab"]', 'data-tab'),
        stretched: [...new Set([...animated, ...flying])].map(stretchedOf).filter(stretched => stretched !== undefined),
        loading: [...document.querySelectorAll<HTMLElement>('[data-oa-card]')]
          .filter(card => card.querySelector('[data-oa-card-body]')?.textContent.includes(loadingHistory) === true)
          .map(card => card.dataset.oaCard ?? ''),
      }
    }
    const tick = (time: number) => {
      log.stamps.push(time)
      if (sampling) log.samples.push(sample(time))
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) log.loaf.push({ start: entry.startTime, duration: entry.duration })
    }).observe({ type: 'long-animation-frame' })
  }, { sampling: isSampling, sameScale: SAME_SCALE, loadingHistory: LOADING_HISTORY })
}

function now(page: Page) {
  return page.evaluate(() => performance.now())
}

function framesBetween(page: Page, from: number, to: number): Promise<FrameReport> {
  return page.evaluate(([start, end, dropped]) => {
    const log = window.__frameLog
    if (log === undefined) throw new Error('The frames are not watched')
    const stamps = log.stamps.filter(stamp => stamp >= start && stamp <= end)
    const gaps = stamps.slice(1).map((stamp, index) => stamp - (stamps[index] ?? stamp))
    // A frame counts where it ends: the frame that handles a release starts before the release is marked, with the
    // task that marks it, and does its work after.
    const long = log.loaf.filter(frame => frame.start + frame.duration > start && frame.start + frame.duration <= end)
    return {
      longestFrame: Math.round(Math.max(0, ...gaps)),
      framesOver32: gaps.filter(gap => gap > dropped).length,
      frames: gaps.length,
      longAnimationFrames: long.length,
      longAnimationFrameMs: Math.round(long.reduce((total, frame) => total + frame.duration, 0)),
    }
  }, [from, to, DROPPED_FRAME_MS] as const)
}

function samplesOf(page: Page): Promise<Sample[]> {
  return page.evaluate(() => window.__frameLog?.samples ?? [])
}

/** A motion, traced into a file. */
async function tracedInto<T>(page: Page, path: string, motion: () => Promise<T>): Promise<T> {
  const browser = page.context().browser()
  if (browser === null) throw new Error('A page of no browser cannot be traced')
  await browser.startTracing(page, {
    path,
    categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'cc', 'gpu'],
  })
  try {
    return await motion()
  } finally {
    await browser.stopTracing()
  }
}

/** A motion, traced into OA_FRAMES_OUT when it is set. */
function traced<T>(page: Page, name: string, motion: () => Promise<T>): Promise<T> {
  if (OUT === undefined) return motion()
  return tracedInto(page, join(OUT, `${name}.trace.json`), motion)
}

/**
 * The most elements one style recalculation of a page's main thread restyled in a trace: how far one change reached,
 * the same however busy the machine is.
 * @param path - the trace.
 * @returns the element count.
 */
function largestRestyleIn(path: string): number {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { traceEvents?: TraceEvent[] } | TraceEvent[]
  const events = Array.isArray(raw) ? raw : raw.traceEvents ?? []
  const mainThreads = new Set(events.filter(event => event.name === 'thread_name' && event.args?.name === 'CrRendererMain')
    .map(event => `${String(event.pid)}:${String(event.tid)}`))
  const restyles = events.filter(event => event.name === 'UpdateLayoutTree' && event.ph === 'X'
    && mainThreads.has(`${String(event.pid)}:${String(event.tid)}`))
  return Math.max(0, ...restyles.map(event => event.args?.elementCount ?? 0))
}

/** The parts of a Chrome trace event read here. */
interface TraceEvent {
  readonly name: string
  readonly ph: string
  readonly pid: number
  readonly tid: number
  readonly args?: { readonly name?: string; readonly elementCount?: number }
}

async function twoLongChats(page: Page) {
  await newChat(page)
  for (let turn = 0; turn < CHAT_TURNS; turn += 1) {
    await say(page, 'The first card, turn ' + String(turn))
    await page.locator('p').filter({ hasText: reply }).nth(turn).waitFor()
  }
  const { first, second } = await addSecondCard(page)
  for (let turn = 0; turn < CHAT_TURNS; turn += 1) {
    await say(page, 'The second card, turn ' + String(turn))
    await second.locator('p').filter({ hasText: reply }).nth(turn).waitFor()
  }
  await page.mouse.move(1500, 900)
  return { first, second, secondId: String(await second.getAttribute('data-oa-card')) }
}

/** The first card moved by its header onto the second's, held there as a chip, and let go. */
async function mergeByHeader(page: Page, first: Locator, second: Locator) {
  const from = await headerPoint(first)
  const onto = await headerPoint(second)
  const start = await now(page)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(onto.x, onto.y, { steps: 24 })
  await page.locator('[data-oa-merge-chip]').waitFor()
  await page.waitForTimeout(SETTLE_MS)
  const released = await now(page)
  await page.mouse.up()
  await page.waitForTimeout(SETTLE_MS)
  const end = await now(page)
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  return { start, released, end }
}

/** The first tab of the merged card dragged off onto the canvas, held there, and let go. */
async function dragTabOut(page: Page, secondId: string) {
  const strip = page.locator('[data-oa-card="' + secondId + '"] [role="tab"]')
  await expect.poll(() => strip.count()).toBe(2)
  const tab = await strip.nth(0).boundingBox()
  if (!tab) throw new Error('No tab to take out')
  const grab = { x: tab.x + tab.width * 0.4, y: tab.y + tab.height / 2 }
  const leavingId = String(await strip.nth(0).getAttribute('data-tab'))
  const start = await now(page)
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x - 300, grab.y + 420, { steps: 24 })
  await page.locator('[data-oa-detached-tab]').waitFor()
  await page.waitForTimeout(SETTLE_MS)
  const released = await now(page)
  await page.mouse.up()
  await page.waitForTimeout(SETTLE_MS)
  const end = await now(page)
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  return { start, released, end, leavingId, tabWidth: tab.width }
}

function within(samples: readonly Sample[], from: number, to: number): Sample[] {
  return samples.filter(sample => sample.time >= from && sample.time <= to)
}

function expectMeets(drawn: Drawn | undefined, box: Drawn | undefined, what: string) {
  expect(drawn, what).toBeDefined()
  expect(box, what).toBeDefined()
  if (drawn === undefined || box === undefined) return
  for (const side of ['left', 'top', 'width', 'height'] as const) {
    expect(Math.abs(drawn[side] - box[side]), `${what}: ${side} ${String(drawn[side])} against ${String(box[side])}`).toBeLessThanOrEqual(MEETS_PX)
  }
}

function expectGlides(frames: readonly Sample[], tabId: string, what: string, slideLeftBy?: number) {
  const lefts = frames.map((frame) => {
    const tab = frame.tabs[tabId]
    if (!tab) throw new Error(`${what} missing at ${String(frame.time)} ms`)
    return tab.left
  })
  const first = lefts[0]
  const last = lefts.at(-1)
  if (first === undefined || last === undefined) throw new Error(`No frames for ${what}`)
  const travel = Math.abs(last - first)
  const steps = lefts.slice(1).map((left, index) => Math.abs(left - (lefts[index] ?? left)))
  expect(Math.max(0, ...steps), `${what}: ${JSON.stringify(lefts.map(Math.round))}`).toBeLessThanOrEqual(Math.max(MEETS_PX, travel * LARGEST_STEP_SHARE))
  if (slideLeftBy !== undefined) expect(Math.abs(first - last - slideLeftBy), what).toBeLessThanOrEqual(MEETS_PX)
}

it('draws a merge by the header and a tab dragged out with no long frame while dragged and one at most on release', async () => {
  const { page } = await openCanvas()
  const { first, second, secondId } = await twoLongChats(page)
  await watchFrames(page, false)
  if (OUT !== undefined) mkdirSync(OUT, { recursive: true })
  const merge = await traced(page, 'merge', async () => {
    const marks = await mergeByHeader(page, first, second)
    return { drag: await framesBetween(page, marks.start, marks.released), release: await framesBetween(page, marks.released, marks.end) }
  })
  const dragOut = await traced(page, 'drag-out', async () => {
    const marks = await dragTabOut(page, secondId)
    return { drag: await framesBetween(page, marks.start, marks.released), release: await framesBetween(page, marks.released, marks.end) }
  })
  const report = { merge, dragOut }
  if (OUT !== undefined) writeFileSync(join(OUT, 'frames.json'), JSON.stringify(report, undefined, 2))
  expect([merge.drag.longAnimationFrames, dragOut.drag.longAnimationFrames], JSON.stringify(report)).toEqual([0, 0])
  // A release only mounts the moved content in its card: the cards around the one that went or came are no longer
  // restyled whole under the stylesheets' sibling rules (0313 弱兄弟选择器).
  expect(merge.release.longAnimationFrames, JSON.stringify(report)).toBeLessThanOrEqual(MOUNT_FRAMES)
  expect(dragOut.release.longAnimationFrames, JSON.stringify(report)).toBeLessThanOrEqual(MOUNT_FRAMES)
})

it('draws a merge and a tab dragged out so that each motion starts where the one before it left off', async () => {
  const { page } = await openCanvas()
  const { first, second, secondId } = await twoLongChats(page)
  const firstId = String(await first.getAttribute('data-oa-card'))
  await watchFrames(page, true)
  const merge = await mergeByHeader(page, first, second)
  // Both tabs fit a card of the default width: the other one and then the selected one narrow before the strip would
  // scroll, and nothing is out of sight (卡片实现规格 4.3, 负责人 12-19).
  const merged = page.locator('[data-oa-card="' + secondId + '"]')
  expect(await merged.locator('[data-oa-tabs-more]').count()).toBe(0)
  const strip = merged.getByRole('tablist')
  expect(await strip.evaluate(element => [element.scrollLeft, element.scrollWidth - element.clientWidth])).toEqual([0, 0])
  // Switching to the other tab and back shows each at once: the tabs of a card in sight keep their history connected.
  const switches: number[] = []
  for (const index of [0, 1]) {
    switches.push(await now(page))
    await merged.getByRole('tab').nth(index).click()
    await page.waitForTimeout(SETTLE_MS)
  }
  const out = await dragTabOut(page, secondId)
  const samples = await samplesOf(page)

  // Nothing is ever drawn stretched: not the chip, a copy flying, a tab coming or going, nor the card a tab becomes.
  expect(samples.flatMap(sample => sample.stretched)).toEqual([])

  // 并入: the chip shows over the card it stands for, the card fading as it shrinks into it.
  const merging = within(samples, merge.start, merge.end)
  const firstChip = merging.find(sample => sample.chip !== undefined)
  expectMeets(firstChip?.chip, firstChip?.cards[firstId], 'the chip shows over the card')
  // On release a copy of the chip flies on from where the chip was.
  const lastChip = merging.findLastIndex(sample => sample.chip !== undefined)
  expectMeets(merging[lastChip + 1]?.flying[0], merging[lastChip]?.chip, 'the chip flies on from where it was')
  // The tab that comes, at the strip's end where the insertion line was, opens from nothing to its width; the tab
  // already there does not jump.
  // A frame timestamp can precede the input its callback observes. The chip and the detached card mark the
  // actual handoffs: outside the strip's lifetime its single tab is drawn as a title with no tab box.
  const landing = merging.slice(lastChip + 1)
  const landedTabs = Object.entries(landing.at(-1)?.tabs ?? {})
  const arrivedId = landedTabs.toSorted(([, left], [, right]) => right.left - left.left)[0]?.[0] ?? ''
  const arrived = landing.map(sample => sample.tabs[arrivedId]).filter(tab => tab !== undefined)
  expect(arrived[0]?.opacity).toBe(0)
  expect(arrived.at(-1)?.opacity).toBe(1)
  const stayingId = Object.keys(landing.at(-1)?.tabs ?? {}).find(id => id !== arrivedId) ?? ''
  expectGlides(landing, stayingId, 'the tab already there')

  // 脱出: the card a tab becomes opens from a chip the tab's width and 12 more, a header high; the tab left behind slides
  // to the strip's start without a jump.
  const dropping = within(samples, out.start, out.end)
  const lastDetached = dropping.findLastIndex(sample => sample.detached !== undefined)
  const leaving = dropping.slice(0, lastDetached + 1)
  const firstDetached = leaving.find(sample => sample.detached !== undefined)?.detached
  expect(Math.abs((firstDetached?.width ?? 0) - (out.tabWidth + DETACHED_CHIP.extra))).toBeLessThanOrEqual(MEETS_PX)
  expect(Math.abs((firstDetached?.height ?? 0) - DETACHED_CHIP.height)).toBeLessThanOrEqual(MEETS_PX)
  const leftBehind = Object.keys(leaving[0]?.tabs ?? {}).find(id => id !== out.leavingId) ?? ''
  expectGlides(leaving, leftBehind, 'the tab left behind', out.tabWidth)
  // The copy closing where the tab was ends where the tab left behind begins: no two names are drawn over each other.
  const closings = leaving.flatMap(sample => sample.flyingTabs
    .filter(copy => copy.width > 0 && copy.opacity > 0)
    .map(copy => ({ copy, sample })))
  expect(closings.length).toBeGreaterThan(0)
  for (const { copy, sample } of closings) {
    const behind = sample.tabs[leftBehind]
    if (behind === undefined || behind.left < copy.left) continue
    expect(copy.left + copy.width, 'the closing copy against the tab left behind').toBeLessThanOrEqual(behind.left + MEETS_PX)
  }
  // On release the card lands where the card the tab was dragged out as was drawn.
  const landed = dropping[lastDetached + 1]
  const newCardId = Object.keys(landed?.cards ?? {}).find(id => id !== secondId) ?? ''
  expectMeets(landed?.cards[newCardId], dropping[lastDetached]?.detached, 'the new card lands where it was dragged')
  // Neither card goes back to loading what it shows after the release: the tab left in the card it came from is shown
  // at once, with its history (主人: 拖出来不够丝滑; 测试员 12-19 原卡闪「载入历史…」).
  for (const switched of switches) {
    expect(within(samples, switched, switched + SETTLE_MS).slice(0, SETTLED_FRAMES).flatMap(sample => sample.loading), 'a tab switched to').toEqual([])
  }
  const afterRelease = dropping.slice(lastDetached + 1, lastDetached + 1 + SETTLED_FRAMES)
  expect(afterRelease.flatMap(sample => sample.loading)).toEqual([])
})

it('restyles none of a card when the pointer crosses its edge, only what comes under the pointer (0313 细滚动条)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  for (let turn = 0; turn < CHAT_TURNS; turn += 1) {
    await say(page, 'The card, turn ' + String(turn))
    await page.locator('p').filter({ hasText: reply }).nth(turn).waitFor()
  }
  const card = page.locator(cards).first()
  const body = await card.locator('[data-oa-card-body]').boundingBox()
  if (body === null) throw new Error('No card body')
  const cardElements = await card.evaluate(element => element.querySelectorAll('*').length + 1)
  const inside = { x: body.x + body.width / 2, y: body.y + body.height / 2 }
  const outside = { x: body.x - 60, y: inside.y }
  await page.mouse.move(outside.x, outside.y)
  await page.waitForTimeout(SETTLE_MS)
  const directory = OUT ?? mkdtempSync(join(tmpdir(), 'oa-edge-crossing-'))
  if (OUT === undefined) onTestFinished(() => { rmSync(directory, { recursive: true, force: true }) })
  const tracePath = join(directory, 'edge-crossing.trace.json')
  await tracedInto(page, tracePath, async () => {
    for (let crossing = 0; crossing < EDGE_CROSSINGS; crossing += 1) {
      await page.mouse.move(inside.x, inside.y, { steps: 6 })
      await page.waitForTimeout(100)
      await page.mouse.move(outside.x, outside.y, { steps: 6 })
      await page.waitForTimeout(100)
    }
  })
  const largestRestyle = largestRestyleIn(tracePath)
  const report = { cardElements, largestRestyle }
  if (OUT !== undefined) writeFileSync(join(OUT, 'edge-crossing.json'), JSON.stringify(report, undefined, 2))
  // The thumb shows by the hover of its own scroller: a crossing restyles the elements whose hover changes. The root's
  // hover reaching the thumbs under it restyled the whole card on each crossing (1537 elements for this chat).
  expect(largestRestyle, JSON.stringify(report)).toBeLessThan(cardElements * EDGE_RESTYLE_CARD_SHARE)
})

/** A card whose header point (headerPoint) is its own on the screen: no other card and no bar lies over it. */
async function uncoveredCardId(page: Page): Promise<string> {
  for (const card of await page.locator(cards).all()) {
    const point = await headerPoint(card)
    const id = await card.getAttribute('data-oa-card')
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-oa-card]')?.getAttribute('data-oa-card'), [point.x, point.y] as const)
    if (id !== null && hit === id) return id
  }
  throw new Error('Every card header is covered')
}

it('starts a card move at 40% among many cards with no long frame, restyling no more than the card moved (0313 审查 1.3)', async () => {
  const { page } = await openCanvas()
  for (let made = 0; made < MANY_CARDS; made += 1) await newChat(page)
  await page.mouse.move(1500, 950)
  for (let step = 0; step < ZOOM_OUT_STEPS; step += 1) await page.keyboard.press('Meta+Shift+Minus')
  await expect.poll(() => page.locator('[data-oa-zoom-chip]').innerText()).toBe('40%')
  await expect.poll(() => page.locator(cards).count()).toBeGreaterThanOrEqual(MANY_CARDS_IN_SIGHT)
  await page.waitForTimeout(SETTLE_MS)
  await watchFrames(page, false)
  if (OUT !== undefined) mkdirSync(OUT, { recursive: true })
  const card = page.locator('[data-oa-card="' + await uncoveredCardId(page) + '"]')
  const cardElements = await card.evaluate(element => element.querySelectorAll('*').length + 1)
  // The press is always traced: what it restyled is read from the trace.
  const directory = OUT ?? mkdtempSync(join(tmpdir(), 'oa-press-at-40-'))
  if (OUT === undefined) onTestFinished(() => { rmSync(directory, { recursive: true, force: true }) })
  const tracePath = join(directory, 'press-at-40.trace.json')
  const press = await tracedInto(page, tracePath, async () => {
    const from = await headerPoint(card)
    const start = await now(page)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y + 40, { steps: 12 })
    // The press became a move: the place the card left shows.
    await page.locator('[data-oa-move-ghost]').waitFor({ state: 'attached' })
    await page.waitForTimeout(SETTLE_MS)
    const end = await now(page)
    await page.mouse.up()
    return framesBetween(page, start, end)
  })
  const largestRestyle = largestRestyleIn(tracePath)
  const report = { ...press, cardsInSight: await page.locator(cards).count(), cardElements, largestRestyle }
  if (OUT !== undefined) writeFileSync(join(OUT, 'press-at-40.json'), JSON.stringify(report, undefined, 2))
  // Judged by what the page itself does, not by when a busy machine gets round to drawing (负责人 12-19: 33 ms on a
  // loaded Mac mini against the 32 ms line): no frame the browser reports as long (50 ms and more of the page's own
  // work), and no restyle reaching past the card moved and the few things the press draws (a restyle of the whole
  // canvas was 2773 elements, 0313 审查 1.3; the card is some 150). The gaps between frames are in the report.
  expect(press.longAnimationFrames, JSON.stringify(report)).toBe(0)
  expect(largestRestyle, JSON.stringify(report)).toBeLessThan(cardElements * RESTYLED_CARDS_AT_MOST)
})
