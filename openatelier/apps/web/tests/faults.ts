/** Preloaded into the guard and the backend. Files next to the data root switch each fault on. */
import fs, { existsSync, readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { basename, dirname, join } from 'node:path'

const root = process.env.OA_DATA_ROOT
if (root) {
  const fault = (name: string) => join(dirname(root), name)
  const { rmSync, renameSync } = fs
  const clock = process.hrtime.bigint
  let observed = 0n
  // Moves the clock shared by local processes forward, in milliseconds.
  process.hrtime.bigint = () => {
    const file = fault('clock')
    const offset = existsSync(file) ? BigInt(readFileSync(file, 'utf8')) : 0n
    if (offset !== observed) {
      observed = offset
      fs.writeFileSync(fault('clock-' + process.pid), String(offset))
    }
    return clock() + offset * 1_000_000n
  }
  const refused = (code: string, path: fs.PathLike, name: string) => {
    if (basename(String(path)) === 'login.json' && existsSync(fault(name))) throw Object.assign(new Error(code), { code })
  }
  fs.renameSync = (from, to) => {
    if (String(to) === join(root, 'paseo/config.json') && existsSync(fault('kill-at-install'))) {
      renameSync(fault('kill-at-install'), fault('install-interrupted'))
      process.kill(process.pid, 'SIGKILL')
    }
    refused('ENOSPC', to, 'no-write')
    renameSync(from, to)
  }
  fs.rmSync = (path, options) => {
    refused('EPERM', path, 'no-remove')
    rmSync(path, options)
  }
  syncBuiltinESMExports()
}

// Pause only the fixture's Paseo worker while the guard still owns its start or stop.
const trial = process.env.OA_TEST_UPGRADE_ROOT
if (trial && process.env.PASEO_HOME === join(trial, 'data/paseo')) {
  const pidFile = join(trial, 'data/paseo/paseo.pid')
  const { renameSync, unlinkSync } = fs
  function pause(step: string) {
    const hold = join(trial!, 'hold-' + step)
    if (!existsSync(hold)) return
    fs.writeFileSync(join(trial!, 'paused-' + step), String(process.pid))
    const wait = new Int32Array(new SharedArrayBuffer(4))
    const end = Date.now() + 15_000
    while (existsSync(hold) && Date.now() < end) Atomics.wait(wait, 0, 0, 20)
  }
  fs.renameSync = (from, to) => {
    if (String(to) === pidFile) {
      pause('start')
      fs.appendFileSync(join(trial, 'launched'), process.pid + '\n')
    }
    renameSync(from, to)
  }
  fs.unlinkSync = path => {
    if (String(path) === pidFile) pause('stop')
    unlinkSync(path)
  }
  syncBuiltinESMExports()
}
