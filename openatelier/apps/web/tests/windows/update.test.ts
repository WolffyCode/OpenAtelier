import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { measure } from './pty.ts'
import { alive, launchGuard } from '@openatelier/backend-core-guard'
import { archive, editBoard, newTerminal, saved, seeded, sharedCard } from './actions.ts'
import { disk, network, preload } from './faults.ts'
import { banner, board, pair, type Page, until } from './pair.ts'

const nextBuild = 'acceptance-next'
const prompt = '已经换成新版，刷新网页后继续用'

function replacement({ guards, dataRoot, file }: Pick<Awaited<ReturnType<typeof pair>>, 'guards' | 'dataRoot' | 'file'>) {
  const config = {
    root: dataRoot, version: nextBuild,
    backend: {
      program: decodeURIComponent(new URL('../../src/backend.ts', import.meta.url).pathname),
      args: [file, nextBuild], env: process.env as Record<string, string>, input: null,
    },
  }
  return async function replace() {
    const result = await launchGuard(config)
    guards.add(result.guard)
    return result.state
  }
}

function storedName(root: string) {
  const { records } = JSON.parse(saved(root)).data
  const canvas = records.find((row: { type: string }) => row.type === 'canvas')
  assert.equal(typeof canvas?.name, 'string')
  return canvas.name
}

async function refreshBrowser(page: Page, name: string) {
  const notice = page.locator(banner)
  assert.notEqual(await page.locator('meta[name=oa-build]').getAttribute('content'), nextBuild)
  const refresh = notice.getByRole('button', { name: '刷新网页', exact: true })
  await Promise.all([page.waitForEvent('load', { timeout: 10_000 }), refresh.click()])
  assert.equal(await page.locator('meta[name=oa-build]').getAttribute('content'), nextBuild)
  await until('刷新后没有载入已保存的最后一次改名', async () =>
    await page.locator(board).innerText() === name && await notice.isHidden(), 10_000)
}

for (const condition of ['能保存', '磁盘满', '存档损坏'] as const) {
  test('08 换新版 · ' + condition, async t => {
    const { a, b, guards, dataRoot, file } = await pair(t, {
      preload, prepare: condition === '存档损坏' ? newTerminal : seeded,
    })
    await sharedCard(a, b)
    const [old] = guards
    assert.ok(old)
    const replace = replacement({ guards, dataRoot, file })
    const running = condition === '存档损坏' ? await measure(a, b, 1) : undefined
    await editBoard(a, '换版前最后一笔')
    if (condition === '存档损坏') writeFileSync(archive(dataRoot), '{broken')
    const prior = saved(dataRoot)
    const gate = condition === '磁盘满' ? disk(dataRoot, 'full') : undefined
    try {
      await a.keyboard.press('Enter')
      if (condition === '能保存') {
        const [state] = await Promise.all([
          replace(),
          a.waitForResponse(response => response.headers()['x-openatelier-build'] === nextBuild, { timeout: 10_000 }),
        ])
        assert.equal(state, 'updated')
        assert.equal(storedName(dataRoot), '换版前最后一笔')
        await a.locator(banner).waitFor({ state: 'hidden', timeout: 10_000 })
        assert.equal(await a.getByText(prompt, { exact: true }).count(), 0)
        assert.equal(await a.locator(board).innerText(), '换版前最后一笔')
        await b.locator(banner).getByText(prompt, { exact: true }).waitFor({ timeout: 10_000 })
        await refreshBrowser(b, '换版前最后一笔')
        assert.equal(storedName(dataRoot), '换版前最后一笔')
        return
      }
      await gate?.reached()
      await a.locator(banner).waitFor()
      // Corruption ends the shared feed in both windows. A full disk rejects only the writer.
      const broken = condition === '存档损坏'
      if (broken) await b.locator(banner).waitFor()
      await assert.rejects(replace(), {
        code: 'oa:launch.unsaved', message: broken
          ? '有一个浏览器窗口和一个客户端窗口的改动没存上，先不换新版。到这些窗口存好，再试一次。'
          : '有一个客户端窗口的改动没存上，先不换新版。到那个窗口存好，再试一次。',
      })
      await a.locator(banner).getByText('『换版前最后一笔』的改动没保存上', { exact: true }).waitFor()
      if (broken) {
        const name = await b.locator(board).innerText()
        await b.locator(banner).getByText(`『${name}』的改动没保存上`, { exact: true }).waitFor()
      } else assert.equal(await b.locator(banner).count(), 0)
      assert.ok(alive(old), '没有保存成功却换掉了后台')
      assert.equal(await a.locator(board).innerText(), '换版前最后一笔')
      assert.ok(saved(dataRoot) === prior, '原存档被覆盖')
      if (running) {
        // A tab missing from the durable roster would otherwise be retired after eight seconds.
        await delay(8500)
        assert.equal((await measure(a, b, 2)).pid, running.pid)
      }
      if (gate) {
        gate.release()
        assert.equal(await replace(), 'updated')
        assert.ok(saved(dataRoot).includes('换版前最后一笔'))
      }
    } finally { gate?.release() }
  })
}

