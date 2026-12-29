import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const writer = `
  $SIG{PIPE} = 'DEFAULT';
  until (-e 'go') { select undef, undef, undef, 0.01; }
  my $chunk = 'x' x 32768;
  for my $out (*STDOUT, *STDERR) {
    for (1..1024) {
      my $offset = 0;
      while ($offset < length $chunk) {
        my $n = syswrite($out, $chunk, length($chunk) - $offset, $offset) or die;
        $offset += $n;
      }
    }
  }
  open my $done, '>', 'written' or die; close $done;
  sleep 30;
`

for (const [name, profile] of [['zsh', '.zprofile'], ['bash', '.bash_profile'], ['sh', '.profile']] as const) {
  test(`${name}: a successful probe drains late output without retaining it or keeping the reader alive`, (t) => {
    const home = realpathSync(mkdtempSync('/tmp/oa-output-'))
    const pidFile = join(home, 'pid')
    t.after(() => {
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, 'utf8'))
        assert.ok(Number.isSafeInteger(pid) && pid > 1)
        try { process.kill(pid, 'SIGKILL') } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
        }
      }
      rmSync(home, { recursive: true })
    })
    writeFileSync(join(home, 'writer.pl'), writer)
    writeFileSync(join(home, profile), `
      export LOGIN_OK=yes
      /usr/bin/perl "$HOME/writer.pl" &
      echo $! > "$HOME/pid"
      disown
    `)
    const result = spawnSync(process.execPath, ['--expose-gc', new URL('./login-reader.ts', import.meta.url).pathname], {
      cwd: home, env: { HOME: home, SHELL: '/bin/' + name, OA_DATA_ROOT: join(home, 'data') }, encoding: 'utf8', timeout: 8000,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, '')
    assert.equal(existsSync(join(home, 'written')), true)
    assert.equal(process.kill(Number(readFileSync(pidFile, 'utf8')), 0), true)
    const delta = Number(result.stdout.trim())
    assert.ok(Number.isFinite(delta) && delta < 4 * 1024 * 1024, `retained bytes: ${delta}`)
    t.diagnostic(`retained bytes: ${delta}`)
  })
}
