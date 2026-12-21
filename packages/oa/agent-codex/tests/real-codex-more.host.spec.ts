/**
 * More of what a Codex Session does on the real `codex` command against the scripted model: a message with an image,
 * and a command left running in a terminal, listed beside the conversation and stopped from there. Optional and local
 * only, like real-codex.host.spec.ts.
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { test } from 'vitest'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import { fakeResponses } from './support/fake-responses.ts'
import {
  agentId, follow, hostId, isEnabled, model, operation, optionOf, prepareCodex, prompt, replyMs, start, until, workspace,
} from './support/real-codex-run.ts'

/** A one-pixel PNG. */
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

test.skipIf(!isEnabled)('an image and a background command work on the real codex command', { timeout: 8 * 60_000 }, async () => {
  const run = workspace()
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key])
  prepareCodex(run, fake.port)
  const signal = AbortSignal.timeout(8 * 60_000)
  let first: Awaited<ReturnType<typeof start>> | undefined
  try {
    first = await start(run, key, fake.port, `relay-${randomBytes(8).toString('hex')}`)
    const { host } = first
    await trustAsShown(host, { hostId, agentId, cwd: run.paths.work }, signal)
    const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: run.paths.work, ...model }, signal)
    const conversation = follow(host, ref)
    const idle = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status === 'idle'
    // 1. An image goes to the model with the text.
    const image = { type: 'image' as const, data: pixel, mimeType: 'image/png' }
    await host.send(ref, { operationId: operation('image'), prompt: [{ type: 'text', text: 'SAY pictured' }, image] }, signal)
    await until(async () => conversation.reply() === 'pictured' && await idle(), replyMs, 'the reply to the image')
    assert.equal(fake.seen.at(-1)?.images, 1, JSON.stringify(fake.seen.at(-1)))
    // 2. A command left running in a terminal is listed beside the conversation, and stopped from there.
    await host.send(ref, prompt('BG sleep 120'), signal)
    const asked = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the approval')
    await host.respond(ref, asked.requestId, { kind: 'permission', optionId: optionOf(asked, 'allow_once')!.optionId }, signal)
    const task = await until(() => conversation.state.session.tasks?.find(candidate => candidate.kind === 'command' && candidate.status === 'running'), replyMs, 'the background command')
    assert.ok(task.actions.includes('stop-task'), JSON.stringify(task))
    await host.act(ref, 'stop-task', signal, (channel, native, scope) => channel.stopTask?.(native, task.id, scope))
    await until(() => conversation.state.session.tasks?.find(candidate => candidate.id === task.id && candidate.status !== 'running'), replyMs, 'the command stopped')
    await conversation.close()
  } finally {
    if (first) await first.stop().catch((error: unknown) => { console.warn(`stop failed: ${String(error)}`) })
    await fake.close()
    rmSync(run.root, { recursive: true, force: true })
  }
})
