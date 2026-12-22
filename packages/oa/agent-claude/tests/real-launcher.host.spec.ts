/**
 * A connection with a command of its own on the real `claude` command: a script that starts it with another configuration
 * directory on the owner's GLM relay, as a launcher for several accounts does. Runs under the conditions of
 * `real-glm.host.spec.ts`, and with OA_REAL_LAUNCHERS, the path of a JSON list of such connections, also a greeting and one
 * approval on each of those.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ConfigChange, SessionRef, SupplierId } from '@openatelier/agent-contracts/public'
import type { DirectoryHost } from '../../agent-directory/src/directory.ts'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import type { SupplierConfig } from '../src/suppliers.ts'
import { relayEntry, relayModels, type RelayEntry } from './support/glm-relay.ts'
import {
  agentId, follow, hostId, isEnabled, model, operation, prompt, replyMs, restartMs, scrubbed, start, until, workspace,
} from './support/real-run.ts'

const work = brandString<SupplierId>('work')
const { modelId, strengthId } = model
const listPath = process.env.OA_REAL_LAUNCHERS
const given = listPath === undefined ? [] : JSON.parse(readFileSync(listPath, 'utf8')) as SupplierConfig[]

type Run = ReturnType<typeof workspace>

/** The launcher takes the relay from a file only the user can read, as a real one takes its account.
 * @param run The run's workspace.
 * @param entry The relay.
 * @returns The connection, and what the command was started with each time.
 */
function launcherOn(run: Run, entry: RelayEntry) {
  const directory = join(run.root, 'launcher')
  const configDirectory = join(directory, 'config')
  mkdirSync(configDirectory, { recursive: true, mode: 0o700 })
  const [relay, log, command] = ['relay.env', 'started.log', 'launch'].map(name => join(directory, name)) as [string, string, string]
  const { ANTHROPIC_BASE_URL: address = '', ANTHROPIC_AUTH_TOKEN: key = '' } = entry.env
  writeFileSync(relay, `export ANTHROPIC_BASE_URL='${address}' ANTHROPIC_AUTH_TOKEN='${key}'\n`, { mode: 0o600 })
  writeFileSync(command, `#!/bin/sh
[ "$1 $2" = '--account work' ] || exit 9
shift 2
printf '%s\\n' "$*" >> '${log}'
. '${relay}'
exec claude "$@"
`, { mode: 0o700 })
  const connection: SupplierConfig = {
    id: work, label: 'Work', models: relayModels(entry), launch: { command, arguments: ['--account', 'work'], configDirectory },
  }
  const sessions = () => readFileSync(log, 'utf8').trim().split('\n').filter(line => line.includes('--permission-prompt-tool'))
  return { connection, configDirectory, sessions }
}

/** One conversation, and how to take turns in it. */
function talking(run: Run, host: DirectoryHost, ref: SessionRef, signal: AbortSignal) {
  const conversation = follow(host, ref, run)
  const statusOf = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
  const say = async (text: string, approve = false) => {
    const before = conversation.users()
    await host.send(ref, prompt(text), signal)
    let asked: string | undefined
    if (approve) {
      const request = await until(() => conversation.state.pending.find(({ kind }) => kind === 'permission'), replyMs, 'the approval')
      assert.ok(request.kind === 'permission')
      asked = request.detail?.kind === 'exec' ? request.detail.command : JSON.stringify(request.detail)
      const allow = request.options.find(({ kind }) => kind === 'allow_once')
      assert.ok(allow)
      await host.respond(ref, request.requestId, { kind: 'permission', optionId: allow.optionId }, signal)
    }
    await until(async () => conversation.users() > before && conversation.turn().length > 0 && await statusOf() === 'idle', replyMs, 'the end of the turn')
    return { reply: conversation.reply(), asked }
  }
  return { ...conversation, say }
}

