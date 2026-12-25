/**
 * What the Agent presets pages and their Host half say to each other.
 * @module @openatelier/settings-roles/types
 */
import type { RoleSeat } from '@openatelier/agent-contracts/roles'
import type { SeatRole } from '@openatelier/agent-directory/role-choice'

/** A CLI, or one model provider of it, with the role a new conversation on it begins with. */
export interface ShownSeat extends RoleSeat, SeatRole {}

/** Something a repository brings, which agents find there by themselves. */
export interface RepositoryItem {
  /** Names it within the repository. */
  readonly id: string
  readonly kind: 'skill' | 'mcp' | 'agent'
  readonly name: string
  readonly description: string
  /** The user does not want it in this directory. */
  readonly isLeftOut: boolean
  /** Of an MCP server: what it runs or reaches, with keys masked, and what the user agrees to with it. */
  readonly run?: { readonly command: string; readonly fingerprint: string; readonly isAgreed: boolean }
}

/** One directory conversations are in, or that the user added. */
export interface ShownDirectory {
  /** Absolute. */
  readonly path: string
  /** With `~` for the user's own directory. */
  readonly shownPath: string
  readonly seats: readonly ShownSeat[]
  readonly items: readonly RepositoryItem[]
}

/** Everything the pages show besides the CLIs and the roles themselves. */
export interface PresetState {
  /** Every CLI and model provider that was not removed, as it is everywhere. */
  readonly seats: readonly ShownSeat[]
  /** In the order they were added. */
  readonly directories: readonly ShownDirectory[]
  /** Where conversations in no project are. It is OpenAtelier's own directory: it is not listed, and they begin as everywhere. */
  readonly unassigned: readonly string[]
  /** Which of these a conversation belongs to, by the directory it is in. */
  readonly placeOf: Readonly<Record<string, string>>
}
