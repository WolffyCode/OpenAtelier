/** Branch and change request selection adapted from Paseo v0.22.4. See packages/oa/NOTICE. */
import type { BackendCalls, CreateWorkspaceRequestOptions } from '@openatelier/backend-contract'

type Action = 'branch-off' | 'checkout'
interface Branch {
  readonly kind: 'branch'
  readonly ref: string
  readonly name: string
  readonly action: Action
}
interface ChangeRequest {
  readonly kind: 'change-request'
  readonly forge: string
  readonly number: number
  readonly head?: string
  readonly projectPath?: string
  readonly action: Action
}
export type Base = Branch | ChangeRequest

type BranchDetail = NonNullable<Awaited<ReturnType<BackendCalls['workspace.branches']>>['branchDetails']>[number]
type Checkout = Pick<Extract<CreateWorkspaceRequestOptions['source'], { kind: 'worktree' }>, 'action' | 'refName' | 'checkoutSource'>
type Status = Pick<Awaited<ReturnType<BackendCalls['workspace.status']>>, 'isGit' | 'currentBranch' | 'defaultBaseRef'>
type Existing = Pick<NonNullable<Awaited<ReturnType<BackendCalls['workspace.create']>>['workspace']>,
  'id' | 'projectId' | 'workspaceDirectory' | 'worktreeSlug' | 'archivingAt' | 'activityAt' | 'branch'>

const local = 'refs/heads/'
const remote = 'refs/remotes/'

/** @param ref - exact git ref.
 * @returns the short branch name, preserving slashes in the branch itself.
 */
export function branchNameFromRef(ref: string): string {
  if (ref.startsWith(local)) return ref.slice(local.length)
  if (!ref.startsWith(remote)) return ref
  const rest = ref.slice(remote.length)
  return rest.slice(rest.indexOf('/') + 1)
}

/** @param status - checkout status of the project, or of the fork source for a fork.
 * @param fork - whether to keep local commits from a conversation's branch.
 * @returns the default base to show and send, if known.
 */
export function defaultBase(status: Status, fork: boolean): Branch | undefined {
  if (!status.isGit) return undefined
  const current = status.currentBranch ? local + status.currentBranch : undefined
  const ref = fork ? current : status.defaultBaseRef ?? current
  if (ref) return { kind: 'branch', ref, name: branchNameFromRef(ref), action: 'branch-off' }
}

interface BranchItem extends Branch {
  readonly committerDate: number
  readonly distinguishLocal?: boolean
  readonly divergence?: { ahead: number; behind: number }
}

/** @param details - suggestions with local and origin presence.
 * @param action - the branch tab's selection.
 * @returns origin first, with a separate local row unless equality is known.
 */
export function buildBranchPickerItems(details: readonly BranchDetail[], action: Action = 'branch-off'): BranchItem[] {
  const items: BranchItem[] = []
  for (const { name, committerDate, hasLocal, hasRemote, localAhead, localBehind } of details) {
    const common = { kind: 'branch', name, action, committerDate } as const
    if (hasRemote) items.push({ ...common, ref: remote + 'origin/' + name })
    if (hasLocal === false || (!hasLocal && hasRemote)) continue
    if (hasRemote && localAhead === 0 && localBehind === 0) continue
    const known = hasRemote && localAhead !== undefined && localBehind !== undefined
    items.push({
      ...common, ref: local + name,
      ...(hasRemote && { distinguishLocal: true }),
      ...(known && { divergence: { ahead: localAhead, behind: localBehind } }),
    })
  }
  return items
}

type ForgeResult = Awaited<ReturnType<BackendCalls['forge.search']>>
type ChangeItem = ChangeRequest & { readonly title: string }

/** @param result - the untyped items supplied by forge search, absent while waiting.
 * @param action - selection on the change request tab, independent of the branch tab.
 * @returns selectable heads or the reason the menu has no results.
 */
