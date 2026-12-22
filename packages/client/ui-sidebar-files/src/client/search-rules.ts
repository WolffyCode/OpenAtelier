/**
 * Search exclusion rules and the search preferences that carry them.
 *
 * A rule names files and directories the workspace search leaves out, by name
 * or by path. A path without `/` is a name and matches every file or directory
 * of that name at any depth; a path with `/` is relative to the workspace root
 * and matches that one file or directory. A `*` in either stands for any
 * characters but `/`. An excluded directory's contents are left out with it. This module keeps the editable list, checks what the
 * reader types, and reads the list back from a stored value; the Host's
 * workspace search applies the rules.
 *
 * How a typed path is read is the Host search's, in `@deepseek-ai/dsh-api-workspace-files/excluded-paths`.
 *
 * The list records no origin: a default path the reader removed and then
 * added again by hand counts as a default that is present.
 */
import { normalizeRulePath, type RuleInvalidReason } from '@deepseek-ai/dsh-api-workspace-files/excluded-paths'

/** One exclusion rule as the settings list shows and stores it. */
export interface ExclusionRule {
  /** Normalized name or `/`-separated workspace-relative path of a file or directory. */
  readonly path: string
  /** Whether the search leaves this path out now. */
  readonly enabled: boolean
}

/** The search panel's persisted choices. */
export interface WorkspaceSearchPreferences {
  /** Exclusion rules, newest first. */
  readonly rules: readonly ExclusionRule[]
  /** What a search by name leaves out, as its reader wrote it: rules apart by commas. */
  readonly excluded: string
  /** Whether results include hidden entries. */
  readonly showHidden: boolean
  /** Whether the search leaves out entries the workspace's `.gitignore` files ignore. */
  readonly respectGitignore: boolean
}

/**
 * Names excluded until the reader changes the list, in the order a restore
 * lists them: version-control, package-manager, and build output directories,
 * then the metadata files and directories macOS and Windows write into folders
 * and volumes.
 */
const DEFAULT_EXCLUDED_PATHS: readonly string[] = [
  '.git', '.hg', '.next', '.pnpm-store', '.svn', '.turbo', '.yarn', 'build', 'coverage', 'dist', 'node_modules',
  '.DS_Store', '.Spotlight-V100', '.Trashes', '.fseventsd', 'Thumbs.db', 'desktop.ini', '$RECYCLE.BIN', 'System Volume Information',
]

/**
 * The rules before the reader changes them, every one enabled.
 * @returns a new list.
 */
export function defaultRules(): ExclusionRule[] {
  return DEFAULT_EXCLUDED_PATHS.map(path => ({ path, enabled: true }))
}

/**
 * The preferences before the reader changes anything.
 * @returns the default rules, nothing excluded in writing, hidden entries not shown, and `.gitignore` respected.
 */
export function defaultSearchPreferences(): WorkspaceSearchPreferences {
  return { rules: defaultRules(), excluded: '', showHidden: false, respectGitignore: true }
}

/**
 * Add a typed rule at the top of the list, enabled.
 *
 * A rule whose normalized path is already listed, enabled or not, is enabled
 * and moved to the top instead of being listed twice. Paths compare exactly.
 * @param rules - the current list.
 * @param input - the text the reader typed.
 * @returns the new list, or why the text was refused.
 */
export function addRule(
  rules: readonly ExclusionRule[],
  input: string,
): { readonly kind: 'ok'; readonly rules: readonly ExclusionRule[] } | { readonly kind: 'invalid'; readonly reason: RuleInvalidReason } {
  const normalized = normalizeRulePath(input)
  if (normalized.kind === 'invalid') return normalized
  const { path } = normalized
  return { kind: 'ok', rules: [{ path, enabled: true }, ...rules.filter(rule => rule.path !== path)] }
}

/**
 * Remove one rule.
 * @param rules - the current list.
 * @param path - the rule's normalized path.
 * @returns the list without it; an unlisted path leaves the list as it was.
 */
export function removeRule(rules: readonly ExclusionRule[], path: string): readonly ExclusionRule[] {
  return rules.filter(rule => rule.path !== path)
}

/**
 * Enable or disable one rule in place.
 * @param rules - the current list.
 * @param path - the rule's normalized path.
 * @param enabled - whether the search leaves the path out.
 * @returns the list with that rule changed; an unlisted path leaves the list as it was.
 */
export function setRuleEnabled(rules: readonly ExclusionRule[], path: string, enabled: boolean): readonly ExclusionRule[] {
  return rules.map(rule => rule.path === path && rule.enabled !== enabled ? { path, enabled } : rule)
}

