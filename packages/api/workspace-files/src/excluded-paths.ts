/**
 * The paths a search leaves out, as a reader types them: a name, or a `/`-separated path below the searched directory,
 * where `*` stands for any characters but `/`, and `**` between slashes for any folders. A name after a `/` is that of an
 * entry right in the searched directory. Whatever lets a reader add one checks it here, and whatever leaves paths out asks
 * {@link PathExclusions}.
 * @module @deepseek-ai/dsh-api-workspace-files/excluded-paths
 */

/** Why a typed rule path was refused; each reason has its own `settings.invalid.*` line. */
export type RuleInvalidReason = 'empty' | 'nul' | 'absolute' | 'parent' | 'glob'

/** A typed rule path after normalization, or why it was refused. */
export type RulePathResult =
  | { readonly kind: 'ok'; readonly path: string }
  | { readonly kind: 'invalid'; readonly reason: RuleInvalidReason }

/** Characters other tools read as patterns, and nothing here does. */
const OTHER_GLOB = /[?[\]{}!]/

/**
 * Normalize a typed rule path: trim it, turn `\` into `/`, merge repeated
 * `/`, and drop leading `./`, trailing `/`, and whitespace exposed at either
 * edge. Internal whitespace stays unchanged.
 *
 * Refuses an empty path, one containing NUL, an absolute one (leading `/`, a
 * drive letter such as `C:`, or `~`, including prefixes exposed by dropping
 * leading `./` and whitespace), one with a `.` or `..` segment, and one
 * containing a glob character other than `*` (`? [ ] { } !`). Other characters,
 * such as `$` and spaces, are kept literally.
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
  if (OTHER_GLOB.test(path)) return { kind: 'invalid', reason: 'glob' }
  if (path === '') return { kind: 'invalid', reason: 'empty' }
  if (path.split('/').some(segment => segment === '.' || segment === '..')) return { kind: 'invalid', reason: 'parent' }
  return { kind: 'ok', path }
}

/** One part of such a line. A `/` before it begins at the searched directory, as in a `.gitignore`. */
function rulePathOf(part: string): string | undefined {
  const typed = part.trim()
  const fromTop = typed.replace(/^\/+/u, '')
  const result = normalizeRulePath(fromTop)
  if (result.kind === 'invalid') return undefined
  // A path of several names begins there without it.
  const isNameAtTop = fromTop !== typed && !result.path.includes('/')
  return isNameAtTop ? `/${result.path}` : result.path
}

/**
 * The rule paths in one line of text, between commas.
 * @param text - what the reader typed, perhaps not to its end.
 * @returns the paths as {@link PathExclusions} takes them, each once; a part that is refused, or not there yet, is left out.
 */
export function rulePathsIn(text: string): readonly string[] {
  return [...new Set(text.split(/[,，]/u).map(rulePathOf).filter(path => path !== undefined))]
}

/** The pattern of a rule, which reads stars as ripgrep does, as the files are listed by the same rules. */
function patternOf(path: string): RegExp {
  const names = path.split('/')
  const source = names.map((name, at) => {
    const isLast = at === names.length - 1
    if (name === '**') return isLast ? '.*' : '(?:.*/)?'
    const own = name.replace(/[.+^$()|?[\]{}\\]/g, '\\$&').replace(/\*+/g, '[^/]*')
    return isLast ? own : `${own}/`
  }).join('')
  return new RegExp(`^${source}$`, 'su')
}

/** Rule paths put to files and folders. A folder that is left out takes everything in it along, which its caller sees to. */
export class PathExclusions {
  private readonly names: ReadonlySet<string>
  private readonly places: ReadonlySet<string>
  private readonly namePatterns: readonly RegExp[]
  private readonly placePatterns: readonly RegExp[]
  /** Nothing is left out. */
  readonly isEmpty: boolean

  /** @param paths - rule paths as {@link normalizeRulePath} or {@link rulePathsIn} gives them. */
  constructor(paths: readonly string[]) {
    const isPattern = (path: string): boolean => path.includes('*')
    const names = paths.filter(path => !path.includes('/'))
    const places = paths.filter(path => path.includes('/')).map(path => path.replace(/^\//u, ''))
    this.names = new Set(names.filter(path => !isPattern(path)))
    this.places = new Set(places.filter(path => !isPattern(path)))
    this.namePatterns = names.filter(isPattern).map(patternOf)
    this.placePatterns = places.filter(isPattern).map(patternOf)
    this.isEmpty = paths.length === 0
  }

  /**
   * Whether a rule names an entry itself.
   * @param name - its name.
   * @param relativePath - gives its `/`-joined path below the searched directory, when a rule asks for it.
   * @returns true for one that is left out.
   */
  excludes(name: string, relativePath: () => string): boolean {
    if (this.names.has(name) || this.namePatterns.some(pattern => pattern.test(name))) return true
    if (this.places.size === 0 && this.placePatterns.length === 0) return false
    const path = relativePath()
    return this.places.has(path) || this.placePatterns.some(pattern => pattern.test(path))
  }

  /**
   * Whether a rule names an entry or a folder it is in.
   * @param path - its `/`-joined path below the searched directory.
   * @returns true for one that is left out.
   */
  excludesWithin(path: string): boolean {
    let start = 0
    for (let end = path.indexOf('/'); ; end = path.indexOf('/', start)) {
      const until = end < 0 ? path.length : end
      if (this.excludes(path.slice(start, until), () => path.slice(0, until))) return true
      if (end < 0) return false
      start = end + 1
    }
  }
}