export function changeRequests(result?: ForgeResult, action: Action = 'checkout') {
  if (!result) return { kind: 'searching' } as const
  if (result.error) return { kind: 'error', message: result.error } as const
  if (result.authState !== 'authenticated') return { kind: 'auth', reason: result.authState } as const
  const items: ChangeItem[] = []
  for (const item of result.items) {
    if (!item || typeof item !== 'object' || !('kind' in item) || item.kind !== 'change_request') continue
    if (!('headRefName' in item) || typeof item.headRefName !== 'string' || !item.headRefName.trim()) continue
    if (!('number' in item) || typeof item.number !== 'number' || !Number.isSafeInteger(item.number) || item.number < 1) continue
    if (!('title' in item) || typeof item.title !== 'string') continue
    const forge = 'forge' in item && typeof item.forge === 'string' && item.forge ? item.forge : 'github'
    const projectPath = 'projectPath' in item && typeof item.projectPath === 'string' && item.projectPath
    items.push({
      kind: 'change-request', action, forge, number: item.number, title: item.title,
      head: item.headRefName.trim(), ...(projectPath && { projectPath }),
    })
  }
  return { kind: 'ready', items } as const
}

/** @param base - selected branch or change request.
 * @returns the checkout fields for the worktree source. Only direct checkout shortens a branch ref.
 */
export function pickerItemToCheckoutRequest(base: Base): Checkout {
  const { action } = base
  if (base.kind === 'branch') {
    return { action, refName: action === 'checkout' ? branchNameFromRef(base.ref) : base.ref }
  }
  const { forge, number, projectPath } = base
  const head = base.head?.trim()
  return {
    action, ...(head && { refName: head }),
    checkoutSource: { kind: 'change_request', forge, number, ...(projectPath && { projectPath }) },
  }
}

/** @param projectId - selected project.
 * @param all - active workspace snapshots.
 * @returns managed worktrees ordered by most recent activity.
 */
export function existingWorktrees(projectId: string, all: readonly Existing[]): Existing[] {
  return all.filter(item => item.projectId === projectId && item.worktreeSlug && !item.archivingAt)
    .sort((a, b) => (b.activityAt ?? '').localeCompare(a.activityAt ?? ''))
}

/** @param base - user's selection.
 * @param project - main checkout, its branch and the project's managed worktrees.
 * @param errorCode - after a failed creation, only a checkout conflict offers a different placement.
 * @returns where the branch is already in use or a new-branch alternative after an external collision.
 */
export function checkoutAlternative(
  base: Base, project: { path: string; currentBranch: string | null; worktrees: readonly Existing[] }, errorCode?: string,
) {
  if (base.action !== 'checkout' || (errorCode !== undefined && errorCode !== 'branch_already_checked_out')) return
  const branch = base.kind === 'branch' ? branchNameFromRef(base.ref) : base.head
  if (!branch) return
  const open = project.worktrees.find(item => item.branch === branch)
  if (open) return { kind: 'workspace', workspaceId: open.id, path: open.workspaceDirectory } as const
  if (project.currentBranch === branch) return { kind: 'project', path: project.path } as const
  if (errorCode) return { kind: 'worktree', path: project.path, base: { ...base, action: 'branch-off' } } as const
}

/** @param base - explicit selection or resolved default.
 * @param words - localized picker labels.
 * @returns the action with the same short name or number as its menu row.
 */
export function baseLabel(base: Base, words: import('./locales.ts').WorkspaceWords): string {
  const name = base.kind === 'branch' ? branchNameFromRef(base.ref) : `#${base.number}`
  return base.action === 'checkout' ? words.checkout(name) : words.branchOff(name)
}

/** @param result - exact branch suggestions, absent while waiting.
 * @param action - current action on the branch tab.
 * @returns loading, the host error, or rows including the empty result.
 */
export function branches(result?: Awaited<ReturnType<BackendCalls['workspace.branches']>>, action: Action = 'branch-off') {
  if (!result) return { kind: 'searching' } as const
  if (result.error) return { kind: 'error', message: result.error } as const
  return { kind: 'ready', items: buildBranchPickerItems(result.branchDetails ?? [], action) } as const
}
