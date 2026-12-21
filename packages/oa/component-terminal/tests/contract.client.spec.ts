/**
 * The canvas's component contract for the terminal kind, as every component plugin runs it: a state survives what
 * storage does to it, and closing the tab while the kind is made leaves nothing behind. The states checked are the ones
 * the canvas itself wrote for a grid tab it turned into a terminal.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { directoryPlace, HOME_DIRECTORY } from '@deepseek-ai/dsh-api-terminal-controller/client'
import type { WebTerminalId } from '@deepseek-ai/dsh-api-terminal-controller/types'
import type { CanvasComponentType } from '@openatelier/canvas/client/contract'
import { expect, it } from 'vitest'
import { TERMINAL_KIND, type TerminalState } from '../src/client/contract.ts'
import { terminalKind } from '../src/client/kind.ts'
import { terminalStateSchema } from '../src/client/state.ts'
import { TerminalSessions } from '../src/client/sessions.ts'
import { TerminalTabs, type CanvasOfTabs, type TerminalWords } from '../src/client/tabs.ts'
import { LOCAL_HOST, canvasHarness, settle } from '../../canvas/tests/support/canvas-harness.client.ts'
import { abandonedStartLeavesNothing, componentContractProblems } from '../../canvas/tests/support/component-contract.client.ts'
import { FakeTerminalModels } from './support/fakes.client.ts'

const words: TerminalWords = {
  kind: () => 'Terminal', refusal: reason => reason, revision: { getSnapshot: () => 0, subscribe: () => () => {} },
}

/** States of terminal tabs: the home directory, a directory with spaces and Chinese in it, a directory on Windows. */
const states: readonly TerminalState[] = [
  { terminalId: brandString<WebTerminalId>('6f1c2d3e-4567-489a-abcd-ef0123456789'), place: directoryPlace(HOME_DIRECTORY) },
  { terminalId: brandString<WebTerminalId>('terminal-1'), place: directoryPlace('/users/me/工作 目录') },
  { terminalId: brandString<WebTerminalId>('terminal-2'), place: directoryPlace('C:\\Users\\me') },
]

/** The terminal kind over the canvas given, with the Host's terminal model behind it. */
function kindOver(canvas: CanvasOfTabs): { readonly kind: CanvasComponentType<typeof TERMINAL_KIND>; readonly models: FakeTerminalModels } {
  const models = new FakeTerminalModels()
  const sessions = new TerminalSessions(models)
  const trash = createSnapshotStore<readonly { readonly id: string }[]>([])
  const tabs = new TerminalTabs(sessions, canvas, trash, LOCAL_HOST, words)
  return { kind: terminalKind(tabs, () => 'Terminal'), models }
}

it('keeps its state as storage wrote it for a grid tab the canvas turned into a terminal', async () => {
  const harness = canvasHarness()
  const { kind } = kindOver(harness.model)
  harness.model.registerType(kind)
  const grid = await harness.model.createCard({ userInitiated: true })
  if (grid.status !== 'opened') throw new Error('The canvas opened no grid card')
  const turned = await harness.model.convertGrid(grid.componentId, TERMINAL_KIND)
  await settle()
  expect(turned.status).toBe('opened')
  const persisted = [...harness.records.getSnapshot().components.values()]
    .filter(component => component.kind === TERMINAL_KIND)
    .map(component => terminalStateSchema.parse(component.state))
  expect(persisted).toHaveLength(1)
  expect(persisted[0]?.place).toBe(directoryPlace(HOME_DIRECTORY))
  expect(componentContractProblems(kind, { states, persisted })).toEqual([])
})

it('leaves nothing behind when its tab is closed while the terminal is being made for it', async () => {
  const harness = canvasHarness()
  const { kind, models } = kindOver(harness.model)
  expect(await abandonedStartLeavesNothing(kind)).toBe(true)
  // The terminal started for the tab is ended, not left running with nothing to show it.
  expect(models.started).toHaveLength(1)
  await settle()
  expect(models.ended).toHaveLength(1)
})
