/** Workspace changes from the released private daemon, with only the CLI replaced. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { claudeCodeId } from '../../agent-claude/src/agent.ts'
import { operation, until } from '../../agent-codex/tests/support/real-codex-run.ts'
import { hostId, machine, replyMs, signal, supplier, windowOn } from './support/host-machine.ts'

function checkout(cwd: string) {
  mkdirSync(cwd, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', args, { cwd })
  const write = (line: string) => { writeFileSync(join(cwd, 'note.txt'), `${line}\n`) }
  git('init', '-q', '-b', 'main')
  write('old')
  git('add', 'note.txt')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.org', 'commit', '-qm', 'initial')
  git('switch', '-qc', 'notes')
  return write
}

test('the private daemon reports manual edits per checkout, counts a repeated line once and clears reverted edits', { timeout: 180_000 }, async () => {
  const box = await machine()
  const first = join(box.paths.work, 'one')
  const second = join(box.paths.work, 'two')
  const empty = join(box.paths.work, 'empty')
  mkdirSync(empty, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: empty })
  const edit = checkout(first)
  const other = checkout(second)
  const run = await box.start()
  const start = async (cwd: string) => {
    const ref = await run.host.create({ operationId: operation('workspace'), hostId, cwd, agentId: claudeCodeId,
      supplierId: supplier('official'), modelId: 'claude-haiku-5-5', modeId: 'default' }, signal)
    const chat = windowOn(run.host, ref)
    const expectDiff = (add: number, remove: number) => until(() => {
      const diff = chat.state.session.workspaceDiff
      return diff !== undefined && (diff?.additions ?? 0) === add && (diff?.deletions ?? 0) === remove
    }, replyMs, `workspace ${cwd} +${String(add)} -${String(remove)}`)
    return { chat, expectDiff, ref }
  }
  try {
    const a = await start(first)
    const b = await start(second)
    await a.chat.answered('SAY ready', 'ready')
    await b.chat.answered('SAY ready', 'ready')
    edit('manual')
    await a.expectDiff(1, 1)
    await b.expectDiff(0, 0)
    other('line 1\nline 2')
    await b.expectDiff(2, 1)
    for (const word of ['one', 'two']) {
      edit(word)
      await a.chat.answered(`SAY ${word}`, word)
      await a.expectDiff(1, 1)
      const files = await run.host.act(a.ref, 'follow', signal, (channel, native, scope) => channel.workspaceFiles?.(native, scope))
      assert.equal(files[0]?.path, 'note.txt')
      assert.deepEqual(files[0]?.hunks[0]?.lines, ['-old', `+${word}`])
    }
    edit('old')
    await a.expectDiff(0, 0)
    await b.expectDiff(2, 1)
    other('old')
    await b.expectDiff(0, 0)
    const fresh = await start(empty)
    writeFileSync(join(empty, 'new.txt'), 'new file\n')
    await fresh.chat.answered('SAY ready', 'ready')
    await fresh.expectDiff(0, 0)
    await fresh.chat.close()
    assert.deepEqual(box.warnings, [])
    await a.chat.close()
    await b.chat.close()
  } finally {
    await run.stop()
    await box.close()
  }
})
