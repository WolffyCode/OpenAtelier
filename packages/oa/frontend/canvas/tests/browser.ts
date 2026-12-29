import { testPage } from '@openatelier/frontend-browser-test'

const openPage = testPage('https://canvas.test/')

export interface Point { x: number; y: number }
export interface Box extends Point { width: number; height: number }

/**
 * Open an empty page with the canvas mounted in it.
 * @param options.isMinimapFollowing - whether the shell wants the minimap during a drag.
 * @param options.focus - the card that has the focus from the start.
 * @param options.hasManualClock - timers wait for `page.clock`; animations keep running.
 */
export async function openCanvas({ isMinimapFollowing = false, focus = '', hasManualClock = false } = {}) {
  const { page, errors } = await openPage(async (page) => {
    if (!hasManualClock) return
    await page.clock.install({ time: 0 })
    await page.clock.pauseAt(1000)
  })
  await page.evaluate(([follows, focus]) => { window.openScene(follows, focus || undefined) }, [isMinimapFollowing, focus] as const)

  const box = async (selector: string): Promise<Box> => {
    const found = await page.locator(selector).first().boundingBox()
    if (!found) throw new Error('Not drawn: ' + selector)
    return found
  }
  const cardOf = (tab: string) => `.card:has([data-tab="${tab}"])`
  return {
    page, errors, box, cardOf,
    count: (selector: string) => page.locator(selector).count(),
    async tabAt(id: string): Promise<Point> {
      const { x, y } = await box(`[data-tab="${id}"]`)
      return { x: Math.round(x + 40), y: Math.round(y + 14) }
    },
    async headAt(id: string): Promise<Point> {
      const { x, y } = await box(`[data-oa-card="${id}"]`)
      return { x: Math.round(x + 260), y: Math.round(y + 18) }
    },
    async drag(from: Point, ...stops: Point[]) {
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      for (const stop of stops) await page.mouse.move(stop.x, stop.y, { steps: 4 })
    },
    saved: () => page.evaluate(() => window.scene.saved),
    notices: () => page.evaluate(() => window.scene.notices.splice(0)),
    /** Stop the size animation of the card that holds a tab at its first frame, finish it, or cancel it. */
    animation(tab: string, action: 'pause' | 'finish' | 'cancel') {
      return page.evaluate(async ({ selector, action }) => {
        const card = document.querySelector(selector)!
        const running = document.getAnimations().filter(item =>
          (item.effect as KeyframeEffect).target === card && (item.effect as KeyframeEffect).getKeyframes().some(frame => 'width' in frame))
        for (const item of running) {
          item[action]()
          if (action === 'pause') item.currentTime = 0
        }
        // The finish and cancel events are sent with the next frame.
        await new Promise((resolve) => { setTimeout(resolve, 50) })
        return running.length
      }, { selector: cardOf(tab), action })
    },
  }
}
