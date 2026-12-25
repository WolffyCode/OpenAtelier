import type { RoleId } from '@openatelier/agent-contracts/roles'
import { expect, it } from 'vitest'
import { roleOfSeat, type RoleRules } from '../src/role-choice.ts'

const role = (id: string): RoleId => id as RoleId
/** The table of the design: Codex reviews, Claude's GLM writes, and Claude makes pages in shop-web. */
const rules: RoleRules = {
  defaultRoleId: role('general'),
  assignments: [{ cliId: 'codex', roleId: role('review') }, { cliId: 'claude', providerId: 'glm', roleId: role('writing') }],
  directories: [
    { path: '/shop-web', assignments: [{ cliId: 'claude', roleId: role('pages') }], leftOut: [], agreed: [] },
    { path: '/blog', assignments: [], leftOut: [], agreed: [] },
  ],
}
const work = { cliId: 'claude', providerId: 'work' }
const glm = { cliId: 'claude', providerId: 'glm' }
const codex = { cliId: 'codex', providerId: 'gateway' }

it.each([
  ['nothing set anywhere', '/blog', work, 'general'],
  ['the provider, set everywhere', '/blog', glm, 'writing'],
  ['the directory, although what holds everywhere is more exact', '/shop-web', glm, 'pages'],
  ['what holds everywhere, as the directory says nothing of it', '/shop-web', codex, 'review'],
])('goes by %s', (_why, directory, seat, expected) => {
  expect(roleOfSeat(rules, directory, seat).choice.roleId).toBe(expected)
})

it('changes only what follows the default with the default', () => {
  const changed = { ...rules, defaultRoleId: role('pages') }
  const all = (from: RoleRules) => [['/blog', work], ['/blog', glm], ['/shop-web', glm], ['/shop-web', codex]].map(([directory, seat]) => (
    roleOfSeat(from, directory as string, seat as typeof work).choice.roleId
  ))
  expect(all(rules)).toEqual(['general', 'writing', 'pages', 'review'])
  expect(all(changed)).toEqual(['pages', 'writing', 'pages', 'review'])
})

it('puts a provider before its CLI in the same place', () => {
  const both: RoleRules = { ...rules, assignments: [{ cliId: 'claude', roleId: role('review') }, ...rules.assignments], directories: [] }
  expect(roleOfSeat(both, undefined, glm).choice.roleId).toBe('writing')
  expect(roleOfSeat(both, undefined, work).choice).toEqual({ roleId: 'review', source: { kind: 'set', seat: { cliId: 'claude' } } })
})

it('says what a seat would follow if it were not set itself', () => {
  expect(roleOfSeat(rules, undefined, glm)).toMatchObject({ isOwn: true, choice: { roleId: 'writing' }, followed: { roleId: 'general', source: { kind: 'default' } } })
  // In the directory the seat follows its CLI there, not what is set for the seat everywhere.
  expect(roleOfSeat(rules, '/shop-web', glm)).toMatchObject({ isOwn: false, followed: { roleId: 'pages', source: { directory: '/shop-web' } } })
  expect(roleOfSeat(rules, '/shop-web', { cliId: 'claude' })).toMatchObject({ isOwn: true, followed: { roleId: 'general' } })
})

it('goes by what holds everywhere in a directory nothing is known of', () => {
  expect(roleOfSeat(rules, '/elsewhere', codex).choice.roleId).toBe('review')
})
