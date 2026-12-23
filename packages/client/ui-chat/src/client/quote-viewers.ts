/** Who draws the code, Markdown and JSON quoted in a conversation: the file editor's viewers, unless the user chose. */
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { DocumentPreviewDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import { languageForPath } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  EDITOR_VIEWER, PLAIN_VIEWER, QUOTED_KINDS, QUOTE_VIEWER_FIELDS, type ChatSettings, type QuotedKind,
} from '../chat-settings.ts'

/** The user's choice for each kind: the file editor's own, plain text, or a viewer's id. */
export type QuoteViewerChoices = Readonly<Record<QuotedKind, string>>

/** One of the file editor's viewers, as far as a conversation needs it. */
export type QuoteViewer = Pick<DocumentPreviewDefinition, 'id' | 'extensions' | 'fragment' | 'title'>

/** The file editor's viewers. */
export interface DocumentViewers {
  /** Every viewer it has. */
  readonly all: readonly QuoteViewer[]
  /**
   * List the viewers of a file, the one the editor would open it with first.
   * @param name - file name or path.
   * @returns the viewers; none for a file the editor does not show.
   */
  readonly candidates: (name: string) => readonly QuoteViewer[]
}

/** The viewers of one quoted text. */
export interface QuoteDrawing {
  /** Lays the whole text out. */
  readonly document?: string | undefined
  /** Draws it line by line. */
  readonly lines?: string | undefined
}

const PLAIN_TEXT: QuoteDrawing = {}
/** A file of each kind that every viewer of the kind shows. */
const SAMPLE_NAMES: Readonly<Record<QuotedKind, string>> = { code: 'x.ts', markdown: 'x.md', json: 'x.json' }

/**
 * The kind a file name belongs to.
 * @param name - file name or path.
 * @returns its kind; anything that is neither Markdown nor JSON is code.
 */
function quotedKind(name: string): QuotedKind {
  const language = languageForPath(name) ?? ''
  if (/^mdx?$|^markdown$/u.test(language)) return 'markdown'
  return language.startsWith('json') ? 'json' : 'code'
}

/**
 * Choose who draws a quoted text.
 * @param viewers - the file editor's viewers.
 * @param choices - the user's choices.
 * @param name - the text's file name.
 * @returns the viewers, neither for plain text; undefined when the editor shows no fragment of such a file.
 */
export function selectQuoteDrawing(viewers: DocumentViewers, choices: QuoteViewerChoices, name: string): QuoteDrawing | undefined {
  const choice = choices[quotedKind(name)]
  if (choice === PLAIN_VIEWER) return PLAIN_TEXT
  const isInstalled = viewers.all.some(viewer => viewer.id === choice && viewer.fragment !== undefined)
  if (choice !== EDITOR_VIEWER && !isInstalled) return PLAIN_TEXT
  const shown = viewers.candidates(name).filter(viewer => viewer.fragment !== undefined)
  // A chosen viewer that does not know this very language leaves it to the editor's own order.
  const first = shown.find(viewer => viewer.id === choice) ?? shown[0]
  if (first === undefined) return undefined
  if (first.fragment === 'lines') return { lines: first.id }
  return { document: first.id, lines: shown.find(viewer => viewer.fragment === 'lines')?.id }
}

/**
 * The viewers a user can pick for a kind besides the file editor's order and plain text. The one that order starts
 * with is left out, since picking it would change nothing.
 * @param viewers - the file editor's viewers.
 * @param kind - the kind.
 * @param choice - the current choice, always listed while its viewer is there.
 * @returns the viewers.
 */
export function pickableViewers(viewers: DocumentViewers, kind: QuotedKind, choice: string): readonly QuoteViewer[] {
  const usual = viewers.candidates(SAMPLE_NAMES[kind]).find(viewer => viewer.fragment !== undefined)
  return viewers.all.filter((viewer) => {
    const showsKind = viewer.fragment !== undefined && viewer.extensions.some(suffix => quotedKind(`x.${suffix}`) === kind)
    return showsKind && (viewer.id !== usual?.id || viewer.id === choice)
  })
}

function acceptedChoices(settings: Partial<ChatSettings> | undefined): QuoteViewerChoices {
  const choiceOf = (kind: QuotedKind): string => settings?.[QUOTE_VIEWER_FIELDS[kind]] ?? EDITOR_VIEWER
  return { code: choiceOf('code'), markdown: choiceOf('markdown'), json: choiceOf('json') }
}

/** The user's choices, live before the Host has saved them. */
export class QuoteViewerPolicy {
  private readonly unsubscribe: () => void
  /** Current choices, reconciled with accepted Host settings when available. */
  readonly choices = createSnapshotStore<QuoteViewerChoices>(acceptedChoices(undefined))

  /** @param host - Chat settings scope persisted through the Host. */
  constructor(private readonly host: ConfigForm<ChatSettings>) {
    const adopt = (): void => {
      const { value } = host.getSnapshot()
      if (value === undefined) return
      const accepted = acceptedChoices(value)
      const current = this.choices.getSnapshot()
      if (QUOTED_KINDS.some(kind => accepted[kind] !== current[kind])) this.choices.set(accepted)
    }
    this.unsubscribe = host.subscribe(adopt)
    adopt()
  }

  /** Release the accepted-value subscription. */
  dispose(): void { this.unsubscribe() }

  /**
   * Publish a choice immediately and queue its Host write.
   * @param kind - the kind of text.
   * @param choice - the file editor's own, plain text, or a viewer's id.
   */
  choose(kind: QuotedKind, choice: string): void {
    const current = this.choices.getSnapshot()
    if (choice === current[kind]) return
    this.choices.set({ ...current, [kind]: choice })
    void this.host.set(QUOTE_VIEWER_FIELDS[kind], choice)
  }
}