test.skipIf(!isEnabled)('a conversation on a launcher keeps to its command and directory through approvals, plans, restarts and forks', { timeout: 20 * 60_000 }, async () => {
  const entry = relayEntry()
  if (!entry) return
  const run = workspace(entry)
  const { connection, configDirectory, sessions } = launcherOn(run, entry)
  const signal = AbortSignal.timeout(20 * 60_000)
  const cwd = run.paths.work
  const begin = () => start(run, entry, undefined, [connection])
  const configure = (ref: SessionRef, change: ConfigChange) => host.host.act(ref, 'configure', signal, (channel, native, scope) => (
    channel.configure?.(native, change, scope)
  ))
  let host = await begin()
  try {
    await trustAsShown(host.host, { hostId, agentId, cwd, supplierId: work }, signal)
    const listed = (await host.host.listAgents({ hostId, cwd }, signal, agentId)).find(({ id }) => id === agentId)
    run.record('catalog', listed?.suppliers.map(({ id, status, problem, version }) => ({ id, status, problem, version })))
    const chosen = { hostId, agentId, cwd, supplierId: work, modelId, strengthId }
    const ref = await host.host.create({ operationId: operation('create'), ...chosen }, signal)
    let talk = talking(run, host.host, ref, signal)
    const word = 'OA-LAUNCH-7'
    assert.ok((await talk.say(`Reply with exactly this word and nothing else: ${word}`)).reply.includes(word))
    const touched = await talk.say('Use the Bash tool to run: touch launched.txt', true)
    assert.equal(touched.asked, 'touch launched.txt')
    assert.ok(existsSync(join(cwd, 'launched.txt')))
    // Its transcript is where the launcher has Claude Code keep it, and nowhere else.
    const transcripts = (directory: string) => (existsSync(join(directory, 'projects'))
      ? readdirSync(join(directory, 'projects'), { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.jsonl')) : [])
    assert.deepEqual([transcripts(configDirectory).length > 0, transcripts(run.paths.claude)], [true, []])
    // It moves neither to the own account nor to the relay, whose directory has no such conversation.
    const options = await configure(ref, { configId: 'mode', value: 'default' }, signal)
    assert.ok(!options.some(({ category }) => category === 'supplier'))
    await assert.rejects(configure(ref, { configId: 'supplier', value: 'relay' }, signal))
    // Planning asks about a change as well: no classifier decides in the user's place.
    await configure(ref, { configId: 'plan_mode', value: true }, signal)
    const planned = await talk.say([
      'Before you plan I need one fact: whether this directory can be written to. Find out with one call of the Bash tool,',
      'exactly: touch planned.txt. I agree to that call and answer its permission prompt myself. Make no plan yet.',
      'After the result reply with the single word: done',
    ].join(' '), true)
    assert.equal(planned.asked, 'touch planned.txt')
    await configure(ref, { configId: 'plan_mode', value: false }, signal)
    // A further directory has the process started anew.
    const more = join(run.root, 'more')
    mkdirSync(more)
    await trustAsShown(host.host, { hostId, agentId, cwd: more, supplierId: work }, signal)
    const before = sessions().length
    await host.host.addDirectory(ref, more, signal)
    assert.ok((await talk.say('Which word did I ask you to reply with at first? Reply with it only.')).reply.includes(word))
    assert.ok(sessions().length > before && sessions().at(-1)?.includes(`--add-dir=${more}`))
    await talk.close()
    // Another Host and daemon: its history is there, and it goes on.
    await host.stop()
    host = await begin()
    talk = talking(run, host.host, ref, signal)
    await until(() => talk.users() >= 4, restartMs, 'the history after the restart')
    assert.ok((await talk.say('And once more: which word was it? Reply with it only.')).reply.includes(word))
    // The earlier conversation goes to another connection as text.
    const forked = await host.host.create({ operationId: operation('fork'), hostId, agentId, cwd, ...model, origin: { ref } }, signal)
    const other = talking(run, host.host, forked, signal)
    assert.ok((await other.say('Which word did I ask you to reply with at first? Reply with it only.')).reply.includes(word))
    await other.close()
    await talk.close()
    assert.ok(sessions().every(line => line.includes('--settings {"useAutoModeDuringPlan":false}')))
    run.record('started', sessions())
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    run.keepLogs()
    await host.stop()
    rmSync(run.root, { recursive: true, force: true })
  }
})

test.skipIf(given.length === 0)('each launcher given greets and asks before it changes something', { timeout: 10 * 60_000 }, async () => {
  const entry: RelayEntry = { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_AUTH_TOKEN: 'none' }, models: [{ id: 'none', label: 'None' }] }
  const run = workspace(entry)
  const signal = AbortSignal.timeout(10 * 60_000)
  const { host, stop } = await start(run, entry, undefined, given)
  const cwd = run.paths.work
  try {
    for (const { id, models } of given) {
      const supplierId = brandString<SupplierId>(id)
      await trustAsShown(host, { hostId, agentId, cwd, supplierId }, signal)
      const [cheapest] = models
      assert.ok(cheapest)
      const ref = await host.create({ operationId: operation(id), hostId, agentId, cwd, supplierId, modelId: cheapest.id, strengthId: 'low' }, signal)
      const talk = talking(run, host, ref, signal)
      const greeting = await talk.say('Say hello in one word.')
      const { asked } = await talk.say(`Use the Bash tool to run: touch ${id}.txt`, true)
      run.record('launcher', { id, greeting: greeting.reply, asked, made: existsSync(join(cwd, `${id}.txt`)) })
      assert.ok(greeting.reply.length > 0 && asked === `touch ${id}.txt` && existsSync(join(cwd, `${id}.txt`)))
      await talk.close()
    }
    const listed = (await host.listAgents({ hostId, cwd }, signal, agentId)).find(entry => entry.id === agentId)
    run.record('catalog', listed?.suppliers.map(({ id, status, problem, version }) => ({ id, status, problem, version })))
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    run.keepLogs()
    await stop()
    console.warn(`evidence: ${run.evidence}`)
  }
})
