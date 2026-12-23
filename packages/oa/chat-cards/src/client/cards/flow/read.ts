/** Reads the flowchart part of mermaid's language, which is all the picture needs. */

import { fieldsOf, lineOf, numberOf, wordOf, type Fields } from '../../model/fields.ts'

/** What a block stands for. */
export type FlowKind = 'start' | 'ask' | 'work' | 'end'

/** One block. */
export interface FlowNode {
  readonly id: string
  readonly name: string
  readonly kind: FlowKind
  /** One sentence about it, and where it is in the project, as far as the agent says. */
  readonly note?: string
  readonly file?: string
  readonly line?: number
}

/** One line from a block to another. */
export interface FlowEdge {
  readonly from: string
  readonly to: string
  readonly label: string
  readonly isDashed: boolean
}

/** A picture that can be drawn. */
export interface FlowGraph {
  readonly title: string
  readonly nodes: readonly FlowNode[]
  readonly edges: readonly FlowEdge[]
}

/** What is wrong with a line. `expected` is the character or word that is missing there. */
export interface FlowProblem {
  /** 1-based. */
  readonly line: number
  readonly reason: 'unclosed' | 'unread' | 'empty'
  readonly expected: string
}

/** What came of reading: another kind of diagram and one too large for a card are left as code. */
export type FlowReading =
  | { readonly kind: 'graph'; readonly graph: FlowGraph }
  | { readonly kind: 'broken'; readonly problem: FlowProblem }
  | { readonly kind: 'other' | 'too-large' }

/** More than this cannot be read in a card. */
export const FLOW_LIMITS = { nodes: 40, edges: 60, code: 20_000, name: 120 } as const

type Shape = 'box' | 'round' | 'ask'
interface Bracket { readonly open: string; readonly close: string; readonly shape: Shape }

