import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { lifecycleApis, methods, type LayoutSaved } from '@openatelier/contracts-backend'
import { browserPages } from '@openatelier/frontend-browser-test'
import { Replacement } from '../src/replace.ts'
import { startWeb } from '../src/server.ts'
import { deployment, discard, isolatedLogin } from './deployment.ts'

const open = browserPages()
const changed = '已经换成新版，刷新网页后继续用'

async function workspace(t: TestContext, client = false) {
  const root = realpathSync(mkdtempSync('/tmp/oa-reload-'))
  const { file, executablePath, dataRoot } = deployment(root, 'claude')
  isolatedLogin(root, executablePath)
  const { page, errors } = await open(client ? { userAgent: 'OpenAtelierClient' } : {})
  page.setDefaultTimeout(12_000)
  const folder = dataRoot + '/layout'
  const saved = () => readFileSync(folder + '/canvas.json', 'utf8')
  const banner = page.locator('.oa-disconnect')
  const input = page.locator('textarea.input')
  const refresh = banner.getByRole('button', { name: '刷新网页' })
  const replacement = new Replacement()
  let subscriptions = 0
  let snapshots = 0
  let catalogs = 0
  page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    const frame = JSON.parse(String(payload))
    if (frame.type === 'oa:api.list') catalogs++
    if (frame.type === 'oa:stream.open' && frame.method === methods.readLayout) snapshots++
  }))
  function launch(build: string) {
    return startWeb(file, { build, mode: () => 'resume', capabilities: [
      { api: lifecycleApis.update, kind: 'feed', handle: () => {
        subscriptions++
        return replacement.source({ client })
      } },
      { api: lifecycleApis.saved, kind: 'own', handle: value => replacement.saved(value as LayoutSaved) },
    ] })
  }
  let app = await launch('v1')
  t.after(async () => {
    try {
      await page.close()
      await app.close()
    } finally { discard(root) }
    assert.deepEqual(errors, [])
  })
  const url = new URL(app.issueLaunchUrl())
  url.search = '?oa:chat'
  await page.goto(url.href)
  await input.waitFor()
  await t.waitFor(async () => assert.ok(subscriptions))
  await input.fill('已存的字')
  await t.waitFor(async () => assert.ok(saved().includes('已存的字')))
  async function restart(build: string) {
    const origin = app.origin
    await app.close()
    await banner.waitFor()
    const card = page.locator('.notice')
    await card.getByRole('button', { name: '重新连接', exact: true }).waitFor()
    assert.match(await card.innerText(), /重新连接中/)
    await input.fill('还没发出去的字')
    assert.ok(snapshots)
    snapshots = 0
    subscriptions = 0
    catalogs = 0
    app = await launch(build)
    assert.equal(app.origin, origin)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await t.waitFor(async () => assert.equal(subscriptions, 1), { timeout: 10_000 })
    assert.equal(snapshots, client || build === 'v1' ? 1 : 0)
    if (!client && build !== 'v1') assert.equal(catalogs, 0)
  }
  return { page, folder, banner, input, refresh, restart, saved, replacement }
}

test('a changed browser build waits for refresh and only reloads after the pending draft is saved', async (t) => {
  const { page, folder, banner, input, refresh, restart, saved } = await workspace(t)
  await restart('v2')
  await refresh.waitFor()
  assert.ok((await banner.innerText()).includes(changed))
  const notice = page.locator('.notice')
  assert.equal(await notice.getByRole('button', { name: '重新连接' }).count(), 0)
  assert.equal(await notice.getByText(/重新连接中|Service offline/).count(), 0)
  assert.equal(await input.inputValue(), '还没发出去的字')
  assert.equal(await page.locator('meta[name=oa-build]').getAttribute('content'), 'v1')
  chmodSync(folder, 0o500)
  try {
    await refresh.click()
    await page.getByText(/没有刷新/).first().waitFor()
    assert.ok(await refresh.isEnabled())
    assert.equal(await input.inputValue(), '还没发出去的字')
    assert.equal(await page.locator('meta[name=oa-build]').getAttribute('content'), 'v1')
  } finally { chmodSync(folder, 0o700) }
  await input.fill('继续写完')
  await Promise.all([page.waitForEvent('load'), refresh.click()])
  await input.waitFor()
  assert.ok(saved().includes('继续写完'))
  assert.equal(await input.inputValue(), '继续写完')
  assert.equal(await page.locator('meta[name=oa-build]').getAttribute('content'), 'v2')
  assert.equal(await refresh.count(), 0)
})

test('the next upgrade can still request a save from the old browser tab', async (t) => {
  const { input, refresh, replacement, restart, saved } = await workspace(t)
  await restart('v2')
  await refresh.waitFor()
  await input.fill('第二次换版之前')
  await replacement.prepare()
  assert.ok(saved().includes('第二次换版之前'))
  assert.ok(await refresh.isVisible())
})

for (const client of [false, true]) {
  test(client ? 'an application window never shows the browser prompt' : 'the same build reconnects without a prompt', async (t) => {
    const { input, banner, refresh, restart, saved } = await workspace(t, client)
    await restart(client ? 'v2' : 'v1')
    await banner.waitFor({ state: 'hidden' })
    assert.equal(await refresh.count(), 0)
    assert.equal(await input.inputValue(), '还没发出去的字')
    await t.waitFor(async () => assert.ok(saved().includes('还没发出去的字')))
  })
}
