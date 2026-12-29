import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { alive, identity, processes, signal, type Identity } from '@openatelier/backend-core-guard'
import { Records, recover } from '../src/host/records.ts'
import { capture, options, setup, until } from './helpers.ts'

async function world(t: TestContext) {
  const app = await setup()
  const cleanup: Identity[] = []
  const file = (name: string) => join(app.home, name)
  const mark = (name: string) => writeFileSync(file(name), '')
  function remember(pid: number) {
    const target = identity(pid)
    cleanup.push(target)
    return target
  }
  async function reported(name: string) {
    const pid = await until(() => existsSync(file(name)) && Number(readFileSync(file(name), 'utf8')))
    return remember(Number(pid))
  }
  t.after(async () => {
    for (const target of cleanup) signal(target, 'SIGKILL')
    await app.dispose()
  })
  return { ...app, remember, file, mark, reported }
}

test('收到挂断才出生的孩子，由孩子自己报到，关闭返回时已消失', async (t) => {
  const app = await world(t)
  const shell = app.open('late')
  const neighbor = app.open('neighbor')
  const other = identity(neighbor.terminal.pid)
  writeFileSync(app.file('late.pl'), `
    $SIG{HUP} = sub {
      $SIG{HUP} = $SIG{TERM} = 'IGNORE';
      my $child = fork(); die unless defined $child;
      exit if $child;
      $ENV{TZ} = 'UTC'; $ENV{LC_ALL} = 'C';
      my $started = qx(/bin/ps -p $$ -o lstart=);
      open my $out, '>', 'child' or die; print $out "$$ $started"; close $out;
      exec '/bin/sleep', '60' or die;
    };
    open my $ready, '>', 'ready' or die; close $ready;
    sleep 60 while 1;
  `)
  shell.terminal.write('perl late.pl\r')
  await until(() => existsSync(app.file('ready')))
  assert.ok(alive(other))
  await shell.close()
  const [pid, ...time] = readFileSync(app.file('child'), 'utf8').trim().split(/\s+/)
  const target = { pid: Number(pid), started: time.join(' ') }
  assert.ok(target.pid && target.started)
  try {
    assert.equal(alive(target), false)
    assert.equal(alive(other), true)
  } finally {
    signal(target, 'SIGKILL')
  }
})

test('独立服务的父进程仍在，关页签不误杀', async (t) => {
  const app = await world(t)
  const shell = app.open('session')
  writeFileSync(app.file('daemon.pl'), `
    use POSIX;
    my $child = fork(); die unless defined $child;
    if ($child) {sleep 60; exit;}
    POSIX::setsid() == $$ or die;
    open my $f, '>', 'independent' or die; print $f $$; close $f;
    exec '/bin/sleep', '60' or die;
  `)
  shell.terminal.write('perl daemon.pl & echo $! > parent; nohup sleep 60 </dev/null >/dev/null 2>&1 & echo $! > job\r')
  const parent = await app.reported('parent')
  const job = await app.reported('job')
  const server = await app.reported('independent')
  assert.equal(processes().get(server.pid)?.parent, parent.pid)
  shell.terminal.write(':\r')
  await delay(100)
  await shell.close()
  assert.ok(alive(server))
  assert.ok(!alive(parent) && !alive(job))
})

test('exit 只清文件，nohup 和 disown 的任务仍然存活', async (t) => {
  const app = await world(t)
  const shell = app.open('exit')
  const output = capture(shell)
  shell.terminal.write('unsetopt CHECK_JOBS; nohup sleep 60 </dev/null >/dev/null 2>&1 & echo $! > job; sleep 60 &! echo $! > other; print END-$?\r')
  await output(/END-0/)
  const job = await app.reported('job')
  const other = await app.reported('other')
  await delay(150)
  shell.terminal.write('exit 0\r')
  assert.equal((await shell.done).code, 0)
  assert.ok(alive(job) && alive(other))
  assert.ok(!existsSync(app.records.directory('exit')))
})