/** The longest opening first: `([` is no `(`. */
const BRACKETS: readonly Bracket[] = [
  { open: '(((', close: ')))', shape: 'round' }, { open: '((', close: '))', shape: 'round' }, { open: '([', close: '])', shape: 'round' },
  { open: '[[', close: ']]', shape: 'box' }, { open: '[(', close: ')]', shape: 'box' }, { open: '[/', close: '/]', shape: 'box' },
  { open: '[\\', close: '\\]', shape: 'box' }, { open: '{{', close: '}}', shape: 'box' }, { open: '{', close: '}', shape: 'ask' },
  { open: '[', close: ']', shape: 'box' }, { open: '(', close: ')', shape: 'box' }, { open: '>', close: ']', shape: 'box' },
]
/** Slanted boxes close with either slash. */
const SLANTED: Readonly<Record<string, string>> = { '/]': '\\]', '\\]': '/]' }
const HEADER = /^\s*(?:flowchart(?:-elk)?|graph)(?=\s|;|$)\s*(?:TB|TD|BT|RL|LR)?\s*;?/u
/** Lines about looks and groups. A group's frame is not drawn, its blocks are. */
const PASSED_OVER = /^(?:classDef|class|style|linkStyle|click|direction|accTitle|accDescr|subgraph|end)(?=\s|:|;|\{|$)/u
const ID = /^[\p{L}\p{N}_]+(?:[-.](?![-.>])[\p{L}\p{N}_]+)*/u
const PLAIN_LINK = /^(?:[A-Za-z]\w*@)?[<xo]?(--+[->xo]|==+[=>xo]|-\.+-[>xo]?|~~~+)/u
const WORDED_LINK = /^[<xo]?(--|==|-\.)\s*(?![->=.])(.*?)\s*(--+[->xo]|==+[=>xo]|\.+-[>xo]?)/u
const NOTE = /^%%\s*oa\s*(\{.*\})\s*$/u
const KINDS: readonly FlowKind[] = ['start', 'ask', 'work', 'end']

interface Draft { name: string | undefined; shape: Shape }

function plainText(raw: string): string {
  const unquoted = raw.trim().replace(/^"([\s\S]*)"$/u, '$1')
  // Text in backticks is Markdown; only its emphasis is of use here, and that is left out.
  const text = /^`[\s\S]*`$/u.test(unquoted) ? unquoted.slice(1, -1).replace(/\*\*|__/gu, '') : unquoted
  return text.replace(/<br\s*\/?>|\\n/giu, ' ').replaceAll('#quot;', '"').replaceAll('#35;', '#').replace(/\s+/gu, ' ').trim().slice(0, FLOW_LIMITS.name)
}

/** One statement after another, each with what is left of it to read. */
class Reader {
  readonly blocks = new Map<string, Draft>()
  readonly edges: FlowEdge[] = []
  private rest = ''

  problem?: Omit<FlowProblem, 'line'>

  private invalid(reason: FlowProblem['reason'], expected: string): string {
    this.problem = { reason, expected }
    this.rest = ''
    return ''
  }

  statement(text: string): void {
    this.rest = text.trim()
    while (this.rest !== '' && !this.take(/^;\s*/u)) {
      let from = this.group()
      let link = this.link()
      while (link !== undefined) {
        const to = this.group()
        const { label, isDashed, isShown } = link
        if (isShown && this.edges.length + from.length * to.length > FLOW_LIMITS.edges) {
          this.edges.length = FLOW_LIMITS.edges + 1
          return
        }
        if (isShown) for (const a of from) for (const b of to) this.edges.push({ from: a, to: b, label, isDashed })
        from = to
        link = this.link()
      }
      if (this.rest !== '' && !this.take(/^;\s*/u)) this.invalid('unread', this.rest.slice(0, 20))
    }
  }

  private take(pattern: RegExp): RegExpExecArray | undefined {
    const found = pattern.exec(this.rest) ?? undefined
    if (found !== undefined) this.rest = this.rest.slice(found[0].length).trimStart()
    return found
  }

  private group(): string[] {
    const ids = [this.block()]
    while (this.take(/^&\s*/u) !== undefined) ids.push(this.block())
    return ids
  }

  private block(): string {
    const id = this.take(ID)?.[0]
    if (id === undefined) return this.invalid('unread', this.rest.slice(0, 20))
    const known = this.blocks.get(id) ?? { name: undefined, shape: 'box' }
    this.blocks.set(id, known)
    const bracket = BRACKETS.find(({ open }) => this.rest.startsWith(open))
    if (bracket !== undefined) {
      known.name = plainText(this.inside(bracket))
      known.shape = bracket.shape
    }
    const more = this.take(/^@\{([^}]*)\}/u)?.[1]
    if (more !== undefined) {
      const label = /label:\s*(?:"([^"]*)"|([^,]+))/u.exec(more)
      if (label !== null) known.name = plainText(label[1] ?? label[2] ?? '')
      if (/shape:\s*(?:diam|diamond|decision|question)\b/u.test(more)) known.shape = 'ask'
      if (/shape:\s*(?:stadium|pill|terminal|circle|circ)\b/u.test(more)) known.shape = 'round'
    }
    this.take(/^:::[\w-]+/u)
    return id
  }

  private inside({ open, close }: Bracket): string {
    const body = this.rest.slice(open.length)
    const quoted = /^\s*"[^"]*"\s*/u.exec(body)?.[0]
    const from = quoted?.length ?? 0
    if (quoted === undefined && /^\s*"/u.test(body)) return this.invalid('unclosed', '"')
    const other = SLANTED[close]
    const ends = [close, ...other === undefined ? [] : [other]].map(end => body.indexOf(end, from)).filter(at => at >= 0)
    if (ends.length === 0) return this.invalid('unclosed', close)
    const end = Math.min(...ends)
    this.rest = body.slice(end + close.length).trimStart()
    return body.slice(0, end)
  }

  private link(): { label: string; isDashed: boolean; isShown: boolean } | undefined {
    const plain = this.take(PLAIN_LINK)
    if (plain !== undefined) {
      const line = plain[1] ?? ''
      const isPiped = this.rest.startsWith('|')
      const label = this.take(/^\|([^|]*)\|/u)?.[1]
      if (isPiped && label === undefined) { this.invalid('unclosed', '|'); return undefined }
      return { label: plainText(label ?? ''), isDashed: line.includes('.'), isShown: !line.startsWith('~') }
    }
    const worded = this.take(WORDED_LINK)
    if (worded === undefined) return undefined
    return { label: plainText(worded[2] ?? ''), isDashed: worded[1] === '-.', isShown: true }
  }
}

