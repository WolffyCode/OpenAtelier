import type { Terminal } from '@xterm/xterm'

/** @param terminal - Only the host answers device, cursor, mode, status and color queries. */
export function silenceQueries(terminal: Terminal) {
  const parser = terminal.parser
  for (const id of [
    { final: 'c' }, { prefix: '>', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' },
    { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' },
  ]) parser.registerCsiHandler(id, () => true)
  parser.registerDcsHandler({ intermediates: '$', final: 'q' }, () => true)
  for (const id of [4, 10, 11, 12]) parser.registerOscHandler(id, data => data.split(';').includes('?'))
}
