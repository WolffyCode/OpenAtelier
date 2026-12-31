/** A system process outside the bundle remains available while ShipIt replaces the whole application. */
import { spawn } from 'node:child_process'
import { closeSync, fstatSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { openJournal, recordEvent } from './update-journal.ts'
import { panelScript } from './panel-script.ts'
import product from '../product.json' with { type: 'json' }

interface Installation {
  home: string
  profile: string
  uid: number
  version: string
  bundle: string
}

/** Take the offset before calling the installer. Never replay an earlier installation. */
export function installerCursor(app: Installation) {
  const file = join(app.home, 'Library/Caches', product.identifier + '.ShipIt', 'ShipIt_stderr.log')
  try {
    const stat = lstatSync(file)
    if (stat.uid === app.uid && stat.isFile() && stat.nlink === 1) return { file, inode: stat.ino, offset: stat.size }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { file, offset: 0 }
  }
  return undefined
}

/** No pipes, IPC or completion callback tie the departing application to its panel. */
export function startPanel(app: Installation, attempt: string, cursor: ReturnType<typeof installerCursor>, expires: number) {
  const descriptors: number[] = []
  const unavailable = () => recordEvent(app, attempt, 'progress-unavailable')
  try {
    const options = { attempt, version: app.version, bundle: app.bundle, identifier: product.identifier,
      cursor, expires, uid: app.uid, parent: process.pid }
    const input = openJournal(app.profile)
    descriptors.push(input)
    const output = openJournal(app.profile)
    descriptors.push(output)
    const argument = JSON.stringify({ ...options, offset: fstatSync(input).size })
    const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', panelScript, argument], {
      cwd: '/', env: { PATH: '/usr/bin:/bin' }, detached: true, stdio: [input, output, 'ignore'],
    })
    child.once('error', unavailable)
    child.unref()
  } catch { unavailable() }
  finally {
    for (const fd of descriptors) {
      try { closeSync(fd) } catch { unavailable() }
    }
  }
}
