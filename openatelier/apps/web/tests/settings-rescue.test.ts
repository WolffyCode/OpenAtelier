/** Whatever happens to the settings, the user can repair them and quit. Against the real backend. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { browserPages } from '@openatelier/frontend-browser-test'
import { application, breakPlugin, cuttable, faults, ids, pages, setBroken } from './settings-page.ts'

const open = browserPages()
const timeout = 60_000
const missing = 'Failed to fetch dynamically imported module'
const reopen = '后台重启过，要管理插件，请重新打开 OpenAtelier'

for (const [when, fault, words] of [['启动', 'panelStart', '「设置」没起来'], ['画', 'panelDraw', '「设置」没打开']] as const) {
  test('设置面板' + when + '的时候报错，换成保底页，能退出，再试一次换回正常面板', { timeout }, async (t) => {
    const app = await application(t, open, {}, [faults[fault][1]])
    const w = await app.visit(page => breakPlugin(page, fault))
    await w.gear()
    const again = w.rescue.getByRole('button', { name: '再试一次' })
    await w.rescue.getByText(words).waitFor()
    assert.equal(await w.rescue.getByRole('button', { name: '刷新网页' }).count(), 0)
    await w.asksToQuit()
    await again.click()
    await w.rescue.getByText(words).waitFor()
    await setBroken(w.page, false)
    await again.click()
    await w.rescue.waitFor({ state: 'detached' })
    await w.row(pages.design).waitFor()
  })
}

test('设置面板用着用着报错，也换成保底页，能退出', { timeout }, async (t) => {
  const app = await application(t, open, {}, [faults.panelDraw[1]])
  const w = await app.visit(page => breakPlugin(page, 'panelDraw', false))
  await w.gear()
  await w.row(pages.about).waitFor()
  await setBroken(w.page, true)
  await w.row(pages.about).click()
  await w.rescue.getByText('「设置」没打开').waitFor()
  await w.asksToQuit()
  await w.quits()
})

for (const [button, how] of [['再试一次', '断网恢复后'], ['刷新网页', '软件更新后']] as const) {
  test('设置面板的文件没下载到，能退出，' + how + '点「' + button + '」就好', { timeout }, async (t) => {
    const app = await application(t, open, {}, [missing])
    const w = await app.visit()
    const files = '**/chunks/SettingsPanel*'
    await w.page.route(files, route => button === '再试一次' ? route.abort('internetdisconnected') : route.fulfill({ status: 404 }))
    await w.gear()
    await w.rescue.getByText('「设置」没打开').waitFor()
    await w.rescue.getByText('要用的文件没下载到，软件可能刚更新过').waitFor()
    await w.asksToQuit()
    await w.page.unroute(files)
    await w.rescue.getByRole('button', { name: button }).click()
    if (button === '刷新网页') {
      await w.rescue.waitFor({ state: 'detached' })
      await w.gear()
    }
    await w.row(pages.design).waitFor()
  })
}

test('在设置里用鼠标从菜单里选一项，选得上，设置不关', { timeout }, async (t) => {
  const app = await application(t, open)
  const w = await app.visit()
  const mode = (name: string) => w.content.getByRole('button', { name: '画布模式: ' + name, exact: true })
  await w.gear()
  await mode('无限画布').click()
  await w.page.getByRole('menuitemradio', { name: '向右扩展' }).click()
  await mode('向右扩展').waitFor()
})

for (const isLater of [false, true]) {
  test('画布设计' + (isLater ? '用着用着' : '画的时候') + '报错，别的页照常，能退出，再试一次就好', { timeout }, async (t) => {
    const app = await application(t, open, {}, [faults.designDraw[1]])
    const w = await app.visit(page => breakPlugin(page, 'designDraw', !isLater))
    const failure = w.content.getByText('这一页没打开')
    const design = w.content.getByRole('button', { name: /^画布模式/u })
    await w.gear()
    if (isLater) {
      await design.waitFor()
      await setBroken(w.page, true)
      await design.click()
      await w.page.getByRole('menuitemradio').last().click()
    }
    await failure.waitFor()
    await w.row(pages.about).click()
    await w.asksToQuit()
    await w.row(pages.design).click()
    await failure.waitFor()
    await setBroken(w.page, false)
    await w.content.getByRole('button', { name: '再试一次' }).click()
    await design.waitFor()
  })
}

