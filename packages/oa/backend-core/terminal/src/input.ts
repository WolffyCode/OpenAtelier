import { BackendError, type TerminalUp } from '@openatelier/contracts-backend'

const largestSide = 4096

/** @returns Whether a screen can have this many columns and rows. */
export function validSize(cols: unknown, rows: unknown) {
  return [cols, rows].every(side => Number.isInteger(side) && Number(side) > 0 && Number(side) <= largestSide)
}

/** The gateway does not check what is sent into an open stream. Unknown fields go no further. */
export function parseInput(value: unknown): TerminalUp {
  const message = value as TerminalUp | null
  switch (message?.type) {
    case 'text':
      if (typeof message.text === 'string') return { type: 'text', text: message.text }
      break
    case 'bytes':
      if (typeof message.bytes === 'string' && !/[^\x00-\xff]/u.test(message.bytes)) return { type: 'bytes', bytes: message.bytes }
      break
    case 'size':
      if (validSize(message.cols, message.rows)) return { type: 'size', cols: message.cols, rows: message.rows }
      break
    case 'processed':
      if (Number.isSafeInteger(message.sequence)) return { type: 'processed', sequence: message.sequence }
      break
    case 'enter':
    case 'leave':
    case 'clear': return { type: message.type }
  }
  throw new BackendError('oa:error.invalid')
}
