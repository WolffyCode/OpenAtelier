import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { alive, guardClient, signal, waitForEmpty } from '@openatelier/backend-core-guard'
import { browserPages } from '@openatelier/frontend-browser-test'
import { newTerminal } from './windows/actions.ts'
import { measure } from './windows/pty.ts'
import { openApplication } from '../src/application.ts'
import { configureProvider, discard } from './deployment.ts'

const open = browserPages()

async function application(t: TestContext) {
  const root = realpathSync(mkdtempSync('/tmp/oa-upgrade-'))
  const { file, home, config, dataRoot } = configureProvider(root)
  writeFileSync(home + '/fixture', 'test')
  process.env.OA_TEST_UPGRADE_ROOT = root
  process.env.NODE_OPTIONS = '--import=' + new URL('./faults.ts', import.meta.url).href
  const providerSource = root + '/providers.json'
  writeFileSync(file, JSON.stringify({ workspacePath: config.workspacePath, providerSource }))
  function source(label: string) {
    writeFileSync(providerSource, JSON.stringify({ agents: { providers: {
      codex: { enabled: true }, extra: { enabled: true, extends: 'codex', label, command: [root + '/bin/codex'] },
    } } }))
  }
  source('旧清单')
  let address = ''
  const launch = () => openApplication(file, url => { address = url })
  const { guard } = await launch()
  const owner = guardClient(guard.path)
  const pages: Awaited<ReturnType<typeof open>>['page'][] = []
  t.after(async () => {
    try {
      await Promise.all(pages.map(page => page.context().close()))
      if (alive(guard)) await owner.quit()
      assert.ok(await waitForEmpty(async () => !alive(guard), 15_000))
    } finally { discard(root) }
  })
  async function restart() {
    const previous = await owner.get('backend')
    assert.ok(previous && signal(previous, 'SIGKILL'))
    await t.waitFor(async () => {
      const replacement = await owner.get('backend')
      assert.ok(replacement && replacement.pid !== previous.pid)
    }, { timeout: 15_000 })
  }
  async function window(first: boolean | 'canvas', observe?: (page: typeof pages[number]) => void) {
    const { page } = await open()
    pages.push(page)
    observe?.(page)
    await launch()
    const url = new URL(address)
    if (first === true) url.search = '?oa:chat'
    await page.goto(url.href)
    await page.locator(first === 'canvas' ? '.oa-cv-name' : 'textarea.input').waitFor({ timeout: 10_000 })
    return page
  }
  await t.waitFor(async () => assert.ok(await owner.get('paseo')), { timeout: 15_000 })
  return { root, home, dataRoot, owner, window, restart, source, providerSource }
}

const unreadable = '提供方配置读不出来，先用原来的对话服务，改好后会自动换上。'

test('two open windows follow a repaired provider source without reloading or losing the draft', async t => {
  const { owner, window, source, restart, providerSource } = await application(t)
  const original = await owner.get('paseo')
  writeFileSync(providerSource, '{')
  await restart()
  const a = await window(true)
  await a.getByText(unreadable, { exact: true }).waitFor({ timeout: 10_000 })
  const b = await window(false)
  const editor = a.locator('textarea.input')
  await editor.fill('保留这句草稿')
  await t.waitFor(async () => assert.equal(await b.locator('textarea.input').inputValue(), '保留这句草稿'), { timeout: 5000 })
  const pages = [a, b]
  for (const page of pages) {
    await page.getByRole('button', { name: /^提供方与模型/ }).click()
    await page.getByText('旧清单', { exact: true }).waitFor({ timeout: 8000 })
  }
  assert.deepEqual(await owner.get('paseo'), original)
  assert.equal(await a.locator('.oa-toast').count(), 1)
  source('新清单')
  for (const page of pages) {
    await page.getByText('新清单', { exact: true }).waitFor({ timeout: 20_000 })
    assert.equal(await page.getByText(unreadable, { exact: true }).count(), 0)
    assert.equal(await page.getByText('旧清单', { exact: true }).count(), 0)
    assert.equal(await page.locator('textarea.input').inputValue(), '保留这句草稿')
  }
  assert.notDeepEqual(await owner.get('paseo'), original)
})

