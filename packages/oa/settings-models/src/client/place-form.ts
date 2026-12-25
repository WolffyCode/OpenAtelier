/** Where a CLI is, as it is being filled in: each question is closed until it matters, and a closed one says nothing. @module */
import { placeIssues } from '../rules.ts'
import type { CliPlace, CliSettings, ProviderIssue } from '../types.ts'

/** A question of the page. */
export type PlaceRow = keyof CliPlace

/** The page as the user has it now. */
export interface PlaceForm {
  readonly cliId: string
  readonly draft: CliPlace
  readonly open: ReadonlySet<PlaceRow>
  /** The question the user just opened, whose field takes the keyboard. */
  readonly opened?: PlaceRow
  readonly issues: readonly ProviderIssue[]
  readonly isSaving: boolean
  /** Why it was not stored, where that has nothing to do with what is filled in. */
  readonly failure?: string | undefined
}

const ROWS: readonly PlaceRow[] = ['command', 'proxy', 'directory', 'variables']
const NEW_VARIABLE = { name: '', value: '', isStored: false } as const

/**
 * Open the page of a CLI, with every question open that has an answer.
 * @param cli - the CLI.
 * @returns the page; undefined for a CLI that comes with the application.
 */
export function openPlace({ id, place }: CliSettings): PlaceForm | undefined {
  if (place === undefined) return undefined
  const { command, proxy, directory, variables } = place
  const draft: CliPlace = { command, proxy, directory, variables }
  return { cliId: id, draft, open: new Set(ROWS.filter(row => draft[row].length > 0)), issues: [], isSaving: false }
}

/**
 * Open or close a question. What was filled in stays, for when it is opened again.
 * @param form - the page.
 * @param row - the question.
 * @param isOpen - whether it is to be open.
 * @returns the page after that.
 */
export function withRowOpen({ opened: _before, ...form }: PlaceForm, row: PlaceRow, isOpen: boolean): PlaceForm {
  const open = new Set(form.open)
  if (!isOpen) {
    open.delete(row)
    return { ...form, open }
  }
  open.add(row)
  const isFirstVariable = row === 'variables' && form.draft.variables.length === 0
  return { ...form, open, opened: row, draft: isFirstVariable ? { ...form.draft, variables: [NEW_VARIABLE] } : form.draft }
}

/**
 * What the page says: the answers of the open questions.
 * @param form - the page.
 * @returns where the CLI is.
 */
export function placeOf({ draft, open }: PlaceForm): CliPlace {
  const textOf = (row: 'command' | 'proxy' | 'directory'): string => (open.has(row) ? draft[row].trim() : '')
  const isFilled = ({ name, value }: CliPlace['variables'][number]): boolean => name.trim() !== '' || value !== ''
  return {
    command: textOf('command'), proxy: textOf('proxy'), directory: textOf('directory'), variables: open.has('variables') ? draft.variables.filter(isFilled) : [],
  }
}

/**
 * Check the page as far as that can be done here.
 * @param form - the page.
 * @returns what has to be put right.
 */
export function placeFormIssues(form: PlaceForm): ProviderIssue[] {
  return placeIssues(placeOf(form))
}
