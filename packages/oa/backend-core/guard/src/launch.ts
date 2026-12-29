import { spawn } from 'node:child_process'
import { writeSync } from 'node:fs'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { readLines } from './lines.ts'
import { GuardError } from './errors.ts'

export async function startup<T>(): Promise<T> {
  let input = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) input += chunk
  return JSON.parse(input)
}

export function ready(value: unknown) {
  try {
    writeSync(3, JSON.stringify(value) + '\n')
  } catch (error) {
    // The launching window is free to leave before the guard finishes opening.
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EPIPE' && code !== 'ECONNRESET') throw error
  }
}

export function launch<T>(entry: URL, options: unknown, env: NodeJS.ProcessEnv, cwd: string) {
  const child = spawn(process.execPath, [fileURLToPath(entry)], {
    cwd, env, detached: true, stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
  })
  const result = Promise.withResolvers<T>()
  const exited = new Promise<string>(resolve => child.once('exit', (code, signal) => resolve(signal ?? `退出码 ${code}`)))
  child.once('error', result.reject)
  child.stdin!.once('error', result.reject)
  child.stdin!.end(JSON.stringify(options))
  const pipe = child.stdio[3]
  if (!(pipe instanceof Readable)) throw new GuardError('无法读取启动结果')
  pipe.once('error', result.reject)
  pipe.once('close', () => result.reject(new GuardError('进程启动时退出')))
  readLines(pipe, (line) => {
    try {
      const message = JSON.parse(line)
      if (message.error) result.reject(new GuardError(message.error))
      else result.resolve(message)
    } catch {
      result.reject(new GuardError('无法读取启动结果'))
    }
  })
  const opened = result.promise.finally(() => pipe.destroy())
  return { child, opened, exited }
}
