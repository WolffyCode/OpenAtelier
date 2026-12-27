/** The request alone determines which approvals the user can grant. */
interface Choice {
  id: string
  behavior: 'allow' | 'deny'
}

/**
 * @param request - The request kind and any explicit actions, in provider order.
 * @param labels - Localized labels for the default buttons.
 * @returns The choices on the approval card. Questions use their own form instead.
 */
export function permissionActions<Action extends Choice = never>(
  request: { kind: string; actions?: readonly Action[] },
  labels: { deny: string; accept: string; implement: string },
) {
  if (request.kind === 'question') return []
  if (request.actions?.length) return request.actions

  const label = request.kind === 'plan' ? labels.implement : labels.accept
  return [
    { id: 'reject', label: labels.deny, behavior: 'deny', variant: 'danger', intent: 'dismiss' },
    { id: 'accept', label, behavior: 'allow', variant: 'primary' },
  ] as const
}

/**
 * @param action - The button the user pressed, including its original scope or plan action.
 * @returns The decision for the pending request.
 */
export function actionResponse(action: Choice) {
  if (action.behavior === 'deny') {
    return { behavior: 'deny' as const, selectedActionId: action.id, message: 'Denied by user' }
  }
  return { behavior: 'allow' as const, selectedActionId: action.id }
}
