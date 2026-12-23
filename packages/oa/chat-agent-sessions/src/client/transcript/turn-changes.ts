/** What an agent's turns changed in files, for the card and the review DSH shows of its own turns. */
import type { ChangesDiff, ChangesHunk, ChangesListener, ChangesSource, ChangesSummary } from '@deepseek-ai/dsh-client-ui-deliverables/client'
import { fragmentHunks } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { FileChange } from '@openatelier/agent-contracts/public'

/** One turn's changes in the order they were made. */
export interface TurnChanges {
  readonly turn: number
  readonly cwd: string
  readonly changes: readonly FileChange[]
}

/** Everything one turn did to a file. */
interface ChangedFile {
  readonly path: string
  readonly isNew: boolean
  isGone: boolean
  readonly hunks: ChangesHunk[]
}

/** One turn's changes and what they add up to. */
interface KnownTurn { readonly turn: TurnChanges; readonly files: readonly ChangedFile[] }

const HUNK_HEAD = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u
const NOTHING = '/dev/null'

/** The hunks of a unified diff. A head without numbers does not say where in the file its lines are. */
function patchHunks(diff: string): ChangesHunk[] {
  const hunks: ChangesHunk[] = []
  // Some agents leave the space off an empty line both sides have.
  const lines = diff.replace(/\n$/u, '').split('\n').map(line => line === '' ? ' ' : line)
  for (const line of lines) {
    if (line.startsWith('@@')) {
      const [, oldStart, , newStart] = HUNK_HEAD.exec(line) ?? []
      const start = { oldLines: 0, newLines: 0, lines: [] }
      hunks.push(oldStart === undefined
        ? { oldStart: 1, newStart: 1, ...start, unplaced: true }
        : { oldStart: Number(oldStart), newStart: Number(newStart), ...start })
      continue
    }
    const hunk = hunks.at(-1)
    // Anything else is a remark, such as that the file ends without a line break.
    if (hunk === undefined || !/^[-+ ]/u.test(line)) continue
    hunk.lines.push(line)
    if (!line.startsWith('+')) hunk.oldLines += 1
    if (!line.startsWith('-')) hunk.newLines += 1
  }
  return hunks
}

/** What one change does. The texts of an edit are only the part it replaced, wherever in the file that is. */
function readChange(change: FileChange): Pick<ChangedFile, 'isNew' | 'isGone' | 'hunks'> {
  if ('diff' in change) {
    const head = change.diff.split(/^@@/mu)[0] ?? ''
    const isAbsent = (side: string, mark: string): boolean => head.includes(`${side} ${NOTHING}`) || new RegExp(`^${mark} file mode`, 'mu').test(head)
    return { isNew: isAbsent('---', 'new'), isGone: isAbsent('+++', 'deleted'), hunks: patchHunks(change.diff) }
  }
  const { before, after } = change
  const isWhole = before === null || after === null
  const hunks = fragmentHunks({ oldText: before, newText: after ?? '' })
  // Without the text before, the file may be new or written over, and nobody says which.
  return { isNew: false, isGone: after === null, hunks: isWhole ? hunks : hunks.map(hunk => ({ ...hunk, unplaced: true })) }
}

/** A path as the list shows it: from the conversation's directory for a file in it, else whole. */
function shownPath(path: string, cwd: string): string {
  const root = cwd.endsWith('/') ? cwd : `${cwd}/`
  return path.startsWith(root) ? path.slice(root.length) : path
}

/**
 * Put together what a turn did to each file.
 * @param turn - its changes.
 * @returns the files in the order of their paths, without those that were made and removed again.
 */
export function changedFiles({ changes, cwd }: Pick<TurnChanges, 'changes' | 'cwd'>): readonly ChangedFile[] {
  const files = new Map<string, ChangedFile>()
  for (const change of changes) {
    const from = shownPath(change.path, cwd)
    const path = change.movedTo === undefined ? from : shownPath(change.movedTo, cwd)
    const { isNew, isGone, hunks } = readChange(change)
    const known = files.get(from)
    files.delete(from)
    files.set(path, { path, isNew: known?.isNew ?? isNew, isGone, hunks: [...known?.hunks ?? [], ...hunks] })
  }
  return [...files.values()].filter(file => !(file.isNew && file.isGone)).sort((left, right) => left.path.localeCompare(right.path))
}

function count(hunks: readonly ChangesHunk[], sign: '+' | '-'): number {
  return hunks.reduce((sum, hunk) => sum + hunk.lines.filter(line => line.startsWith(sign)).length, 0)
}

/** Keeps what the turns of the open conversations changed. */
export class AgentChanges implements ChangesSource {
  private readonly turns = new Map<SessionId, Map<number, KnownTurn>>()
  private readonly listeners = new Set<ChangesListener>()

  /** @param owns - whether a Session is an agent's. */
  constructor(readonly owns: (sessionId: SessionId) => boolean) {}

  /**
   * Take in what a turn changed.
   * @param sessionId - its conversation.
   * @param seq - the event that announces it.
   * @param turn - the changes.
   */
  record(sessionId: SessionId, seq: number, turn: TurnChanges): void {
    const known = this.turns.get(sessionId) ?? new Map<number, KnownTurn>()
    known.set(seq, { turn, files: changedFiles(turn) })
    this.turns.set(sessionId, known)
    this.tell(sessionId, seq)
  }

  /** Let go of a conversation that closed. Its next window announces its turns anew, under sequences used before. */
  forget(sessionId: SessionId): void {
    this.turns.delete(sessionId)
    this.tell(sessionId)
  }

  subscribe(listener: ChangesListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private tell(sessionId: SessionId, seq?: number): void {
    for (const listener of this.listeners) listener(sessionId, seq)
  }

  summary(sessionId: SessionId, seq: number): ChangesSummary | undefined {
    const known = this.turns.get(sessionId)?.get(seq)
    if (known === undefined) return undefined
    const { turn } = known
    const files = known.files.map(({ path, hunks }) => ({ path, display: path, added: count(hunks, '+'), deleted: count(hunks, '-') }))
    const sum = (side: 'added' | 'deleted'): number => files.reduce((total, file) => total + file[side], 0)
    return { turn: turn.turn, cwd: turn.cwd, files, total: files.length, added: sum('added'), deleted: sum('deleted') }
  }

  diff(sessionId: SessionId, seq: number, index: number): ChangesDiff | undefined {
    const file = this.turns.get(sessionId)?.get(seq)?.files[index]
    if (file === undefined) return undefined
    const { path, isNew, isGone, hunks } = file
    return { kind: 'text', path, display: path, before: !isNew, after: !isGone, coarse: false, hunks }
  }
}