function noteIn(line: string): Fields | undefined {
  const json = NOTE.exec(line)?.[1]
  if (json === undefined) return undefined
  try {
    return fieldsOf(JSON.parse(json))
  } catch (_brokenNote) {
    // A note is an extra: a broken one leaves the picture as it is.
    return undefined
  }
}

function kindOf({ shape }: Draft, note: Fields | undefined, hasWayIn: boolean, hasWayOut: boolean): FlowKind {
  const told = wordOf(note?.kind, KINDS)
  if (told !== undefined) return told
  if (shape === 'ask') return 'ask'
  if (shape === 'round' && !hasWayIn) return 'start'
  return shape === 'round' && !hasWayOut ? 'end' : 'work'
}

/**
 * Read a mermaid block.
 * @param code - its text.
 * @param isWriting - whether more of it is still to come: then what cannot be read yet at the end is left out.
 * @returns the picture, or why there is none.
 */
export function readFlow(code: string, isWriting = false): FlowReading {
  if (code.length > FLOW_LIMITS.code) return { kind: 'too-large' }
  const lines = code.split(/\r?\n/u)
  if (isWriting) lines.pop()
  const reader = new Reader()
  const notes = new Map<string, Fields>()
  let title = ''
  let hasHeader = false
  let isFrontMatter = false
  for (const [index, line] of lines.entries()) {
    const text = line.trim()
    if (text === '---' && !hasHeader) {
      isFrontMatter = !isFrontMatter
      continue
    }
    if (isFrontMatter) {
      title = plainText(/^title:\s*(.+)$/u.exec(text)?.[1] ?? title)
      continue
    }
    if (text.startsWith('%%')) {
      const note = noteIn(text)
      if (typeof note?.id === 'string') notes.set(note.id, note)
      title = lineOf(note?.title) ?? title
      continue
    }
    if (text === '') continue
    let statement = text
    if (!hasHeader) {
      const header = HEADER.exec(text)
      if (header === null) return { kind: 'other' }
      hasHeader = true
      statement = text.slice(header[0].length)
    }
    if (PASSED_OVER.test(statement)) continue
    reader.statement(statement.replace(/\s%%.*$/u, ''))
    if (reader.edges.length > FLOW_LIMITS.edges || reader.blocks.size > FLOW_LIMITS.nodes) return { kind: 'too-large' }
    if (reader.problem) {
      if (isWriting) break
      return { kind: 'broken', problem: { line: index + 1, ...reader.problem } }
    }
  }
  const { blocks, edges } = reader
  if (blocks.size === 0) return isWriting || !hasHeader ? { kind: 'other' } : { kind: 'broken', problem: { line: lines.length, reason: 'empty', expected: '' } }
  if (blocks.size > FLOW_LIMITS.nodes || edges.length > FLOW_LIMITS.edges) return { kind: 'too-large' }
  const withWayIn = new Set(edges.map(({ to }) => to))
  const withWayOut = new Set(edges.map(({ from }) => from))
  const nodes = [...blocks].map(([id, draft]): FlowNode => {
    const told = notes.get(id)
    const [note, file, line] = [lineOf(told?.text), lineOf(told?.file), numberOf(told?.line)]
    const at = line !== undefined && Number.isInteger(line) && line > 0 ? line : undefined
    return {
      id, name: draft.name === undefined || draft.name === '' ? id : draft.name, kind: kindOf(draft, told, withWayIn.has(id), withWayOut.has(id)),
      ...note === undefined ? {} : { note }, ...file === undefined ? {} : { file },
      ...file === undefined || at === undefined ? {} : { line: at },
    }
  })
  return { kind: 'graph', graph: { title, nodes, edges } }
}
