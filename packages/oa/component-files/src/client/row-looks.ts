/**
 * What a tree's rows show besides the names: the Git color and letter (目录树规格 2.2), what a link leads to, and the
 * whole path once the pointer rests on them.
 * @module
 */
import type { FileBrowserInput } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'
import type { GitState } from '../types.ts'
import type { GitView } from './git-view.ts'
import type { FilesLocaleKey } from './locales.ts'
import type { FilesTranslate } from './menu.ts'

const LOOKS = {
  conflict: { color: 'var(--dsw-alias-state-error-primary)', letter: '!' },
  modified: { color: 'var(--oa-attention-fg)', letter: 'M' },
  renamed: { color: 'var(--dsw-alias-link)', letter: 'R' },
  added: { color: 'var(--dsw-alias-state-success-primary)', letter: 'A' },
  untracked: { color: 'var(--dsw-alias-state-success-primary)', letter: 'U' },
} as const

const WORDS = {
  conflict: 'git.conflict', modified: 'git.modified', renamed: 'git.renamed', added: 'git.added', untracked: 'git.untracked',
  deleted: 'git.deleted', ignored: 'git.ignored',
} as const satisfies Record<GitState, FilesLocaleKey>

/**
 * A state in words.
 * @param state - the state.
 * @param t - the dictionary.
 * @returns the words.
 */
export function gitWords(state: GitState, t: FilesTranslate): string {
  return t(WORDS[state])
}

/**
 * How the rows look.
 * @param git - the states of the tree's directory; undefined to show none.
 * @param t - the dictionary.
 * @returns tells it of each entry.
 */
export function rowLooks(git: GitView | undefined, t: FilesTranslate): NonNullable<FileBrowserInput['decorate']> {
  return ({ path, linkTarget }) => {
    const state = git?.stateOf(path)
    const words = state === undefined ? undefined : gitWords(state, t)
    const title = [path, ...linkTarget === undefined ? [] : [t('row.linkTo', { target: linkTarget })], ...words === undefined ? [] : [words]].join('\n')
    // What is gone has no row, but another item may have come in its place since.
    if (state === undefined || words === undefined || state === 'deleted') return { title }
    return state === 'ignored' ? { title, words, isFaint: true } : { title, words, ...LOOKS[state] }
  }
}
