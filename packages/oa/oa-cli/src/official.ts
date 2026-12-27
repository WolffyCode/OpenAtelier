import { messages } from './locales.ts'
import type { Invocation } from '@openatelier/backend-contract'

function helpText(text: string): string {
  return text.replace('Paseo CLI - control your AI coding agents from the command line', messages.intro)
    .replace(/\bpaseo\b/gu, 'oa')
    .replace(/\bPaseo\b/gu, 'OpenAtelier')
}

function recoveryText(target: string | undefined): string {
  if (!target) return messages.interrupted + '\n' + messages.missingId
  const id = /^[\w.-]+$/u.test(target) ? target : "'" + target.replaceAll("'", "'\\''") + "'"
  return messages.interrupted + '\n' + messages.inspect + '  oa logs ' + id
}

/** Replace only an uncertain transport error. The official command writes its whole error in a single write.
 * @param text Official stderr write.
 * @param target Requested conversation ID or undefined when creating one.
 * @returns The original bytes for all other errors.
 */
export function deliveryError(text: string, target: string | undefined): string {
  if (/^Error: (?:Failed to wait for agent: )?Transport closed \(code \d+\)\n?$/u.test(text)) return recoveryText(target) + '\n'
  if (!text.startsWith('{')) return text
  let result: unknown
  try {
    result = JSON.parse(text)
  } catch (error) {
    if (error instanceof SyntaxError) return text
    throw error
  }
  if (!result || typeof result !== 'object' || !('error' in result)) return text
  const failure = result.error
  if (!failure || typeof failure !== 'object' || !('code' in failure)
    || !('message' in failure) || typeof failure.message !== 'string') return text
  if (failure.message.startsWith('Cannot connect to daemon at ')) return text
  // wait replaces the transport error code and keeps the reason only in its message.
  const waitLost = failure.code === 'WAIT_FAILED' && /^Failed to wait for agent: Transport closed \(code \d+\)$/u.test(failure.message)
  if (failure.code !== 'DAEMON_CONNECTION_LOST' && !waitLost) return text
  failure.message = recoveryText(target)
  return JSON.stringify(result, null, 2) + '\n'
}

/** Run in the dedicated oa process. Commander may terminate it directly, even for --help.
 * @param argv Original arguments, or the explicit help invocation for an empty command line.
 * @param invocation Local ownership decision.
 * @param home Private directory supplied by the backend or reserved for offline help and hooks.
 * @returns The official exit code when the command returns.
 */
export async function runOfficial(argv: readonly string[], invocation: Invocation, home: string): Promise<number> {
  delete process.env.PASEO_HOST
  process.env.PASEO_HOME = home
  const cli = await import(import.meta.resolve('@getpaseo/cli/dist/run.js')) as {
    runCli: (args: string[]) => Promise<number>
  }
  const help = invocation.kind === 'help'
  if (!help && !invocation.target && invocation.command !== 'run') return cli.runCli([...argv])

  // A command may exit before its promise settles. Transform the specific write, leaving streamed replies alone.
  const stream: { write: NodeJS.WritableStream['write'] } = help ? process.stdout : process.stderr
  const original = stream.write
  stream.write = function (chunk: string | Uint8Array, ...args: unknown[]) {
    let output = chunk
    if (typeof chunk === 'string') {
      output = help ? helpText(chunk) : deliveryError(chunk, invocation.target)
    }
    return Boolean(Reflect.apply(original, stream, [output, ...args]))
  }
  try {
    return await cli.runCli(invocation.help ?? [...argv])
  } finally {
    stream.write = original
  }
}
