/** The picker and settings see the same account, even for identically named models. */
import { problemOf, type Translate } from './errors.ts'
import type { ProfileEditor, ProfilePanel } from './service.ts'

/** @param agents Shared live catalog used by the model picker.
 * @param access Read or change one Host record.
 * @param modeWords Localized permission names.
 * @param translate Account labels and discovery failures.
 * @param controls Load the selected model’s controls.
 * @param switchWords Localized control labels.
 * @param show Open settings for this Host.
 * @returns The shared picker and editor actions.
 */
export function profilePanel(
  agents: ProfilePanel['agents'], access: ProfilePanel['access'],
  modeWords: ProfilePanel['modeWords'], translate: Translate, show: () => void,
  controls: ProfilePanel['controls'], switchWords: ProfilePanel['switchWords'],
): ProfilePanel {
  const providerName: ProfilePanel['providerName'] = (agent, supplier) =>
    `${agent.label} · ${supplier.official ? translate('move.official') : supplier.label}`
  const issue: ProfilePanel['issue'] = ({ accounts }, provider, catalog) => {
    const owners = accounts.filter(item => item.provider === provider)
    if (owners.length > 1) return { kind: 'invalid' }
    const owner = owners[0]
    if (!owner) return { kind: 'missing' }
    const agent = catalog.find(item => item.id === owner.agentId)
    if (!agent || agent.availability === 'loading') return { kind: 'loading', reason: translate('agent.loading') }
    if (agent.removed) return { kind: 'missing' }
    const problem = problemOf(agent, translate)
    if (problem) return { kind: 'failed', reason: problem }
    const supplier = agent.suppliers.find(item => item.providerId === provider)
    if (agent.unlisted || supplier?.unlisted) return { kind: 'failed', reason: translate('agent.disabled') }
    if (supplier?.problem === 'key-missing') return { kind: 'failed', reason: translate('error.keyMissing') }
    if (!supplier || supplier.problem || supplier.status !== 'ready') return { kind: 'invalid' }
    return undefined
  }
  let pending: ProfileEditor | undefined
  return {
    agents, access, modeWords, providerName, issue, controls, switchWords,
    open(editor) { pending = editor; show() },
    take() { const editor = pending; pending = undefined; return editor },
    rows(book, catalog) {
      const { profiles } = book
      const accounts = catalog.flatMap(agent => agent.suppliers.map(supplier => ({ agent, supplier })))
      return profiles.map((profile) => {
        const matches = accounts.filter(({ supplier }) => supplier.providerId === profile.provider)
        const problem = issue(book, profile.provider, catalog)
        const unavailable = { profile, choice: undefined, description: '', unattended: false, issue: problem ?? { kind: 'invalid' as const } }
        if (problem) return unavailable
        if (matches.length !== 1 || !matches[0]) return unavailable
        const { agent, supplier } = matches[0]
        const model = supplier.models.find(item => item.id === (profile.model || supplier.defaultModelId))
        const mode = agent.modes.find(item => item.id === profile.modeId)
        const strength = model?.strengths.find(item => item.id === profile.thinkingOptionId)
        const name = providerName(agent, supplier)
        if (!model || (profile.modeId && !mode) || (profile.thinkingOptionId && !strength)) {
          return { ...unavailable, description: name }
        }
        const description = [name, model.label, mode && modeWords(mode).label, strength?.label].filter(Boolean).join(' · ')
        return {
          profile, description, unattended: mode?.unattended === true,
          choice: { agentId: agent.id, supplierId: supplier.id, modelId: model.id,
            ...(profile.featureValues?.length && { config: profile.featureValues }),
            ...(mode && { modeId: mode.id }), ...(strength && { strengthId: strength.id }) },
        }
      })
    },
  }
}
