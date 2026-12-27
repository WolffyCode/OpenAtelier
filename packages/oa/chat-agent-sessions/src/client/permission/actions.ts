/** The request alone determines which approvals the user can grant. */
import type { AgentPermissionAction, AgentPermissionRequest, AgentPermissionResponse } from '@openatelier/backend-contract'

/**
 * @param request - The request kind and any explicit actions, in provider order.
 * @param labels - Localized labels for the default buttons.
 * @returns The choices on the approval card. Questions use their own form instead.
 */
export function permissionActions(
  request: Pick<AgentPermissionRequest, 'kind' | 'actions'>,
  labels: { deny: string; accept: string; implement: string },
): readonly AgentPermissionAction[] {
  if (request.kind === 'question') return []
  if (request.actions?.length) return request.actions

  const label = request.kind === 'plan' ? labels.implement : labels.accept
  return [
    { id: 'reject', label: labels.deny, behavior: 'deny', variant: 'danger', intent: 'dismiss' },
    { id: 'accept', label, behavior: 'allow', variant: 'primary' },
  ]
}

/**
 * @param action - The button the user pressed, including its original scope or plan action.
 * @returns The decision for the pending request.
 */
export function actionResponse(action: AgentPermissionAction): AgentPermissionResponse {
  if (action.behavior === 'deny') {
    return { behavior: 'deny', selectedActionId: action.id, message: 'Denied by user' }
  }
  return { behavior: 'allow', selectedActionId: action.id }
}
