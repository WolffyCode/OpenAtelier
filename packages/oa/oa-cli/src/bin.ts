import { isAbsolute } from 'node:path'
import { runOa } from './index.ts'
import { messages } from './locales.ts'

async function main() {
  const root = process.env.OA_DATA_ROOT
  delete process.env.OA_DATA_ROOT
  delete process.env.ELECTRON_RUN_AS_NODE
  const args = process.argv.slice(2)
  if (!root || !isAbsolute(root)) {
    const error = { code: 'OA_OFFLINE', message: messages.offline }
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