test('a backend killed after the old service stops leaves the next backend able to complete replacement', async t => {
  const { owner, source, restart, dataRoot, root } = await application(t)
  const old = await owner.get('paseo')
  source('换好')
  writeFileSync(root + '/kill-at-install', '')
  await restart()
  await t.waitFor(async () => {
    assert.ok(existsSync(root + '/install-interrupted'))
    const active = await owner.get('paseo')
    assert.ok(active && active.pid !== old?.pid)
    const settings = JSON.parse(readFileSync(dataRoot + '/paseo/config.json', 'utf8'))
    assert.equal(settings.agents.providers.extra.label, '换好')
  }, { timeout: 20_000 })
})

test('a running terminal accepts input in the same shell before and after the daemon changes', async t => {
  const { owner, window, source, restart, providerSource } = await application(t)
  const original = await owner.get('paseo')
  assert.ok(original)
  writeFileSync(providerSource, '{')
  await restart()
  const a = await window(true)
  const b = await window(false)
  await newTerminal(a)
  const before = await measure(a, b, 1)
  assert.deepEqual(await owner.get('paseo'), original)
  source('新清单')
  await t.waitFor(async () => {
    const next = await owner.get('paseo')
    assert.ok(next && next.pid !== original.pid)
  }, { timeout: 20_000 })
  assert.equal((await measure(a, b, 2)).pid, before.pid)
})

for (const step of ['start', 'stop']) {
  test('take over an outstanding ' + step + ' without starting a second replacement', async t => {
    const { root, owner, window, source, restart, dataRoot } = await application(t)
    const old = await owner.get('paseo')
    assert.ok(old)
    const hold = root + '/hold-' + step
    const paused = root + '/paused-' + step
    source('接手')
    writeFileSync(hold, '')
    try {
      await restart()
      await t.waitFor(() => assert.ok(existsSync(paused)), { timeout: 15_000 })
      await restart()
      if (step === 'stop') {
        const page = await window('canvas')
        await newTerminal(page)
        assert.deepEqual(await owner.get('paseo'), old)
      } else assert.equal(await owner.get('paseo'), null)
    } finally { rmSync(hold, { force: true }) }
    const page = await window(true)
    await page.getByRole('button', { name: /^提供方与模型/ }).click()
    await page.getByText('接手', { exact: true }).waitFor({ timeout: 15_000 })
    const active = await owner.get('paseo')
    assert.ok(active && active.pid !== old.pid)
    assert.equal(alive(old), false)
    assert.deepEqual(readFileSync(root + '/launched', 'utf8').trim().split('\n').map(Number), [old.pid, active.pid])
    assert.equal(JSON.parse(readFileSync(dataRoot + '/paseo/paseo.pid', 'utf8')).pid, active.pid)
  })
}

test('the window drops the old-service notice when the worker dies and names the startup failure', async t => {
  const { owner, window, source, restart, providerSource } = await application(t)
  const original = await owner.get('paseo')
  assert.ok(original)
  writeFileSync(providerSource, '{')
  await restart()
  const page = await window(true)
  await page.getByText(unreadable, { exact: true }).waitFor({ timeout: 10_000 })
  assert.ok(signal(original, 'SIGKILL'))
  const error = page.locator('.oa-toast').filter({ hasText: /对话服务没起来，提供方来源文件格式错误/ })
  await error.waitFor({ timeout: 15_000 })
  assert.equal(await page.locator('.oa-toast').count(), 1)
  assert.equal(await page.getByText(unreadable, { exact: true }).count(), 0)
  source('恢复')
  await error.waitFor({ state: 'detached', timeout: 20_000 })
  const current = await owner.get('paseo')
  assert.ok(current && current.pid !== original.pid)
})

test('a new draft can select an old provider and send its first prompt while the source is unreadable', async t => {
  const { owner, window, restart, providerSource, home } = await application(t)
  const before = await owner.get('paseo')
  writeFileSync(providerSource, '{')
  await restart()
  const page = await window(true)
  await page.getByText(unreadable, { exact: true }).waitFor({ timeout: 10_000 })
  await page.locator('.directory-picker button[title$="/work"]').waitFor()
  await page.getByRole('button', { name: /^提供方与模型/ }).click()
  await page.getByRole('button', { name: '旧清单', exact: true }).click({ timeout: 10_000 })
  await page.locator('.models .choice-column').nth(2).locator('button').first().click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^提供方与模型 旧清单/ }).waitFor()
  const text = '原来的服务能收到这句话吗'
  await page.locator('textarea.input').fill(text)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.getByText('fixture answer', { exact: true }).waitFor({ timeout: 15_000 })
  const rows = readFileSync(home + '/received', 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(rows.filter(row => row.method === 'turn/start').map(row => row.input[0].text), [text])
  assert.equal(readFileSync(providerSource, 'utf8'), '{')
  assert.deepEqual(await owner.get('paseo'), before)
  assert.equal(await page.getByText(unreadable, { exact: true }).count(), 1)
})

