/** One answer from a local stand-in for the CLI. It is still running when the application is replaced. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive, identity } from '../../../../packages/oa/backend-core/guard/src/index.ts'
import { privatePath, unavailable } from '../../../../packages/oa/backend-core/paseo-bridge/tests/commands.ts'
import { assertFollow, until } from './proof.mjs'

const releaseMs = 30 * 60_000

function lines(file) {
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : []
}

/**
 * Replace the provider command in `root`, which must come from `deployment`.
 * The answer counts to `total` and then stays open until `finish`, so a slow installation cannot outlast it.
 */
export function standIn(root, home, { total, ms, countPacing }) {
  const bin = join(root, 'bin')
  const script = join(bin, 'cli.mjs')
  const source = readFileSync(new URL('../../../../packages/oa/backend-core/paseo-bridge/tests/provider.mjs', import.meta.url), 'utf8')
  const { providers: [{ model }] } = JSON.parse(readFileSync(join(root, 'local.json'), 'utf8'))
  const numbers = Array.from({ length: total }, (_, index) => index + 1).join(' ')
  writeFileSync(script, source)
  writeFileSync(script + '.json', JSON.stringify({
    home, family: 'claude', model, countReceipts: true, countPacing,
    turns: [{ prompt: 'count', steps: [
      { type: 'text', count: true, ms, chunks: numbers.split(' ').map((value, i) => (i ? ' ' : '') + value) },
      { type: 'hold', timeout: releaseMs },
      { type: 'text', text: 'finished' },
    ] }, { prompt: 'continue', steps: [{ type: 'text', text: 'continued' }] }],
    // A second delivery of the same prompt would be recorded, and would not look like this answer.
    fallback: { steps: [{ type: 'text', text: 'unexpected' }] },
  }))
  // The command must survive the application, so it runs from neither version.
  const claude = '#!/bin/sh\nexec "' + process.execPath + '" "' + script + '" "$@"\n'
  writeFileSync(join(bin, 'claude'), claude)
  privatePath(bin, { claude, codex: unavailable, 'cli.mjs': source })

  const received = () => lines(join(home, 'received'))
  const sent = () => lines(join(home, 'sent')).length
  let cli
  let original

  // The active terminal changes during the drill. Locate the tab by its chat editor, not window focus.
  async function target(page) {
    const card = page.locator('[data-oa-card]').filter({ has: page.locator('textarea.input:visible') })
    const id = await card.locator('.shownCardTab').getAttribute('data-tab')
    assert.ok(id)
    const { data } = JSON.parse(readFileSync(join(root, 'data/layout/canvas.json'), 'utf8'))
    const tabs = data.records.filter(row => row.type === 'tab' && row.kind === 'oa:chat')
    assert.equal(tabs.length, 1)
    assert.equal(tabs[0].id, id)
    return { id, agentId: tabs[0].target?.agentId }
  }

  /** The process that took the prompt is still the only one that ever did. */
  function assertOriginal() {
    assert.ok(alive(cli))
    assert.deepEqual(received(), [String(cli.pid)])
  }

  async function send(page, text) {
    const input = page.locator('textarea.input:visible')
    await input.waitFor()
    await input.fill(text)
    await page.locator('button[aria-label="发送"]:enabled:visible').waitFor()
    await input.press('Enter')
  }

  return {
    sent,
    async start(page) {
      await page.keyboard.press('Meta+Alt+Shift+KeyN')
      await send(page, 'count')
      await until(() => received().length > 0 && sent() >= 5)
      original = await until(async () => {
        const tab = await target(page)
        if (tab.agentId) return tab
      })
      cli = identity(Number(received()[0]))
      assertOriginal()
      return cli
    },
    async follow(page) {
      const reopened = await target(page)
      assert.deepEqual(reopened, original)
      // The socket predates the driver connection. Observe its actual outbound frames without replacing it.
      const session = await page.context().newCDPSession(page)
      const calls = []
      try {
        await session.send('Network.enable')
        session.on('Network.webSocketFrameSent', ({ response }) => {
          if (response.opcode !== 1) return
          const frame = JSON.parse(response.payloadData)
          if (frame.type !== 'oa:api.invoke') return
          if (frame.id === 'oa:chat.send') calls.push({ id: frame.id, agentId: frame.input[0], text: frame.input[1] })
          if (frame.id === 'oa:chat.create' || frame.id === 'oa:workspaces.create') calls.push({ id: frame.id })
        })
        await send(page, 'continue')
        await page.getByText('continued', { exact: true }).waitFor()
        assertFollow(original, reopened, await target(page), calls)
      } finally { await session.detach() }
      const next = identity(Number(received()[1]))
      assert.notEqual(next.pid, cli.pid)
      assert.deepEqual(received(), [String(cli.pid), String(next.pid)])
      for (const text of [numbers, 'finished', 'continued']) {
        assert.equal(await page.getByText(text, { exact: true }).count(), 1)
      }
      return next
    },
    /** Before the application goes away. @returns How much had been said by then. */
    unfinished() {
      assertOriginal()
      const count = sent()
      assert.ok(count < total)
      return count
    },
    /** In the new window: it went on meanwhile, and then arrives once, in one piece. */
    async finish(page, before) {
      assertOriginal()
      assert.ok(sent() > before)
      if (countPacing) {
        assert.ok(sent() < total)
        writeFileSync(join(home, 'accelerate'), '', { mode: 0o600, flag: 'wx' })
      }
      await until(() => sent() >= total, total * ms * 2)
      assertOriginal()
      writeFileSync(join(home, 'reply'), '')
      await page.getByText('finished', { exact: true }).waitFor()
      await page.getByText(numbers, { exact: true }).waitFor()
      assert.equal(await page.getByText(/^1 2 3/).count(), 1)
      assert.equal(await page.getByText('finished', { exact: true }).count(), 1)
      assert.equal(await page.getByText('unexpected', { exact: true }).count(), 0)
      assert.equal(sent(), total)
      assert.deepEqual(received(), [String(cli.pid)])
    },
  }
}
