/** Two frontends for the same live conversation with a private stdio provider. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { methods } from '@openatelier/contracts-backend'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import { browserPages } from '@openatelier/frontend-browser-test'
import { startWeb } from '../src/server.ts'
import { configureProvider, discard } from './deployment.ts'

const open = browserPages()
const id = 'oa:user.compact'
const permissions = ['oa:frontend.run', 'oa:chat.view', 'oa:agents.read', 'oa:agents.write', 'oa:app.read']
const manifest = {
  id, name: 'Compact', version: '1.0.0', frontend: 'frontend.mjs', permissions, apis: [],
  contributes: [{ kind: 'view', point: 'oa:chat.view', id: 'oa:user.compact.view' }],
}
const module = `
export function activate(context) {
  context.view('oa:user.compact.view', ({ api, model, root, ui }) => {
    const label = ui.element('output')
    const send = ui.element('button', '', '再发一句')
    const allow = ui.element('button', '', '批准')
    send.onclick = () => api.invoke('oa:chat.send', [model.getSnapshot().session.agent.id, 'ask', { messageId: crypto.randomUUID() }])
    allow.onclick = () => {
      const { session, requests } = model.getSnapshot()
      return api.invoke('oa:permission.respond', [session.agent.id, requests.pending[0].id, { behavior: 'allow' }])
    }
    function draw() {
      const { session, requests } = model.getSnapshot()
      label.textContent = session.agent?.id
      allow.hidden = !requests.pending.length
    }
    root.append(label, send, allow)
    draw()
    return model.subscribe(draw)
  })
}`

function stage(dataRoot: string, frontend = module, actions: string[] = [], views = manifest.contributes) {
  const folder = dataRoot + '/plugins/compact'
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const contributes = [...views, ...actions.map((point, index) => ({ kind: 'action', id: id + '.link' + index, point }))]
  writeFileSync(folder + '/manifest.json', JSON.stringify({
    ...manifest, contributes, permissions: [...permissions, ...actions],
  }), { mode: 0o600 })
  writeFileSync(folder + '/frontend.mjs', frontend, { mode: 0o600 })
  const cli = join(import.meta.dirname, '../../cli/lib/main.js')
  const env = { HOME: process.env.HOME, OA_DATA_ROOT: dataRoot, PATH: '/usr/bin:/bin' }
  return (action: string, input?: object) => new Promise<string>((resolve, reject) => {
    const args = [cli, 'plugins', action, '--json']
    if (input) args.push('--input', JSON.stringify(input))
    execFile(process.execPath, args, { env, timeout: 15_000 }, (error, out) => error ? reject(error) : resolve(out))
  })
}

test('官方卡创建后热换用户界面，发消息和答批准，再换回官方时仍是同一段对话且不重发', async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-chat-card-'))
  let close: (() => Promise<void>) | undefined
  t.after(async () => {
    await close?.()
    discard(root)
  })
  const { file, dataRoot, home } = configureProvider(root)
  const app = await startWeb(file)
  close = app.close
  const { page, errors } = await open()
  close = async () => {
    await page.close()
    await app.close()
  }
  writeFileSync(home + '/fixture', 'test')
  const command = stage(dataRoot)
  const catalog = JSON.parse(await command('list'))
  const { digest } = catalog.plugins.find((item: { manifest: { id: string } }) => item.manifest.id === id)
  await command('install', { id, digest, grants: permissions })
  const calls: [string, string][] = []
  const watches: string[] = []
  page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    const frame = JSON.parse(String(payload))
    if (frame.type === 'oa:api.invoke' && [methods.send, methods.create, methods.respond].includes(frame.id)) {
      calls.push([frame.id, frame.pluginId])
    }
    if (frame.type === 'oa:stream.open' && frame.method === methods.watch) {
      assert.equal(frame.pluginId, 'oa:chat')
      watches.push(frame.args[0][0])
    }
  }))
  const launch = new URL(app.issueLaunchUrl())
  launch.search = '?oa:chat'
  await page.goto(launch.href)
  const input = page.locator('textarea.input')
  await input.fill('第一句')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('fixture answer', { exact: true }).waitFor()
  await command('enable', { id })
  await page.getByRole('button', { name: '再发一句' }).click()
  assert.equal(await page.locator('[data-oa-plugin="oa:user.compact"] output').textContent(), watches[0])
  await page.getByRole('button', { name: '批准', exact: true }).click()
  await page.getByRole('button', { name: '批准', exact: true }).waitFor({ state: 'hidden' })
  await command('disable', { id })
  await input.waitFor()
  await page.getByText('fixture answer', { exact: true }).waitFor()
  await page.locator('.bubble').filter({ hasText: 'ask' }).waitFor()
  const trace = readFileSync(home + '/received', 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(trace.filter(row => row.method === 'turn/start').map(row => row.input[0].text), ['第一句', 'ask'])
  assert.deepEqual(trace.filter(row => row.method === 'decision').map(row => row.decision), ['accept'])
  assert.deepEqual(calls, [[methods.create, 'oa:chat'], [methods.send, id], [methods.respond, id]])
  assert.equal(watches.length, 1)
  assert.deepEqual(errors, [])
})

test('移走默认目录并重启服务，旧卡仍从原目录收发，新卡保留草稿并提示目录缺失', async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-chat-restart-'))
  const { dataRoot, file, config, home } = configureProvider(root)
  const elsewhere = root + '/elsewhere'
  mkdirSync(elsewhere)
  const { page, errors } = await open()
  let app: Awaited<ReturnType<typeof startWeb>>
  t.after(async () => {
    await page.close()
    await app?.close()
    discard(root)
  })
  const operations: [string, string | undefined][] = []
  page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    const { type, id, input, pluginId } = JSON.parse(String(payload))
    if (type === 'oa:api.invoke' && pluginId === 'oa:chat' && (id === methods.create || id === methods.send)) {
      operations.push([id, id === methods.create ? input[0].config.cwd : input[0]])
    }
  }))
  async function visit(search: string) {
    const url = new URL(app.issueLaunchUrl())
    url.search = search
    await page.goto(url.href)
  }
  writeFileSync(file, JSON.stringify({ ...config, workspacePath: elsewhere }))
  app = await startWeb(file)
  writeFileSync(home + '/fixture', 'test')
  await visit('?oa:chat')
  await page.locator('textarea.input').fill('before')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('fixture answer', { exact: true }).waitFor()
  const old = new URL(page.url())
  const agentId = old.searchParams.get('oa:agent')
  assert.ok(agentId)
  await page.goto('about:blank')
  await app.close()

  writeFileSync(file, JSON.stringify(config))
  app = await startWeb(file)
  await visit('?oa:chat')
  await page.locator('.composer.draft .location').getByText('work', { exact: true }).first().waitFor()
  renameSync(config.workspacePath, config.workspacePath + '.parked')
  await page.goto('about:blank')
  await app.close()

  app = await startWeb(file)
  await visit(old.search)
  const active = page.locator('[data-oa-card][data-focused]')
  const input = active.locator('textarea.input')
  await active.locator('.below').getByText('elsewhere', { exact: true }).waitFor()
  await input.fill('after')
  await active.getByRole('button', { name: '发送', exact: true }).click()
  await active.locator('.bubble').filter({ hasText: 'after' }).waitFor()
  await active.getByRole('button', { name: '发送', exact: true }).waitFor()
  const reply = active.locator('.userRow:has(.bubble:text-is("after")) ~ .assistant')
  await reply.getByText('fixture answer', { exact: true }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('oa:agent'), agentId)
  assert.equal(await active.getByText(/默认文件夹不在了/).count(), 0)
  await visit('?oa:chat')
  await active.getByText(/默认文件夹不在了/).waitFor()
  assert.ok((await active.locator('.notice span').innerText()).includes(config.workspacePath))
  await input.fill('保存的草稿')
  assert.ok(await active.getByRole('button', { name: '发送', exact: true }).isDisabled())
  renameSync(config.workspacePath + '.parked', config.workspacePath)
  await active.getByRole('button', { name: '重新核对' }).click()
  await active.locator('.composer.draft .location').getByText('work', { exact: true }).waitFor()
  await active.getByRole('button', { name: '发送', exact: true }).click({ trial: true })
  assert.equal(await input.inputValue(), '保存的草稿')
  assert.deepEqual(operations, [[methods.create, elsewhere], [methods.send, agentId]])
  const trace = readFileSync(home + '/received', 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(trace.filter(row => row.method === 'turn/start').map(row => row.input[0].text), ['before', 'after'])
  assert.deepEqual(errors, [])
})

test('用户替换界面只经当前页签选目录、上传、读图和改偏好，停用后命令失效', async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-chat-tab-'))
  const { file, dataRoot, home } = configureProvider(root)
  let close: (() => Promise<void>) | undefined
  t.after(async () => {
    await close?.()
    discard(root)
  })
  const app = await startWeb(file)
  close = app.close
  const { page, errors } = await open()
  close = async () => { await page.close(); await app.close() }
  writeFileSync(home + '/fixture', 'test')
  const actions = ['oa:url.open', 'oa:file.open']
  const command = stage(dataRoot, `
    export function activate(context) {
      window.links = []
      for (const key of ['0', '1']) context.action('oa:user.compact.link' + key, ({ input }) => { window.links.push(input) })
      context.view('oa:user.compact.view', ({ chat, root, read, tab }) => {
        const picker = document.createElement('input')
        picker.type = 'file'
        root.append(picker)
        picker.dataset.tab = tab.id
        picker.dataset.reading = JSON.stringify(tab.reading ?? null)
        window.markReading = read
        window.bound = chat
        picker.onchange = async () => {
          try {
            const { file } = await chat.uploadFile(picker.files[0])
            const image = await chat.readImage({ attachmentId: file.id })
            picker.dataset.result = JSON.stringify([file.fileName, file.size, image.mime, [...image.bytes]])
          } catch (error) { picker.dataset.result = error.code || error.name }
        }
      })
    }`, actions)
  const catalog = JSON.parse(await command('list'))
  const { digest } = catalog.plugins.find((item: { manifest: { id: string } }) => item.manifest.id === id)
  await command('install', { id, digest, grants: [...permissions, ...actions] })
  const launch = new URL(app.issueLaunchUrl())
  launch.search = '?oa:chat'
  await page.goto(launch.href)
  await page.locator('textarea.input').fill('开始')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('fixture answer', { exact: true }).waitFor()
  await command('enable', { id })
  const picker = page.locator('[data-oa-plugin="oa:user.compact"] input')
  await picker.waitFor()
  const hostId = new URL(page.url()).searchParams.get('oa:host')
  const url = 'https://example.invalid/a%20b?q=1#end'
  const links = await page.evaluate(async url => {
    const { bound, links } = window as unknown as { bound: ChatTabCommands; links: unknown[] }
    await bound.openUrl!(url)
    await bound.openFile!('src/file.ts', 18)
    return links
  }, url)
  assert.deepEqual(links, [{ hostId, url }, { hostId, cwd: root + '/work', path: 'src/file.ts', line: 18 }])
  const folder = home + '/folder'
  mkdirSync(folder)
  const results = await page.evaluate(async folder => {
    const { bound } = window as unknown as { bound: ChatTabCommands }
    const denied = await bound.uploadFile(new File(['private'], 'own.txt')).then(() => false, error => error.code)
    const reader = bound.readPreferences()
    const suggestions = await bound.suggestDirectories({ query: 'folder', limit: 5 })
    await bound.editPreferences({ directory: folder })
    for await (const feed of reader) {
      if (feed.records.recentDirectories?.includes(folder)) break
    }
    return { denied, found: suggestions.directories.includes(folder) }
  }, folder)
  assert.deepEqual(results, { denied: 'oa:error.forbidden', found: true })
  const path = root + '/图.png'
  const bytes = [137, 80, 78, 71, 13, 10, 26, 10]
  writeFileSync(path, Uint8Array.from(bytes))
  await picker.setInputFiles(path)
  await page.locator('[data-result]').waitFor()
  assert.equal(await picker.getAttribute('data-result'), JSON.stringify(['图.png', bytes.length, 'image/png', bytes]))
  const position = { row: 'epoch/77', offset: -12.5 }
  const tabId = await picker.getAttribute('data-tab')
  assert.ok(tabId)
  const canvas = () => readFileSync(dataRoot + '/layout/canvas.json', 'utf8')
  const before = canvas()
  await page.evaluate(position => {
    const api = window as unknown as { markReading(position: { row: string; offset: number }): void }
    api.markReading(position)
    window.dispatchEvent(new Event('beforeunload'))
  }, position)
  await t.waitFor(() => {
    const view = JSON.parse(readFileSync(dataRoot + '/layout/last-view.json', 'utf8'))
    assert.deepEqual(view.reading[tabId], position)
  })
  assert.equal(canvas(), before)
  await page.reload()
  await picker.waitFor()
  assert.deepEqual(JSON.parse((await picker.getAttribute('data-reading'))!), position)
  const sender = crypto.randomUUID()
  await page.evaluate(async sender => {
    const { bound } = window as unknown as { bound: ChatTabCommands }
    await bound.openAgent!(sender)
  }, sender)
  await page.waitForFunction(sender => new URL(location.href).searchParams.get('oa:agent') === sender, sender)
  assert.equal(new URL(page.url()).searchParams.get('oa:host'), hostId)
  await command('disable', { id })
  await picker.first().waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(async () => {
    const { bound } = window as unknown as { bound: ChatTabCommands }
    return bound.suggestDirectories({ query: '' }).then(() => false, error => error.code)
  }), 'oa:error.cancelled')
  assert.deepEqual(errors, [])
})

test('点回复里的网址：没人登记就新开标签，登记后交给插件，插件报错照报，停用后又新开标签', { timeout: 90_000 }, async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-link-'))
  const { file, dataRoot, home } = configureProvider(root)
  let close: (() => Promise<void>) | undefined
  t.after(async () => {
    await close?.()
    discard(root)
  })
  const url = 'https://example.invalid/a%20b?q=1#end'
  writeFileSync(root + '/bin/codex.json', JSON.stringify({ turns: [{ prompt: '给个网址', steps: [
    { type: 'text', text: '看 ' + url + ' 和 [文件](src/a.ts:3)，别点 [这个](javascript:alert(1))' }] }] }))
  const app = await startWeb(file)
  close = app.close
  const { page, errors } = await open()
  close = async () => { await page.close(); await app.close() }
  writeFileSync(home + '/fixture', 'test')
  await page.context().route('https://example.invalid/**', route => route.fulfill({ contentType: 'text/html', body: '<title>到了</title>' }))
  const launch = new URL(app.issueLaunchUrl())
  launch.search = '?oa:chat'
  await page.goto(launch.href)
  await page.locator('textarea.input').fill('给个网址')
  await page.locator('button[aria-label="发送"]:enabled').click()
  const link = page.locator('.assistant .detail-link')
  await link.waitFor()
  // Nobody opens files yet, so the page is the only link.
  assert.equal(await link.count(), 1)
  const pages = () => page.context().pages().length
  async function opensTab() {
    const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()])
    await tab.waitForLoadState()
    assert.equal(tab.url(), url)
    assert.equal(await tab.evaluate(() => window.opener), null)
    await tab.close()
  }
  await opensTab()

  const action = 'oa:url.open'
  const command = stage(dataRoot, `
    export function activate(context) {
      window.links = []
      context.action('${id}.link0', ({ input }) => {
        window.links.push(input.url)
        if (window.links.length > 1) throw new Error('打不开这个页签')
      })
    }`, [action], [])
  const { digest } = JSON.parse(await command('list')).plugins.find((item: { manifest: { id: string } }) => item.manifest.id === id)
  await command('install', { id, digest, grants: [...permissions, action] })
  await command('enable', { id })
  await page.waitForFunction(() => 'links' in window)
  await link.click()
  await page.waitForFunction(() => (window as unknown as { links: string[] }).links.length === 1)
  assert.equal(await link.getAttribute('title'), url)
  await link.click()
  await page.waitForFunction(() => document.querySelector('.oa-chat')!.shadowRoot!.querySelector('.detail-link')!.hasAttribute('data-failed'))
  assert.match((await link.getAttribute('title'))!, /^没打开 · /)
  assert.deepEqual(await page.evaluate(() => (window as unknown as { links: string[] }).links), [url, url])
  assert.equal(pages(), 1)

  await command('disable', { id })
  await t.waitFor(async () => {
    const list = JSON.parse(await command('list')).plugins
    assert.equal(list.find((item: { manifest: { id: string }; enabled?: boolean }) => item.manifest.id === id).enabled, false)
  })
  await opensTab()
  assert.equal(await link.getAttribute('title'), url)
  assert.deepEqual(errors, [])
})

test('用户换的对话界面在首句创建途中刷新，核对原键后接回，不再创建', { timeout: 40000 }, async (t) => {
  const root = realpathSync(mkdtempSync('/tmp/oa-chat-custom-'))
  const { file, dataRoot, home } = configureProvider(root)
  writeFileSync(root + '/bin/codex.json', JSON.stringify({ family: 'codex', model: 'fixture', home,
    fallback: { ackMs: 1000, steps: [{ type: 'text', text: '已接回' }] } }))
  const app = await startWeb(file)
  const { page, errors } = await open()
  t.after(async () => {
    await page.close()
    await app.close()
    discard(root)
  })
  const command = stage(dataRoot, `
    export function activate(context) {
      context.view('oa:user.compact.view', ({ model, root, ui }) => {
        const output = ui.element('output')
        const send = ui.element('button', '', '新界面发送')
        send.onclick = () => {
          model.commands.composer.setText('从新界面发送')
          return model.commands.composer.send()
        }
        function draw() {
          const { session, choices } = model.getSnapshot()
          output.textContent = session.agent?.id || ''
          send.disabled = !choices.opening || !!session.target
        }
        root.append(output, send)
        draw()
        return model.subscribe(draw)
      })
    }`)
  const catalog = JSON.parse(await command('list'))
  const { digest } = catalog.plugins.find((item: { manifest: { id: string } }) => item.manifest.id === id)
  await command('install', { id, digest, grants: permissions })
  await command('enable', { id })
  const sent = Promise.withResolvers<void>()
  const keys: string[] = []
  const checked: string[] = []
  page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    const frame = JSON.parse(String(payload))
    if (frame.type === 'oa:api.invoke' && frame.id === methods.create) {
      keys.push(frame.input[0].idempotencyKey)
      sent.resolve()
    }
    if (frame.method === methods.watchCreation) checked.push(frame.args[0].idempotencyKey)
  }))
  const url = new URL(app.issueLaunchUrl())
  url.search = '?oa:chat'
  await page.goto(url.href)
  await page.getByRole('button', { name: '新界面发送' }).click()
  await sent.promise
  await page.reload()
  const output = page.locator('[data-oa-plugin="oa:user.compact"] output')
  await t.waitFor(async () => assert.ok(await output.textContent()), { timeout: 12000 })
  assert.equal(await output.textContent(), new URL(page.url()).searchParams.get('oa:agent'))
  assert.equal(keys.length, 1)
  assert.deepEqual(checked, keys)
  const trace = readFileSync(home + '/received', 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(trace.filter(row => row.method === 'turn/start').map(row => row.input[0].text), ['从新界面发送'])
  assert.deepEqual(errors, [])
})