test('换对话服务途中刷新，凭首句原键接回原对话，新服务不重发', { timeout: 55000 }, async t => {
  const { root, dataRoot, owner, home, source, window, restart } = await application(t)
  const original = await owner.get('paseo')
  assert.ok(original)
  const text = '换服务时刷新'
  writeFileSync(root + '/bin/codex.json', JSON.stringify({
    family: 'codex', model: 'fixture', home, fallback: { ackMs: 700, steps: [{ type: 'text', text: 'fixture answer' }] },
  }))
  const sent = Promise.withResolvers<string>()
  const oldPage = await window(true, page => page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    const frame = JSON.parse(String(payload))
    if (frame.type === 'oa:api.invoke' && frame.id === 'oa:chat.create') sent.resolve(frame.input[0].idempotencyKey)
  })))
  await oldPage.locator('textarea.input').fill(text)
  await oldPage.getByRole('button', { name: '发送', exact: true }).click()
  const key = await sent.promise
  await oldPage.close()
  const starts = () => readFileSync(home + '/received', 'utf8').trim().split('\n').map(line => JSON.parse(line))
    .filter(row => row.method === 'turn/start').map(row => row.input[0].text)
  await t.waitFor(() => assert.deepEqual(starts(), [text]), { timeout: 10000 })
  const tab = () => JSON.parse(readFileSync(dataRoot + '/layout/canvas.json', 'utf8')).data.records
    .find((record: { type: string }) => record.type === 'tab')
  assert.equal(tab().target, undefined)
  const hold = root + '/hold-stop'
  writeFileSync(hold, '')
  source('换过的清单')
  const queries: string[] = []
  const creates: string[] = []
  const page = await (async () => {
    try {
      await restart()
      await t.waitFor(() => assert.ok(existsSync(root + '/paused-stop')), { timeout: 15000 })
      const active = await window('canvas')
      active.on('websocket', socket => socket.on('framesent', ({ payload }) => {
        const frame = JSON.parse(String(payload))
        if (frame.method === 'oa:chat.creation') queries.push(frame.args[0].idempotencyKey)
        if (frame.id === 'oa:chat.create' || frame.id === 'oa:workspaces.create') creates.push(frame.id)
      }))
      await active.reload()
      await active.locator('.oa-cv-name').waitFor({ timeout: 8000 })
      return active
    } finally { rmSync(hold, { force: true }) }
  })()
  await page.getByText('fixture answer', { exact: true }).waitFor({ timeout: 18000 })
  await t.waitFor(() => assert.ok(tab().target?.agentId))
  assert.equal(new URL(page.url()).searchParams.get('oa:agent'), tab().target.agentId)
  assert.equal(await page.locator('.userRow .bubble').textContent(), text)
  const replacement = await owner.get('paseo')
  assert.ok(replacement && replacement.pid !== original.pid)
  assert.deepEqual(queries, [key])
  assert.deepEqual(creates, [])
  assert.deepEqual(starts(), [text])
})

