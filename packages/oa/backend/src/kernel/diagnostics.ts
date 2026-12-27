/** Startup diagnostics omit structured payloads, which may contain private connection details. */
import { closeSync, fstatSync, openSync, readSync, constants } from 'node:fs'
import { join } from 'node:path'
import { proseWithoutKeys } from '@openatelier/backend-contract'
import { isObject, parseObject } from './json.ts'
import { approvedPlugin } from './private-server.ts'

const messageLimit = 5

/** @param tail Recent daemon log lines, possibly starting or ending in a partial line.
 * @returns Last complete log messages, excluding the unbundled built-ins that the server always probes.
 */
export function failureMessages(tail: string): string[] {
  const messages: string[] = []
  for (const line of tail.split('\n')) {
    if (!line.startsWith('{')) continue
    let entry
    try {
      entry = parseObject(line)
    } catch (error) {
      if (error instanceof SyntaxError) continue
      throw error
    }
    if (!entry || typeof entry.msg !== 'string') continue
    if (entry.module === 'plugin-service' && entry.msg === 'Failed to start built-in plugin' &&
        typeof entry.pluginId === 'string' && entry.pluginId !== approvedPlugin && isObject(entry.err) &&
        typeof entry.err.message === 'string' && entry.err.message.startsWith('Plugin manifest is missing: ')) continue
    messages.push(proseWithoutKeys(entry.msg))
  }
  return messages.slice(-messageLimit)
}

const tailBytes = 64 * 1024

/** @param home Private daemon directory.
 * @returns Recent diagnostic messages without reading an entire log into memory.
 */
export function logTail(home: string): string[] {
  let file
  try {
    file = openSync(join(home, 'daemon.log'), constants.O_RDONLY | constants.O_NOFOLLOW)
    const stats = fstatSync(file)
    if (!stats.isFile() || stats.uid !== process.getuid?.()) return []
    const buffer = Buffer.alloc(Math.min(stats.size, tailBytes))
    const size = readSync(file, buffer, 0, buffer.length, stats.size - buffer.length)
    return failureMessages(buffer.toString('utf8', 0, size))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') process.emitWarning('Cannot read daemon diagnostics')
    return []
  } finally {
    if (file !== undefined) closeSync(file)
  }
}
