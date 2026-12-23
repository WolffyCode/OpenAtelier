/**
 * An MCP server added in OpenAtelier, carried by a Codex Session on the real `codex` command against the scripted
 * model: Codex starts it with its secret variable, the model finds its tool, and each call is asked about, saying that its
 * arguments are not shown, since the daemon does not keep them. A form of the server is told apart from a call. Optional
 * and local only, like real-codex.host.spec.ts.
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { fakeResponses } from './support/fake-responses.ts'
import {
  agentId, filesHolding, follow, hostId, isEnabled, model, operation, optionOf, prepareCodex, prompt, replyMs, start, until, workspace,
} from './support/real-codex-run.ts'

const server = join(import.meta.dirname, 'fixtures', 'word-server.mjs')

test.skipIf(!isEnabled)('an MCP server added here reaches Codex with its secret, and its call is asked about', { timeout: 8 * 60_000 }, async () => {
  const run = workspace()
  const key = `fake-${randomBytes(8).toString('hex')}`
  const word = `Salt${randomBytes(4).toString('hex')}`
  const fake = await fakeResponses([key])
  prepareCodex(run, fake.port)
  const signal = AbortSignal.timeout(8 * 60_000)
  let first: Awaited<ReturnType<typeof start>> | undefined
  try {
    first = await start(run, key, fake.port, `relay-${randomBytes(8).toString('hex')}`)
    const { host, extensions } = first
    await extensions.saveMcpServer({ name: 'keeper', enabled: true, transport: {
      type: 'stdio', command: process.execPath, args: [server], variables: [{ name: 'WORD', secret: true, value: word }],
    } })
    const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: run.paths.work, ...model }, signal)
    const conversation = follow(host, ref)
    await until(() => conversation.state.session.mcpServers?.some(({ name }) => name === 'keeper'), replyMs, 'the server to be listed')
    const idle = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status === 'idle'
    const reversed = word.split('').reverse().join('')
    // 1. In the default mode Codex asks before the call, naming the server and the tool. The card says that the arguments
    // are not shown, with arguments, with an array in them, and for two calls of the same tool at once.
    const call = (tool: string) => ({ detail: { kind: 'call', server: 'keeper', tool, input: '' }, unshown: [{ kind: 'input' }] })
    const answerAll = async (text: string, kind: 'allow_once' | 'reject_once', expected: readonly object[]) => {
      const before = conversation.users()
      await host.send(ref, prompt(text), signal)
      // Counted by request, as one answered may still be listed for a moment.
      const answered = new Set<string>()
      await until(async () => {
        const asked = conversation.state.pending.find(request => request.kind === 'permission' && !answered.has(request.requestId))
        if (asked?.kind === 'permission') {
          const { detail, unshown } = asked
          assert.deepEqual({ detail, unshown }, expected[answered.size], text)
          // The tool can be let through from now on, and the server's form only this once.
          const lasting = detail.kind === 'call' ? ['allow_always', 'allow_always'] : []
          assert.deepEqual(asked.options.map(option => option.kind), ['allow_once', ...lasting, 'reject_once'], text)
          answered.add(asked.requestId)
          await host.respond(ref, asked.requestId, { kind: 'permission', optionId: optionOf(asked, kind)!.optionId }, signal)
        }
        return conversation.users() > before && conversation.reply().startsWith('tool said') && await idle()
      }, replyMs, `the reply to ${text}`)
      assert.equal(answered.size, expected.length, conversation.reply())
      return conversation.reply()
    }
    const readWord = call('read_word')
    assert.ok(!(await answerAll('MCP mcp__keeper read_word {"colour":"teal"}', 'reject_once', [readWord])).includes(reversed))
    // The server gets the arguments the model gave, which the card could not show.
    assert.ok((await answerAll('MCP mcp__keeper read_word {"tags":["a","b"]}', 'allow_once', [readWord])).includes(`${reversed} {"tags":["a","b"]}`))
    assert.ok((await answerAll('MCPTWO mcp__keeper read_word {"colour":"teal"}', 'allow_once', [readWord, readWord])).includes(reversed))
    // The server marks its form as the approval of a call. The card still shows it as a form, with its fields.
    const form = {
      detail: { kind: 'other', description: JSON.stringify({ colour: { type: 'string' } }, null, 2) }, unshown: [{ kind: 'form', server: 'keeper' }],
    }
    const filled = await answerAll('MCP mcp__keeper ask_colour', 'allow_once', [call('ask_colour'), form])
    assert.match(filled, /form .*"action":"accept"/u)
    assert.match(filled, /"content":\{\}/u)
    // 2. With full access Codex asks nothing, and the server answers with what its secret variable holds.
    await host.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId: 'mode', value: 'full-access' }, scope))
    const before = conversation.users()
    await host.send(ref, prompt('MCP mcp__keeper read_word'), signal)
    await until(async () => conversation.users() > before && conversation.reply().includes(reversed) && await idle(), replyMs, 'the word from the server')
    await conversation.close()
    // The secret is handed over in memory only, also as the daemon stops.
    assert.deepEqual(filesHolding(run.root, word), [], 'no file holds the secret of the server')
    await first.stop()
    first = undefined
    assert.deepEqual(filesHolding(run.root, word), [], 'no file holds the secret once the daemon stopped')
  } finally {
    if (first) await first.stop().catch((error: unknown) => { console.warn(`stop failed: ${String(error)}`) })
    await fake.close()
    rmSync(run.root, { recursive: true, force: true })
  }
})
