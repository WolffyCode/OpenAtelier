/** The composer's settings going along when a tab changes its directory, and what is said when one does not. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ComposerRegistry } from '@openatelier/chat-composer-model'
import type { WorkspaceSwitch } from '@openatelier/component-chat/client/service'
import type { ComposerWords } from './composer/locales.ts'
import { OA_EMBEDDED_SETTINGS_LOST } from './error-codes.ts'

/**
 * Take the settings of a conversation along.
 * @param composers - what the conversations are set to.
 * @param t - the composer's words.
 * @returns sets the new conversation like the one shown; it rejects, in the user's words, when that does not have it all.
 */
export function settingsCarrier(composers: Pick<ComposerRegistry, 'carry'>, t: ComposerWords): WorkspaceSwitch['carrySettings'] {
  return async (to, from) => {
    const lost = await composers.carry(from, to)
    if (lost.length === 0) return
    const names = lost.map(setting => setting.kind === 'switch' ? setting.name : t(setting.kind)).join(t('listComma'))
    throw new HarnessError(t('settingsLost', { names }), OA_EMBEDDED_SETTINGS_LOST)
  }
}
