/** What this Mac offers the settings page. Read again on every call, because the user may just have installed something. */
import { execFile } from 'node:child_process'
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { userInfo } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { TerminalShells } from '@openatelier/contracts-backend'

// Package managers do not add their shells to /etc/shells.
const packaged = ['zsh', 'bash', 'fish', 'nu', 'xonsh', 'elvish', 'pwsh']

export function accountShell() { return userInfo().shell || '/bin/zsh' }

function isProgram(path: string) {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch { return false }
}

function registered() {
  try {
    return readFileSync('/etc/shells', 'utf8').split('\n').map(line => line.trim()).filter(isAbsolute)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

export function installedShells({ PATH = '' }: Readonly<Record<string, string>>): TerminalShells {
  const directories = PATH.split(delimiter).filter(isAbsolute)
  const candidates = [accountShell(), ...registered(), ...directories.flatMap(path => packaged.map(name => join(path, name)))]
  return { shells: [...new Set(candidates)].filter(isProgram), default: accountShell() }
}

// Members are [PostScript name, style, weight, traits]. One fixed-width member is not enough, because the page draws
// the regular one. The covered characters tell icon fonts apart, which have no letters.
const listFonts = `
ObjC.import('AppKit')
const fixedPitch = 1 << 10
const manager = $.NSFontManager.sharedFontManager
function isTerminalFont(family) {
  if (family.startsWith('.')) return false
  const members = ObjC.deepUnwrap(manager.availableMembersOfFontFamily(family)) || []
  if (!members.length || !members.every(([,,, traits]) => traits & fixedPitch)) return false
  return $.NSFont.fontWithNameSize(members[0][0], 12).coveredCharacterSet.characterIsMember(97)
}
JSON.stringify(ObjC.deepUnwrap(manager.availableFontFamilies).filter(isTerminalFont))
`

/** Fixed-width families, asked of the system because a page would need a permission prompt. */
export async function installedFonts(): Promise<string[]> {
  const { stdout } = await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', listFonts], { env: {}, timeout: 10_000 })
  const families: string[] = JSON.parse(stdout)
  return ['Monaco', ...families.filter(family => family !== 'Monaco')]
}
