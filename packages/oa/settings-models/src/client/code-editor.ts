/** The editor of a settings file: CodeMirror, as the application shows files with, made writable. @module */
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { json } from '@codemirror/lang-json'
import { bracketMatching, HighlightStyle, indentUnit, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { toml } from '@codemirror/legacy-modes/mode/toml'
import { Annotation, Compartment, EditorState, type Extension, RangeSet, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutterLineClass, keymap, lineNumbers } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { codeScopeColor, type DrawnCodeTheme } from '@deepseek-ai/dsh-client-ui-primitives/client'

type Theme = DrawnCodeTheme['theme']

/** What an editor is made with. */
export interface CodeEditorOptions {
  readonly text: string
  readonly language: 'json' | 'toml'
  readonly label: string
  readonly theme: Theme
  readonly onChange: (text: string) => void
}

/** The text was replaced by the page, not typed. */
const given = Annotation.define<boolean>()
const markLine = StateEffect.define<number | undefined>()

const badLine = Decoration.line({ attributes: { 'data-bad': '' } })
const badNumber = new class extends GutterMarker {
  override elementClass = 'cm-badNumber'
}()

/** The line something is wrong on: 1 for the first; it moves with the text until it is told anew. */
const marked = StateField.define<number | undefined>({
  create: () => undefined,
  update: (line, { effects }) => effects.reduce<number | undefined>((now, effect) => (effect.is(markLine) ? effect.value : now), line),
})

function startOf(state: EditorState): number | undefined {
  const line = state.field(marked)
  return line === undefined || line > state.doc.lines ? undefined : state.doc.line(line).from
}

const marks: Extension = [
  marked,
  EditorView.decorations.compute([marked, 'doc'], (state): DecorationSet => {
    const from = startOf(state)
    return from === undefined ? Decoration.none : Decoration.set([badLine.range(from)])
  }),
  gutterLineClass.compute([marked, 'doc'], (state): RangeSet<GutterMarker> => {
    const from = startOf(state)
    return from === undefined ? RangeSet.of<GutterMarker>([]) : RangeSet.of<GutterMarker>([badNumber.range(from)])
  }),
]

function colors(theme: Theme): Extension {
  const scopes = [
    ['variable', [tags.propertyName, tags.variableName, tags.definition(tags.propertyName)]], ['string', [tags.string]],
    ['constant.numeric', [tags.number]], ['constant.language', [tags.bool, tags.null, tags.atom]], ['comment', [tags.comment]],
    ['entity.name.type', [tags.typeName, tags.heading, tags.bracket]],
  ] as const
  return syntaxHighlighting(HighlightStyle.define(scopes.map(([scope, tag]) => ({ tag: [...tag], color: codeScopeColor(scope, theme) }))))
}

/** One mounted editor. Undoing also takes back what the page put in. */
export class CodeEditor {
  private readonly view: EditorView
  private readonly colors = new Compartment()

  /**
   * @param parent - where it goes.
   * @param options - what is in it, and who is told of a change.
   */
  constructor(parent: HTMLElement, { text, language, label, theme, onChange }: CodeEditorOptions) {
    const isTyped = EditorView.updateListener.of(({ docChanged, transactions, state }) => {
      if (docChanged && !transactions.some(transaction => transaction.annotation(given))) onChange(state.doc.toString())
    })
    this.view = new EditorView({ parent, state: EditorState.create({ doc: text, extensions: [
      lineNumbers(), history(), closeBrackets(), bracketMatching(), indentUnit.of('  '), EditorView.lineWrapping, marks,
      language === 'json' ? json() : StreamLanguage.define(toml), this.colors.of(colors(theme)),
      EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true' }),
      // Tab indents, as in every editor; Escape and then Tab leaves it.
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]), isTyped,
    ] }) })
  }

  /**
   * Have the editor show what the page has.
   * @param text - the file.
   * @param line - the line something is wrong on.
   * @param theme - the colors of code.
   */
  show(text: string, line: number | undefined, theme: Theme): void {
    const { doc } = this.view.state
    const isSame = doc.toString() === text
    this.view.dispatch({
      ...isSame ? {} : { changes: { from: 0, to: doc.length, insert: text }, annotations: given.of(true) },
      effects: [markLine.of(line), this.colors.reconfigure(colors(theme))],
    })
    this.view.contentDOM.setAttribute('aria-invalid', String(line !== undefined))
  }

  /** Put the keyboard into it. */
  focus(): void {
    this.view.focus()
  }

  /** Take it away. */
  destroy(): void {
    this.view.destroy()
  }
}
