/**
 * Names that are never among a directory's files, wherever they are: the Host's search leaves them out, and a tree of
 * files may.
 * @module @deepseek-ai/dsh-api-workspace-files/never-listed
 */

/** The directories version control keeps its own data in. */
export const VERSION_CONTROL_NAMES: readonly string[] = ['.git', '.svn', '.hg', '.bzr', '.jj', '.sl']

/** What no search finds or looks into, whatever its reader's rules say. */
export const NEVER_SEARCHED_NAMES: readonly string[] = [...VERSION_CONTROL_NAMES, '.DS_Store']
