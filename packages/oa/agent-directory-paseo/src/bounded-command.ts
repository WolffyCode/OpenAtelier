/** Asks a connection's own command one question, which is over in time whatever the command does. */
import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import type { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'

/** A launcher may bring its account up to date over the network first, and hooks of the user may run. */
const longestAnswerMs = 30_000
/** For a command that answered to leave by itself once its input has ended. */
const leaveMs = 5_000
/** Between asking the processes to end and ending them. */
const graceMs = 3_000
const pollMs = 100
/** What a command needs besides its own variables: to be found, to find its files and to reach the network. */
const inherited = [
  'HOME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
]

/** How the command is started. */
export interface Question {
  /** Variables of the connection. */
  readonly environment: Readonly<Record<string, string>>
  readonly directory?: string
  /** Where its answer is; its output unless named. The other one is dropped. */
  readonly answersOn?: 'stderr'
  /** What it is sent. Its input then stays open until it has answered. */
  readonly input?: string
  /** Ends the question for a caller who left. */
  readonly signal?: AbortSignal
  readonly answerMs?: number
}

/** @param environment Variables of the connection.
 * @returns The whole environment its command is started in from here.
 */
function environmentOf(environment: Readonly<Record<string, string>>): Record<string, string> {
  const own = Object.fromEntries(inherited.flatMap((name) => {
    const value = process.env[name]
    return value === undefined ? [] : [[name, value]]
  }))
  return { ...own, ...environment }
}

/** @param group A process group started here.
 * @param signal The signal, or 0 to only look.
 * @returns Whether any of its processes was there to get it.
 */
function signalGroup(group: number, signal: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(-group, signal)
  } catch {
    // None is left, or none that may be signalled.
    return false
  }
}

/** Ends every process of a group. Once the group was seen empty its number may be another one's, so it is not used again.
 * @param group A process group started here.
 */
async function endGroup(group: number): Promise<void> {
  signalGroup(group, 'SIGTERM')
  for (let waited = 0; waited < graceMs; waited += pollMs) {
    await delay(pollMs)
    if (!signalGroup(group, 0)) return
  }
  signalGroup(group, 'SIGKILL')
}

/** @param child A command that has answered.
 * @param group Its process group.
 */
async function letLeave(child: ChildProcess, group: number): Promise<void> {
  const isLeft = () => child.exitCode !== null || child.signalCode !== null
  child.stdin?.end()
  // What it still prints must not hold up its end.
  child.stdout?.resume()
  child.stderr?.resume()
  for (let waited = 0; waited < leaveMs && !isLeft(); waited += pollMs) await delay(pollMs)
  if (!isLeft()) await endGroup(group)
}

/** Starts the command as a process group of its own: a launcher may keep Claude Code as a child and pass no signal on, and
 * that child would hold the output open for good. Nothing here waits for the output to close once the time is over.
 * @param line The command and its arguments.
 * @param question How it is started.
 * @param read Takes the answer from its output.
 * @returns The answer.
 * @throws When it does not start, gives no answer in time, or the caller left.
 */
export async function askCommand<T>(
  line: readonly string[], question: Question,
  read: (output: Readable) => Promise<T>,
): Promise<T> {
  const { environment, directory, answersOn, input, signal, answerMs = longestAnswerMs } = question
  signal?.throwIfAborted()
  const [command = '', ...rest] = line
  const child = spawn(command, rest, {
    ...(directory === undefined ? {} : { cwd: directory }), env: environmentOf(environment), detached: true, stdio: ['pipe', 'pipe', 'pipe'],
  })
  const [output, other] = answersOn === 'stderr' ? [child.stderr, child.stdout] : [child.stdout, child.stderr]
  // Read all the same, or the command would wait for that once there is much of it.
  other.resume()
  // It may be gone before it has read the question, which the missing answer tells.
  child.stdin.on('error', () => {})
  // Waited for below while the question is open; one after that concerns nobody.
  child.on('error', () => {})
  if (input === undefined) child.stdin.end()
  else child.stdin.write(input)
  const settled = new AbortController()
  const over = async (): Promise<never> => {
    await delay(answerMs, undefined, { signal: AbortSignal.any([settled.signal, ...(signal ? [signal] : [])]) }).catch(() => {})
    signal?.throwIfAborted()
    throw /* plain-error: The adapter reports it as the reason. */ new Error('The command of this model provider did not answer in time')
  }
  const failed = async (): Promise<never> => {
    const [error] = await once(child, 'error', { signal: settled.signal }) as [Error]
    throw error
  }
  try {
    const answer = await Promise.race([read(output), over(), failed()])
    if (child.pid !== undefined) void letLeave(child, child.pid)
    return answer
  } catch (error) {
    output.destroy()
    other.destroy()
    if (child.pid !== undefined) void endGroup(child.pid)
    throw error
  } finally {
    settled.abort()
  }
}
