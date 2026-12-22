/** The composer's settings going along when a tab changes its directory, and what is said when one does not. */
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComposerRegistry, LostSetting } from '@openatelier/chat-composer-model'
import type { ComposerWords } from './composer/locales.ts'
import { OA_EMBEDDED_SETTINGS_LOST } from './error-codes.ts'

/** One change of directory. */
export interface CarriedSettings {
  /** Set the new conversation like the one shown; rejects, in the user's words, when it does not have it all. */
  carry(to: SessionId, from: SessionId): Promise<void>
  /**
   * Do it again when something was set meanwhile: the tab has the new conversation by now.
   * @returns why nothing may be sent from it by itself; undefined when it has everything.
   */
  catchUp(to: SessionId, from: SessionId): Promise<string | undefined>
}

function namesOf(lost: readonly LostSetting[], t: ComposerWords): string {
  return lost.map(setting => setting.kind === 'switch' ? setting.name : t(setting.kind)).join(t('listComma'))
}

/**
 * Follow one change of directory.
 * @param composers - what the conversations are set to.
 * @param t - the composer's words.
 * @returns its settings.
 */
export function carriedSettings(composers: Pick<ComposerRegistry, 'carry' | 'settingsKey'>, t: ComposerWords): CarriedSettings {
  let carried: string | undefined
  const carry = async (to: SessionId, from: SessionId): Promise<string | undefined> => {
    const lost = await composers.carry(from, to)
    // Read now: a choice that was being saved when the directory was picked is part of it.
    carried = composers.settingsKey(from)
    return lost.length === 0 ? undefined : namesOf(lost, t)
  }
  return {
    async carry(to, from) {
      const names = await carry(to, from)
      if (names !== undefined) throw new HarnessError(t('settingsLost', { names }), OA_EMBEDDED_SETTINGS_LOST)
    },
    async catchUp(to, from) {
      if (composers.settingsKey(from) === carried) return undefined
      try {
        const names = await carry(to, from)
        return names === undefined ? undefined : t('settingsLate', { names })
      } catch (error) {
        console.warn('[embedded] the settings changed meanwhile were not taken over', error)
        return t('settingsUnsure')
      }
    },
  }
}
