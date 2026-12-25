/** Only the host supplies the command. No shell evaluates arguments from a card. */
import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Row } from '@openatelier/agent-contracts/public'
import type { Binding } from './index-store.ts'
import { failure } from './failures.ts'

interface Invocation { program: string; args: string[]; directory: string }
const runners = new Set(['vitest','jest'])

/** Accept a literal test invocation, optionally after changing directory.
 * @param command - recorded invocation.
 * @returns program and literal arguments, or nothing for compound shell syntax.
 */
export function testInvocation(command: string): Invocation | undefined {
  const line = /^(?:cd +([a-zA-Z0-9_./-]+) +&& +)?([a-zA-Z0-9_@./:= -]+)$/u.exec(command)
  if (!line || line[0] !== command) return undefined
  const [program,...args] = (line[2] ?? '').trim().split(/ +/u)
  if (!program) return undefined
  const words = [program,...args]
  if (['pnpm','npm','yarn','bun'].includes(program)) {
    words.shift()
    if (words[0] === 'run' || words[0] === 'exec') words.shift()
    if (words[0] !== 'test' && !runners.has(words[0] ?? '')) return undefined
  } else if (!runners.has(program)) return undefined
  const unsafe = /^(?:--watch|--update|-u|--config|--globalSetup|--setupFiles|--require|--exec|--prefix|--cwd|-C)/u
  if (args.some(arg => unsafe.test(arg))) return undefined
  return { program,args,directory:line[1] ?? '.' }
}

/** The host keeps only runnable calls from the current conversation page. */
export class RecordedTests {
  private readonly seen = new Map<string, Map<string, Invocation>>()
  private readonly running = new Set<string>()

  /** Remember completed commands. @param id - session. @param rows - trusted provider rows. @param replace - new baseline. */
  observe(id: string, rows: readonly Row[], replace = false): void {
    const calls = this.seen.get(id) ?? new Map<string, Invocation>()
    if (replace) calls.clear()
    for (const { item } of rows) {
      if (item.kind !== 'update') continue
      const u = item.update
      if (u.sessionUpdate !== 'tool_call' && u.sessionUpdate !== 'tool_call_update') continue
      calls.delete(u.toolCallId)
      if (u.detail.kind !== 'exec' || u.parentToolCallId || u.outcome || !u.output) continue
      if (u.status !== 'completed' && u.status !== 'failed') continue
      const call = testInvocation(u.detail.command)
      if (!call) continue
      const directory = u.detail.cwd ? resolve(u.detail.cwd,call.directory) : call.directory
      calls.set(u.toolCallId, { ...call,directory })
    }
    this.seen.set(id,calls)
  }

  /** Recheck authority and location for both preview and execution.
   * @param binding - live session record.
   * @param callId - recorded call.
   * @param execute - false only probes eligibility.
   * @param signal - abort the invocation when its view goes away.
   * @returns null if unavailable, empty text for a successful probe or bounded test output.
   */
  async replay(binding: Binding, callId: string, execute: boolean, signal: AbortSignal): Promise<string | null> {
    const unrestricted = (binding.agentId === 'codex' && binding.modeId === 'full-access')
      || (['claude-code', 'reclaude'].includes(binding.agentId) && binding.modeId === 'bypassPermissions')
    const calls = this.seen.get(binding.id)
    const call = calls?.get(callId)
    if (!unrestricted || binding.archived || !call || binding.status !== 'idle') return null
    const root = await realpath(binding.cwd)
    const cwd = await realpath(resolve(root,call.directory))
    const rel = relative(root,cwd)
    if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return null
    if (!execute) return ''
    const key = JSON.stringify([binding.id,callId])
    if (signal.aborted || this.running.has(key) || calls?.get(callId) !== call) throw failure('busy')
    this.running.add(key)
    try {
      return await new Promise<string>((resolveOutput,reject) => {
        const child = execFile(call.program,call.args,{
          cwd,signal,timeout:300000,maxBuffer:1_000_000,encoding:'utf8',
          env:{ PATH:process.env.PATH, HOME:process.env.HOME, LANG:process.env.LANG, TMPDIR:process.env.TMPDIR },
        }, (error, stdout, stderr) => {
          if (error && typeof error.code !== 'number') { reject(failure('unsupported')); return }
          const result = [stdout,stderr].filter(Boolean).join('\n')
          if (result.length > 1_000_000) reject(failure('invalid'))
          else resolveOutput(result)
        })
        child.stdin?.end()
      })
    } finally { this.running.delete(key) }
  }
}
