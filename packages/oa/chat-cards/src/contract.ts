/**
 * What a kind of conversation card is, and the service that knows them all. A card is drawn from one of two sources: the
 * recorded output of a command, which this software reads by itself, or a code fence an agent writes in an agreed form.
 * Both are untrusted: a card gets checked data, never the text it came from.
 */
import type {} from '@deepseek-ai/cordis'
import type { LocaleNamespaceMap, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ComponentType } from 'react'

/** The service name of {@link ChatCardService}. */
export const CHAT_CARDS_SERVICE = 'chatCards'

/** A shell line that runs one program, taken apart. */
export interface CommandLine {
  /** The program and its arguments, without quotes; launchers such as `pnpm exec` and `npx` are left out. */
  readonly words: readonly string[]
  /** Where a leading `cd` goes. */
  readonly directory?: string
}

/** A command of the conversation that has ended. */
export interface CommandRun {
  readonly callId: string
  /** The recorded command, word for word. */
  readonly command: string
  /** The programs it runs in order; undefined when it cannot be told, as with loops or pipes. */
  readonly lines: readonly CommandLine[] | undefined
  /** What it printed, without color codes. */
  readonly output: string
  readonly isCut: boolean
  /** Undefined when it ended without one. */
  readonly exitCode?: number
}

/** How a fence was read: a card's data, or the plain lines that say the same when a card would say too little. */
export type FenceReading<Data> =
  | { readonly kind: 'card'; readonly data: Data }
  | { readonly kind: 'text'; readonly lines: readonly string[] }

/** What a card can do besides showing its data. */
export interface ChatCardActions {
  /** Load project content.
   * @param path - file under this Session's directory.
   * @param part - image, report or source line number.
   * @param signal - view cancellation.
   * @returns a raster data URL, text, or nothing if unavailable.
   */
  projectContent(path: string, part: 'image' | 'report' | number, signal: AbortSignal): Promise<string | undefined>
  /**
   * Send a message as the user, after the running turn if there is one.
   * @param text - the whole message.
   * @returns whether it was taken.
   */
  send(text: string): Promise<boolean>
  /**
   * Open a file beside the conversation.
   * @param path - absolute, or relative to the conversation's directory.
   * @param line - 1-based line to stop at.
   */
  openFile(path: string, line?: number): void
  /**
   * Open a web page in a browser card.
   * @param url - an http or https address; anything else is ignored.
   */
  openUrl(url: string): void
}

/** One sentence an agent wrote about something a command's card shows, such as why a test failed. */
export interface CardNote {
  /** What it is about: the name of the thing, or its place as `file:line`. */
  readonly about: string
  readonly text: string
}

/** The name of a dictionary registered with `ctx.locale`. */
export type CardWords = Extract<keyof LocaleNamespaceMap, string>

/** What a card's component is given. */
export interface ChatCardProps<Data, Words extends CardWords> {
  /** Words of the card's own dictionary, in the language of the window. */
  readonly t: TranslateNS<Words>
  readonly data: Data
  readonly sessionId: SessionId
  readonly isLatest: boolean
  /** Timing and logs of actual shell calls, keyed by call identity. */
  readonly activity?: ReadonlyMap<string, { start: number; end?: number; output?: string }>
  readonly actions: ChatCardActions
  /** The fence is still being written; false for a command. */
  readonly isWriting: boolean
  /** The user's messages after the card, oldest first: a card that asks finds its answer here when it is opened again. */
  readonly laterMessages: readonly string[]
  /** The command the card was read from; undefined for a fence. */
  readonly run: CommandRun | undefined
  /** What the agent wrote about it in this turn; a note that fits nothing is not shown. */
  readonly notes: readonly CardNote[]
}

/** One kind of card. */
export interface ChatCard<Data, Words extends CardWords> {
  /** Unique, led by the package's name, such as `@openatelier/chat-cards/tests`. */
  readonly id: string
  /** The card's own dictionary; register it with `ctx.locale` before the card. */
  readonly locale: Words
  /** Distinguish independent subjects. @param data - parsed data. @returns the subject within this kind. */
  readonly keyOf?: (data: Data) => string
  /** Reads the card from a command. A turn shows the last command of each kind. */
  readonly fromCommand?: {
    /**
     * Read one command. Rather nothing than something wrong: check both the program and what it printed.
     * @param run - the command.
     * @returns the data; undefined when this is not such a command.
     */
    read(run: CommandRun): Data | undefined
  }
  /** Reads the card from a fence. */
  readonly fromFence?: {
    /** The fence's language word, lowercase. */
    readonly language: string
    /**
     * Read what is there of the fence, also while it is being written.
     * @param text - the fence's body.
     * @param isWriting - whether more is coming.
     * @returns the reading; undefined shows the fence as code.
     */
    read(text: string, isWriting: boolean): FenceReading<Data> | undefined
  }
  /** Draws the data. When it throws, only its own place goes back to the code or to nothing. */
  readonly View: ComponentType<ChatCardProps<Data, Words>>
}

/** `ctx.chatCards`: the kinds of cards of this window. */
export interface ChatCardService {
  /**
   * Add a kind of card. Ids and fence languages are unique; a second one throws, so nothing is replaced unnoticed.
   * @param card - the kind.
   * @returns takes it away again.
   */
  register<Data, Words extends CardWords>(card: ChatCard<Data, Words>): () => void
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Kinds of conversation cards, provided by `@openatelier/chat-cards`. */
    chatCards: ChatCardService
  }
}
