/**
 * A connection with a command of its own on the real `claude` command: a script that starts it with another configuration
 * directory, as a launcher for several accounts does. Each part is optional and local only: with OA_REAL_CLAUDE_GLM=1 a whole
 * conversation on the owner's GLM relay, as in `real-glm.host.spec.ts`; with OA_REAL_CLAUDE=1 every mode, the commands offered,
 * and taking over a conversation made in a terminal, against a scripted endpoint of this machine; and with OA_REAL_LAUNCHERS,
 * the path of a JSON list of such connections, a greeting and one approval on each of those.
 */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type { ConfigChange, SessionRef, SupplierId } from '@openatelier/agent-contracts/public'
import type { DirectoryHost } from '../../agent-directory/src/directory.ts'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import type { SupplierConfig } from '../src/suppliers.ts'
import { fakeAnthropic, realClaude, writeOfflineClaude } from './support/fake-anthropic.ts'
import { claudeEnvironment, relayEntry, relayModels, type RelayEntry } from './support/glm-relay.ts'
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
  // With the quiet these runs give the daemon's command, on which the list of commands depends too.
  const variables = { ...claudeEnvironment(configDirectory), ANTHROPIC_BASE_URL: address, ANTHROPIC_AUTH_TOKEN: key }
  writeFileSync(relay, Object.entries(variables).map(([name, value]) => `export ${name}='${value}'\n`).join(''), { mode: 0o600 })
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
  /** Sends a message and refuses what it asks for.
   * @returns What it asked about, or that it did not ask.
   */
  const see = async (text: string) => {
    const before = conversation.users()
    await host.send(ref, prompt(text), signal)
    const isOver = async () => conversation.users() > before && conversation.turn().length > 0 && await statusOf() === 'idle'
    const request = await until(async () => (
      conversation.state.pending.find(({ kind }) => kind === 'permission') ?? (await isOver() ? 'over' as const : undefined)
    ), replyMs, 'a request or the end of the turn')
    if (request === 'over' || request.kind !== 'permission') return 'not asked'
    const refuse = request.options.find(({ kind }) => kind === 'reject_once')
    assert.ok(refuse && request.detail?.kind === 'exec')
    await host.respond(ref, request.requestId, { kind: 'permission', optionId: refuse.optionId }, signal)
    await until(isOver, replyMs, 'the end of the refused turn')
    return `asked: ${request.detail.command}`
  }
  return { ...conversation, say, see }
}

