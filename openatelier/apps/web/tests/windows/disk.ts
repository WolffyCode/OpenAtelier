/** Loaded only in the private test deployment. Pause at a real filesystem operation, outside the application. */
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const root = process.env.OA_DATA_ROOT
const command = root + '/disk-command'
const reached = root + '/disk-paused'
const pause = new Int32Array(new SharedArrayBuffer(4))

const rename = fs.renameSync

/** The other process starts reading the marker as soon as its name appears. */
function mark(fault: 'before' | 'after' | 'full') {
  const temporary = reached + '.tmp'
  fs.writeFileSync(temporary, fault)
  rename(temporary, reached)
}

function intercept(path: string, step: 'before' | 'after') {
  if (!root || !path.startsWith(root + '/layout/') || !fs.existsSync(command)) return
  const { file, fault } = JSON.parse(fs.readFileSync(command, 'utf8'))
  if (step === 'before' ? !path.startsWith(file + '.') : path !== file) return
  if (fault === 'full' && step === 'before') {
    mark('full')
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
  }
  if (fault !== step) return
  mark(step)
  const end = Date.now() + 5000
  while (fs.existsSync(command)) {
    if (Date.now() >= end) throw new Error('Disk fault was not released')
    Atomics.wait(pause, 0, 0, 5)
  }
}

const open = fs.openSync
fs.openSync = (path, flags, mode) => {
  if (flags === 'wx') intercept(String(path), 'before')
  return open(path, flags, mode)
}
fs.renameSync = (from, to) => {
  rename(from, to)
  intercept(String(to), 'after')
}
syncBuiltinESMExports()
