/** Started by switch-pack.mjs. All cases share two installations and run serially with fresh private data. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { execFileSync, fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { alive, guardClient, identity, processes, signal } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { runtimeHash, terminalRuntime } from '../../../packages/oa/backend-core/terminal/lib/runtime.js'
import { conversation, numbers } from './switch-round.mjs'
import { count, openTerminal, row, type, visit, waitForSavedTab } from './switch-page.mjs'
import { application, bundle, server, size, swap, until } from './switch-fixture.mjs'

const read = file => readFileSync(file, 'utf8')
const copy = (app, host) => join(app.dataRoot, 'run/terminal-app', host.version)

async function resumed(app, opened, counter) {
  const { page, output } = await visit(app, opened)
  const { id, shell, current } = counter
  const card = page.locator('[data-oa-card]').filter({ has: page.locator(`[data-tab="${id}"]`) })
  await row(card, 'tick:' + shell.pid + ':').waitFor()
  await card.locator('[data-oa-head-blank]').click({ position: { x: 5, y: 5 } })
  await type(card, 'done')
  await row(card, 'received:done:' + shell.pid + ':').waitFor()
  const total = current()
  const ticks = [...output.get(id).matchAll(/tick:(\d+):(\d+):/g)].map(match => match[0])
  assert.deepEqual(ticks, Array.from({ length: total }, (_, i) => `tick:${shell.pid}:${i + 1}:`))
  const marker = 'history:' + shell.pid + ':'
  assert.equal(await row(card, marker).count(), 0)
  assert.ok(output.get(id).includes(marker), '回放缺少换版前的首行')
  for (const [key, text] of [['PageUp', marker], ['PageDown', 'received:done:']]) {
    await until('终端翻页 ' + key, async () => {
      await page.keyboard.press('Shift+' + key)
      return row(card, text).isVisible()
    }, 5000)
  }
  await type(card, 'print "again:$$:$((20+22)):"')
  await row(card, `again:${shell.pid}:42:`).waitFor()
  return page
}

test('强杀浏览器、强杀独立客户端和正常退出浏览器，同版再双击仍能在原终端输入', async t => {
  const app = application(t)
  const first = await app.launch('started')
  const { chromium } = createRequire(join(server, 'packages/oa/frontend/browser-test/package.json'))('playwright-core')

  async function window(opened) {
    const instance = await chromium.launchServer({ headless: true, args: ['--disable-webgl'] })
    t.after(() => instance.close())
    const remote = await chromium.connect(instance.wsEndpoint())
    const { page } = await visit(app, opened, async options => {
      const page = await remote.newPage(options)
      const errors = []
      page.on('pageerror', error => errors.push(error))
      return { page, errors }
    })
    return { page, instance }
  }

  const firstWindow = await window(first)
  const counter = await count(app, firstWindow.page)
  async function kill(child) {
    const closed = once(child, 'exit')
    assert.ok(signal(identity(child.pid), 'SIGKILL'))
    assert.deepEqual(await closed, [null, 'SIGKILL'])
    await counter.advances(counter.current())
  }
  async function reopen() {
    assert.ok(alive(first.guard) && alive(first.backend))
    const next = await app.launch('focused')
    assert.deepEqual(next.guard, first.guard)
    assert.deepEqual(next.backend, first.backend)
    return next
  }
  await kill(firstWindow.instance.process())
  const client = fork(new URL('./switch-client.mjs', import.meta.url), {
    execArgv: [], env: { HOME: app.home }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], timeout: 20_000,
  })
  try {
    const ready = once(client, 'message', { signal: AbortSignal.timeout(15_000) })
    client.send({ url: (await reopen()).url, id: counter.id, pid: counter.shell.pid })
    assert.equal((await ready)[0], 'connected')
    await kill(client)
  } finally {
    if (client.exitCode === null && client.signalCode === null) client.kill()
  }
  const second = await window(await reopen())
  await row(second.page, 'received:client:' + counter.shell.pid + ':').waitFor()
  await type(second.page.locator('[data-oa-card]'), 'browser')
  await row(second.page, 'received:browser:' + counter.shell.pid + ':').waitFor()
  await second.instance.close()
  await counter.advances(counter.current())
  await resumed(app, await reopen(), counter)
})

async function move(page) {
  await page.bringToFront()
  const head = page.locator('[data-oa-head-blank]')
  await head.hover()
  const { x, y, width, height } = await head.boundingBox()
  await page.mouse.down()
  await page.mouse.move(x + width / 2 - 180, y + height / 2 + 68, { steps: 8 })
  assert.equal(await page.locator('[data-dragging="card"]').count(), 1, '没有拖到卡片')
  await page.mouse.up()
}

async function layout(page) {
  return page.locator('[data-oa-card]').evaluateAll(cards => cards.map(card => {
    const { x, y, width, height } = card.getBoundingClientRect()
    const tabs = [...card.querySelectorAll('[data-tab]')].map(tab => tab.dataset.tab)
    return { id: card.dataset.oaCard, x, y, width, height, tabs, selected: card.querySelector('.shownCardTab').dataset.tab }
  }))
}

for (const reverse of [false, true]) {
  for (const pages of [2, 0]) {
    test(`${reverse ? '换回旧版' : '换新版'}，开着 ${pages} 页，画布、终端和历史接得上`, async t => {
      const app = application(t, { reverse, trace: !pages })
      const start = await app.launch('started')
      const first = await visit(app, start)
      const counter = await count(app, first.page)
      const same = await app.launch('focused')
      assert.deepEqual(same.guard, start.guard)
      assert.deepEqual(same.backend, start.backend)
      assert.ok(same.url !== start.url)
      const initial = await layout(first.page)
      const before = counter.current()
      let expected = initial
      if (pages) {
        const second = await visit(app, same)
        await row(second.page, 'tick:').waitFor()
        swap()
        await move(first.page)
        const [opened, moved] = await Promise.all([app.launch('updated'), layout(first.page)])
        assert.notDeepEqual([moved[0].x, moved[0].y], [initial[0].x, initial[0].y])
        expected = moved
        for (const { receipts } of [first, second]) {
          assert.equal(receipts.length, 1)
          assert.equal(receipts[0].saved, true)
          assert.ok(receipts[0].page)
        }
        assert.notEqual(first.receipts[0].page, second.receipts[0].page)
        await verify(opened)
      } else {
        const daemon = await app.service()
        await first.page.close()
        const release = app.hold('before-commit')
        swap()
        const opening = app.launch('updated')
        const next = await until('新看守接上，旧看守仍在', () => app.history().find(row => row.event === 'before-commit'))
        assert.ok(alive(start.guard) && alive(next))
        assert.deepEqual(app.owner(), start.guard)
        assert.ok(app.history().some(row => row.pid === next.pid && row.event === 'after-claim-1'))
        assert.ok(!alive(start.backend) && alive(daemon))
        await counter.advances(counter.current())
        release()
        const opened = await opening
        assert.equal(opened.guard.pid, next.pid)
        await verify(opened)
        assert.deepEqual(await app.service(), daemon)
      }

      async function verify(opened) {
        assert.notEqual(opened.guard.pid, start.guard.pid)
        assert.notEqual(opened.backend.pid, start.backend.pid)
        assert.equal(new URL(opened.url).origin, new URL(start.url).origin)
        await until('旧看守和旧后台退出', () => !alive(start.guard) && !alive(start.backend))
        await counter.advances(before)
        const page = await resumed(app, opened, counter)
        assert.deepEqual(await layout(page), expected)
        assert.equal(app.hosts().length, 1)
        const runtime = copy(app, counter.host)
        assert.equal(runtimeHash(runtime), read(bundle + '.sha256').trim())
        t.diagnostic(JSON.stringify({ startMs: start.ms, switchMs: opened.ms, focusMs: same.ms,
          packageKiB: size(server), terminalKiB: size(runtime), shell: counter.shell.pid, ticks: counter.current() }))
      }
    })
  }
}

test('提交前杀新看守，旧看守接回；再双击杀启动窗口和旧看守，新看守限内接上', async t => {
  const app = application(t, { trace: true })
  const start = await app.launch('started')
  const { page } = await visit(app, start)
  const counter = await count(app, page)
  const daemon = await app.service()
  await page.close()
  const commit = app.hold('before-commit')
  swap()
  const interrupted = assert.rejects(app.launch('updated'), { code: 'oa:launch.failed' })
  const candidate = await until('交接尚未提交', () => app.history().find(row => row.event === 'before-commit'))
  assert.notEqual(candidate.pid, start.guard.pid)
  assert.ok(!alive(start.backend) && alive(daemon))
  assert.ok(signal(candidate, 'SIGKILL'))
  await interrupted
  commit()
  await until('旧看守重新接管', () => app.history().some(row => row.pid === start.guard.pid && row.event === 'after-settled'))
  assert.deepEqual(app.owner(), start.guard)
  const name = 'terminal:' + counter.host.version
  const original = { pid: counter.host.pid, started: counter.host.started }
  assert.deepEqual(await guardClient(start.guard.path).get(name), original)
  await counter.advances(counter.current())

  const resume = app.hold('after-open')
  const offset = app.history().length
  const { child } = app.launcher()
  const closed = once(child, 'close')
  const next = await until('新看守收到交接清单', () => app.history().slice(offset).find(row => row.event === 'after-open'))
  assert.notEqual(next.pid, start.guard.pid)
  assert.ok(signal(identity(child.pid), 'SIGKILL'))
  assert.deepEqual(await closed, [null, 'SIGKILL'])
  assert.ok(alive(start.guard) && alive(next))
  await counter.advances(counter.current())
  const since = performance.now()
  assert.ok(signal(start.guard, 'SIGKILL'))
  await until('旧看守断开', () => !alive(start.guard))
  await counter.advances(counter.current())
  assert.ok(!app.history().some(row => row.pid === next.pid && row.event === 'before-claim-1'))
  resume()
  await until('新看守接回终端并起好后台', () => app.history().some(row => row.pid === next.pid && row.event === 'after-opened'))
  assert.ok(performance.now() - since < 60_000)
  const opened = await app.launch('focused')
  assert.equal(opened.guard.pid, next.pid)
  assert.deepEqual(await guardClient(opened.guard.path).get(name), original)
  await resumed(app, opened, counter)
  assert.deepEqual(await app.service(), daemon)
})

test('已换包但未双击，旧页面能开终端，旧后台崩溃后等新版接手', async t => {
  const app = application(t)
  const first = await app.launch('started')
  const { page } = await visit(app, first)
  const counter = await count(app, page)
  swap()
  const before = counter.current()
  await openTerminal(page)
  const second = page.locator('[data-oa-card]').filter({ has: row(page, 'demo') })
  await type(second, 'print "extra:$$:"')
  const text = await row(second, /extra:\d+:/).textContent()
  const pid = Number(/extra:(\d+):/.exec(text)[1])
  assert.notEqual(pid, counter.shell.pid)
  const host = await until('第二个 shell 登记', () => app.hostOf(pid))
  assert.equal(host.pid, counter.host.pid)
  await counter.advances(before)
  const guard = guardClient(first.guard.path)
  assert.deepEqual(await guard.get('backend'), first.backend)
  assert.ok(signal(first.backend, 'SIGKILL'))
  const log = join(app.dataRoot, 'logs/guard.log')
  await until('旧看守拒绝从另一个包重启后台', () => existsSync(log) && read(log).includes('程序已经换成新版，请重新打开'))
  assert.equal(await guard.get('backend'), null)
  await counter.advances(counter.current())
  await page.close()
  await resumed(app, await app.launch('updated'), counter)
})

test('画布写不进去时不切换，启动窗口收到页面保存失败的原因', async t => {
  const app = application(t)
  const start = await app.launch('started')
  const { page, receipts } = await visit(app, start)
  const counter = await count(app, page)
  const directory = join(app.dataRoot, 'layout')
  chmodSync(directory, 0o500)
  try {
    swap()
    await move(page)
    await assert.rejects(app.launch('updated'), {
      code: 'oa:launch.unsaved', message: '有一个浏览器窗口的改动没存上，先不换新版。到那个窗口存好，再试一次。',
    })
    assert.equal(receipts.at(-1)?.saved, false)
    assert.deepEqual(app.owner(), start.guard)
    assert.ok(alive(start.backend))
    await counter.advances(counter.current())
  } finally { chmodSync(directory, 0o700) }
})

test('终端进程不答话时照常换版，恢复后原终端接得上', async t => {
  const app = application(t)
  const { page } = await visit(app, await app.launch('started'))
  const counter = await count(app, page)
  await page.close()
  swap()
  assert.ok(signal(counter.host, 'SIGSTOP'))
  let opened
  try {
    opened = await app.launch('updated')
    assert.ok(alive(counter.host) && alive(counter.shell))
  } finally { signal(counter.host, 'SIGCONT') }
  t.diagnostic(JSON.stringify({ switchMs: opened.ms }))
  await counter.advances(counter.current())
  await resumed(app, opened, counter)
})

async function recoverBackend(t, rollback) {
  const app = application(t)
  const conversationTrial = rollback ? conversation(app) : undefined
  const first = await app.launch('started')
  const { page } = await visit(app, first)
  const counter = await count(app, page)
  const daemon = await app.service()
  const answer = await conversationTrial?.begin()
  await page.close()
  swap()
  const entry = join(server, 'openatelier/apps/web/lib/backend.js')
  renameSync(entry, entry + '.off')
  try {
    await assert.rejects(app.launch('updated'), {
      code: 'oa:launch.kept', message: /^新版没起来，终端里的程序还在跑，再双击一次试试。/,
    })
    const kept = app.owner()
    assert.notEqual(kept.pid, first.guard.pid)
    assert.ok(alive(kept))
    assert.ok(!alive(first.backend) && alive(daemon))
    assert.equal(await guardClient(kept.path).get('backend'), null)
    if (answer) assert.ok(alive(answer.cli))
    await counter.advances(counter.current())
  } finally { renameSync(entry + '.off', entry) }
  const guard = app.owner()
  if (rollback) swap()
  const recovered = await app.launch(rollback ? 'updated' : 'focused')
  if (!rollback) assert.deepEqual(recovered.guard, guard)
  await resumed(app, recovered, counter)
  assert.deepEqual(await app.service(), daemon)
  await answer?.finish()
}

test('新版后台无法启动，换回好包恢复输入并完成原回答', t => recoverBackend(t, true))
test('新版后台无法启动，修好后再双击只重起后台', t => recoverBackend(t, false))

async function connect(t, app, opened) {
  const session = await app.signIn(opened.url)
  const feed = session.plugins.subscribe('oa:terminal.changes')
  let roster
  const reading = (async () => {
    for await (const items of feed) roster = items
  })().catch(error => {
    if (!session.ended.aborted) throw error
  })
  async function close() {
    await feed.release()
    session.close()
    await reading
  }
  t.after(close)
  await until('新版终端名册可读', () => roster)
  return { ...session, close, ids: () => roster.map(item => item.id) }
}

async function createNew(app, session, original) {
  const id = 'second'
  const stream = session.backend['oa:layout.read']()
  const { value: { revision, records, hostId } } = await stream[Symbol.asyncIterator]().next()
  await stream.release()
  const tab = records.find(record => record.type === 'tab' && record.id === original.id)
  assert.equal(tab.kind, 'oa:terminal')
  const { cardId, order } = tab
  const view = await session.backend['oa:layout.last-view']()
  assert.equal(view.cards[cardId].selected, original.id)
  let sequence = 0
  const edit = change => session.backend['oa:layout.edit']({
    pageId: 'trial', sequence: ++sequence, baseRevision: revision, edits: [change],
  })
  await edit({ id, add: { type: 'tab', kind: 'oa:terminal', cardId, order: order + 1, hostId, state: { cwd: app.home } } })
  const created = await session.plugins.invoke('oa:terminal.create', {
    id, cwd: app.home, shell: '/bin/zsh', title: '', cols: 80, rows: 24,
  })
  assert.equal(created.state, 'running')
  const host = await until('新终端独立登记', () => app.hosts().find(item => item.shells.some(shell => shell.id === id)))
  assert.notEqual(host.pid, original.host.pid)
  assert.notEqual(host.version, original.host.version)
  assert.equal(runtimeHash(copy(app, host)), read(bundle + '.sha256').trim())
  const shell = identity(host.shells.find(entry => entry.id === id).pid)
  assert.equal(app.hostOf(shell.pid).version, host.version)
  await until('新页签进入名册', () => session.ids().includes(id))
  return {
    host, shell,
    closeOriginal: () => edit({ id: original.id, drop: true }),
  }
}

for (const [label, offset, reverse] of [
  ['终端程序内容改变', 0, false],
  ['原协议旧一版', 1, false],
  ['原协议旧两版', 2, false],
  ['原协议比接手方新', 1, true],
]) {
  test(label, async t => {
    const app = application(t, { offset, reverse })
    const { page } = await visit(app, await app.launch('started'))
    const counter = await count(app, page)
    const { host, shell, id } = counter
    const previous = copy(app, host)
    const before = counter.current()
    await page.close()
    swap()
    const opened = await app.launch('updated')
    const session = await connect(t, app, opened)
    const compatible = !reverse && offset < 2
    const log = join(app.dataRoot, 'logs/backend.log')
    if (compatible) {
      await until('旧页签在新版名册里', () => session.ids().includes(id))
      await counter.advances(before)
      assert.ok(existsSync(previous))
    } else {
      const reason = reverse ? `终端进程协议更新（${host.protocol}），保留但不连接`
        : `终端进程协议过旧（${host.protocol}），停止该进程及其终端`
      await until(reason, () => existsSync(log) && read(log).includes(reason))
      assert.ok(!session.ids().includes(id))
      if (reverse) await counter.advances(before)
      else await until('过旧的终端和 shell 退出', () => !alive(host) && !alive(shell))
    }
    const fresh = await createNew(app, session, counter)
    assert.equal(fresh.host.protocol - host.protocol, reverse ? -offset : offset)
    if (compatible) {
      assert.equal(app.hosts().length, 2)
      const connected = await resumed(app, await app.launch('focused'), counter)
      await connected.close()
      await fresh.closeOriginal()
      await until('最后一个旧页签关闭后旧进程退出', () => !alive(host) && !alive(shell), 25_000)
      assert.ok(alive(fresh.host) && alive(fresh.shell))
      await session.close()
      await app.quit()
      await app.launch('started')
      await until('重启后清掉旧副本', () => !existsSync(previous))
      assert.ok(existsSync(copy(app, fresh.host)))
    } else if (reverse) {
      assert.ok(!session.ids().includes(id))
      assert.ok(existsSync(previous))
      await counter.advances(counter.current())
    }
  })
}

const native = join(bundle, 'node_modules/node-pty/prebuilds', process.platform + '-' + process.arch)
const files = ['pty.node', 'spawn-helper']

function fingerprints() {
  assert.deepEqual(readdirSync(native).sort(), files)
  return Object.fromEntries(files.map(name => [name, createHash('sha256').update(readFileSync(join(native, name))).digest('hex')]))
}

function checkSignature(t, before) {
  const after = fingerprints()
  const changed = Object.fromEntries(files.map(name => [name, before[name] !== after[name]]))
  const recorded = read(bundle + '.sha256').trim()
  const signed = runtimeHash(bundle)
  t.diagnostic(JSON.stringify({ changed, recorded, signed }))
  return { recorded, signed }
}

test('按应用目录深度签名，资源里的终端包仍能独立复制', t => {
  const before = fingerprints()
  // Mirror the installed resource path. The signing tool needs a main executable but never launches it.
  const app = join(server, '../Trial.app')
  const contents = join(app, 'Contents')
  const resources = join(contents, 'Resources/server')
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  mkdirSync(join(contents, 'Resources'))
  copyFileSync(join(server, 'node'), join(contents, 'MacOS/Trial'))
  writeFileSync(join(contents, 'Info.plist'), `<plist version="1.0"><dict>
    <key>CFBundleExecutable</key><string>Trial</string>
    <key>CFBundleIdentifier</key><string>test.example.trial</string>
    <key>CFBundlePackageType</key><string>APPL</string>
  </dict></plist>`)
  renameSync(server, resources)
  try {
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app])
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', app])
  } finally { renameSync(resources, server) }
  const { recorded, signed } = checkSignature(t, before)
  assert.equal(signed, recorded, '整包签名后的终端文件与打包哈希不符')
  const { program } = terminalRuntime(join(server, '../verify'), true)
  assert.ok(existsSync(program))
})

test('分别重签两个原生文件，运行时拒绝内容变化后未更新的哈希', t => {
  const before = fingerprints()
  for (const name of files) {
    const path = join(native, name)
    const bytes = readFileSync(path)
    t.after(() => writeFileSync(path, bytes))
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', path])
    execFileSync('/usr/bin/codesign', ['--verify', path])
  }
  const { recorded, signed } = checkSignature(t, before)
  const verify = () => terminalRuntime(join(server, '../direct'), true)
  if (signed === recorded) assert.ok(existsSync(verify().program))
  else assert.throws(verify, /终端程序包不完整/)
})

async function confirmQuit(page, running) {
  await page.getByRole('button', { name: '设置' }).first().click()
  await page.getByRole('treeitem', { name: '关于' }).click()
  await page.getByRole('button', { name: '退出…' }).click()
  const dialog = page.locator('dialog[open]')
  await dialog.getByText('还有 ' + running + '在跑，退出后会一起结束', { exact: false }).waitFor()
  return dialog
}

for (const mode of ['强杀看守', '确认退出时强杀后台']) {
  test(mode + '，重扫包括挂断后才出生的孤儿进程', async t => {
    const app = application(t, { trace: true })
    const { begin } = conversation(app)
    const first = await app.launch('started')
    const { page } = await visit(app, first)
    const { daemon, cli } = await begin()
    await openTerminal(page)
    writeFileSync(join(app.home, 'late.pl'), `
      $SIG{HUP} = sub {
        $SIG{HUP} = $SIG{TERM} = 'IGNORE';
        my $child = fork(); die unless defined $child;
        exit if $child;
        open my $out, '>', 'late' or die;
        chdir '/' or die;
        print $out $$; close $out;
        exec '/bin/sleep', '45' or die;
      };
      open my $out, '>', 'ready' or die; print $out $$; close $out;
      sleep 45;
    `)
    await type(page.locator('[data-oa-card]'), 'perl late.pl')
    await until('前台程序准备好', () => existsSync(join(app.home, 'ready')))
    const host = app.hosts()[0]
    const program = Number(read(join(app.home, 'ready')))
    const before = app.remaining()
    for (const pid of [first.guard.pid, first.backend.pid, daemon.pid, cli.pid, host.pid, host.shells[0].pid, program]) {
      assert.ok(before.includes(pid), '进程扫描漏掉了 ' + pid)
    }
    const late = join(app.home, 'late')
    assert.ok(!existsSync(late))
    if (mode === '强杀看守') {
      assert.ok(signal(first.guard, 'SIGKILL'))
    } else {
      const dialog = await confirmQuit(page, '1 个终端、1 段对话')
      const question = await dialog.innerText()
      assert.match(question, /终端　perl late\.pl/)
      assert.match(question, /对话　\S/)
      await dialog.getByRole('button', { name: '结束并退出' }).click()
      await until('看守已开始停终端', () => app.history().some(row => row.event === 'before-stop'))
      assert.ok(signal(first.backend, 'SIGKILL'))
    }
    const orphan = await until('挂断后新生进程脱离原父进程', () => {
      if (!existsSync(late)) return
      const pid = Number(read(late))
      if (pid && processes(pid).get(pid)?.parent === 1) return pid
    })
    assert.ok(!before.includes(orphan))
    assert.ok(app.remaining().includes(orphan))
    await app.empty(10_000)
    assert.ok(!alive(daemon) && !alive(cli))
    assert.equal(app.history().filter(row => row.event === 'worker.js').length, 3, '退出中不应再起后台')
  })
}

for (const mode of ['普通启动', '从 agent 启动', '从 agent 启动且登录配置同名']) {
  test(mode + '，逐项核对真实 zsh 的变量和 ZDOTDIR', async t => {
    const agent = mode !== '普通启动'
    const random = () => crypto.randomUUID()
    const inherited = agent
      ? { CLAUDECODE: '1', CLAUDE_CONFIG_DIR: '/tmp/' + random(), ['KEY_' + random().replaceAll('-', '')]: random() }
      : { MY_API_KEY: random(), MONKEY: random(), GH_TOKEN: random(), PLAIN: random() }
    const login = { PASEO_MINE: random(), OA_MINE: random() }
    if (mode.endsWith('同名')) login.CLAUDE_CONFIG_DIR = '/tmp/' + random()
    const app = application(t, { inherited })
    const dots = agent ? app.home : join(app.home, 'custom dots')
    if (!agent) {
      mkdirSync(dots)
      inherited.ZDOTDIR = dots
    }
    const exports = Object.entries(login).map(([name, value]) => "export " + name + "='" + value + "'")
    writeFileSync(join(dots, '.zshrc'), [read(join(app.home, '.zshrc')), ...exports, ''].join('\n'), { mode: 0o600 })
    const expected = { ...inherited, ZDOTDIR: dots, OA_DATA_ROOT: undefined }
    if (agent) for (const key of Object.keys(expected)) expected[key] = undefined
    Object.assign(expected, login)
    const checks = Object.entries(expected).map(([name, value]) => {
      const condition = value === undefined ? '! -v ' + name : '$' + name + " == '" + value + "'"
      return '[[ ' + condition + ' ]] || print -r -- ' + name
    })
    writeFileSync(join(app.home, 'verify'), ['{', ...checks, '} > "$HOME/failures"', 'print "checked:$$:"', ''].join('\n'), { mode: 0o600 })
    const { page } = await visit(app, await app.launch('started'))
    await openTerminal(page)
    await type(page.locator('[data-oa-card]'), 'source "$HOME/verify"')
    await row(page, /checked:\d+:/).waitFor()
    assert.equal(read(join(app.home, 'failures')), '')
    const logs = join(app.dataRoot, 'logs')
    await app.quit()
    if (existsSync(logs)) for (const file of readdirSync(logs)) {
      const contents = read(join(logs, file))
      for (const [name, value] of [...Object.entries(inherited), ...Object.entries(login)]) {
        if (name !== 'CLAUDECODE' && name !== 'ZDOTDIR') assert.ok(!contents.includes(value), name + ' 泄漏到日志')
      }
    }
  })
}

test('设置确认退出，清单列齐两个页签，重开时逐页在原目录给空提示符', async t => {
  const app = application(t, { trace: true })
  const { page } = await visit(app, await app.launch('started'))
  const daemon = await app.service()
  const card = page.locator('[data-oa-card]')
  const tabs = []
  for (const name of ['left', 'right']) {
    if (!tabs.length) await openTerminal(page)
    else {
      await page.keyboard.press('Alt+Shift+Meta+KeyT')
      await page.getByText('终端', { exact: true }).last().click()
      await row(card, 'demo').waitFor()
    }
    const cwd = join(app.home, name)
    mkdirSync(cwd)
    await type(card, 'cd "$HOME/' + name + '" && print "old:$$:"')
    const pid = Number(/old:(\d+):/.exec(await row(card, /old:\d+:/).textContent())[1])
    const id = await card.locator('.shownCardTab').getAttribute('data-tab')
    await waitForSavedTab(app, id, cwd)
    assert.equal(app.hostOf(pid).shells.find(shell => shell.pid === pid).id, id)
    tabs.push({ name, id, pid, cwd })
    if (name === 'left') await type(card, 'sleep 120')
    else await page.keyboard.type('never-sent')
  }
  const dialog = await confirmQuit(page, '2 个终端')
  const question = await dialog.innerText()
  assert.match(question, /sleep 120 · left/)
  assert.match(question, /终端　right/)
  await dialog.getByRole('button', { name: '结束并退出' }).click()
  await page.getByText('已经退出', { exact: false }).waitFor()
  await app.empty(12_000)
  assert.ok(!alive(daemon))
  await page.close()

  const next = await visit(app, await app.launch('started'))
  const reopened = next.page.locator('[data-oa-card]')
  assert.deepEqual(await reopened.locator('[data-tab]').evaluateAll(nodes => nodes.map(node => node.dataset.tab)), tabs.map(tab => tab.id))
  assert.equal(await reopened.locator('.shownCardTab').getAttribute('data-tab'), tabs.at(-1).id)
  const activated = []
  for (const { id, cwd } of tabs.toReversed()) {
    await reopened.locator('[data-tab="' + id + '"]').click()
    await row(reopened, 'demo').waitFor()
    const visible = await reopened.locator('.xterm-rows > div').allTextContents()
    assert.deepEqual(visible.map(line => line.trim()).filter(Boolean), ['demo %'])
    assert.doesNotMatch(next.output.get(id), /old:\d+:|never-sent|sleep 120/)
    activated.push(id)
    const shells = app.hosts().flatMap(host => host.shells)
    assert.deepEqual(shells.map(shell => shell.id).sort(), [...activated].sort())
    const pid = shells.find(shell => shell.id === id).pid
    assert.ok(!tabs.some(tab => tab.pid === pid))
    await type(reopened, 'print "new:$$:$PWD:"')
    await row(reopened, 'new:' + pid + ':' + cwd + ':').waitFor()
  }
})

test('后台连崩三次后停手，再双击接回计数、历史和输入', async t => {
  const app = application(t, { trace: true })
  const first = await app.launch('started')
  const { page, output } = await visit(app, first)
  const counter = await count(app, page)
  const daemon = await app.service()
  const guard = guardClient(first.guard.path)
  const log = join(app.dataRoot, 'logs/guard.log')
  const since = performance.now()
  let backend = first.backend
  for (let crash = 1; crash <= 3; crash++) {
    assert.ok(signal(backend, 'SIGKILL'))
    await until('旧后台退出', () => !alive(backend))
    if (crash < 3) {
      backend = await until('自动重启后台', () => guard.get('backend'))
      const tick = counter.current() + 1
      await until('原页面收到重启后的输出', () => output.get(counter.id)?.includes('tick:' + counter.shell.pid + ':' + tick + ':'))
      await type(page.locator('[data-oa-card]'), 'round' + crash)
      await row(page, 'received:round' + crash + ':' + counter.shell.pid + ':').waitFor()
    }
  }
  await until('三次以后停手', () => existsSync(log) && read(log).includes('后台一分钟内意外退出三次，停止重启'))
  assert.ok(performance.now() - since < 60_000)
  assert.equal(read(log).match(/backend 意外退出：SIGKILL/g)?.length, 3)
  await counter.advances(counter.current())
  assert.equal(await guard.get('backend'), null)
  assert.equal(app.history().filter(row => row.event === 'worker.js').length, 5)
  await page.close()
  const next = await app.launch('focused')
  assert.deepEqual(next.guard, first.guard)
  await resumed(app, next, counter)
  assert.deepEqual(await app.service(), daemon)
  await app.quit()
  assert.ok(!alive(daemon))
})

test('后台崩溃一次自动重启，原终端和在跑的对话都接得上', async t => {
  const app = application(t)
  const { begin } = conversation(app)
  const first = await app.launch('started')
  const { page, output } = await visit(app, first)
  const counter = await count(app, page)
  const { finish } = await begin()
  const guard = guardClient(first.guard.path)
  assert.ok(signal(first.backend, 'SIGKILL'))
  await until('旧后台退出', () => !alive(first.backend))
  const backend = await until('自动重启后台', () => guard.get('backend'))
  assert.notEqual(backend.pid, first.backend.pid)
  const tick = counter.current() + 1
  await until('原页面自动接回', () => output.get(counter.id)?.includes('tick:' + counter.shell.pid + ':' + tick + ':'))
  await type(page.locator('[data-oa-card]'), 'resume')
  await row(page, 'received:resume:' + counter.shell.pid + ':').waitFor()
  await finish()
})

test('正在回答、正在等批准时各强杀一次后台，原页面接上同一个 CLI，八十个数不缺不重', async t => {
  const app = application(t)
  const { chat, received, sent } = conversation(app)
  const first = await app.launch('started')
  const { page } = await visit(app, first)
  const guard = guardClient(first.guard.path)
  const { open, say, text, counted, approval } = chat(page)
  await open()

  async function crash(backend) {
    assert.ok(signal(backend, 'SIGKILL'))
    await until('旧后台退出', () => !alive(backend))
    return until('自动重启后台', () => guard.get('backend'))
  }

  const { cli, daemon } = await say('count')
  await until('已经出了一段', () => sent() >= 10)
  const before = sent()
  const second = await crash(first.backend)
  assert.ok(sent() > before && sent() < 80, '后台不在的时候 CLI 应该接着出字')
  await counted()
  assert.equal(sent(), 80)
  assert.deepEqual([received().length, alive(cli), await app.service()], [1, true, daemon])

  const { cli: same } = await say('approve')
  await approval.waitFor()
  await crash(second)
  await approval.getByRole('button', { name: '允许一次' }).click()
  await text('answered allow').waitFor()
  assert.deepEqual([same, await app.service(), received().length], [cli, daemon, 2])
  await counted()
})

for (const timing of ['马上刷新', '答完再刷新']) {
  test('正在回答时换新版，' + timing + '，原 CLI 答完才交给新服务', async t => {
    const app = application(t)
    const { chat, received, sent } = conversation(app, { holdCount: true })
    const { page } = await visit(app, await app.launch('started'))
    const first = chat(page)
    await first.open()
    const { cli, daemon } = await first.say('count')
    await until('已经出了一段', () => sent() >= 5)
    swap()
    const updated = await app.launch('updated')
    const guard = guardClient(updated.guard.path)
    assert.ok(sent() < 80, '换完时还没答完，才算中途换的')

    async function original() {
      assert.deepEqual(await guard.get('paseo'), daemon, '回答中不能换服务')
      assert.ok(alive(cli), '回答中原 CLI 不能退出')
      assert.deepEqual(received(), [String(cli.pid)])
    }
    const waiting = page.getByRole('button', { name: '刷新网页', exact: true })
    async function refresh() {
      await Promise.all([page.waitForEvent('load', { timeout: 10_000 }), waiting.click()])
      const { version, build } = JSON.parse(read(join(server, 'release.json')))
      assert.equal(await page.locator('meta[name=oa-build]').getAttribute('content'), version + '+' + build)
    }

    await original()
    if (timing === '马上刷新') {
      await refresh()
      const visible = page.getByText(/^1 2 3 4 5(?: |$)/)
      await visible.waitFor()
      const partial = await visible.innerText()
      assert.ok(numbers.startsWith(partial + ' ') && sent() < 80, '刷新后必须能看到未发完的回答')
      await original()
      await until('刷新后原回答继续出字', async () => (await visible.innerText()).startsWith(partial + ' '))
      t.diagnostic('刷新后已显示到 ' + partial.split(' ').at(-1))
    } else {
      await waiting.waitFor()
    }
    await until('原 CLI 发出第八十个数', async () => {
      const isLast = sent() === 80
      await original()
      return isLast
    })
    if (timing === '马上刷新') await first.counted()
    await original()
    writeFileSync(join(app.home, 'reply'), '')
    const replacement = await until('答完后新服务接手，旧服务和 CLI 退出', async () => {
      const current = await guard.get('paseo')
      return current && current.pid !== daemon.pid && !alive(daemon) && !alive(cli) && current
    })
    const next = chat((await visit(app, updated)).page)
    await next.counted()
    await next.text('count complete').waitFor()
    if (timing === '答完再刷新') {
      assert.ok(await waiting.isVisible(), '旧网页应保留刷新提示')
      await refresh()
    }
    await first.counted()
    await first.text('count complete').waitFor()
    assert.deepEqual(received(), [String(cli.pid)])
    const follow = await first.say('continue')
    assert.deepEqual(follow.daemon, replacement)
    for (const view of [first, next]) {
      await view.text('finished').waitFor()
      assert.equal(await view.text('count complete').count(), 1)
      await view.counted()
    }
    assert.deepEqual(received(), [String(cli.pid), String(follow.cli.pid)])
  })
}

test('paseo 服务停住时照常换新版，恢复后对话接得上', async t => {
  const app = application(t)
  const { begin } = conversation(app)
  await app.launch('started')
  const { daemon, cli, finish } = await begin()
  assert.ok(signal(daemon, 'SIGSTOP'))
  try {
    swap()
    const { ms } = await app.launch('updated')
    t.diagnostic(JSON.stringify({ switchMs: ms }))
    assert.ok(ms < 12_000, '换版被停住的 paseo 拖住')
    assert.ok(alive(daemon) && alive(cli))
  } finally { signal(daemon, 'SIGCONT') }
  await finish()
})

test('后台和 paseo 服务一起强杀，马上能再起，原来的对话还能接着用', async t => {
  const app = application(t)
  const { chat, received, sent } = conversation(app)
  const first = await app.launch('started')
  const { page } = await visit(app, first)
  const { open, say, text } = chat(page)
  await open()
  const { cli, daemon } = await say('count')
  await until('已经出了一段', () => sent() >= 10)
  assert.ok(signal(daemon, 'SIGKILL') && signal(first.backend, 'SIGKILL'))
  const service = await app.service()
  assert.notEqual(service.pid, daemon.pid)
  await until('没人要的 CLI 退出', () => !alive(cli))
  await page.locator('textarea.input:visible').waitFor()
  await say('again')
  await text('finished').waitFor()
  assert.equal(received().length, 2)
  assert.equal(await text(numbers).count(), 0)
})

test('paseo 服务完全停住时退出，到点强制结束，它的 CLI 也不留', async t => {
  const app = application(t)
  const { begin } = conversation(app)
  await app.launch('started')
  const { cli, daemon } = await begin()
  assert.ok(signal(daemon, 'SIGSTOP') && alive(cli))
  const start = performance.now()
  await app.quit()
  assert.ok(performance.now() - start < 8000, '退出用了 ' + Math.round(performance.now() - start) + ' 毫秒')
  assert.ok(!alive(daemon) && !alive(cli))
  await app.launch('started')
  await app.service()
})
