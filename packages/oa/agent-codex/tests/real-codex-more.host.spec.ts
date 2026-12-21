/**
 * More of what a Codex Session does on the real `codex` command against the scripted model: a message with an image,
 * and a command left running in a terminal, listed beside the conversation and stopped from there. Optional and local
 * only, like real-codex.host.spec.ts.
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { readFileSync, rmSync } from 'node:fs'
import { test } from 'vitest'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import { fakeResponses } from './support/fake-responses.ts'
import {
  agentId, follow, hostId, isEnabled, model, operation, optionOf, prepareCodex, prompt, replyMs, start, until, workspace,
} from './support/real-codex-run.ts'

/** @param pid A process.
 * @returns Whether it still runs.
 */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    // Signal 0 fails only when there is no such process to signal.
    return false
  }
}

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
    const pidFile = join(run.paths.marks, 'bg.pid')
    await host.send(ref, prompt(`BG sh -c 'echo $$ > ${pidFile}; exec sleep 120'`), signal)
    const asked = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the approval')
    await host.respond(ref, asked.requestId, { kind: 'permission', optionId: optionOf(asked, 'allow_once')!.optionId }, signal)
    // The daemon lists no command of the turn still going, so the list is read once the turn has ended.
    await until(async () => conversation.state.pending.length === 0 && await idle(), replyMs, 'the end of the turn')
    const task = await until(() => conversation.state.session.tasks?.find(candidate => candidate.kind === 'command' && candidate.status === 'running'), replyMs, 'the background command')
    assert.ok(task.actions.includes('stop-task'), JSON.stringify(task))
    await host.act(ref, 'stop-task', signal, (channel, native, scope) => channel.stopTask?.(native, task.id, scope))
    // A stopped command leaves the list.
    await until(() => !conversation.state.session.tasks?.some(candidate => candidate.id === task.id && candidate.status === 'running'), replyMs, 'the command stopped')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    await until(() => !isAlive(pid), replyMs, 'the process of the command to end')
    await conversation.close()
  } finally {
    if (first) await first.stop().catch((error: unknown) => { console.warn(`stop failed: ${String(error)}`) })
    await fake.close()
    rmSync(run.root, { recursive: true, force: true })
  }
})
