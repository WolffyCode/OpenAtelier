import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, sep } from 'node:path'
import { desktopIdentity, desktopPaths } from '@openatelier/identity'
import { runOa } from './index.ts'
import { messages } from './locales.ts'

// A user link can be launched from any directory. Only its own desktop archive identifies the channel.
function packagedRoot(): string | undefined {
  const directory = import.meta.dirname
  const boundary = directory.lastIndexOf(sep + 'app.asar' + sep)
  if (boundary < 0) return
  try {
    const file = join(directory.slice(0, boundary), 'app.asar', 'package.json')
    const manifest: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!manifest || typeof manifest !== 'object' || !('oaChannel' in manifest)) return
    const { oaChannel } = manifest
    if (typeof oaChannel !== 'string' || oaChannel === 'dev') return
    return desktopPaths(desktopIdentity(oaChannel), homedir()).root
  } catch (error) {
    // Missing, damaged and unknown packages all fail closed before calling the CLI.
    if (!(error instanceof Error)) throw error
    return undefined
  }
}

async function main() {
  const root = process.env.OA_DATA_ROOT ?? packagedRoot()
  delete process.env.OA_DATA_ROOT
  delete process.env.ELECTRON_RUN_AS_NODE
  const args = process.argv.slice(2)
  if (!root || !isAbsolute(root)) {
    const error = { code: 'OA_OFFLINE', message: root === undefined ? messages.missingApp : messages.offline }
    process.stderr.write((args.includes('--json') ? JSON.stringify({ error }) : error.message) + '\n')
    return 1
  }
  return runOa(args, root)
}

void main().then((code) => {
  process.exitCode = code
}, () => {
  const error = { code: 'OA_INVALID', message: messages.invalid }
  process.stderr.write((process.argv.includes('--json') ? JSON.stringify({ error }) : error.message) + '\n')
  process.exitCode = 1
})
