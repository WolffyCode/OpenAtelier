/** Inspect actual Mach-O files, including extensionless helpers and the arm64 slice of universal binaries. */
import { execFileSync } from 'node:child_process'
import { closeSync, openSync, readSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

const magic = new Set(['cffaedfe', 'feedfacf', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca'])
function macho(file) {
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(4)
    return readSync(fd, head) === 4 && magic.has(head.toString('hex'))
  } finally {
    closeSync(fd)
  }
}

function tool(program, ...args) {
  return execFileSync('/usr/bin/' + program, args, { encoding: 'utf8' }).trim()
}

function version(text) {
  if (!/^\d+\.\d+(?:\.\d+)?$/.test(text)) throw new Error('Invalid macOS version: ' + text)
  const [major, minor, patch = 0] = text.split('.').map(Number)
  return major * 65536 + minor * 256 + patch
}

// Walk real directories only. Framework and pnpm links can alias a component many times.
function* files(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) yield* files(path)
    else if (entry.isFile()) yield path
  }
}

export function checkMinimumSystem(app) {
  const declared = tool('plutil', '-extract', 'LSMinimumSystemVersion', 'raw', '-o', '-', join(app, 'Contents/Info.plist'))
  const limit = version(declared)
  let count = 0
  for (const file of files(app)) {
    if (!macho(file) || !tool('lipo', '-archs', file).split(/\s+/).includes('arm64')) continue
    const commands = tool('vtool', '-show-build', '-arch', 'arm64', file)
    const minimum = commands.match(/cmd LC_BUILD_VERSION\s+cmdsize \d+\s+platform (?:1|MACOS)\s+minos ([\d.]+)/i)?.[1]
      ?? commands.match(/cmd LC_VERSION_MIN_MACOSX\s+cmdsize \d+\s+version ([\d.]+)/)?.[1]
    if (!minimum) throw new Error('Cannot determine minimum macOS for ' + relative(app, file))
    if (version(minimum) > limit) {
      throw new Error(`${relative(app, file)} requires macOS ${minimum}, above LSMinimumSystemVersion ${declared}`)
    }
    count++
  }
  if (!count) throw new Error('No arm64 Mach-O files found')
  console.log(`Checked ${count} arm64 files against macOS ${declared}`)
  return count
}
