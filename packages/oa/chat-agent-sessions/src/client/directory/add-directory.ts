/** `/add-dir`: another folder a conversation may use. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { FilePickerService, PickOptions } from '@openatelier/file-picker/client/contract'
import { explained } from '../errors.ts'
import type { AgentSessionsKey } from '../locales.ts'
import type { WindowParts } from '../window-parts.ts'

/**
 * Carry the command out, with a folder the user picks when none is named.
 * @param parts - what it needs.
 */
export function registerAddDirectory({ scope, sessions, translate }: WindowParts): void {
  const said = (key: AgentSessionsKey): Error => /* plain-error: Shown to the user as it is. */ new Error(translate(key))
  const canPick = createSnapshotStore(false)
  let filePicker: FilePickerService | undefined
  scope.inject(['filePicker'], (withPicker) => {
    withPicker.effect(() => {
      filePicker = withPicker.filePicker
      canPick.set(true)
      return () => {
        filePicker = undefined
        canPick.set(false)
      }
    }, 'agent-sessions: file picker')
  })
  const pickFolder = async (options: Pick<PickOptions, 'title' | 'confirmLabel' | 'rememberKey'>): Promise<string | null> => {
    const picked = await filePicker?.pick({ ...options, mode: 'directory' })
    return picked?.paths[0] ?? null
  }
  const pickAdded = (): Promise<string | null> => pickFolder({
    title: translate('directory.pickTitle'), confirmLabel: translate('directory.pickConfirm'), rememberKey: 'conversation-directory',
  })
  scope.effect(() => sessions.commands.register('add-directory', async (session, input) => {
    const entry = sessions.entries.getSnapshot().get(session)
    if (entry?.actions.includes('add-directory') !== true) throw said('directory.notNow')
    const named = input.trim().replace(/^~(?=\/|$)/u, scope.remote.$host.home ?? '~')
    const picked = named === '' && canPick.getSnapshot() ? await pickAdded() : named
    if (picked === null) return
    if (picked === '') throw said('directory.needsPath')
    const result = await scope.remote.oaConversation.addDirectory(sessions.refOf(session), picked)
    if (!result.ok) throw explained(result.error, 'add-directory', translate)
    const binding = scope.sessions.binding(session)
    if (binding !== undefined) scope.conversation.input.for(binding.ctx).notify('info', translate('directory.added', { path: picked }))
  }), 'agent-sessions: add directory command')
}
