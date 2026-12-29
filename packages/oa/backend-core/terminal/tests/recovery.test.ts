import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { alive, identity, processes, signal, type Identity } from '@openatelier/backend-core-guard'
import { recover } from '../src/host/records.ts'
import { countAlive, options, setup, snapshot, until } from './helpers.ts'

test('崩溃重启只清最后一份记录：脱离的服务、同号不同时间、最后一次记录以后才起的都不动', async (t) => {
  const app = await setup()
  const { env } = options(app.root, 'test')
  const child = spawn(process.execPath, [join(import.meta.dirname, 'crash-host.ts')], {
    env: { ...env, OA_DATA_ROOT: app.root }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  const exited = once(child, 'exit')
  const host = identity(child.pid!)
  const cleanup: Identity[] = [host]
  t.after(async () => {
    for (const target of cleanup) signal(target, 'SIGKILL')
    await until(() => !countAlive(cleanup))
    await app.dispose()
  })
  const [message] = await once(child, 'message')
  const { path, shell, directory } = message
  const root = identity(shell)
  cleanup.push(root)
  const state = () => snapshot(path, 'test')!
  const helper = (name: string) => join(app.home, name)
  // A tmux-like server initially belongs to the shell, then creates its own session.
  writeFileSync(helper('server.pl'), `
    use POSIX;
    my $child = fork();
    die unless defined $child;
    if ($child) { sleep 90; exit; }
    open my $file, '>', 'server' or die;
    print $file $$;
    close $file;
    until (-e 'detach') { select undef, undef, undef, 0.01; }
    POSIX::setsid() >= 0 or die;
    exec '/bin/sleep', '120' or die;
  `)
  child.send('nohup /bin/sleep 120 </dev/null >/dev/null 2>&1 & echo $! > job; perl server.pl </dev/null >/dev/null 2>&1 &')
  async function recorded(name: string) {
    const member = await until(() => {
      if (!existsSync(helper(name))) return null
      const pid = Number(readFileSync(helper(name), 'utf8'))
      return state().members.find(target => target.pid === pid)
    })
    cleanup.push(member)
    return member
  }
  const job = await recorded('job')
  await until(() => existsSync(helper('server')))
  child.send(':')
  const server = await recorded('server')
  const parent = identity(processes().get(server.pid)!.parent)
  assert.ok(state().members.some(member => member.pid === parent.pid))
  cleanup.push(parent)
  writeFileSync(helper('detach'), '')
  await until(() => processes().get(server.pid)?.tty === '??')
  signal(parent, 'SIGTERM')
  await until(() => !alive(parent))
  child.send(':')
  await until(() => state().members.length === 2 && !state().members.some(member => member.pid === server.pid))
  // Leave a command running so no further prompt replaces the last preexec snapshot.
  child.send('while [[ ! -f launch ]]; do sleep 0.1; done; nohup sleep 120 </dev/null >/dev/null 2>&1 & echo $! > late; sleep 120')
  await until(() => readFileSync(join(directory, 'state'), 'utf8').includes('command'))
  await until(() => state().members.some(member => member.pid !== job.pid && member.pid !== shell))
  writeFileSync(helper('launch'), '')
  const late = await until(() => {
    if (!existsSync(helper('late'))) return null
    const pid = Number(readFileSync(helper('late'), 'utf8'))
    const row = pid && processes().get(pid)
    return row && row.parent === root.pid && row.program === 'sleep' ? row : null
  })
  cleanup.push(late)
  assert.ok(!state().members.some(member => member.pid === late.pid))
  assert.ok(signal(host, 'SIGKILL'))
  await exited
  await until(() => !alive(root))
  assert.ok(alive(job))
  const file = JSON.parse(readFileSync(path, 'utf8'))
  file.shells[0][1].members.push({ pid: server.pid, started: 'different start time' })
  writeFileSync(path, JSON.stringify(file))
  await recover(app.root)
  assert.equal(existsSync(path), false)
  assert.equal(existsSync(directory), false)
  assert.equal(countAlive([host, root, job]), 0)
  assert.ok(alive(server), '脱离的服务与复用的进程号均不属于恢复范围')
  assert.ok(alive(late), '允许漏掉最后一次记录后才启动、又忽略挂断信号的进程')
})
