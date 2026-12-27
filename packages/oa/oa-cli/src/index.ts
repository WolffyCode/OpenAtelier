/** The dedicated oa process routes one command to the running OpenAtelier instance.
 * @module @openatelier/oa-cli
 */
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { askBackend } from './backend.ts'
import { messages } from './locales.ts'
import { runOfficial } from './official.ts'
import { classify, owners } from '@openatelier/backend-contract'

function directory(arg: string): boolean {
  if (arg.startsWith('-') || owners.has(arg) || !arg) return false
  const path = arg.replace(/^~(?=\/|$)/u, () => homedir())
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
}

/** Execute a single command in an isolated CLI process. The official CLI can exit that process directly.
 * @param argv Arguments following oa.
 * @param root Data directory of the selected OpenAtelier channel.
 * @returns Process exit code.
 */
export async function runOa(argv: readonly string[], root: string): Promise<number> {
  const invocation = classify(argv)
  const fail = (code: string, message: string) => {
    const output = invocation.json ? JSON.stringify({ error: { code, message } }) : message
    process.stderr.write(output + '\n')
    return 1
  }
  switch (invocation.kind) {
    case 'selector': return fail('OA_TARGET', messages.selector)
    case 'managed': return fail('OA_MANAGED', messages.managed)
    case 'unsupported':
      if (argv.length !== 1 || !directory(argv[0] ?? '')) return fail('OA_UNSUPPORTED', messages.unsupported)
      break
    case 'backend':
    case 'plugin':
    case 'forward':
      break
    case 'local':
    case 'help':
      return runOfficial(argv, invocation, resolve(root, 'run', 'local'))
  }
  const agentId = process.env.PASEO_AGENT_ID?.trim()
  const restart = invocation.kind === 'backend' && invocation.command === 'restart'
  const reply = await askBackend(root, { argv, cwd: process.cwd(), ...(agentId ? { agentId } : {}) }, restart)
  if (reply === 'timeout') return fail('OA_TIMEOUT', messages.timeout)
  if (reply === 'offline') return fail('OA_OFFLINE', messages.offline)
  if (reply === 'invalid') return fail('OA_INVALID', messages.invalid)
  if (reply.kind === 'done') {
    process.stdout.write(reply.stdout)
    process.stderr.write(reply.stderr)
    return reply.exitCode
  }
  if (invocation.kind !== 'forward' || resolve(reply.home) === join(homedir(), '.paseo')) {
    return fail('OA_INVALID', messages.invalid)
  }
  return runOfficial(argv, invocation, reply.home)
}