test('最后一次命令中新起的 nohup 也由新宿主清理，不碰已经离开会话的服务', async (t) => {
  const app = await world(t)
  const child = spawn(process.execPath, [join(import.meta.dirname, 'crash-host.ts')], {
    env: { ...options(app.root, 'test').env, OA_DATA_ROOT: app.root }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  const exited = once(child, 'exit')
  const host = app.remember(child.pid!)
  const [message] = await once(child, 'message')
  const shell = app.remember(message.shell)
  writeFileSync(app.file('detach.pl'), `
    use POSIX;
    my $child = fork(); die unless defined $child;
    if ($child) { sleep 60; exit; }
    open my $out, '>', 'early' or die; print $out $$; close $out;
    until (-e 'detach') {select undef, undef, undef, 0.01;}
    POSIX::setsid() == $$ or die;
    exec '/bin/sleep', '60' or die;
  `)
  child.send('perl detach.pl </dev/null >/dev/null 2>&1 & echo $! > parent')
  const server = await app.reported('early')
  const parent = await app.reported('parent')
  child.send('sleep 0.5; nohup sleep 60 </dev/null >/dev/null 2>&1 & echo $! > late; sleep 60')
  const late = await app.reported('late')
  await until(() => processes().get(late.pid)?.program === 'sleep')
  app.mark('detach')
  await until(() => processes().get(server.pid)?.tty === '??')
  signal(parent, 'SIGTERM')
  await until(() => processes().get(server.pid)?.parent === 1)
  signal(host, 'SIGKILL')
  await exited
  await until(() => !alive(shell))
  assert.ok(alive(late) && alive(server))
  // Simulate the final three seconds without waiting on the real clock.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  t.mock.timers.tick(3000)
  const next = await Records.open(app.root, undefined, { ...host, observedAt: Date.now() * 1000 })
  next.dispose()
  assert.deepEqual([alive(late), alive(server)], [false, true])
  assert.ok(!existsSync(message.path) && !existsSync(message.directory))
  assert.ok(existsSync(app.records.path))
})

test('登记目录只读仍可开关，错误记入日志', async (t) => {
  const app = await world(t)
  const run = join(app.root, 'run', 'terminal')
  chmodSync(run, 0o500)
  try {
    const shell = app.open('read-only')
    app.remember(shell.terminal.pid)
    const output = capture(shell)
    assert.ok(await shell.registered)
    shell.terminal.write('print WORKS-$?\r')
    await output(/WORKS-0/)
    await shell.close()
    assert.ok(existsSync(join(app.root, 'logs', 'terminal.log')))
  } finally { chmodSync(run, 0o700) }
})

test('坏记录和孤立临时记录不能挡住恢复，旧宿主文件不遗留', async (t) => {
  const app = await world(t)
  const run = join(app.root, 'run', 'terminal')
  const bad = ['aaaaaaaa.json', 'bbbbbbbb.json', 'cccccccc.json.pending']
  for (const name of bad) writeFileSync(join(run, name), name.startsWith('a') ? '' : '{}')
  await recover(app.root)
  for (const name of bad) assert.equal(existsSync(join(run, name)), false)
  const shell = app.open('fresh')
  await capture(shell)(/READY>/)
})

test('两处终端：二十条命令不阻塞另一处的事件循环', async (t) => {
  const app = await world(t)
  const a = app.open('a')
  const b = app.open('b')
  await Promise.all([capture(a)(/READY>/), capture(b)(/READY>/)])
  let last = performance.now()
  let max = 0
  const timer = setInterval(() => {
    const now = performance.now()
    max = Math.max(max, now - last)
    last = now
  }, 2)
  try {
    for (let i = 0; i < 20; i++) {
      const output = capture(b)
      a.terminal.write(':\r')
      b.terminal.write(`print ALIVE${i}-$?\r`)
      await output(new RegExp(`ALIVE${i}-0`))
    }
  } finally { clearInterval(timer) }
  console.log(`二十条命令最大间隔 ${max.toFixed(2)} ms`)
  assert.ok(max <= 33)
})