for (const count of [1, 2]) {
  test('新服务还没启动时发首句并刷新，同一段对话接回所有窗口 ' + count, { timeout: 55000 }, async (t) => {
    const { owner, window, home, source, root, restart, providerSource } = await application(t)
    const original = await owner.get('paseo')
    assert.ok(original)
    writeFileSync(providerSource, '{')
    await restart()
    const created: string[] = []
    const histories = new Map<Awaited<ReturnType<typeof window>>, string>()
    const sent = Promise.withResolvers<void>()
    const warnings: string[] = []
    function inspect(page: Awaited<ReturnType<typeof window>>) {
      page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
        const frame = JSON.parse(String(payload))
        if (frame.type === 'oa:api.invoke' && frame.id === 'oa:timeline.fetch') histories.set(page, frame.input[0])
        if (frame.type === 'oa:api.invoke' && ['oa:chat.create', 'oa:workspaces.create'].includes(frame.id)) {
          created.push(frame.input[0].idempotencyKey)
          sent.resolve()
        }
      }))
      page.on('console', message => { if (message.text().startsWith('未确认提示')) warnings.push(message.text()) })
    }
    const first = await window(true, inspect)
    await first.getByText(unreadable, { exact: true }).waitFor({ timeout: 10000 })
    const views = count === 1 ? [first] : [first, await window(false, inspect)]
    const watch = () => {
      function frame() {
        const failure = document.querySelector('.oa-chat')?.shadowRoot?.querySelector('.outgoing .assistant')
        const message = failure?.textContent
        if (message) console.log('未确认提示', message)
        else requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }
    for (const page of views) {
      await page.addInitScript(watch)
      await page.evaluate(watch)
    }
    const text = '换服务时发出'
    await first.locator('textarea.input').fill(text)
    const send = first.getByRole('button', { name: '发送', exact: true })
    await t.waitFor(async () => assert.ok(await send.isEnabled()), { timeout: 10000 })
    const hold = root + '/hold-start'
    writeFileSync(hold, '')
    source('新清单')
    try {
      await t.waitFor(() => assert.ok(existsSync(root + '/paused-start')), { timeout: 18000 })
      assert.equal(alive(original), false)
      await send.click({ timeout: 5000 })
      await sent.promise
      await first.reload()
      await first.locator('.oa-cv-name').waitFor({ timeout: 5000 })
    } finally { rmSync(hold, { force: true }) }
    for (const page of views) {
      await page.getByText('fixture answer', { exact: true }).waitFor({ timeout: 15000 })
      assert.equal(await page.locator('.userRow .bubble').textContent(), text)
    }
    const id = new URL(first.url()).searchParams.get('oa:agent')
    assert.ok(id)
    for (const page of views) assert.equal(histories.get(page), id)
    assert.equal(created.length, 1)
    const cli = readFileSync(home + '/received', 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual(cli.filter(row => row.method === 'turn/start').map(row => row.input[0].text), [text])
    assert.deepEqual(warnings, [])
  })
}

for (const behavior of ['续发', '排队自动发出']) {
  test(behavior + '已交给提供方但还没有轮次编号，换服务要等它答完', { timeout: 55000 }, async t => {
    const { root, home, owner, source, window, restart } = await application(t)
    const original = await owner.get('paseo')
    assert.ok(original)
    const text = '等第二句答完再换'
    writeFileSync(root + '/bin/codex.json', JSON.stringify({
      family: 'codex', model: 'fixture', home,
      turns: [
        { prompt: '第一句', steps: [{ type: 'text', text: '第一句回答' }, ...(behavior === '排队自动发出' ? [{ type: 'hold' }] : [])] },
        { prompt: text, ackMs: 2200, steps: [{ type: 'text', text: '第二句答完了' }] },
      ],
    }))
    const page = await window(true)
    const input = page.locator('textarea.input')
    await input.fill('第一句')
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.getByText('第一句回答', { exact: true }).waitFor()
    const agentId = new URL(page.url()).searchParams.get('oa:agent')
    assert.ok(agentId)
    await input.fill(text)
    if (behavior === '排队自动发出') {
      await input.press('Control+Enter')
      await page.locator('.queue-row').filter({ hasText: text }).waitFor()
      writeFileSync(home + '/reply', '')
    } else {
      await page.getByRole('button', { name: '停止', exact: true }).waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: '发送', exact: true }).click()
    }
    const starts = () => readFileSync(home + '/received', 'utf8').trim().split('\n').map(line => JSON.parse(line))
      .filter(row => row.method === 'turn/start').map(row => row.input[0].text)
    await t.waitFor(() => assert.deepEqual(starts(), ['第一句', text]), { timeout: 10000 })
    source('第二句之后的清单')
    await restart()
    await t.waitFor(async () => {
      const next = await owner.get('paseo')
      assert.ok(next && next.pid !== original.pid)
    }, { timeout: 20000 })
    const histories = new Set<string>()
    const reopened = await window(false, active => active.on('websocket', socket => socket.on('framesent', ({ payload }) => {
      const frame = JSON.parse(String(payload))
      if (frame.type === 'oa:api.invoke' && frame.id === 'oa:timeline.fetch') histories.add(frame.input[0])
    })))
    await reopened.getByText('第二句答完了', { exact: true }).waitFor({ timeout: 15000 })
    assert.deepEqual([...histories], [agentId])
    assert.deepEqual(starts(), ['第一句', text])
  })
}
