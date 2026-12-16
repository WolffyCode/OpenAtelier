/**
 * The component contract test (0310 §2.6, scheme §3.9): every component plugin runs it against its type. 1a checks what
 * 1a has: a state survives the JSON round trip of storage unchanged, `identity` is stable across it, `accepts` gives a
 * valid state for the targets it takes and `undefined` for the ones it does not, cancelling the create view leaves no
 * component and no card behind, and states as storage really wrote them hold no DSH resource address and no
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
import type { CanvasModel } from '../../src/client/canvas-model.ts'
import { createOccurrence } from '../../src/client/occurrences.ts'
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
  return JSON.parse(JSON.stringify(state)) as unknown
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
 * types. Cancelling the create view needs a canvas and is checked by {@link cancelLeavesNothing}.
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

/** Cancel the create view of the one placeholder on the canvas, the way the view itself does it. */
async function cancelCreateView(model: CanvasModel): Promise<void> {
  await settle()
  const placeholder = model.drawn.getSnapshot().flatMap(card => card.tabs).find(tab => tab.kind === 'placeholder')
  if (placeholder?.kind !== 'placeholder') throw new Error('component contract: the create view never opened')
  createOccurrence(placeholder.placeholder, model).getSnapshot().cancel()
}

/**
 * Whether cancelling the kind's create view leaves nothing behind: in an existing empty card the card stays and stays
 * empty; a card opened for the new component goes with it.
 * @param type - the component type; a kind without `create` has no create view and passes.
 * @returns true when nothing is left.
 */
export async function cancelLeavesNothing<K extends ComponentKind>(type: CanvasComponentType<K>): Promise<boolean> {
  if (type.create === undefined) return true
  const harness = canvasHarness({ createViews: [type.implementation] })
  harness.model.registerType(type)
  const empty = await harness.model.createCard({ userInitiated: true })
  if (empty.status !== 'empty-card') throw new Error('component contract: could not create an empty card')
  const intoEmpty = harness.model.addCreated(empty.cardId, type.kind)
  await cancelCreateView(harness.model)
  const intoNew = harness.model.createCard({ first: { kind: type.kind, mode: 'create' }, userInitiated: true })
  await cancelCreateView(harness.model)
  const results = [await intoEmpty, await intoNew]
  await settle()
  const records = harness.records.getSnapshot()
  return results.every(result => result.status === 'cancelled')
    && records.components.size === 0
    && records.cards.size === 1 && records.cards.get(empty.cardId)?.status === 'open'
    && harness.model.drawn.getSnapshot().every(card => card.tabs.length === 0)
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
    it('leaves nothing behind when its create view is cancelled', async () => {
      expect(await cancelLeavesNothing(type)).toBe(true)
    })
  })
}
