/** Only the disposable directory may supply provider commands. Do not probe a candidate to establish its identity. */
import { accessSync, constants, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'

export const unavailable = '#!/bin/sh\nexit 1\n'

export function privatePath(bin: string, expected: Record<string, string>, system = ['/usr/bin', '/bin']) {
  const root = join(realpathSync(dirname(bin)), 'bin')
  const dir = lstatSync(bin)
  if (bin.includes(delimiter) || realpathSync(bin) !== root || !dir.isDirectory() || dir.uid !== process.getuid?.() ||
      (dir.mode & 0o077)) throw new Error('Unsafe provider directory')
  for (const name of new Set(['claude', 'codex', ...Object.keys(expected)])) {
    const command = join(root, name)
    const stat = lstatSync(command)
    if (dirname(command) !== root || !stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() ||
        realpathSync(command) !== command || readFileSync(command, 'utf8') !== expected[name]) {
      throw new Error('Unexpected provider fixture')
    }
    if (name === 'claude' || name === 'codex') accessSync(command, constants.X_OK)
  }
  // Paseo and its worker need system utilities (including ps). Fail closed even on a broken link.
  for (const dir of system) {
    if (dir.includes(delimiter) || !dir.startsWith('/')) throw new Error('Unsafe search path')
    for (const name of ['claude', 'codex', 'reclaude']) {
      if (lstatSync(join(dir, name), { throwIfNoEntry: false })) throw new Error('Alternate provider candidate')
    }
  }
  return [root, ...system].join(delimiter)
}

// Tests in other packages run the same check in a separate Node process, without importing across package boundaries.
if (import.meta.main) process.stdout.write(privatePath(process.argv[2]!, JSON.parse(readFileSync(0, 'utf8'))))
