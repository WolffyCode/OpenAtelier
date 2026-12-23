/** The kinds of cards of this window. A drawn card carries its own component, so its data's type stays inside. */
import { CardHistory } from './later-messages.ts'
import { createElement, type ReactElement } from 'react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CardWords, ChatCard, ChatCardProps, ChatCardService, CommandRun } from '../../contract.ts'

/** What the place around a card gives it. */
export type CardSurroundings = Omit<ChatCardProps<unknown, CardWords>, 'data' | 'run' | 't'> & {
  /** Finds a dictionary's words by its name. */
  readonly wordsOf: (namespace: string) => Translate
}

/** A card ready to be drawn. */
export interface ReadCard {
  readonly id: string
  readonly key: string
  readonly keyed: boolean
  readonly draw: (surroundings: CardSurroundings) => ReactElement
}

/** What a fence turned out to be. */
export type ReadFence = ReadCard | { readonly lines: readonly string[] }

interface Kind {
  readonly id: string
  readonly language: string | undefined
  readonly readCommand: (run: CommandRun) => ReadCard | undefined
  readonly readFence: (text: string, isWriting: boolean) => ReadFence | undefined
}

function kindOf<Data, Words extends CardWords>({ id, keyOf, locale, fromCommand, fromFence, View }: ChatCard<Data, Words>): Kind {
  const cardOf = (data: Data, run?: CommandRun): ReadCard => ({
    id, key: JSON.stringify([id, keyOf?.(data)]), keyed: keyOf !== undefined,
    draw: ({ wordsOf, ...surroundings }) => createElement(View, { ...surroundings, data, run, t: wordsOf(locale) }),
  })
  return {
    id, language: fromFence?.language,
    readCommand: (run) => {
      const data = fromCommand?.read(run)
      return data === undefined ? undefined : cardOf(data, run)
    },
    readFence: (text, isWriting) => {
      const reading = fromFence?.read(text, isWriting)
      if (reading === undefined) return undefined
      return reading.kind === 'card' ? cardOf(reading.data) : { lines: reading.lines }
    },
  }
}

/** Reads commands and fences with the kinds there were when it was made. */
export class CardReader {
  readonly history = new CardHistory(this)
  /** @param kinds - the kinds. */
  constructor(private readonly kinds: readonly Kind[]) {}

  /**
   * Read the commands of one turn.
   * @param runs - the commands in the order they ran.
   * @returns one card for each kind, made from its last command, in that order.
   */
  readCommands(runs: readonly CommandRun[]): readonly ReadCard[] {
    const last = new Map<string, ReadCard>()
    for (const run of runs) {
      for (const kind of this.kinds) {
        let card
        try {
          card = kind.readCommand(run)
        } catch {
          console.error(`Cannot read command for ${kind.id}`)
          continue
        }
        if (card === undefined) continue
        last.delete(card.key)
        last.set(card.key, card)
      }
    }
    return [...last.values()]
  }

  /**
   * Read a fence.
   * @param language - its language word.
   * @param text - its body.
   * @param isWriting - whether more is coming.
   * @returns its card or plain lines; undefined shows it as code.
   */
  readFence(language: string, text: string, isWriting: boolean): ReadFence | undefined {
    if (text.length > 65536 || new TextEncoder().encode(text).length > 65536) return undefined
    const kind = this.kinds.find(entry => entry.language === language)
    try {
      return kind?.readFence(text, isWriting)
    } catch {
      console.error(`Cannot read fence for ${kind?.id}`)
      return undefined
    }
  }
}

/** Holds the kinds; each change makes a new reader, so what was read with the old one is read again. */
export class ChatCardRegistry implements ChatCardService {
  private readonly kinds = new Map<string, Kind>()
  /** Reads with the current kinds. */
  readonly reader = createSnapshotStore(new CardReader([]), { flush: 'sync' })
  /** The fence languages that have a card. */
  readonly languages = createSnapshotStore<readonly string[]>([], { flush: 'sync' })

  register<Data, Words extends CardWords>(card: ChatCard<Data, Words>): () => void {
    const kind = kindOf(card)
    if (this.kinds.has(kind.id)) throw /* plain-error: A second registration fails loud at load. */ new Error(`chatCards: "${kind.id}" is registered already`)
    if (kind.language !== undefined && this.languages.getSnapshot().includes(kind.language)) {
      throw /* plain-error: A second registration fails loud at load. */ new Error(`chatCards: the fence "${kind.language}" belongs to another card`)
    }
    this.kinds.set(kind.id, kind)
    this.changed()
    return () => {
      if (this.kinds.get(kind.id) !== kind) return
      this.kinds.delete(kind.id)
      this.changed()
    }
  }

  private changed(): void {
    const kinds = [...this.kinds.values()]
    this.languages.set(kinds.flatMap(kind => kind.language ?? []))
    this.reader.set(new CardReader(kinds))
  }
}
