/** The picker and settings see the same account, even for identically named models. */
import type { ProfileEditor, ProfilePanel } from './service.ts'

/** @param access Read or change one Host record.
 * @param modeWords Localized permission names.
 * @param official Name of the built-in account in the current language.
 * @param show Open settings for this Host.
 * @returns The shared picker and editor actions.
 */
export function profilePanel(
  access: ProfilePanel['access'], modeWords: ProfilePanel['modeWords'], official: () => string, show: () => void,
): ProfilePanel {
  const providerName: ProfilePanel['providerName'] = (agent, supplier) => `${agent.label} · ${supplier.official ? official() : supplier.label}`
  let pending: ProfileEditor | undefined
  return {
    access, modeWords, providerName,
    open(editor) { pending = editor; show() },
    take() { const editor = pending; pending = undefined; return editor },
    rows({ profiles, agents }) {
      const accounts = agents.flatMap(agent => agent.suppliers.map(supplier => ({ agent, supplier })))
      return profiles.map((profile) => {
        const matches = accounts.filter(({ supplier }) => supplier.providerId === profile.provider)
        const unavailable = { profile, choice: undefined, description: '', unattended: false }
        if (matches.length !== 1 || !matches[0]) return unavailable
        const { agent, supplier } = matches[0]
        const model = supplier.models.find(item => item.id === (profile.model || supplier.defaultModelId))
        const mode = agent.modes.find(item => item.id === profile.modeId)
        const strength = model?.strengths.find(item => item.id === profile.thinkingOptionId)
        const name = providerName(agent, supplier)
        if (agent.unlisted || agent.removed || agent.availability !== 'ready' || supplier.problem || supplier.unlisted
          || supplier.status !== 'ready' || !model || (profile.modeId && !mode) || (profile.thinkingOptionId && !strength)) {
          return { ...unavailable, description: name }
        }
        const description = [name, model.label, mode && modeWords(mode).label, strength?.label].filter(Boolean).join(' · ')
        return {
          profile, description, unattended: mode?.unattended === true,
          choice: { agentId: agent.id, supplierId: supplier.id, modelId: model.id,
            ...(mode && { modeId: mode.id }), ...(strength && { strengthId: strength.id }) },
        }
      })
    },
  }
}
