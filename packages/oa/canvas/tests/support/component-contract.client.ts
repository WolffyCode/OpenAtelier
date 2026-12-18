/**
 * The component contract test (0310 §2.6, scheme §3.9): every component plugin runs it against its type. 1a checks what
 * 1a has: a state survives the JSON round trip of storage unchanged, `identity` is stable across it, `accepts` gives a
 * valid state for the targets it takes and `undefined` for the ones it does not, closing a grid tab while the kind's
 * `start` runs leaves no component and no card behind, and states as storage really wrote them hold no DSH resource address and no
 * temporary handle.
 *
 * It is a test helper, not a package entry: other packages' tests import this file by its path.
 * @module
 */
import { describe, expect, it } from 'vitest'
import type { HostId } from '@openatelier/hosts/client/contract'
import type {
  CanvasComponentStateMap, CanvasComponentType, CanvasSceneMap, ComponentKind, SceneKind, SceneRequest,
} from '../../src/contract.ts'
import { canvasHarness, settle } from './canvas-harness.client.ts'

/** The samples a kind is checked with. */
export interface ComponentContractFixtures<K extends ComponentKind> {
  /** Valid states of the kind. */
  readonly states: readonly CanvasComponentStateMap[K][]
  /** Scene requests the kind must accept. */
  readonly accepted?: readonly SceneRequest[]
  /** Scene requests the kind must decline. */
  readonly declined?: readonly SceneRequest[]
  /** Component `state` fields as real persistence wrote them, read back from storage. */
  readonly persisted?: readonly unknown[]
}

/**
 * What must never be stored in a component state. A `dsh-resource://` address is bound to one session's resolver, and a
 * `blob:` URL dies with the page that made it, so neither can be opened again after a restart.
 */
const UNSTORABLE = [/dsh-resource:\/\//u, /\bblob:/u]

function roundTrip(state: unknown): unknown {
  const stored: unknown = JSON.parse(JSON.stringify(state))
  return stored
}

/** JSON with object keys sorted, so two states compare by content and not by key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (inner === null || typeof inner !== 'object' || Array.isArray(inner)) return inner
    return Object.fromEntries(Object.entries(inner).sort(([left], [right]) => left.localeCompare(right)))
  })
}

// A scene and its target taken apart from a request stay paired only through one type parameter (as in the registry).
function acceptedFor<K extends ComponentKind, S extends SceneKind>(
  type: CanvasComponentType<K>, scene: S, target: CanvasSceneMap[S], host: HostId | undefined,
): unknown {
  return type.accepts?.[scene]?.(target, host)
}

function acceptedState<K extends ComponentKind>(type: CanvasComponentType<K>, request: SceneRequest): unknown {
  return acceptedFor(type, request.scene, request.target, request.host)
}

/**
 * The contract rules a type breaks, without the test framework, so the checker itself can be tested against broken
 * types. Closing a tab while it is made needs a canvas and is checked by {@link abandonedStartLeavesNothing}.
 * @param type - the component type.
 * @param fixtures - its samples.
 * @returns one line per broken rule; empty when the type keeps them all.
 */
export function componentContractProblems<K extends ComponentKind>(
  type: CanvasComponentType<K>, fixtures: ComponentContractFixtures<K>,
): string[] {
  const problems: string[] = []
  for (const state of fixtures.states) {
    const parsed = type.state.safeParse(roundTrip(state))
    if (!parsed.success || canonical(roundTrip(parsed.data)) !== canonical(roundTrip(state))) {
      problems.push(`state changes on a storage round trip: ${canonical(state)}`)
      continue
    }
    if (type.identity !== undefined && type.identity(state) !== type.identity(parsed.data)) {
      problems.push(`identity changes on a storage round trip: ${canonical(state)}`)
    }
  }
  for (const request of fixtures.accepted ?? []) {
    const state = acceptedState(type, request)
    if (state === undefined || !type.state.safeParse(state).success) problems.push(`accepts gives no valid state for ${canonical(request)}`)
  }
  for (const request of fixtures.declined ?? []) {
    if (acceptedState(type, request) !== undefined) problems.push(`accepts takes ${canonical(request)}, which it must decline`)
  }
  for (const sample of fixtures.persisted ?? []) {
    const text = canonical(sample)
    if (UNSTORABLE.some(pattern => pattern.test(text))) problems.push(`persisted state holds a resource address or a temporary handle: ${text}`)
    if (!type.state.safeParse(sample).success) problems.push(`persisted state no longer parses: ${text}`)
  }
  return problems
}

/**
 * Whether closing a grid tab while the kind's `start` makes its content leaves nothing behind: its card closes as
 * closing a card does, keeping the grid tab, and what `start` gives after its tab was closed is dropped.
 * @param type - the component type; a kind without `start` is never made from a grid and passes.
 * @returns true when nothing is left.
 */
export async function abandonedStartLeavesNothing<K extends ComponentKind>(type: CanvasComponentType<K>): Promise<boolean> {
  const { start } = type
  if (start === undefined) return true
  const gate = Promise.withResolvers<undefined>()
  const harness = canvasHarness()
  harness.model.registerType({ ...type, start: async (context) => {
    await gate.promise
    return start(context)
  } })
  const grid = await harness.model.createCard({ userInitiated: true })
  if (grid.status !== 'opened') throw new Error('component contract: could not open a grid card')
  const turning = harness.model.convertGrid(grid.componentId, type.kind)
  await settle()
  const tab = harness.model.drawn.getSnapshot().flatMap(card => card.tabs).find(item => item.kind === 'placeholder')
  if (tab?.kind !== 'placeholder') throw new Error('component contract: the grid tab was never turned')
  await harness.model.close(tab.placeholder.id)
  gate.resolve(undefined)
  const result = await turning
  await settle()
  const records = harness.records.getSnapshot()
  const isMadeKindStored = [...records.components.values()].some(component => component.kind === type.kind)
  return result.status === 'cancelled'
    && !isMadeKindStored
    && [...records.cards.values()].every(card => card.status === 'closed')
}

/**
 * Run the component contract as tests of the calling file.
 * @param type - the component type.
 * @param fixtures - its samples.
 */
export function describeComponentContract<K extends ComponentKind>(
  type: CanvasComponentType<K>, fixtures: ComponentContractFixtures<K>,
): void {
  describe(`component contract: ${type.implementation}`, () => {
    it('keeps its state and identity through storage, accepts what it should, and stores no resource address', () => {
      expect(componentContractProblems(type, fixtures)).toEqual([])
    })
    it('leaves nothing behind when its tab is closed while it is made', async () => {
      expect(await abandonedStartLeavesNothing(type)).toBe(true)
    })
  })
}
