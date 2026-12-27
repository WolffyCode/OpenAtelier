/** The button labels are local; the id submitted with each decision belongs to the request. */
import type { AgentPermissionAction, AgentPermissionRequest } from '@openatelier/backend-contract'
import { permissionActions } from './actions.ts'
import type { buttonLocales } from './button-locales.ts'

type Labels = typeof buttonLocales.zh

function labelOf(action: AgentPermissionAction, labels: Labels): string {
  switch (action.id) {
    case 'accept': case 'allow_once': return labels.accept
    case 'mcp_persist_session': return labels.session
    case 'mcp_persist_always': return labels.always
    case 'implement': return labels.implement
    case 'implement_resume':
      if (action.label === 'Implement with Bypass') return labels.bypass
      if (action.label === 'Implement with Auto mode') return labels.auto
      return action.label
    default: return action.label
  }
}

/**
 * Put the first primary action first and leave every other choice in request order.
 * @param request - Approval request, or a question only when its form could not be parsed.
 * @param labels - Localized button text.
 * @param resetToOnce - An unconfirmed decision must not preselect a lasting grant.
 * @returns The refusal and the ordered choices. An unreadable form can only be refused.
 */
export function approvalButtons(request: AgentPermissionRequest, labels: Labels, resetToOnce = false) {
  if (request.kind === 'question') {
    return { choices: [], deny: { id: 'reject', label: labels.deny, behavior: 'deny' as const } }
  }
  const actions = permissionActions(request, labels)
  const deny = actions.find(action => action.behavior === 'deny')
  const allowed = actions.filter(action => action.behavior === 'allow')
  let primary = allowed.findIndex(action => action.variant === 'primary')
  if (resetToOnce) {
    const once = allowed.findIndex(action => action.id === 'accept' || action.id === 'allow_once')
    if (once >= 0) primary = once
  }
  if (primary > 0) allowed.unshift(...allowed.splice(primary, 1))
  const choices = allowed.map((action, index) => ({
    id: action.id, label: labelOf(action, labels),
    ...(index === 0 && primary >= 0 ? { isPreselected: true as const } : {}),
  }))
  const singlePlan = request.kind === 'plan' && choices.length === 1
  if (singlePlan && choices[0]) choices[0].label = labels.implement
  return { choices, deny: deny && { ...deny, label: labels.deny }, ...(singlePlan ? { allowLabel: labels.implement } : {}) }
}