test.skipIf(!isEnabled)('a conversation on a launcher keeps to its command and directory through approvals, restarts and forks', { timeout: 20 * 60_000 }, async () => {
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
    const options = await configure(ref, { configId: 'mode', value: 'default' })
    assert.ok(!options.some(({ category }) => category === 'supplier'))
    await assert.rejects(configure(ref, { configId: 'supplier', value: 'relay' }))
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
    await until(() => talk.users() >= 3, restartMs, 'the history after the restart')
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

/** @param more Fields of the connection.
 * @returns A Host with the real command behind the launcher, which reaches only a scripted endpoint of this machine.
 */
async function offline(more: Partial<SupplierConfig> = {}) {
  const claude = realClaude()
  assert.ok(claude)
  const endpoint = await fakeAnthropic('fixture-key')
  const entry: RelayEntry = {
    env: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${String(endpoint.port)}`, ANTHROPIC_AUTH_TOKEN: 'fixture-key' },
    models: [{ id: modelId, label: 'Fake', thinkingOptions: [{ id: strengthId, label: 'Low' }] }],
  }
  const run = workspace(entry)
  const { connection, sessions } = launcherOn(run, entry)
  Object.assign(connection, more)
  const path = process.env.PATH
  const bin = join(run.root, 'bin')
  mkdirSync(bin)
  writeOfflineClaude(bin, claude, endpoint.port)
  process.env.PATH = `${bin}:${path ?? ''}`
  const signal = AbortSignal.timeout(10 * 60_000)
  const { host, stop } = await start(run, entry, undefined, [connection])
  const finish = async () => {
    process.env.PATH = path
    run.keepLogs()
    await stop()
    await endpoint.close()
    rmSync(run.root, { recursive: true, force: true })
    console.warn(`evidence: ${run.evidence}`)
  }
  return { run, host, endpoint, connection, sessions, signal, cwd: run.paths.work, finish }
}

test.skipIf(process.env.OA_REAL_CLAUDE !== '1')('a conversation made in a terminal is taken over without the tools the connection may not use, also after that failed', { timeout: 5 * 60_000 }, async () => {
  const { run, host, connection, sessions, signal, cwd, finish } = await offline({ disallowedTools: ['WebSearch'] })
  try {
    const { command, arguments: first = [], configDirectory } = connection.launch!
    // A blocking call would keep the endpoint, which is in this process, from answering it.
    const inTerminal = promisify(execFile)(command, [...first, '--model', modelId, '-p', 'words from the terminal'], {
      cwd, env: { ...process.env, CLAUDE_CONFIG_DIR: configDirectory }, timeout: replyMs,
    })
    inTerminal.child.stdin?.end()
    await inTerminal
    await trustAsShown(host, { hostId, agentId, cwd, supplierId: work }, signal)
    const [found, ...others] = (await host.importable({ hostId, agentId }, signal)).filter(({ supplierId }) => supplierId === work)
    assert.ok(found && others.length === 0)
    assert.equal(found.cwd, cwd)
    const take = (id: string) => host.import({ operationId: operation(id), hostId, agentId, key: found.key, supplierId: work }, signal)
    // It starts as the daemon imports it, and not with what it brings.
    const working = readFileSync(command, 'utf8')
    writeFileSync(command, working.replace('exec claude', "case \"$*\" in *disallowedTools*) echo 'no device key' >&2; exit 3;; esac\nexec claude"))
    const projects = join(configDirectory, 'projects')
    const transcripts = () => readdirSync(projects, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.jsonl'))
      .map(name => [name, readFileSync(join(projects, name), 'utf8')])
    const kept = transcripts()
    const refusal: unknown = await take('refused').then(() => undefined, (error: unknown) => remoteErrorOf(error)?.details)
    run.record('refused', refusal)
    assert.match(JSON.stringify(refusal), /no device key/u)
    assert.deepEqual(transcripts(), kept)
    assert.deepEqual((await host.importable({ hostId, agentId }, signal)).map(({ key }) => key), [found.key])
    writeFileSync(command, working)
    const ref = await take('take')
    const talk = talking(run, host, ref, signal)
    await talk.say('words from here')
    // The daemon's own first start knows nothing of the connection's limits; the process that answers does.
    const started = sessions()
    run.record('taken over', started)
    assert.ok(started.at(-1)?.includes('--disallowedTools=WebSearch') && started.at(-1)?.includes(found.key))
    await talk.close()
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    await finish()
  }
})

test.skipIf(process.env.OA_REAL_CLAUDE !== '1')('each mode, and planning first, asks about the same commands on a launcher as without one', { timeout: 10 * 60_000 }, async () => {
  const { run, host, endpoint, sessions, signal, cwd, finish } = await offline()
  try {
    const outcomes = async (supplierId: SupplierId) => {
      await trustAsShown(host, { hostId, agentId, cwd, supplierId }, signal)
      return Promise.all(['default', 'acceptEdits', 'auto', 'bypassPermissions', 'planning'].map(async (modeId) => {
        const isPlanning = modeId === 'planning'
        const ref = await host.create({
          operationId: operation(`${supplierId}-${modeId}`), hostId, agentId, cwd, supplierId, modelId, strengthId,
          modeId: isPlanning ? 'default' : modeId, ...isPlanning ? { config: [{ configId: 'plan_mode', value: true }] } : {},
        }, signal)
        const talk = talking(run, host, ref, signal)
        const asked: string[] = []
        for (const command of [`touch ${supplierId}-${modeId}.txt`, `mkdir ${supplierId}-${modeId}`, 'node --version']) {
          asked.push((await talk.see(`RUN ${command}`)).replaceAll(supplierId, 'connection'))
        }
        await talk.close()
        return [modeId, ...asked]
      }))
    }
    const direct = await outcomes(model.supplierId)
    const launched = await outcomes(work)
    run.record('modes', { direct, launched })
    assert.deepEqual(launched, direct)
    assert.deepEqual(launched[0]?.slice(1, 3), ['asked: touch connection-default.txt', 'asked: mkdir connection-default'])
    assert.equal(launched[4]?.[1], 'asked: touch connection-planning.txt')
    assert.ok(sessions().length >= 5)
    // Going back reads and copies the transcript in the launcher's directory.
    const ref = await host.create({ operationId: operation('back'), hostId, agentId, cwd, supplierId: work, modelId, strengthId }, signal)
    const talk = talking(run, host, ref, signal)
    for (const text of ['first words', 'second words']) await talk.say(text)
    const second = talk.ordered().findLast(row => row.item.kind === 'update' && row.item.update.sessionUpdate === 'user_message_chunk')
    const to = second?.item.kind === 'update' && 'messageId' in second.item.update ? second.item.update.messageId : undefined
    assert.ok(to)
    await host.rewind(ref, { to, scope: 'conversation' }, signal)
    await talk.say('third words')
    const sent = endpoint.seen.findLast(({ users }) => users.some(text => text.includes('third words')))?.users.join('\n') ?? ''
    assert.deepEqual(['first', 'second', 'third'].map(word => sent.includes(`${word} words`)), [true, false, true])
    await talk.close()
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    await finish()
  }
})

test.skipIf(process.env.OA_REAL_CLAUDE !== '1')('the commands offered before a conversation starts are those it then reports, of its own connection', { timeout: 5 * 60_000 }, async () => {
  const { run, host, connection, signal, cwd, finish } = await offline()
  try {
    const { configDirectory } = connection.launch!
    mkdirSync(join(configDirectory, 'commands'))
    writeFileSync(join(configDirectory, 'commands', 'of-work.md'), '---\ndescription: Only there\n---\nSay ok\n')
    const listsOn = async (supplierId: SupplierId) => {
      const query = { hostId, agentId, cwd, supplierId }
      await trustAsShown(host, query, signal)
      const before = (await host.commands(query, signal)).map(({ name }) => name)
      const ref = await host.create({ operationId: operation(supplierId), ...query, modelId, strengthId }, signal)
      const talk = talking(run, host, ref, signal)
      await talk.say('hello')
      run.record('state', Object.keys(talk.state.session))
      const reported = await until(() => talk.state.session.commands, replyMs, 'the commands of the running Session')
      await talk.close()
      return { before, after: reported.map(({ name }) => name) }
    }
    const ofWork = await listsOn(work)
    const own = await listsOn(model.supplierId)
    run.record('commands', { ofWork, own })
    assert.deepEqual([ofWork.before.includes('of-work'), own.before.includes('of-work')], [true, false])
    assert.deepEqual(ofWork.before, ofWork.after)
  } catch (error) {
    throw scrubbed(run.redact, error)
  } finally {
    await finish()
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
    rmSync(run.root, { recursive: true, force: true })
    console.warn(`evidence: ${run.evidence}`)
  }
})
