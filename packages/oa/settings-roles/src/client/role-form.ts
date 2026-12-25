/** A role as it is filled in, and what it carries. @module */
import type { McpServerId, PluginId, SkillId } from '@openatelier/agent-contracts/extensions'
import type { RoleCarries, RoleId, RoleInput, RolePicture } from '@openatelier/agent-contracts/roles'
import type { Thing } from '@openatelier/agent-market/client/contract'

/** What is wrong with the name. */
export type NameFault = 'missing' | 'taken'

/** The part of a role the user fills in. */
export interface RoleDraft extends RoleCarries {
  readonly name: string
  readonly description: string
  readonly prompt: string
}

/** A role on its page. */
export interface RoleForm {
  /** Undefined for a new one. */
  readonly roleId: RoleId | undefined
  readonly picture: RolePicture | undefined
  readonly draft: RoleDraft
  /** What it carried as the page was opened, which settles the order of the lists and what the user has just added. */
  readonly begun: RoleCarries
  readonly isChanged: boolean
  readonly fault: NameFault | undefined
  readonly isSaving: boolean
  /** Why it was not saved. */
  readonly failure: string | undefined
}

/** A role that carries and says nothing. */
export const BLANK: RoleDraft = { name: '', description: '', prompt: '', skillIds: [], mcpServerIds: [], pluginIds: [] }

/**
 * Begin to fill in a role.
 * @param roleId - the role; undefined for a new one.
 * @param draft - what it says and carries.
 * @param picture - its drawing.
 * @returns the form.
 */
export function openForm(roleId: RoleId | undefined, draft: RoleDraft, picture?: RolePicture): RoleForm {
  return { roleId, picture, draft, begun: draft, isChanged: false, fault: undefined, isSaving: false, failure: undefined }
}

/** @param carries - what a role carries. @returns the ids of all of it. */
export function idsOf({ skillIds, mcpServerIds, pluginIds }: RoleCarries): readonly string[] {
  return [...skillIds, ...mcpServerIds, ...pluginIds]
}

/** @param carries - what a role carries. @param things - what is on the Host. @returns the things it carries. */
export function carriedOf(carries: RoleCarries, things: readonly Thing[]): readonly Thing[] {
  const ids = idsOf(carries)
  return things.filter(({ added }) => added !== undefined && ids.includes(added.id))
}

function flipped<Id extends string>(ids: readonly Id[], id: string): readonly Id[] {
  return ids.some(known => known === id) ? ids.filter(known => known !== id) : [...ids, id as Id]
}

/**
 * Have a role carry something, or no longer.
 * @param carries - what it carries.
 * @param thing - what is turned on or off.
 * @returns what it carries then.
 */
export function withThing(carries: RoleCarries, { kind, added }: Thing): RoleCarries {
  const { skillIds, mcpServerIds, pluginIds } = carries
  if (added === undefined) return carries
  switch (kind) {
    case 'skill': return { skillIds: flipped<SkillId>(skillIds, added.id), mcpServerIds, pluginIds }
    case 'mcp': return { skillIds, mcpServerIds: flipped<McpServerId>(mcpServerIds, added.id), pluginIds }
    case 'plugin': return { skillIds, mcpServerIds, pluginIds: flipped<PluginId>(pluginIds, added.id) }
  }
}

/**
 * Put what a role carried at first before the others, so that nothing moves while it is turned on and off.
 * @param things - what is on the Host.
 * @param begun - what the role carried at first.
 * @returns the things in the order they are listed.
 */
export function inOrder(things: readonly Thing[], begun: RoleCarries): readonly Thing[] {
  const ids = idsOf(begun)
  const wasCarried = ({ added }: Thing): boolean => added !== undefined && ids.includes(added.id)
  return [...things.filter(wasCarried), ...things.filter(thing => !wasCarried(thing))]
}

/** @param form - a role as it is filled in. @returns what the Host is sent. */
export function inputOf({ roleId, picture, draft }: RoleForm): RoleInput {
  return { ...draft, ...roleId === undefined ? {} : { id: roleId }, ...picture === undefined ? {} : { picture } }
}
