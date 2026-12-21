/** Commands after `/` that choose what a conversation runs with: a value that names one row is taken, anything else opens the list. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentSessionsService } from '@openatelier/chat-agent-sessions/client/service'
import type { Item } from './types.ts'
import type { Surface } from './surface.ts'

function named(rows: readonly Item[], wanted: string): Item | undefined {
  const text = wanted.trim().toLowerCase()
  if (text === '') return undefined
  const exact = rows.find(row => row.id.toLowerCase() === text || row.label.toLowerCase() === text)
  if (exact !== undefined) return exact
  const close = rows.filter(row => row.label.toLowerCase().includes(text) || row.id.toLowerCase().includes(text))
  return close.length === 1 ? close[0] : undefined
}

/**
 * Open a list once the command is done: the composer then takes the keyboard back, which closes any list open before.
 */
function openAfterCommand(surface: Surface, open: () => void): void {
  const openOnceEditable = (): boolean => {
    if (!surface.getSnapshot().canEdit) return false
    requestAnimationFrame(open)
    return true
  }
  if (openOnceEditable()) return
  const stop = surface.subscribe(() => { if (openOnceEditable()) stop() })
}

/**
 * Carry out the commands of the pickers.
 * @param agentSessions - offers the commands.
 * @param surfaceOf - the composer the user last had for a conversation.
 * @returns the disposer.
 */
export function pickerCommands(agentSessions: AgentSessionsService, surfaceOf: (session: SessionId) => Surface | undefined): () => void {
  const pick = (column: 'model' | 'strength') => (session: SessionId, input: string): void => {
    const surface = surfaceOf(session)
    if (surface === undefined) return
    surface.open(column)
    const row = named(surface.getSnapshot().picker?.rows[column] ?? [], input)
    if (row !== undefined) surface.pick(column, row.id, false)
    surface.close()
    if (row === undefined) openAfterCommand(surface, () => { surface.open(column) })
  }
  const stops = [
    agentSessions.onCommand('model', pick('model')),
    agentSessions.onCommand('effort', pick('strength')),
    agentSessions.onCommand('mode', (session, input) => {
      const surface = surfaceOf(session)
      if (surface === undefined) return
      const { modes } = surface.getSnapshot()
      const mode = modes.find(entry => entry.id === named(modes, input)?.id)
      // A mode that acts without asking is confirmed first, which its own menu does.
      if (mode === undefined || mode.requiresConfirmation) openAfterCommand(surface, () => { surface.showModes(true) })
      else surface.selectMode(mode.id)
    }),
  ]
  return () => { for (const stop of stops) stop() }
}
