/** A conversation with a local stand-in for the CLI, held by the real service and shown on the real page. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive, identity } from '../../../packages/oa/backend-core/guard/lib/index.js'
import { privatePath, unavailable } from '../../../packages/oa/backend-core/paseo-bridge/tests/commands.ts'
import { until } from './switch-fixture.mjs'

const provider = 'example-alpha'
const model = 'example-large[1m]'
export const numbers = Array.from({ length: 80 }, (_, index) => index + 1).join(' ')

export function conversation(app, { holdCount = false } = {}) {
  const home = app.home
  // The trials rename the installations, so the command cannot run from either of them.
  const script = join(app.dataRoot, '../bin/cli.mjs')
  const source = readFileSync(new URL('../../../packages/oa/backend-core/paseo-bridge/tests/provider.mjs', import.meta.url), 'utf8')
  writeFileSync(script, source)
  const done = { type: 'text', text: 'finished' }
  writeFileSync(script + '.json', JSON.stringify({
    home, family: 'claude', model, countReceipts: true,
    turns: [
      { prompt: 'count', steps: [{ type: 'text', count: true, ms: holdCount ? 150 : 50,
        chunks: numbers.split(' ').map((value, i) => (i ? ' ' : '') + value) },
        ...(holdCount ? [{ type: 'hold' }, { type: 'text', text: 'count complete' }] : [])] },
      { prompt: 'hold', steps: [{ type: 'hold' }, done] },
      { prompt: 'approve', steps: [{ type: 'ask', input: { command: 'echo sample' }, echo: true }] },
    ],
    fallback: { steps: [done] },
  }))
  const bin = join(app.dataRoot, '../bin')
  const claude = '#!/bin/sh\nexec "' + process.execPath + '" "' + script + '" "$@"\n'
  writeFileSync(join(bin, 'claude'), claude)
  privatePath(bin, { claude, codex: unavailable, 'cli.mjs': source })

  const lines = name => existsSync(join(home, name)) ? readFileSync(join(home, name), 'utf8').trim().split('\n') : []
  const received = () => lines('received')
  const sent = () => lines('sent').length

  async function running(count) {
    await until('本地 CLI 收到第 ' + count + ' 句', () => received().length === count)
    const cli = identity(Number(received().at(-1)))
    const daemon = await app.service()
    assert.ok(alive(cli) && alive(daemon))
    return { cli, daemon }
  }

  /** @returns What the user sees and does in the conversation on this page. */
  function chat(page) {
    const input = page.locator('textarea.input:visible')
    return {
      open: async () => {
        await page.keyboard.press('Meta+Alt+Shift+n')
        await input.waitFor()
      },
      async say(text) {
        const count = received().length + 1
        await input.fill(text)
        await page.locator('button[aria-label="发送"]:enabled:visible').waitFor()
        await input.press('Enter')
        return running(count)
      },
      text: text => page.getByText(text, { exact: true }),
      /** The answer appears once, in one piece, with nothing missing or repeated. */
      async counted() {
        await page.getByText(numbers, { exact: true }).waitFor()
        assert.equal(await page.getByText(/^1 2 3/).count(), 1)
      },
      approval: page.locator('.approval:visible'),
    }
  }

  /** Without a page: hold one reply until `finish`, which proves that the same process completed the same turn. */
  async function begin() {
    const session = await app.signIn((await app.launch('focused')).url)
    const agentId = crypto.randomUUID()
    const { backend } = session
    try {
      const { workspace } = await backend['oa:app.bootstrap']()
      const { cwd } = workspace
      await until('本地提供方就绪', async () => {
        const snapshot = await backend['oa:providers.snapshot']({ cwd })
        return snapshot.entries.some(item => item.provider === provider && item.status === 'ready')
      })
      const count = received().length + 1
      await backend['oa:chat.create']({
        agentId, cwd, workspaceId: workspace.id, provider, modeId: 'default', model,
        initialPrompt: 'hold', idempotencyKey: crypto.randomUUID(), clientMessageId: crypto.randomUUID(),
      })
      const { cli, daemon } = await running(count)
      assert.equal((await backend['oa:agents.get']({ agentId })).agent.status, 'running')
      return { cli, daemon, finish: () => finish({ agentId, cli, daemon, count }) }
    } finally { session.close() }
  }

  async function finish({ agentId, cli, daemon, count }) {
    const session = await app.signIn((await app.launch('focused')).url)
    const { backend } = session
    try {
      const status = async () => (await backend['oa:agents.get']({ agentId }))?.agent.status
      const before = { service: await app.service(), original: alive(cli), running: await status() }
      writeFileSync(join(home, 'reply'), '')
      const settled = await until('原对话结束', async () => {
        const value = await status()
        return value !== 'running' && (value ?? 'absent')
      })
      const { entries } = await backend['oa:timeline.fetch'](agentId, {
        direction: 'tail', limit: 40, projection: 'projected', wholeTurns: true,
      })
      const messages = entries.map(({ item }) => item).filter(item => item.type.endsWith('_message')).map(item => item.text)
      assert.deepEqual({ ...before, settled, deliveries: received().length, messages }, {
        service: daemon, original: true, running: 'running', settled: 'idle', deliveries: count, messages: ['hold', 'finished'],
      }, '原进程必须接着完成同一轮，不能中断或重发')
    } finally { session.close() }
  }

  return { begin, chat, received, sent }
}
