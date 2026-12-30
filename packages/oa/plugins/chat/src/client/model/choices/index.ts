import type { Preferences } from '@openatelier/contracts-backend'
import { providerCatalog, sameLocation } from './discovery.ts'
import type { ChatPart, ChoiceDraft, ChoicesState, ChoiceSource } from '../types.ts'
import { savedChoices } from '../draft.ts'
import { canSelectModel, canSelectProvider, findModel } from './catalog.ts'
import { selectProviderAndModel } from './defaults.ts'
import { configuration, location, selectedProvider } from './opening.ts'
import { liveSettings } from './live.ts'
import { planMode, providerControls } from './controls.ts'
import { preferenceBindings } from './preferences.ts'

export { selectedProvider }
export { openingFor, missingDefault } from './opening.ts'

export function choices(draft: ChoiceDraft) {
  return {
    initial: { providers: null, draft: savedChoices(draft), error: null },
    start(host) {
      const { read, write, api } = host
      let settling = false
      let held: Preferences | undefined
      const prefs = preferenceBindings(host, (preferences) => {
        const { session, choices, composer } = read()
        if (settling && !session.target && choices.preferences) {
          held = preferences
          return
        }
        write({ preferences })
        if (session.target || composer.sending || !api()) return
        const next = location(choices.draft, preferences, session.bootstrap?.workspace?.cwd)
        if (!sameLocation(choices.source, next)) void discover()
        else if (catalog.ready()) resolve({})
      })

      const live = liveSettings(host, prefs.remember)
      const controls = providerControls(host)
      const catalog = providerCatalog(host, resolve, controls.reset)
      const { discover, reset } = catalog
      function resolve(change: Partial<ChoicesState>) {
        const { choices, session } = read()
        if (session.agent) return live.publish({ ...change, loading: false })
        if (session.target) return write({ ...change, selection: undefined, opening: undefined, loading: false })
        const next = { ...choices, ...change }
        const form = configuration(next, catalog.workspaceId())
        const resolved = { ...next, ...form, waitingForDefault: !!form.loading && !selectedProvider(next) }
        write(settling ? { ...resolved, draft: settled({}, resolved) } : resolved)
        if (resolved.selection) followPreferences()
      }
      function followPreferences() {
        settling = false
        if (held) write({ preferences: held })
        held = undefined
      }
      /**
       * An untouched draft follows the latest preferences, so every window shows the same. The first choice settles all of
       * what is shown, and so does the first text or attachment. From then on neither another conversation nor another window
       * can move it. While checking, keep the folder and any known provider. Fill the rest only when the first eligible
       * provider is known. Until then this window holds newer preferences back.
       */
      function settled(change: ChoiceDraft, shown = read().choices): ChoiceDraft {
        const { draft, source, selection } = shown
        const kept = { ...draft, ...(source && { source }), provider: selectedProvider(shown) }
        if (!selection) return savedChoices({ ...kept, ...change })
        const model = draft.model === null ? null : selection.model
        return savedChoices({ ...kept, providerOptions: {}, ...selection, ...(model !== undefined && { model }), ...change })
      }
      function edited() {
        const { session, choices, composer } = read()
        if (session.target || (!composer.text && !composer.attachments.length)) return
        settling = !choices.selection
        const draft = settled({})
        if (JSON.stringify(draft) !== JSON.stringify(choices.draft)) write({ draft })
        if (!draft.provider && !choices.providers) write({ waitingForDefault: true })
      }
      function setSource(source: ChoiceSource) {
        const { choices, session, composer } = read()
        if (session.target || composer.sending || sameLocation(source, choices.draft.source)) return
        settling = !choices.selection
        write({ draft: settled({ source }), opening: undefined })
        if (source.kind === 'directory') prefs.remember({ directory: source.path })
        void discover()
      }
      async function setModel(provider: string, modelId: string | null) {
        const { choices, session, composer } = read()
        const entry = choices.providers?.entries.find(item => item.provider === provider)
        if (session.target) {
          if (session.agent?.provider === provider) await live.submit({ slot: 'model', value: modelId })
          return
        }
        if (composer.sending || !catalog.ready() || !entry || !canSelectProvider(entry)) return
        const models = entry.models?.filter(canSelectModel) ?? []
        if (modelId && !findModel(models, modelId)) return
        const previous = choices.selection
        const saved = choices.preferences?.providerPreferences?.[provider]
        const form = selectProviderAndModel({
          provider: previous?.provider ?? null, modeId: previous?.modeId ?? null,
          model: previous?.model ?? null, thinkingOptionId: previous?.thinkingOptionId,
        }, entry, modelId ?? '', saved)
        if (!form) return
        const options = previous?.provider === provider ? previous.providerOptions : saved?.options
        const draft: ChoiceDraft = {
          source: choices.source, provider, model: modelId === null ? null : form.model || undefined,
          modeId: form.modeId || undefined, thinkingOptionId: form.thinkingOptionId || undefined, providerOptions: options ?? {},
        }
        controls.reset()
        resolve({ draft: savedChoices(draft), error: null })
        prefs.remember({ provider, updates: { model: form.model } })
      }
      function setProvider(provider: string) {
        const saved = read().choices.preferences?.providerPreferences?.[provider]?.model
        const entry = read().choices.providers?.entries.find(item => item.provider === provider)
        const known = saved && findModel(entry?.models?.filter(canSelectModel) ?? [], saved)
        void setModel(provider, known ? known.id : '')
      }
      async function setThinkingOption(id: string | null) {
        const { choices, session, composer } = read()
        if (session.target) return live.submit({ slot: 'thinking', value: id })
        const { provider, model } = choices.selection ?? {}
        if (composer.sending || choices.loading || !provider || !model) return
        const entry = choices.providers?.entries.find(item => item.provider === provider)
        if (id !== null && !findModel(entry?.models ?? [], model)?.thinkingOptions?.some(item => item.id === id)) return
        controls.reset()
        resolve({ draft: settled({ model, thinkingOptionId: id }), error: null })
        prefs.remember({ provider, updates: { thinkingByModel: { [model]: id ?? '' } } })
      }
      async function setMode(id: string) {
        const { choices, session, composer } = read()
        if (session.target) return live.submit({ slot: 'mode', value: id })
        const provider = choices.selection?.provider
        if (composer.sending || choices.loading || !provider) return
        if (!choices.providers?.entries.find(item => item.provider === provider)?.modes?.some(mode => mode.id === id)) return
        controls.reset()
        resolve({ draft: settled({ modeId: id }), error: null })
        prefs.remember({ provider, updates: { mode: id } })
      }
      async function setOption(key: string, value: unknown) {
        const state = read()
        const current = planMode(state)
        if (key !== 'plan_mode' || typeof value !== 'boolean' || current === undefined || current === value) return
        if (state.session.target) return live.submit({ slot: key, value })
        const { choices, composer } = state
        const provider = choices.selection?.provider
        if (!provider || composer.sending || choices.loading) return
        const providerOptions = { ...choices.selection?.providerOptions, [key]: value }
        resolve({ draft: settled({ providerOptions }), error: null })
        prefs.remember({ provider, updates: { options: { [key]: value } } })
      }
      function dismissSettingNotice() {
        const { settingError, notice } = read().choices
        if (settingError || notice) write({ settingError: null, notice: null })
      }
      function sent() {
        dismissSettingNotice()
        const { session, choices } = read()
        if (session.target) return
        const { provider, model, modeId, thinkingOptionId } = choices.selection ?? {}
        if (!provider) return
        write({ draft: settled({}) })
        prefs.remember({ provider, updates: {
          ...(model && { model, ...(thinkingOptionId && { thinkingByModel: { [model]: thinkingOptionId } }) }),
          ...(modeId && { mode: modeId }),
        } })
      }
      return {
        providers: catalog.providers,
        sent, edited, snapshot(agent) {
          if (!read().session.target) return
          followPreferences()
          if (read().choices.source && api()) catalog.attached(agent.cwd)
          live.snapshot(agent)
        },
        commands: { setProvider, setSource, setModel, setMode, setThinkingOption,
          setOption, dismissSettingNotice, loadControls: controls.loadControls,
          bindPreferences: prefs.bindPreferences, refreshProviders: () => discover(true) },
        connected() { void live.run(); return discover() }, refreshing: reset, disconnected() { reset(); live.reset() },
        dispose() { reset(); live.reset(); prefs.dispose() },
        restore(next) {
          const draft = savedChoices(next)
          const { choices, session } = read()
          if (session.target) return
          if (JSON.stringify(draft) === JSON.stringify(choices.draft)) return
          followPreferences()
          controls.reset()
          if (!sameLocation(location(draft, choices.preferences, session.bootstrap?.workspace?.cwd), choices.source)) {
            write({ draft, opening: undefined })
            void discover()
          } else if (!catalog.ready()) write({ draft })
          else resolve({ draft })
        },
      }
    },
  } satisfies ChatPart<'choices'>
}
