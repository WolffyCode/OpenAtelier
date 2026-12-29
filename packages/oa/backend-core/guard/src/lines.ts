import type { Readable } from 'node:stream'

/** JSON strings can contain Unicode line separators. Only an LF byte ends a frame. */
export function readLines(input: Readable, receive: (line: string) => void) {
  let pending = ''
  input.setEncoding('utf8')
  input.on('data', (chunk: string) => {
    let start = 0
    for (let end = chunk.indexOf('\n'); end !== -1; end = chunk.indexOf('\n', start)) {
      const line = pending + chunk.slice(start, end)
      pending = ''
      start = end + 1
      receive(line)
    }
    pending += chunk.slice(start)
  })
}
