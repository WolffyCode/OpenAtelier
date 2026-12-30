/** The settings of a page that stayed open while the application behind it changed. */
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { browserPages } from '@openatelier/frontend-browser-test'
import { startWeb } from '../src/server.ts'
import { configureProvider, discard } from './deployment.ts'

const open = browserPages()

async function start(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-settings-'))
  const { file } = configureProvider(root)
  const app = await startWeb(file)
  const pages: Awaited<ReturnType<typeof open>>['page'][] = []
  t.after(async () => {
    for (const page of pages) await page.close()
    await app.close()
    discard(root)
  })
  return async (search = '') => {
    const { page } = await open()
    pages.push(page)
    page.setDefaultTimeout(15_000)
    const url = new URL(app.issueLaunchUrl())
    url.search = search
    await page.goto(url.href)
    await page.locator('.oa-window').waitFor()
    return {
      page, row: (name: string) => page.getByRole('treeitem', { name, exact: true }),
      settings: () => page.getByRole('button', { name: '设置', exact: true }).first().click(),
    }
  }
}

test('what one window changes shows in the settings that are open in another', async (t) => {
  const view = await start(t)
  const [first, second] = [await view(), await view()]
  for (const { settings, page } of [first, second]) {
    await settings()
    await page.getByRole('button', { name: '画布模式: 无限画布' }).waitFor()
  }
  await first.page.getByRole('button', { name: '画布模式: 无限画布' }).click()
  await first.page.getByRole('menuitemradio', { name: '固定一屏' }).click()
  await second.page.getByRole('button', { name: '画布模式: 固定一屏' }).waitFor()
  await first.page.locator('[data-oa-bar-editor] section').getByRole('button', { name: '搜索', exact: true }).click()
  await first.page.locator('[data-oa-bar-editor]').getByRole('button', { name: '左栏靠上', exact: true }).click()
  await second.page.getByRole('button', { name: '搜索，已放在左栏靠上' }).waitFor()
})

test('what a new card can hold is on no bar at first, and opens in a card of its own once it is', async (t) => {
  const { page, settings } = await (await start(t))()
  const button = page.locator('.oa-bars [data-id="oa:terminal.tile"]')
  assert.equal(await button.count(), 0)
  await settings()
  const editor = page.locator('[data-oa-bar-editor]')
  await editor.waitFor()
  const names = await editor.locator('section').first().getByRole('button').allInnerTexts()
  assert.deepEqual(names.slice(0, 3), ['对话', '终端', '会话'])
  await editor.locator('section').getByRole('button', { name: '终端', exact: true }).click()
  await editor.getByRole('button', { name: '左栏靠上', exact: true }).click()
  await editor.getByRole('button', { name: '终端，已放在左栏靠上' }).waitFor()
  await page.keyboard.press('Escape')
  await button.click()
  await page.locator('.xterm').waitFor()
})

test('a window in which nothing was moved still keeps the rows that were folded', async (t) => {
  const { page, row, settings } = await (await start(t))()
  await settings()
  await row('界面插件').locator('svg').first().click()
  await row('已安装').waitFor({ state: 'detached' })
  // What a window shows is stored once the user has been still for a second.
  await page.waitForTimeout(1500)
  await page.reload()
  await page.locator('.oa-window').waitFor()
  await settings()
  await row('界面插件').waitFor()
  assert.equal(await row('已安装').count(), 0)
})

test('a page whose files are gone loads anew without losing what was typed or which rows were folded', async (t) => {
  const { page, row, settings } = await (await start(t))('?oa:chat')
  await settings()
  await row('界面插件').locator('svg').first().click()
  await row('已安装').waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await row('关于').waitFor({ state: 'detached' })
  await page.locator('textarea.input').fill('还没发出去的一句')

  // The next version has other names for its files, and the page still asks for the old ones.
  await page.evaluate(() => { performance.mark('old') })
  await page.route('**/chunks/About*', route => route.fulfill({ status: 404 }))
  await settings()
  await row('关于').click()
  await page.getByText('要用的文件没下载到，软件可能刚更新过').waitFor()
  await page.unroute('**/chunks/About*')
  await page.getByRole('button', { name: '刷新网页' }).click()
  await page.waitForFunction(() => performance.getEntriesByName('old').length === 0)
  await page.locator('.oa-window').waitFor()
  await t.waitFor(async () => assert.equal(await page.locator('textarea.input').inputValue(), '还没发出去的一句'), { timeout: 15_000 })
  await settings()
  await row('关于').click()
  await page.getByText('退出 OpenAtelier').waitFor()
  assert.equal(await row('已安装').count(), 0)
})
