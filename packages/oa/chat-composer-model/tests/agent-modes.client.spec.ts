/** An agent's modes in the picker: called by their level, and the one the agent says it is in. */
import type { AgentEntry, ConfigOption, SessionEntry } from '@openatelier/agent-contracts/public'
import { expect, it } from 'vitest'
import { runningChoice, runningCli, type Wording } from '../src/agent-catalog.ts'

const entry = {
  id: 'one', label: 'One', availability: 'ready', login: 'unknown', suppliers: [], defaults: { modeId: 'ask' },
  modes: [
    { id: 'ask', label: 'Raw ask', description: '', standing: { level: 'ask-always', practice: 'asks-before-changes' }, unattended: false },
    { id: 'judge', label: 'Raw judge', description: '', standing: { level: 'reviewed', practice: 'model-reviews' }, unattended: true },
    { id: 'free', label: 'Raw free', description: '', standing: { level: 'never-ask', practice: 'unrestricted' }, unattended: true },
    { id: 'later', label: 'Raw later', description: 'Of a later release', unattended: true },
  ],
} as unknown as AgentEntry
const wording: Wording = {
  problemOf: () => undefined, supplierProblemOf: () => undefined,
  modeWords: ({ standing, label, description }) => ({ label: standing?.level ?? label, detail: standing?.practice ?? description }),
}
const session = { agentId: 'one', modeId: 'ask', actions: ['configure'] } as unknown as SessionEntry
const inMode = (currentValue: string): ConfigOption[] => [
  { id: 'mode', name: 'Mode', description: '', category: 'mode', type: 'select', currentValue, options: [] },
]

it('calls modes by their level with what the agent does, and has those that may not ask confirmed', () => {
  const { modes } = runningCli(entry, session, inMode('ask'), wording)
  const shown = modes.map(({ id, label, detail, dangerous, requiresConfirmation }) => [id, label, detail, dangerous, requiresConfirmation])
  expect(shown).toEqual([
    ['ask', 'ask-always', 'asks-before-changes', false, false], ['judge', 'reviewed', 'model-reviews', false, true],
    ['free', 'never-ask', 'unrestricted', true, true], ['later', 'Raw later', 'Of a later release', true, true],
  ])
})

it('shows the mode the agent says it is in over the one the list has, and one that is no longer offered', () => {
  expect(runningChoice(session, inMode('judge'), undefined).modeId).toBe('judge')
  const gone = runningCli(entry, session, inMode('gone'), wording)
  expect(gone.modes.at(-1)).toMatchObject({ id: 'gone', label: 'gone', dangerous: true, requiresConfirmation: true })
})