for (const [how, fault, words] of [
  ['画的时候报错', 'aboutDraw', '别的照常能用'], ['里的更新区画的时候报错', 'updateDraw', '别的照常能用'],
  ['文件没下载到', undefined, '要用的文件没下载到，软件可能刚更新过'],
] as const) {
  test('「关于」' + how + '，这一页照样能退出，再试一次就好', { timeout }, async (t) => {
    const app = await application(t, open, {}, [fault ? faults[fault][1] : missing])
    const w = await app.visit(fault && (page => breakPlugin(page, fault)))
    const files = '**/chunks/About*'
    if (!fault) await w.page.route(files, route => route.fulfill({ status: 404 }))
    await w.gear()
    await w.row(pages.about).click()
    await w.content.getByText('这一页没打开').waitFor()
    await w.content.getByText(words).waitFor()
    await w.asksToQuit()
    if (fault) await setBroken(w.page, false)
    else await w.page.unroute(files)
    await w.content.getByRole('button', { name: '再试一次' }).click()
    await w.page.locator('[data-oa-version]').waitFor()
    assert.equal(await w.page.getByText('退出 OpenAtelier', { exact: true }).count(), 1)
  })
}

for (const [name, fault] of [['终端', 'terminalStart'], ['界面插件', 'managerStart']] as const) {
  test(name + '启动报错只停它自己，画布和设置都在', { timeout }, async (t) => {
    const app = await application(t, open, {}, [faults[fault][1]])
    const w = await app.visit(page => breakPlugin(page, fault))
    await w.gear()
    await w.row(pages.design).waitFor()
    await w.row(pages.about).click()
    await w.page.locator('[data-oa-version]').filter({ hasText: /\d/u }).waitFor()
    await w.page.getByRole('treeitem', { name: '界面插件', exact: true }).click()
    if (fault === 'managerStart') {
      await w.repair(ids.manager).getByText('「界面插件」没起来').waitFor()
      await setBroken(w.page, false)
      await w.repair(ids.manager).getByRole('button', { name: '再试一次' }).click()
    }
    await w.page.getByRole('tab', { name: '已安装' }).waitFor()
  })
}

test('用户插件盖住设置时，上面那条能退出，也能换回官方设置，重开页面还是官方的', { timeout }, async (t) => {
  const app = await application(t, open)
  const w = await app.visit()
  await app.cover()
  await w.gear()
  await w.strip.getByText('这是「我的设置」提供的设置').waitFor()
  await w.asksToQuit(w.strip.getByRole('button', { name: '退出…' }))
  await w.strip.getByRole('button', { name: '改用官方设置' }).click()
  await w.strip.waitFor({ state: 'hidden' })
  await w.row(pages.design).waitFor()
  await w.page.reload()
  await w.gear()
  await w.row(pages.design).waitFor()
  assert.equal(await w.strip.isVisible(), false)
})

test('用户插件的设置画不出来，自动换回官方的', { timeout }, async (t) => {
  const app = await application(t, open, {}, ['the panel of the user cannot be drawn'])
  const w = await app.visit(async (page) => { await page.addInitScript(() => { Object.assign(globalThis, { isPanelBroken: true }) }) })
  await app.cover()
  await w.gear()
  await w.page.getByText('「我的设置」的设置没打开，已换回官方的').waitFor()
  await w.row(pages.design).waitFor()
  assert.equal(await w.strip.isVisible(), false)
})

test('断线时设置照样打开，坏了的面板也能修，退出说没成功，连上后又能退出', { timeout }, async (t) => {
  const app = await application(t, open, {}, [faults.panelStart[1]])
  const w = await app.visit(async (page) => {
    await cuttable(page)
    await breakPlugin(page, 'panelStart')
  })
  await w.page.evaluate(() => window.cutConnections(true))
  await w.page.locator('.oa-disconnect').waitFor()
  await w.gear()
  await w.repair(ids.panel).getByText('「设置」没起来').waitFor()
  await w.rescue.getByRole('button', { name: '退出…', exact: true }).click()
  await w.page.getByText('没有退出成功').waitFor()
  await setBroken(w.page, false)
  await w.repair(ids.panel).getByRole('button', { name: '再试一次' }).click()
  await w.row(pages.about).click()
  await w.page.evaluate(() => window.cutConnections(false))
  await w.page.locator('.oa-disconnect').waitFor({ state: 'hidden', timeout: 30_000 })
  await w.asksToQuit()
})

test('后台重启后，盖着的设置说要重新打开才能换，照样能退出', { timeout }, async (t) => {
  // Without the backend the panel of the user leaves, and the files of the official one cannot be fetched.
  const app = await application(t, open, {}, [missing])
  const w = await app.visit()
  await app.cover()
  await w.gear()
  await w.strip.waitFor()
  await w.page.getByRole('button', { name: /^画布模式/u }).waitFor()
  await app.stop()
  await w.page.locator('.oa-disconnect').waitFor()
  await app.restart()
  await w.page.locator('.oa-disconnect').waitFor({ state: 'hidden', timeout: 30_000 })
  await w.strip.getByText(reopen).waitFor({ timeout: 15_000 })
  assert.ok(await w.strip.getByRole('button', { name: '改用官方设置' }).isDisabled())
  await w.asksToQuit(w.strip.getByRole('button', { name: '退出…' }))
})
