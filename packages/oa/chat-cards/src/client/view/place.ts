/** What the plugin gives the places of the cards. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { useMemo } from 'react'
import type { HostObservable, InjectFace, Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ChatCardActions } from '../../contract.ts'
import type { CardReader } from '../model/registry.ts'

/** Injected into both places. */
export interface CardPlaceInjected {
  readonly sessionId: SessionId
  readonly hooks: {
    readonly cardReader: HostObservable<CardReader>
    /** Counts the changes of the window's language. */
    readonly language: HostObservable<{ readonly revision: number }>
  }
  /** Finds a dictionary by its name. */
  readonly bindWords: (namespace: string) => Translate
  readonly actions: ChatCardActions
}

/**
 * Find dictionaries by name. A change of language gives new functions, so what was drawn with the old ones is drawn again.
 * @param useLanguage - reads the language's revision.
 * @param bindWords - finds a dictionary.
 * @returns the finder; a name gives the same function until the language changes.
 */
export function useWords(useLanguage: InjectFace<CardPlaceInjected>['useLanguage'], bindWords: CardPlaceInjected['bindWords']): (namespace: string) => Translate {
  const revision = useLanguage(language => language.revision)
  return useMemo(() => {
    void revision
    const found = new Map<string, Translate>()
    return (namespace) => {
      const known = found.get(namespace)
      if (known !== undefined) return known
      const words = bindWords(namespace)
      const translate: Translate = (key, params) => words(key, params)
      found.set(namespace, translate)
      return translate
    }
  }, [bindWords, revision])
}