/**
 * The paths the search leaves out.
 * @param rules - the current list.
 * @returns the enabled rules' paths, in list order.
 */
export function enabledPaths(rules: readonly ExclusionRule[]): string[] {
  return rules.filter(rule => rule.enabled).map(rule => rule.path)
}

/**
 * Whether a rule list is {@link defaultRules}: the same paths in the same order, all of them enabled.
 * @param rules - the current list.
 * @returns `true` when nothing differs.
 */
export function isDefaultRules(rules: readonly ExclusionRule[]): boolean {
  const defaults = defaultRules()
  return rules.length === defaults.length
    && rules.every((rule, index) => rule.path === defaults[index]?.path && rule.enabled === defaults[index].enabled)
}

/**
 * Read preferences back from a value browser storage holds, which any earlier
 * build or the reader may have written, after its JSON text was parsed.
 *
 * Each field is read on its own: a missing or mistyped `rules` array,
 * `excluded`, `showHidden`, or `respectGitignore` takes the current default, so an entry
 * that stores only the fields the reader changed keeps the defaults of the
 * running build for the rest. A value that is not an object gives the
 * defaults. Inside a `rules` array, a rule that is not an object with a string
 * `path` and a boolean `enabled`, or whose path `normalizeRulePath` refuses,
 * is dropped; a rule whose normalized path repeats an earlier one is dropped
 * too. A stored empty list stays empty.
 * @param value - the parsed stored value.
 * @param defaults - what a missing or malformed field gets.
 * @returns the preferences to use.
 */
export function readSearchPreferences(value: unknown, defaults = defaultSearchPreferences()): WorkspaceSearchPreferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return defaults
  const field = (name: string): unknown => Object.hasOwn(value, name) ? Object.getOwnPropertyDescriptor(value, name)?.value : undefined
  const rules = field('rules')
  const showHidden = field('showHidden')
  const respectGitignore = field('respectGitignore')
  const excluded = field('excluded')
  return {
    rules: Array.isArray(rules) ? readRules(rules) : defaults.rules,
    excluded: typeof excluded === 'string' ? excluded : defaults.excluded,
    showHidden: typeof showHidden === 'boolean' ? showHidden : defaults.showHidden,
    respectGitignore: typeof respectGitignore === 'boolean' ? respectGitignore : defaults.respectGitignore,
  }
}

/**
 * The well-formed rules of a stored list, normalized, in stored order.
 * @param rules - the stored list.
 * @returns the rules to use.
 */
function readRules(rules: readonly unknown[]): ExclusionRule[] {
  const parsed: ExclusionRule[] = []
  for (const rule of rules) {
    if (typeof rule !== 'object' || rule === null || !('path' in rule) || !('enabled' in rule)) continue
    const { path, enabled } = rule
    if (typeof path !== 'string' || typeof enabled !== 'boolean') continue
    const normalized = normalizeRulePath(path)
    if (normalized.kind === 'invalid' || parsed.some(kept => kept.path === normalized.path)) continue
    parsed.push({ path: normalized.path, enabled })
  }
  return parsed
}

/**
 * The fields of preferences that differ from the defaults, as browser storage
 * keeps them: a field equal to its default is left out, so a later build's
 * default reaches it.
 * @param preferences - the preferences to store.
 * @param defaults - what they are compared with.
 * @returns the differing fields, or `undefined` when nothing differs.
 */
export function changedSearchPreferences(
  preferences: WorkspaceSearchPreferences, defaults = defaultSearchPreferences(),
): Partial<WorkspaceSearchPreferences> | undefined {
  const changed: { -readonly [K in keyof WorkspaceSearchPreferences]?: WorkspaceSearchPreferences[K] } = {}
  if (!isDefaultRules(preferences.rules)) {
    changed.rules = preferences.rules.map(rule => ({ path: rule.path, enabled: rule.enabled }))
  }
  if (preferences.excluded !== defaults.excluded) changed.excluded = preferences.excluded
  if (preferences.showHidden !== defaults.showHidden) changed.showHidden = preferences.showHidden
  if (preferences.respectGitignore !== defaults.respectGitignore) changed.respectGitignore = preferences.respectGitignore
  return Object.keys(changed).length === 0 ? undefined : changed
}

/**
 * Whether the tree treats an entry as hidden: its name starts with `.`. The
 * Host's search judges names the same way, except on a Windows Host, where
 * ripgrep also treats an entry with the hidden file attribute as hidden. The
 * tree lists names one level at a time under the workspace root, so a name is
 * judged on its own.
 * @param entry - a listed entry.
 * @returns `true` for a hidden entry.
 */
export function isHiddenEntry(entry: { readonly name: string }): boolean {
  return entry.name.startsWith('.')
}
