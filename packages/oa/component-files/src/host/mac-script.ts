/**
 * The Mac's own script runner, for what only the system's frameworks can do. It needs no leave to control the Finder.
 * @module
 */
import { execFile } from 'node:child_process'

const SCRIPT_RUNNER = '/usr/bin/osascript'
const SCRIPT_TIMEOUT_MS = 60_000

/** What a script printed, and why it did not come to its end. */
export interface ScriptRun {
  readonly printed: string
  readonly failure?: unknown
}

/**
 * Runs a script. @param script - in JavaScript, with a `run`. @param args - what `run` is given.
 * @param input - what the script reads from its standard input, for more than a command line holds. @returns what came of it.
 */
export type RunScript = (script: string, args: readonly string[], input?: string) => Promise<ScriptRun>

/**
 * Run a script with the system's runner.
 * @param script - the script, in JavaScript.
 * @param args - the arguments of its `run`.
 * @param input - its standard input; empty without it.
 * @returns what it printed; it never throws.
 */
export const runMacScript: RunScript = (script, args, input = '') => new Promise((resolve) => {
  const running = execFile(SCRIPT_RUNNER, ['-l', 'JavaScript', '-e', script, ...args], { timeout: SCRIPT_TIMEOUT_MS }, (error, printed) => {
    resolve({ printed, ...error === null ? {} : { failure: error } })
  })
  // A runner that ended before it read all of it says why by itself.
  running.stdin?.on('error', () => {})
  running.stdin?.end(input)
})
