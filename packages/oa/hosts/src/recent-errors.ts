/** The Host's last errors, told without anything they quote. */
import type { Message } from '@deepseek-ai/cordis'

/** The newest errors told. */
const TOLD_ERRORS = 20
/** Folders kept before a file's name: enough to tell which package it is in. */
const TOLD_PATH_PARTS = 5
/** A code or class name; anything else in its place may be a sentence. */
const CODE = /^[A-Za-z][\w./-]{0,63}$/u
/** Marks the frames of Node's own code. */
const NODE_ITSELF = 'node:'
const FRAME = /^\s+at .*?((?:[A-Za-z]:)?[\\/][^():]*):(\d+):\d+\)?$/u

/** The code of a coded error, else its class. */
function codeOf(error: Error): string {
  const code = 'code' in error && typeof error.code === 'string' ? error.code : error.name
  return CODE.test(code) ? code : 'Error'
}

/** Where the error was made: the end of the first path of its stack that is not Node's own. */
function placeOf({ stack = '', message }: Error, homeFolder: string): string | undefined {
  // The message stands over the frames and may hold lines that look like them.
  const start = stack.indexOf(message)
  if (start < 0) return undefined
  const frame = stack.slice(start + message.length).split('\n').filter(line => !line.includes(NODE_ITSELF))
    .map(line => FRAME.exec(line)).find(match => match !== null)
  const [, path, line] = frame ?? []
  if (path === undefined || line === undefined) return undefined
  const parts = path.replace(homeFolder, '~').split(/[\\/]/u)
  return `${parts.slice(-TOLD_PATH_PARTS).join('/')}:${line}`
}

/**
 * Tell the newest warnings and errors of a log.
 * @param log - the records, oldest first.
 * @param homeFolder - the user's home, which carries the user's name.
 * @returns a line for each: when, how bad, which plugin, and the code and place of the error it was about.
 */
export function recentErrors(log: readonly Message[], homeFolder: string): readonly string[] {
  const errorOf = ({ args }: Message): unknown => args.find(argument => argument instanceof Error)
  // A warning in words alone could only be told by its plugin, which helps nobody.
  const told = log.filter(record => record.type === 'error' || (record.type === 'warn' && errorOf(record) !== undefined))
  return told.slice(-TOLD_ERRORS).map((record) => {
    const { ts, type, name } = record
    const error = errorOf(record)
    const about = error instanceof Error ? [codeOf(error), placeOf(error, homeFolder)] : []
    return [new Date(ts).toISOString(), type, name, ...about].filter(part => part !== undefined).join(' ')
  })
}
