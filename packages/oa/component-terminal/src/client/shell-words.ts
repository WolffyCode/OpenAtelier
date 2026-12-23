/**
 * Paths as words of a shell's command.
 * @module
 */

/** What every shell reads as itself. */
const PLAIN_WORD_PATTERN = /^[\w@%+:,./-]+$/u

/**
 * A path as one word: in single quotes, which zsh, bash and fish all read letter by letter, unless it needs none.
 * @param path - the path.
 * @returns the word.
 */
export function shellWord(path: string): string {
  return PLAIN_WORD_PATTERN.test(path) ? path : `'${path.replaceAll('\'', '\'\\\'\'')}'`
}
