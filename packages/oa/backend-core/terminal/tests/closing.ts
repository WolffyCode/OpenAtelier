import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { alive, processes, sessionSize } from '@openatelier/backend-core-guard'
import { capture, countAlive, setup } from './helpers.ts'

async function round() {
  const app = await setup()
  // The forked child keeps the controlling tty but outlives its parent.
  writeFileSync(join(app.home, 'orphan.pl'), `
    $SIG{HUP} = 'IGNORE';
    my $child = fork();
    die unless defined $child;
    if (!$child) { open STDOUT, '>', '/dev/null' or die; exec '/bin/sleep', '120' or die; }
    print "$child\\n";
  `)
  async function populate(id: string) {
    const shell = app.open(id)
    mkdirSync(app.records.directory(id), { recursive: true, mode: 0o700 })
    writeFileSync(join(app.records.directory(id), 'helper'), '')
    const output = capture(shell)
    shell.terminal.write([
      '(trap \'\' HUP TERM; exec /bin/sleep 120) & first=$!',
      'nohup /bin/sleep 120 </dev/null >/dev/null 2>&1 & second=$!',
      'third=$(perl orphan.pl </dev/null 2>/dev/null)',
      'print "CHILDREN=$first,$second,$third;"',
    ].join('; ') + '\r')
    const match = await output(/CHILDREN=(\d+),(\d+),(\d+);/)
    const pids = [shell.terminal.pid, ...match.slice(1).map(Number)]
    const rows = processes()
    const members = pids.map(pid => rows.get(pid)!)
    assert.ok(members.every(row => row && row.tty === members[0]!.tty))
    assert.equal(rows.get(pids[3]!)?.parent, 1)
    const owner = await shell.registered
    assert.ok(owner)
    assert.equal(await sessionSize(owner), 4)
    return { shell, members, owner }
  }
  try {
    const neighbor = await populate('keep')
    const targets = await Promise.all(Array.from({ length: 8 }, (_, i) => populate(String(i))))
    assert.equal(countAlive(neighbor.members), 4)
    await Promise.all(targets.map(({ shell }) => shell.close()))
    const counts = await Promise.all(targets.map(({ owner }) => sessionSize(owner)))
    assert.ok(counts.every(count => !count))
    const table = processes()
    assert.equal(countAlive(targets.flatMap(({ members }) => members)), 0)
    const originals = targets.flatMap(({ members }) => members)
    assert.ok(![...table.values()].some(row => originals.some(target => row.parent === target.pid || alive(target, table))))
    assert.equal(countAlive(neighbor.members), 4)
    assert.deepEqual(readdirSync(join(app.root, 'terminal', 'shell')), ['keep'])
    await neighbor.shell.close()
    assert.equal(countAlive(neighbor.members), 0)
  } finally {
    await app.dispose()
  }
}

export async function closeTogether(count: number) {
  for (let i = 0; i < count; i++) await round()
  console.log(`轮数 ${count}，关闭 ${count * 8} 个，重扫残留 0，保留 ${count * 4}/${count * 4} 个进程`)
}
