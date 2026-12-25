/** Which role a new conversation would begin with. This is the only place where that is decided. */
import type { RoleAssignment, RoleId, RoleSeat, RoleState } from '@openatelier/agent-contracts/roles'

/** Where the answer comes from. */
export type RoleSource =
  | { readonly kind: 'default' }
  /** Set for the seat, or for the CLI of it; in a directory, or, with none, for all of them. */
  | { readonly kind: 'set'; readonly directory?: string; readonly seat: RoleSeat }

/** A role and why it is that one. */
export interface RoleChoice { readonly roleId: RoleId; readonly source: RoleSource }

/** What the user set. */
export type RoleRules = Pick<RoleState, 'defaultRoleId' | 'assignments' | 'directories'>

/**
 * Tell whether two seats are the same.
 * @param left One.
 * @param right The other.
 * @returns Whether they are.
 */
export function isSameSeat(left: RoleSeat, right: RoleSeat): boolean {
  return left.cliId === right.cliId && left.providerId === right.providerId
}

/**
 * Everything set that applies, the nearest first: the directory comes before what is set for all, however exact that is;
 * within either the provider comes before its CLI.
 */
function applying({ assignments, directories }: RoleRules, directory: string | undefined, seat: RoleSeat): RoleChoice[] {
  const seats: readonly RoleSeat[] = seat.providerId === undefined ? [seat] : [seat, { cliId: seat.cliId }]
  const layers: readonly (readonly [string | undefined, readonly RoleAssignment[]])[] = [
    ...directories.filter(({ path }) => path === directory).map(entry => [entry.path, entry.assignments] as const),
    [undefined, assignments],
  ]
  return layers.flatMap(([path, set]) => seats.flatMap((wanted) => {
    const found = set.find(assignment => isSameSeat(assignment, wanted))
    if (found === undefined) return []
    const source: RoleSource = { kind: 'set', ...path === undefined ? {} : { directory: path }, seat: wanted }
    return [{ roleId: found.roleId, source }]
  }))
}

/** What is known of one seat in one place. */
export interface SeatRole {
  /** The role a new conversation begins with. */
  readonly choice: RoleChoice
  /** The one it would be if nothing were set at this very seat and place. */
  readonly followed: RoleChoice
  /** It is set right here. */
  readonly isOwn: boolean
}

/**
 * Find the role of a seat.
 * @param rules What the user set.
 * @param directory The directory whose own settings count; undefined for what holds everywhere.
 * @param seat The CLI, or one provider of it.
 * @returns The role, and what it would be otherwise.
 */
export function roleOfSeat(rules: RoleRules, directory: string | undefined, seat: RoleSeat): SeatRole {
  const byDefault: RoleChoice = { roleId: rules.defaultRoleId, source: { kind: 'default' } }
  const choices = applying(rules, directory, seat)
  const isHere = ({ source }: RoleChoice): boolean => (
    source.kind === 'set' && source.directory === directory && isSameSeat(source.seat, seat)
  )
  return {
    choice: choices[0] ?? byDefault, followed: choices.find(choice => !isHere(choice)) ?? byDefault, isOwn: choices.some(isHere),
  }
}
