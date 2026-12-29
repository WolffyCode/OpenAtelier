import type { Terminal } from '@xterm/xterm'

/** @param terminal - Only the host answers device, cursor, mode, status and color queries. */
export function silenceQueries(terminal: Terminal) {
  const parser = terminal.parser
  for (const id of [
    { final: 'c' }, { prefix: '>', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' },
    { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' },
  ]) parser.registerCsiHandler(id, () => true)
  parser.registerDcsHandler({ intermediates: '$', final: 'q' }, () => true)
  // A single OSC may both set and query colors. xterm 6.0 ignores empty specs without shifting later slots.
  const setters = { 4: 'setOrReportIndexedColor', 10: 'setOrReportFgColor', 11: 'setOrReportBgColor', 12: 'setOrReportCursorColor' } as const
  type Setter = (typeof setters)[keyof typeof setters]
  const input = (terminal as Terminal & { _core: { _inputHandler: Record<Setter, (data: string) => boolean> } })._core._inputHandler
  for (const [id, setter] of Object.entries(setters)) {
    parser.registerOscHandler(Number(id), (data) => {
      const specs = data.split(';')
      if (!specs.includes('?')) return false
      return input[setter](specs.map(value => value === '?' ? '' : value).join(';'))
    })
  }
}
