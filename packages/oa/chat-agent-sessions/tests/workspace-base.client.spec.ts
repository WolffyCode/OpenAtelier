import { expect, it } from 'vitest'
import {
  baseLabel, branches, branchNameFromRef, buildBranchPickerItems, changeRequests, checkoutAlternative, defaultBase,
  existingWorktrees, pickerItemToCheckoutRequest, type Base,
} from '../src/client/workspaces/base.ts'
import { workspaceLocales } from '../src/client/workspaces/locales.ts'

const status = { isGit: true, defaultBaseRef: 'refs/remotes/origin/main', currentBranch: 'feature/local' } as const
const detail = { name: 'feature/local', committerDate: 1, hasLocal: true, hasRemote: true }
const ref = 'refs/remotes/origin/feature/local'
const base: Base = { kind: 'branch', ref, name: detail.name, action: 'checkout' }

it('branches from the full default ref, or the current local ref for a fork or a missing default', () => {
  expect(defaultBase(status, false)?.ref).toBe(status.defaultBaseRef)
  expect(defaultBase(status, true)?.ref).toBe('refs/heads/feature/local')
  expect(defaultBase({ ...status, defaultBaseRef: null }, false)?.ref).toBe('refs/heads/feature/local')
  expect(defaultBase({ ...status, currentBranch: null }, true)).toBeUndefined()
  expect(defaultBase({ isGit: false, currentBranch: null }, false)).toBeUndefined()
  expect(branchNameFromRef('refs/remotes/upstream/topic/ref')).toBe('topic/ref')
  expect(baseLabel({ ...base, action: 'branch-off' }, workspaceLocales.zh)).toBe('从 feature/local 开新分支')
})

it('keeps origin first, folds equal refs and separates unknown or divergent pairs', () => {
  expect(buildBranchPickerItems([{ ...detail, localAhead: 0, localBehind: 0 }]).map(item => item.ref)).toEqual([ref])
  const rows = buildBranchPickerItems([{ ...detail, localAhead: 1, localBehind: 2 }])
  expect(rows.map(item => item.ref)).toEqual([ref, 'refs/heads/feature/local'])
  expect(rows[1]).toMatchObject({ distinguishLocal: true, divergence: { ahead: 1, behind: 2 } })
  expect(buildBranchPickerItems([detail])).toHaveLength(2)
  expect(buildBranchPickerItems([{ ...detail, hasRemote: false }])[0]?.ref).toBe('refs/heads/feature/local')
  expect(buildBranchPickerItems([{ ...detail, hasLocal: false }])[0]?.ref).toBe(ref)
  expect(pickerItemToCheckoutRequest(base)).toEqual({ action: 'checkout', refName: 'feature/local' })
  expect(pickerItemToCheckoutRequest({ ...base, action: 'branch-off' })).toEqual({ action: 'branch-off', refName: ref })
})

it('separates loading, empty, auth failure and the original search error', () => {
  const empty = { error: null, requestId: 'req', items: [], branches: [] }
  expect(branches()).toEqual({ kind: 'searching' })
  expect(branches(empty)).toEqual({ kind: 'ready', items: [] })
  expect(branches({ ...empty, error: 'failed' })).toEqual({ kind: 'error', message: 'failed' })
  expect(changeRequests()).toEqual({ kind: 'searching' })
  expect(changeRequests({ ...empty, authState: 'cli_missing' })).toEqual({ kind: 'auth', reason: 'cli_missing' })
  expect(changeRequests({ ...empty, error: 'failed' })).toEqual({ kind: 'error', message: 'failed' })
})

it('keeps only change requests with a head and sends the forge-neutral source', () => {
  const change = { kind: 'change_request', forge: 'gitlab', number: 12, title: 'Fix', headRefName: ' topic ', projectPath: 'a/b' }
  const result = changeRequests({
    items: [change, { ...change, headRefName: ' ' }, { ...change, kind: 'issue' }, null],
    authState: 'authenticated', error: null, requestId: 'req',
  })
  if (result.kind !== 'ready' || !result.items[0]) throw new Error('Missing request')
  expect(result.items).toHaveLength(1)
  expect(pickerItemToCheckoutRequest(result.items[0])).toEqual({
    action: 'checkout', refName: 'topic', checkoutSource: { kind: 'change_request', forge: 'gitlab', projectPath: 'a/b', number: 12 },
  })
  expect(baseLabel(result.items[0], workspaceLocales.zh)).toBe('用 #12')
  expect(buildBranchPickerItems([detail])[0]?.action).toBe('branch-off')
})

it('offers the same checkout alternatives before submit and on a structured branch collision', () => {
  const open = {
    id: 'other', workspaceDirectory: '/other', projectId: 'p', worktreeSlug: 'other', archivingAt: null,
    activityAt: '2026-02-01', branch: detail.name,
  }
  const worktrees = existingWorktrees('p', [
    { ...open, id: 'old', activityAt: null }, { ...open, worktreeSlug: undefined }, { ...open, projectId: 'elsewhere' },
    { ...open, archivingAt: 'now' }, open,
  ])
  expect(worktrees.map(entry => entry.id)).toEqual(['other', 'old'])
  const project = { path: '/repo', currentBranch: detail.name, worktrees }
  const alternative = { kind: 'workspace', workspaceId: 'other', path: '/other' }
  expect(checkoutAlternative(base, project)).toEqual(alternative)
  expect(checkoutAlternative(base, project, 'branch_already_checked_out')).toEqual(alternative)
  expect(checkoutAlternative(base, { ...project, worktrees: [] })).toEqual({ kind: 'project', path: '/repo' })
  const outside = { ...project, currentBranch: 'main', worktrees: [] }
  expect(checkoutAlternative(base, outside)).toBeUndefined()
  expect(checkoutAlternative(base, outside, 'branch_already_checked_out')).toMatchObject({ kind: 'worktree', base: { action: 'branch-off' } })
  expect(checkoutAlternative(base, outside, 'other')).toBeUndefined()
  expect(checkoutAlternative({ ...base, action: 'branch-off' }, project)).toBeUndefined()
})
