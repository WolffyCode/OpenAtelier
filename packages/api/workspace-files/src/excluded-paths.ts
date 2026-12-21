/**
 * The paths a search leaves out, as a reader types them: a name, or a `/`-separated path below the searched directory,
 * taken literally. Whatever lets a reader add one checks it here.
 * @module @deepseek-ai/dsh-api-workspace-files/excluded-paths
 */

/** Why a typed rule path was refused; each reason has its own `settings.invalid.*` line. */
export type RuleInvalidReason = 'empty' | 'nul' | 'absolute' | 'parent' | 'glob'

/** A typed rule path after normalization, or why it was refused. */
export type RulePathResult =
  | { readonly kind: 'ok'; readonly path: string }
  | { readonly kind: 'invalid'; readonly reason: RuleInvalidReason }

/** Characters that would make a literal path read as a pattern. */
const GLOB = /[*?[\]{}!]/

/**
 * Normalize a typed rule path: trim it, turn `\` into `/`, merge repeated
 * `/`, and drop leading `./`, trailing `/`, and whitespace exposed at either
 * edge. Internal whitespace stays unchanged.
 *
 * Refuses an empty path, one containing NUL, an absolute one (leading `/`, a
 * drive letter such as `C:`, or `~`, including prefixes exposed by dropping
 * leading `./` and whitespace), one with a `.` or `..` segment, and one
 * containing a glob character (`* ? [ ] { } !`). Other characters, such as
 * `$` and spaces, are kept literally.
 * @param input - the text the reader typed.
 * @returns the normalized path, unchanged by normalization again, or why it was refused.
 */
export function normalizeRulePath(input: string): RulePathResult {
  const slashed = input.trim().replace(/\\/g, '/')
  if (slashed === '') return { kind: 'invalid', reason: 'empty' }
  if (slashed.includes('\0')) return { kind: 'invalid', reason: 'nul' }
  const relative = slashed.replace(/\/{2,}/g, '/').replace(/^(?:\s|\.\/)+/, '')
  if (slashed.startsWith('/') || /^(?:\/|~|[A-Za-z]:)/.test(relative)) return { kind: 'invalid', reason: 'absolute' }
  // Anchor the suffix scan at the start so long internal whitespace is not scanned repeatedly.
  const path = relative.replace(/^(.*[^\s/])?[\s/]*$/s, '$1')
  if (GLOB.test(path)) return { kind: 'invalid', reason: 'glob' }
  if (path === '') return { kind: 'invalid', reason: 'empty' }
  if (path.split('/').some(segment => segment === '.' || segment === '..')) return { kind: 'invalid', reason: 'parent' }
  return { kind: 'ok', path }
}
