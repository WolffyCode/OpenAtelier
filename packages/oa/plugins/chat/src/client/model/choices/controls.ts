import { methods, remoteError } from '@openatelier/contracts-backend'
import type { ChatState, ChoicesState, PartHost } from '../types.ts'

export function planMode({ session, choices }: ChatState) {
  if (choices.controlError || choices.controlLoading) return
  const control = (session.agent?.controls ?? choices.controls?.controls)?.find(item => item.key === 'plan_mode')
  if (control?.type !== 'toggle') return
  const current = choices.selection?.providerOptions?.plan_mode ?? choices.controls?.options?.plan_mode
  return typeof current === 'boolean' ? current : control.defaultValue ?? false
}

export function providerControls({ read, write, api }: PartHost<ChoicesState>) {
  let generation = 0
  function reset() {
    generation++
    write({ controls: null, controlError: null, controlLoading: false })
  }
  async function loadControls() {
    const client = api()
    const { choices, session } = read()
    const { provider, model, thinkingOptionId, modeId, providerOptions } = choices.selection ?? {}
    if (!client || !provider || session.agent?.controls) return
    const cwd = session.agent?.cwd ?? (choices.source?.kind === 'directory' ? choices.source.path : '~')
    const owner = ++generation
    write({ controls: null, controlLoading: true, controlError: null })
    try {
      const controls = await client.invoke(methods.providerControls, [{
        provider, cwd, ...(model && { model }), ...(modeId && { modeId }),
        ...(thinkingOptionId && { thinkingOptionId }), ...(providerOptions && { providerOptions }),
      }])
      if (generation !== owner) return
      if (controls.error) throw new Error(controls.error)
      write({ controls, controlLoading: false })
    } catch (error) {
      if (generation === owner) write({ controlError: remoteError(error), controlLoading: false })
    }
  }
  return { loadControls, reset }
}
