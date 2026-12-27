/** Application commands found first by terminal sessions and by the daemon's hooks. */
import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

const privateMode = 0o700
const otherPermissions = 0o077
const commandName = /^[a-z][a-z0-9-]*$/
const environmentName = /^[A-Za-z_][A-Za-z0-9_]*$/

export interface Command {
  command: string
  args: readonly string[]
  env: Readonly<Record<string, string>>
}

/** @param home Private daemon directory.
 * @returns The first directory on the daemon's executable search path.
 */
export function commandDirectory(home: string): string {
  return join(home, 'oa-bin')
}

function quote(value: string): string {
  if (value.includes('\0')) {
    throw /* plain-error: A NUL cannot be passed to exec. */ new TypeError('Invalid command argument')
  }
  return `'${value.replaceAll("'", String.raw`'\''`)}'`
}

/** Publish a command atomically so a running daemon can use a new installation immediately.
 * @param home Verified private daemon directory.
 * @param name Executable name, without any path components.
 * @param launch Absolute executable, fixed arguments preceding caller arguments, and command-only environment.
 */
export function placeCommand(home: string, name: string, launch: Command): void {
  if (!commandName.test(name) || !isAbsolute(launch.command)) {
    throw /* plain-error: Invalid deployment instructions must not run. */ new TypeError('Expected a plain name and absolute command')
  }
  const lines = ['#!/bin/sh']
  for (const [key, value] of Object.entries(launch.env)) {
    if (!environmentName.test(key)) {
      throw /* plain-error: Names are shell syntax, not argument values. */ new TypeError('Invalid environment name')
    }
    lines.push(`export ${key}=${quote(value)}`)
  }
  const argv = [launch.command, ...launch.args].map(quote)
  lines.push(`exec ${argv.join(' ')} "$@"`, '')
  const bin = commandDirectory(home)
  mkdirSync(bin, { recursive: true, mode: privateMode })
  const directory = lstatSync(bin)
  if (!directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & otherPermissions)) {
    throw /* plain-error: Refuse to publish a command into a redirected or shared directory. */ new Error('Unsafe command directory')
  }
  const next = join(bin, randomUUID())
  try {
    writeFileSync(next, lines.join('\n'), { flag: 'wx', mode: privateMode })
    renameSync(next, join(bin, name))
  } finally {
    rmSync(next, { force: true })
  }
}
