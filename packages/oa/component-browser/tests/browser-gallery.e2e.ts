/**
 * The scenes of a browser tab in a Chinese window, 1440 × 900 at 2×, walked in order (0321, task B). The shots are
 * saved only when `OA_BROWSER_SHOTS` names a directory; the walk and what it checks run always.
 * @module
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  CHINESE, addressBar, bodySays, browserBody, dragEdge, hostRecordIsAtRest, newBlankCard, openAnotherCanvasWindow,
  openBrowserCanvas, pickBrowser, showsAddress, showsHeading, showsPage, startTestSite, tabsOnCanvas, tool, toolWorks,
  typeAddress,
} from './support/browser-window.ts'

const OUTPUT = process.env.OA_BROWSER_SHOTS?.trim()
const VIEWPORT = { width: 1440, height: 900 }
/** What a browser tab says in Chinese, as the dictionary has it. */
const ZH = {
  kind: '浏览器',
  start: '输入 HTTP(S) 地址开始浏览',
  restorePrevious: '上次打开',
  restorePage: '恢复页面',
  liftSandbox: '关闭沙箱限制',
  sandboxWarning: '沙箱限制已关闭',
  addressChanged: 'URL 已变化',
  refusedProtocol: '只支持 HTTP 和 HTTPS 地址。',
} as const
/** How far the card's right edge is dragged in to show the tab in a small card, and past its least size for the least. */
const NARROW_BY = 120
const SHRINK_BY = 400
/** The least size the kind allows a card. */
const LEAST_WIDTH = 320
/** Where the pointer rests for a shot, so no hover stays on the card. */
const REST = { x: 900, y: 760 }
/** How long a hover or a fade is given to settle before a shot. */
const SETTLE_MS = 400

it('walks the scenes of a browser tab in a Chinese window', async () => {
  const first = await openBrowserCanvas()
  const site = await startTestSite()
  const page = await openAnotherCanvasWindow(first.page, VIEWPORT, { locale: 'zh-CN', deviceScaleFactor: 2 })
  if (OUTPUT) mkdirSync(OUTPUT, { recursive: true })
  const shoot = async (name: string): Promise<void> => {
    if (OUTPUT) await page.screenshot({ path: join(OUTPUT, `${name}.png`), animations: 'disabled' })
  }

  // 1. The grid of a new card, with the browser last.
  const card = await newBlankCard(page, CHINESE)
  const tile = card.locator('[data-oa-grid] button[data-kind="openatelier.browser"]')
  await expect.poll(() => tile.innerText()).toBe(ZH.kind)
  await tile.hover()
  await page.waitForTimeout(SETTLE_MS)
  await shoot('1-宫格里的浏览器')

  // 2. The blank tab.
  await pickBrowser(card)
  await bodySays(card, ZH.start)
  await showsAddress(card, '')
  await shoot('2-空白页签')

  // 3. The page at a typed address.
  const one = site.page('/one')
  await typeAddress(page, card, one)
  await showsHeading(card, 'Page one')
  await page.mouse.move(REST.x, REST.y)
  await shoot('3-打开的页面')

  // 4. Two tabs of one card, each at its own page.
  await card.locator('[data-oa-card-head]').getByRole('button', { name: CHINESE.addTab, exact: true }).click()
  await pickBrowser(card)
  await typeAddress(page, card, site.page('/three'))
  await showsHeading(card, 'Page three')
  await page.mouse.move(REST.x, REST.y)
  await shoot('4-同一张卡的两个页签')

  // 5. An address the browser does not take.
  await typeAddress(page, card, 'file:///etc/hosts')
  const alert = card.locator(browserBody).getByRole('alert')
  await expect.poll(() => alert.innerText()).toBe(ZH.refusedProtocol)
  // The refused address loads nothing: the page the tab was at is still the one shown.
  await showsHeading(card, 'Page three')
  await shoot('5-地址被拒')

  // 6. A link inside the page: the page moved on, and its new address cannot be read.
  await typeAddress(page, card, one)
  await showsHeading(card, 'Page one')
  await card.frameLocator('iframe[data-sidebar-browser-frame]').locator('#to-two').click()
  await showsHeading(card, 'Page two')
  await bodySays(card, ZH.addressChanged)
  await page.mouse.move(REST.x, REST.y)
  await shoot('6-页面内跳转后地址读不到')

  // 7. Reopened: the last address is offered, and nothing is loaded.
  // What the application reopens from is the Host's record: wait until what the page came to is written there.
  const [tabId] = await tabsOnCanvas(page)
  if (tabId === undefined) throw new Error('the canvas lists no tab')
  await hostRecordIsAtRest(first.home, tabId)
  await first.restart()
  await page.reload()
  await card.locator(browserBody).waitFor()
  await bodySays(card, ZH.restorePrevious)
  await toolWorks(card, ZH.restorePage, true)
  await bodySays(card, one)
  await showsPage(card, false)
  await page.mouse.move(REST.x, REST.y)
  await shoot('7-重启后只显示上次网址')

  // 8. The tab in a card dragged narrow, after its page is restored.
  await tool(card, ZH.restorePage).click()
  await showsHeading(card, 'Page one')
  await dragEdge(page, card, 'e', -NARROW_BY)
  await page.mouse.move(REST.x, REST.y)
  await showsHeading(card, 'Page one')
  // Narrow: the bar has lost most of the width the card gave up.
  const barIsNarrow = async (): Promise<boolean> => ((await addressBar(card).boundingBox())?.width ?? REST.x) < 200
  await expect.poll(barIsNarrow).toBe(true)
  await shoot('8-缩小后的卡')

  // 8b. Drawn in past what the kind allows: the least card, 320 × 220, with the tab still whole.
  await dragEdge(page, card, 'e', -SHRINK_BY)
  await dragEdge(page, card, 's', -SHRINK_BY)
  const isLeastWide = async (): Promise<boolean> => Math.round((await card.boundingBox())?.width ?? 0) === LEAST_WIDTH
  await expect.poll(isLeastWide).toBe(true)
  await page.mouse.move(REST.x, REST.y)
  await showsHeading(card, 'Page one')
  await shoot('8b-缩到最小的卡')

  // 9. The sandbox lifted, with its warning.
  await tool(card, ZH.liftSandbox).click()
  await bodySays(card, ZH.sandboxWarning)
  await showsHeading(card, 'Page one')
  await page.mouse.move(REST.x, REST.y)
  await shoot('9-沙箱关闭的警告')
})
