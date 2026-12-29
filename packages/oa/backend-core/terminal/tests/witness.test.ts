import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { alive, identity, processes, signal, type Identity } from '@openatelier/backend-core-guard'
import { recover } from '../src/host/records.ts'
import { options, setup, until } from './helpers.ts'

function born(pid: number) {
  const script = `my $buf="\\0"x136; my $pid=int($ARGV[0]); die unless syscall(336,2,$pid,3,0,$buf,136)==136;
    my ($s,$u)=unpack('x120QQ',$buf);print $s*1000000+$u;`
  return Number(execFileSync('/usr/bin/perl', ['-e', script, String(pid)], { env: {} }))
}

async function orphan(t: TestContext) {
  const app = await setup()
  const children: Identity[] = []
  t.after(async () => {
    for (const target of children) signal(target, 'SIGKILL')
    await app.dispose()
  })
  const shell = app.open('original')
  await shell.registered
  const run = join(app.root, 'run', 'terminal')
  const old = join(run, 'eeeeeeee.json')
  const file = () => JSON.parse(readFileSync(app.records.path, 'utf8'))
  const record = file()
  record.started = new Date(Date.now() - 20_000).toUTCString().replace(' GMT', '')
  async function job(name: string) {
    const path = join(app.home, name)
    shell.terminal.write(`nohup /bin/sleep 60 </dev/null >/dev/null 2>&1 & echo $! > ${name}\r`)
    await until(() => existsSync(path) && Number(readFileSync(path, 'utf8')) > 1)
    const pid = Number(readFileSync(path, 'utf8'))
    const child = identity(pid)
    children.push(child)
    await until(() => processes().get(pid)?.program === 'sleep')
    return child
  }
  async function exit() {
    shell.terminal.write('unsetopt CHECK_JOBS; exit 0\r')
    await shell.done
    assert.ok(children.every(target => alive(target)))
  }
  return { ...app, file, run, old, record, job, exit, shell }
}

for (const delta of [-1, 0]) {
  test(`首进程已退，按微秒判断成员是否不晚于确认时刻：T 与成员出生相差 ${delta} 微秒`, async (t) => {
    const app = await orphan(t)
    const first = await app.job('first')
    const second = await app.job('second')
    app.record.shells[0].confirmedAt = born(first.pid) + delta
    assert.ok(born(second.pid) > app.record.shells[0].confirmedAt)
    await app.exit()
    writeFileSync(app.old, JSON.stringify(app.record))
    await recover(app.root)
    assert.equal(alive(first), delta < 0)
    assert.equal(alive(second), delta < 0)
    assert.equal(existsSync(app.old), false)
  })
}

test('会话号被别的 shell 用过，首进程退出后留下的 nohup 不动', async (t) => {
  const app = await orphan(t)
  const job = await app.job('foreign')
  await app.exit()
  app.record.shells[0].confirmedAt = born(job.pid) - 2_000_000
  writeFileSync(app.old, JSON.stringify(app.record))
  await recover(app.root, { ...identity(process.pid), observedAt: Date.now() * 1000 })
  assert.ok(alive(job))
  assert.equal(existsSync(app.old), false)
})

test('每十秒更新整份登记，exit 时写入失败只在下一轮重试', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const app = await orphan(t)
  const job = await app.job('disowned')
  const bornAt = born(job.pid)
  t.mock.timers.tick(10_000)
  await until(() => app.file().shells[0].confirmedAt >= bornAt, 1000)
  chmodSync(app.run, 0o500)
  try { await app.exit() } finally { chmodSync(app.run, 0o700) }
  assert.equal(app.file().shells.length, 1)
  t.mock.timers.tick(10_000)
  await until(() => app.file().shells.length === 0, 1000)
  writeFileSync(app.old, JSON.stringify({ ...app.file(), started: app.record.started }))
  await recover(app.root)
  assert.ok(alive(job))
})

for (const keepEarlier of [false, true]) {
  test(`挂断后新生，收尾中途宿主崩溃，${keepEarlier ? '尚有旧成员则全收' : '只剩新成员则不动'}`, async (t) => {
    const app = await setup()
    const host = spawn(process.execPath, [join(import.meta.dirname, 'crash-host.ts')], {
      env: { ...options(app.root, 'test').env, OA_DATA_ROOT: app.root }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    })
    const exited = once(host, 'exit')
    const owner = identity(host.pid!)
    const tracked = [owner]
    t.after(async () => {
      for (const target of tracked) signal(target, 'SIGKILL')
      await app.dispose()
    })
    const [ready] = await once(host, 'message')
    const shell = identity(ready.shell)
    const session = () => JSON.parse(readFileSync(ready.path, 'utf8')).shells[0]
    const initialTime = session().confirmedAt
    const path = (name: string) => join(app.home, name)
    async function child(name: string) {
      const id = await until(() => existsSync(path(name)) ? Number(readFileSync(path(name), 'utf8')) : null)
      const target = identity(id)
      tracked.push(target)
      return target
    }
    writeFileSync(path('hangup.pl'), `
      $SIG{HUP} = sub {
        $SIG{TERM} = $SIG{HUP} = 'IGNORE';
        my $pid = fork(); die unless defined $pid;
        exit if $pid;
        open my $f, '>', 'late' or die; print $f $$; close $f;
        exec '/bin/sleep', '60' or die;
      };
      open my $up, '>', 'ready' or die; close $up; sleep 60 while 1;
    `)
    if (keepEarlier) host.send('nohup sleep 60 </dev/null >/dev/null 2>&1 & echo $! > earlier')
    const earlier = keepEarlier ? await child('earlier') : undefined
    host.send('perl hangup.pl')
    await until(() => existsSync(path('ready')))
    host.send({ type: 'close' })
    const late = await child('late')
    assert.ok(signal(owner, 'SIGKILL'))
    await exited
    await until(() => !alive(shell))
    const at = session().confirmedAt
    assert.ok(at > initialTime && at < born(late.pid))
    if (earlier) assert.ok(alive(earlier) && born(earlier.pid) <= at)
    await recover(app.root)
    assert.equal(alive(late), !keepEarlier)
    if (earlier) assert.equal(alive(earlier), false)
    assert.ok(!existsSync(ready.path))
  })
}
