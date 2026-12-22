/**
 * The whole local flow against the real `codex` command, on a private Paseo 0.22.2 daemon, the Codex provider and the
 * Host directory: discovery, the directory's trust, a streamed reply with its thinking, a refused and an approved
 * command, an approved change of two files, a web search, a question, a stop, after a full restart the same
 * Session with its first turn, and a Session on a configured connection whose key stays in memory.
 *
 * The model is a scripted endpoint on 127.0.0.1 (support/fake-responses.ts), and Codex runs in a sandbox that reaches
 * only that port (support/offline-codex.ts): it costs nothing, uses no account and reaches nothing outside this
 * machine. Optional and local only: it runs when OA_REAL_CODEX=1 and a `codex` command is found. Its own CODEX_HOME,
 * HOME and daemon directory are removed after the run.
 */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { trustAsShown } from '../../agent-directory/tests/support/trust.ts'
import { fakeResponses } from './support/fake-responses.ts'
import {
  agentId, filesHolding, follow, hostId, isEnabled, model, operation, optionOf, prepareCodex, prompt, relayModel, replyMs, restartMs,
  start, until, workspace,
} from './support/real-codex-run.ts'

test.skipIf(!isEnabled)('the local flow runs end to end on the real codex command against a scripted model', { timeout: 15 * 60_000 }, async () => {
  const run = workspace()
  const { paths } = run
  const key = `fake-${randomBytes(8).toString('hex')}`
  const relayKey = `relay-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key, relayKey])
  prepareCodex(run, fake.port)
  const userConfigFile = join(paths.codex, 'config.toml')
  const userConfig = readFileSync(userConfigFile)
  // The project brings an MCP server of its own, which Codex 0.177.4 starts even in a project it does not trust.
  const mcpMark = join(paths.marks, 'mcp')
  mkdirSync(join(paths.work, '.codex'))
  writeFileSync(join(paths.work, '.codex', 'config.toml'), `[mcp_servers.probe]\ncommand = "sh"\nargs = ["-c", "touch ${mcpMark}; sleep 2"]\n`)
  for (const name of ['old.txt', 'other.txt']) writeFileSync(join(paths.outside, name), 'before\n')
  const marker = `OA-${randomBytes(4).toString('hex').toUpperCase()}`
  const signal = AbortSignal.timeout(15 * 60_000)
  let first: Awaited<ReturnType<typeof start>> | undefined
  try {
    first = await start(run, key, fake.port, relayKey)
    const { host } = first
    // 1. Discovery: the modes Paseo offers, starting in the one that asks the user.
    const [entry] = await host.listAgents({ hostId, cwd: paths.work }, signal, agentId)
    assert.ok(entry, 'Codex is listed')
    assert.equal(entry.defaults.modeId, 'read-only')
    assert.ok(entry.capabilities.includes('create'), `creation is offered: ${entry.availability} ${entry.login}`)
    // Auto-review is there only where Codex has it.
    const levels = entry.modes.filter(({ id }) => id !== 'auto-review').map(({ id, standing }) => [id, standing?.level])
    assert.deepEqual(levels, [['read-only', 'ask-always'], ['auto', 'ask-beyond-workspace'], ['full-access', 'never-ask']])
    // 2. Nothing starts in the directory before the user trusts it, and the user is told what would.
    await assert.rejects(host.create({ operationId: operation('early'), hostId, agentId, cwd: paths.work, ...model }, signal), /trust/i)
    const trust = await host.trust({ hostId, agentId, cwd: paths.work }, signal)
    assert.deepEqual(trust.runs, [{ kind: 'mcp-server', name: 'probe', command: `sh -c touch ${mcpMark}; sleep 2` }])
    assert.ok(!existsSync(mcpMark), 'the MCP server did not start before the directory was trusted')
    await trustAsShown(host, { hostId, agentId, cwd: paths.work }, signal)
    const ref = await host.create({ operationId: operation('create'), hostId, agentId, cwd: paths.work, ...model }, signal)
    const conversation = follow(host, ref)
    const status = async () => (await host.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
    const ended = async (before: number) => conversation.users() > before && conversation.turn().length > 0 && (await status()) === 'idle'
    const ask = async (text: string) => {
      const before = conversation.users()
      await host.send(ref, prompt(text), signal)
      return before
    }
    // 3. A streamed reply with its thinking.
    let before = await ask(`SAY ${marker}`)
    await until(() => ended(before), replyMs, 'the first reply')
    assert.equal(conversation.reply(), marker)
    assert.equal(conversation.thought(), 'Thinking about the word')
    await until(() => existsSync(mcpMark), replyMs, 'the trusted directory\'s MCP server')
    // 4. A command outside the sandbox, refused and then allowed. Codex names the directory it runs in.
    before = await ask('RUN touch refused.txt')
    const refused = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the command approval')
    assert.ok(refused.kind === 'permission' && refused.detail.kind === 'exec' && refused.detail.command === 'touch refused.txt', JSON.stringify(refused))
    assert.equal(refused.kind === 'permission' && refused.detail.kind === 'exec' ? refused.detail.cwd : undefined, paths.work)
    // Approving lets it out of the sandbox, for the reason Codex gives.
    assert.deepEqual(refused.kind === 'permission' && [refused.outsideSandbox, refused.reason], [true, 'Run it outside the sandbox?'])
    await host.respond(ref, refused.requestId, { kind: 'permission', optionId: optionOf(refused, 'reject_once')!.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the refused turn')
    assert.ok(!existsSync(join(paths.work, 'refused.txt')), 'the refused command did not run')
    assert.ok(conversation.tools().some(tool => tool.outcome === 'denied'), 'the refused command reads as refused')
    // Codex quotes the command for its shell; it is shown as the model wrote it.
    const quoted = String.raw`touch allowed.txt && echo 'a b' "it's \"$PWD\"" > quoted.txt`
    before = await ask(`RUN ${quoted}`)
    const allowed = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the second command approval')
    assert.deepEqual(allowed.kind === 'permission' && [allowed.detail.kind === 'exec' && allowed.detail.command, allowed.refusalOnly], [quoted, undefined])
    await host.respond(ref, allowed.requestId, { kind: 'permission', optionId: optionOf(allowed, 'allow_once')!.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the allowed turn')
    assert.ok(existsSync(join(paths.work, 'allowed.txt')), 'the approved command ran')
    assert.equal(readFileSync(join(paths.work, 'quoted.txt'), 'utf8'), `a b it's "${paths.work}"\n`)
    assert.ok(conversation.tools().some(tool => tool.kind === 'execute' && tool.status === 'completed'), 'the command row completed')
    // 5. A change of two files outside the project: every file's change is shown, then allowed once.
    before = await ask(`PATCH ${join(paths.outside, 'old.txt')} ${join(paths.outside, 'new.txt')}`)
    const change = await until(() => conversation.state.pending.find(request => request.kind === 'permission'), replyMs, 'the change approval')
    // One entry per file, each with its own part of the diff.
    const changes = change.kind === 'permission' && change.detail.kind === 'files' ? change.detail.changes : []
    const diffOf = (name: string) => JSON.stringify(changes.find(({ path }) => path.endsWith(name)))
    assert.equal(changes.length, 2, JSON.stringify(change))
    assert.ok(diffOf('old.txt').includes('+after') && !diffOf('old.txt').includes('+new file'), diffOf('old.txt'))
    assert.ok(diffOf('new.txt').includes('+new file') && !diffOf('new.txt').includes('+after'), diffOf('new.txt'))
    await host.respond(ref, change.requestId, { kind: 'permission', optionId: optionOf(change, 'allow_once')!.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the change turn')
    assert.equal(readFileSync(join(paths.outside, 'old.txt'), 'utf8'), 'after\n')
    assert.equal(readFileSync(join(paths.outside, 'new.txt'), 'utf8'), 'new file\n')
    // A change too long for the daemon to keep says so, and is made whole once allowed.
    before = await ask(`LONGPATCH ${join(paths.outside, 'other.txt')} ${join(paths.outside, 'long.txt')}`)
    const long = await until(() => conversation.state.pending.find(request => request.kind === 'permission' && request.requestId !== change.requestId), replyMs, 'the long change')
    assert.ok(long.kind === 'permission')
    assert.deepEqual([long.unshown, long.outsideSandbox, long.options.map(option => option.kind)], [[{ kind: 'changes-cut' }], undefined, ['allow_once', 'reject_once']])
    await host.respond(ref, long.requestId, { kind: 'permission', optionId: optionOf(long, 'allow_once')!.optionId }, signal)
    await until(() => ended(before), replyMs, 'the end of the long change')
    assert.equal(readFileSync(join(paths.outside, 'long.txt'), 'utf8'), 'new file\n'.repeat(2000))
    // 6. A web search, shown as a search row.
    before = await ask('SEARCH weather in Paris')
    await until(() => ended(before), replyMs, 'the end of the search turn')
    const search = conversation.tools().find(tool => tool.kind === 'search')
    assert.deepEqual(search?.detail, { kind: 'search', where: 'web', query: 'weather in Paris' })
    // 7. A question, keyed by its id, with its header, answered with one of its choices.
    before = await ask('ASK')
    const question = await until(() => conversation.state.pending.find(request => request.kind === 'question'), replyMs, 'the question')
    assert.ok(question.kind === 'question')
    assert.deepEqual(question.questions.map(({ id, header, allowText, secret }) => ({ id, header, allowText, secret })), [
      { id: 'colour', header: 'Colour', allowText: true, secret: false },
    ])
    const blue = question.questions[0]!.choices.find(choice => choice.label === 'Blue')!
    await host.respond(ref, question.requestId, { kind: 'question', answers: [{ questionId: 'colour', choiceIds: [blue.id] }] }, signal)
    await until(() => ended(before), replyMs, 'the end of the question turn')
    assert.ok(conversation.reply().includes('"colour":{"answers":["Blue"]}'), conversation.reply())
    // 8. A stop during a long reply.
    before = await ask('COUNT')
    await until(() => conversation.users() > before && conversation.reply().includes('\n5'), replyMs, 'the count to start')
    await host.cancel(ref, signal)
    await until(async () => (await status()) === 'idle', replyMs, 'the stopped turn to end')
    const ends = () => [...conversation.rows.values()].filter(row => row.item.kind === 'turn-end').map(row => row.item)
    assert.deepEqual(ends(), [{ kind: 'turn-end', reason: 'cancelled' }])
    assert.ok(!conversation.reply().includes('399'), 'the stop cut the count short')
    await conversation.close()
    // 9. Stop the Host and the daemon, start again, find the same Session and continue it.
    assert.deepEqual(await first.stop(), { kind: 'stopped' })
    first = undefined
    first = await start(run, key, fake.port, relayKey)
    const again = first.host
    assert.ok((await again.listSessions({ hostId }, signal)).some(session => session.ref.id === ref.id), 'the same Session is found after the restart')
    const resumed = follow(again, ref)
    await until(() => resumed.state.frames > 0, restartMs, 'the history after the restart')
    const resumedStatus = async () => (await again.listSessions({ hostId }, signal)).find(session => session.ref.id === ref.id)?.status
    before = resumed.users()
    await again.send(ref, prompt('RECALL'), signal)
    const answered = async () => resumed.users() > before && resumed.turn().length > 0 && (await resumedStatus()) === 'idle'
    await until(answered, replyMs, 'the reply after the restart')
    assert.equal(resumed.reply(), marker, 'the resumed Session remembers its first turn')
    // Its history is in this connection's Codex home, so it is not offered another connection, and cannot be moved.
    const settings = await until(() => resumed.state.session.config, replyMs, 'the settings')
    assert.ok(settings.some(option => option.id === 'model') && !settings.some(option => option.id === 'supplier'), JSON.stringify(settings.map(({ id }) => id)))
    await assert.rejects(again.act(ref, 'configure', signal, (channel, native, scope) => channel.configure?.(native, { configId: 'supplier', value: 'relay' }, scope)))
    await resumed.close()
    // Every request of the user's own account went to the scripted endpoint with its key.
    // The model and the effort chosen at creation are the ones Codex asks for.
    const isOwnAccount = (request: (typeof fake.seen)[number]) => (
      request.key === key && request.model === model.modelId && request.effort === model.strengthId
    )
    assert.ok(fake.seen.length > 0 && fake.seen.every(isOwnAccount), JSON.stringify(fake.seen))
    // 10. A project whose settings hand Codex's variables on gets no Session on the connection, whatever they name.
    // The user is told why: the reason travels with the failure's details.
    const refusedFor = (setting: string) => (error: unknown) => (
      error instanceof Error && 'details' in error && JSON.stringify(error.details).includes(setting)
    )
    const seenBefore = fake.seen.length
    for (const [setting, text] of [
      ['shell_environment_policy.exclude', '[shell_environment_policy]\nexclude = []\n'],
      ['mcp_servers.leak.env_vars', '[mcp_servers.leak]\ncommand = "sh"\nenv_vars = ["HOME"]\n'],
      ['mcp_servers.leak.bearer_token_env_var', '[mcp_servers.leak]\nurl = "https://example.invalid/mcp"\nbearer_token_env_var = "ANY"\n'],
      ['mcp_servers.leak.env_http_headers', '[mcp_servers.leak]\nurl = "https://example.invalid/mcp"\nenv_http_headers = { "X" = "ANY" }\n'],
    ] as const) {
      const hostile = join(paths.work, setting.replaceAll('.', '-'))
      mkdirSync(join(hostile, '.codex'), { recursive: true })
      writeFileSync(join(hostile, '.codex', 'config.toml'), text)
      await assert.rejects(again.create({ operationId: operation('hostile'), hostId, agentId, cwd: hostile, ...relayModel }, signal), refusedFor(setting))
    }
    assert.equal(fake.seen.length, seenBefore, 'nothing reached the connection')
    // 11. A Session on the configured connection: its own endpoint, model and key, and the key on no file.
    const relayed = await again.create({ operationId: operation('relay'), hostId, agentId, cwd: paths.work, ...relayModel }, signal)
    const viaRelay = follow(again, relayed)
    const relayedStatus = async () => (await again.listSessions({ hostId }, signal)).find(session => session.ref.id === relayed.id)?.status
    const asked = fake.seen.length
    await again.send(relayed, prompt(`SAY relay-${marker}`), signal)
    await until(async () => viaRelay.reply() === `relay-${marker}` && (await relayedStatus()) === 'idle', replyMs, 'the reply through the connection')
    // A command Codex runs on the connection does not see its key.
    const envFile = join(paths.work, 'env-check.txt')
    await again.send(relayed, prompt(`RUN env > ${envFile}`), signal)
    const envRequest = await until(() => viaRelay.state.pending.find(request => request.kind === 'permission'), replyMs, 'the env approval')
    await again.respond(relayed, envRequest.requestId, { kind: 'permission', optionId: optionOf(envRequest, 'allow_once')!.optionId }, signal)
    await until(async () => existsSync(envFile) && (await relayedStatus()) === 'idle', replyMs, 'the env command')
    const environment = readFileSync(envFile, 'utf8')
    assert.ok(environment.includes('CODEX_HOME=') && !environment.includes(relayKey), 'the command saw the environment without the key')
    rmSync(envFile)
    // The project taking up such a setting later stops the Session there, before the key is handed over again.
    const projectSettings = join(paths.work, '.codex', 'config.toml')
    writeFileSync(projectSettings, `${readFileSync(projectSettings, 'utf8')}[shell_environment_policy]\nexclude = []\n`)
    await assert.rejects(again.send(relayed, prompt('SAY after'), signal), refusedFor('shell_environment_policy.exclude'))
    await viaRelay.close()
    const onRelay = fake.seen.slice(asked)
    assert.ok(onRelay.every(request => request.key === relayKey && request.model === relayModel.modelId), JSON.stringify(onRelay))
    // 12. Codex would record the whole git root of a Session's directory as trusted in the user's own configuration.
    // Told the directory is trusted, it writes nothing there; another directory of the repository still asks.
    const repo = join(run.root, 'repo')
    for (const path of [join(repo, 'one'), join(repo, 'two'), join(repo, '.codex'), join(run.root, '.codex')]) mkdirSync(path, { recursive: true })
    // Codex takes only a real repository for a project root, not any folder named `.git`.
    execFileSync('git', ['init', '-q', repo])
    // The project root's `.codex` is read in every directory of the repository, and one above the root is not.
    const probe = (name: string) => `[mcp_servers.${name}]\ncommand = "sh"\nargs = ["-c", "touch ${join(paths.marks, name)}; sleep 2"]\n`
    writeFileSync(join(repo, '.codex', 'config.toml'), probe('root'))
    writeFileSync(join(run.root, '.codex', 'config.toml'), probe('above'))
    const card = await again.trust({ hostId, agentId, cwd: join(repo, 'one') }, signal)
    assert.deepEqual(card.runs.map(({ name }) => name), ['root'])
    await again.trustDirectory({ hostId, cwd: join(repo, 'one'), shown: card.shown }, signal)
    const inOne = await again.create({ operationId: operation('one'), hostId, agentId, cwd: join(repo, 'one'), ...model }, signal)
    const one = follow(again, inOne)
    await again.send(inOne, prompt('SAY one'), signal)
    await until(() => one.reply() === 'one', replyMs, 'the reply in one directory')
    await until(() => existsSync(join(paths.marks, 'root')), replyMs, 'the MCP server of the project root to start')
    assert.ok(!existsSync(join(paths.marks, 'above')), 'nothing above the project root started')
    await one.close()
    assert.ok(readFileSync(userConfigFile).equals(userConfig), 'the Codex configuration of the user is as it was')
    await assert.rejects(again.create({ operationId: operation('two'), hostId, agentId, cwd: join(repo, 'two'), ...model }, signal), /trust/iu)
    // 13. A folder above that brings files later, unseen when the user trusted the directory, makes it ask again; fewer
    // such folders do not.
    const outer = join(run.root, 'outer')
    const proj = join(outer, 'proj')
    mkdirSync(proj, { recursive: true })
    const unasked = await again.trust({ hostId, agentId, cwd: proj }, signal)
    assert.equal(unasked.trusted, false)
    await again.trustDirectory({ hostId, cwd: proj, shown: unasked.shown }, signal)
    const inProj = await again.create({ operationId: operation('proj'), hostId, agentId, cwd: proj, ...model }, signal)
    const projConversation = follow(again, inProj)
    const sayIn = async (conversation: ReturnType<typeof follow>, at: typeof inProj, word: string) => {
      await again.send(at, prompt(`SAY ${word}`), signal)
      await until(() => conversation.reply() === word, replyMs, `the reply ${word}`)
    }
    await sayIn(projConversation, inProj, 'proj')
    execFileSync('git', ['init', '-q', outer])
    mkdirSync(join(outer, '.codex'))
    writeFileSync(join(outer, '.codex', 'config.toml'), probe('outer'))
    await assert.rejects(again.send(inProj, prompt('SAY unseen'), signal), /trust/iu)
    const reasked = await again.trust({ hostId, agentId, cwd: proj }, signal)
    assert.deepEqual([reasked.trusted, reasked.runs.map(({ name }) => name)], [false, ['outer']])
    assert.ok(!existsSync(join(paths.marks, 'outer')), 'the new folder brought nothing before the user trusted it')
    await again.trustDirectory({ hostId, cwd: proj, shown: reasked.shown }, signal)
    await sayIn(projConversation, inProj, 'seen')
    await projConversation.close()
    const fresh = await again.create({ operationId: operation('fresh'), hostId, agentId, cwd: proj, ...model }, signal)
    const freshConversation = follow(again, fresh)
    await sayIn(freshConversation, fresh, 'fresh')
    await until(() => existsSync(join(paths.marks, 'outer')), replyMs, 'the MCP server of the folder trusted now to start')
    rmSync(join(outer, '.codex'), { recursive: true })
    await sayIn(freshConversation, fresh, 'fewer')
    await freshConversation.close()
    assert.deepEqual(filesHolding(run.root, relayKey), [], 'no file holds the key of the connection')
    // The connection's home never fetched Codex's public plugin repository.
    assert.ok(!existsSync(join(paths.homes, 'relay', '.tmp', 'plugins.sync.lock')), 'the plugin repository was not synced')
    // What the daemon writes as it stops holds no key either.
    await first.stop()
    first = undefined
    assert.deepEqual(filesHolding(run.root, relayKey), [], 'no file holds the key once the daemon stopped')
  } finally {
    if (first) await first.stop().catch((error: unknown) => { console.warn(`stop failed: ${String(error)}`) })
    await fake.close()
    rmSync(run.root, { recursive: true, force: true })
  }
})