test('08 换新版 · 旧网页保留断线时的改名，点刷新才保存，客户端自动接上', async t => {
  const link = network()
  const app = await pair(t, { prepare: seeded, browserConnect: link.connect })
  const { a, b, dataRoot } = app
  await sharedCard(a, b)
  const replace = replacement(app)
  const previous = storedName(dataRoot)
  const name = '网页断线时改的名字'
  await link.cut()
  await b.locator(banner).waitFor()
  await editBoard(b, name)
  await b.keyboard.press('Enter')
  assert.equal(await b.locator(board).innerText(), name)
  assert.equal(storedName(dataRoot), previous)
  assert.equal(await replace(), 'updated')
  link.resume(false)
  await b.evaluate(() => window.dispatchEvent(new Event('online')))
  await b.locator(banner).getByText(prompt, { exact: true }).waitFor({ timeout: 10_000 })
  assert.equal(await b.locator(board).innerText(), name)
  assert.equal(storedName(dataRoot), previous)
  await refreshBrowser(b, name)
  assert.equal(storedName(dataRoot), name)
  await until('客户端没有自动接到网页保存的改名', async () =>
    await a.locator(board).innerText() === name && await a.locator(banner).isHidden(), 10_000)
  assert.equal(await a.getByText(prompt, { exact: true }).count(), 0)
})

test('换版时浏览器不回话，保留原窗口和文字；旧回执不能替下一轮放行', async t => {
  const replies: { page: string; send(): Promise<void> }[] = []
  const app = await pair(t, { prepare: seeded, async browserConnect(page) {
    await page.routeWebSocket('**/oa:wire/*', socket => {
      const server = socket.connectToServer()
      const accepted = new Map<string, () => void>()
      socket.onMessage(data => {
        const frame = JSON.parse(String(data))
        if (frame.id !== 'oa:app.update.saved') return server.send(data)
        const ack = Promise.withResolvers<void>()
        accepted.set(frame.key, ack.resolve)
        replies.push({ page: frame.input.page, send() { server.send(data); return ack.promise } })
      })
      server.onMessage(data => {
        const frame = JSON.parse(String(data))
        if (frame.type === 'oa:api.result') accepted.get(frame.key)?.()
        socket.send(data)
      })
    })
  } })
  const { a, b, guards, dataRoot } = app
  await sharedCard(a, b)
  const [old] = guards
  assert.ok(old)
  const replace = replacement(app)
  await editBoard(b, '保存回执没到')
  await b.keyboard.press('Enter')
  await assert.rejects(replace(), {
    code: 'oa:launch.unsaved', message: '有一个浏览器窗口没有回应，先不换新版。到那个窗口看一眼；里面没有要留的内容，可以关掉它，再试一次。',
  })
  assert.equal(replies.length, 1)
  assert.ok(alive(old))
  assert.equal(await b.locator(board).innerText(), '保存回执没到')
  const next = replace()
  await until('没有收到新一轮保存请求', () => replies.length === 2, 5000)
  assert.notEqual(replies[0]!.page, replies[1]!.page)
  await replies[0]!.send()
  await b.close()
  await assert.rejects(next, {
    code: 'oa:launch.unsaved', message: '有一个浏览器窗口没有回应，先不换新版。到那个窗口看一眼；里面没有要留的内容，可以关掉它，再试一次。',
  })
  assert.ok(alive(old))
  assert.equal(await replace(), 'updated')
  assert.ok(saved(dataRoot).includes('保存回执没到'))
})
