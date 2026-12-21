/**
 * Listing files under others of their folder (目录树规格 2.3): a test under what it tests, the lock files under
 * `package.json`. The rules are the user's, and are the same for every tree.
 * @module
 */
import type { NestFiles } from '@deepseek-ai/dsh-client-ui-sidebar-files/client'

/**
 * One rule. A `*` in {@link file} stands for whatever is there, and then for the same in {@link under}; without one there,
 * a `*` in {@link under} stands for anything.
 */
export interface NestingRule {
  readonly file: string
  readonly under: readonly string[]
}

/** What goes with a source file, by the name it has in common with it. */
const WITH_SOURCE = ['*.test.ts', '*.test.tsx', '*.test.js', '*.test.jsx', '*.spec.ts', '*.spec.tsx', '*.spec.js', '*.spec.jsx', '*.module.css', '*.d.ts']

/** The rules until the user changes them. */
export const DEFAULT_NESTING: readonly NestingRule[] = [
  ...['*.ts', '*.tsx', '*.js', '*.jsx'].map(file => ({ file, under: WITH_SOURCE })),
  { file: 'tsconfig.json', under: ['tsconfig.*.json'] },
  { file: 'package.json', under: ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'] },
  { file: '.env', under: ['.env.*'] },
]

const ANYTHING = '*'

/** What the `*` of a pattern stands for in a name; empty for a pattern without one, and undefined when the name is another. */
function captured(pattern: string, name: string): string | undefined {
  const star = pattern.indexOf(ANYTHING)
  if (star < 0) return pattern === name ? '' : undefined
  const [before, after] = [pattern.slice(0, star), pattern.slice(star + 1)]
  const isLongEnough = name.length > before.length + after.length
  return isLongEnough && name.startsWith(before) && name.endsWith(after) ? name.slice(before.length, name.length - after.length) : undefined
}

/** The names a rule puts under one file. */
function namesUnder({ file, under }: NestingRule, common: string, names: ReadonlySet<string>): readonly string[] {
  if (file.includes(ANYTHING)) return under.map(pattern => pattern.replace(ANYTHING, () => common)).filter(name => names.has(name))
  return under.flatMap((pattern) => {
    if (!pattern.includes(ANYTHING)) return names.has(pattern) ? [pattern] : []
    return [...names].filter(name => captured(pattern, name) !== undefined)
  })
}

/**
 * Make the rules into what the tree asks.
 * @param rules - the rules; for a file two of them name, the first counts.
 * @returns tells which files of a folder are under which. A file is under one other, and none is under it then.
 */
export function nestBy(rules: readonly NestingRule[]): NestFiles {
  return (list) => {
    const names = new Set(list)
    const holderOf = new Map<string, string>()
    const holders = new Set<string>()
    for (const rule of rules) {
      // Most rules name one file, which is there or not.
      for (const name of rule.file.includes(ANYTHING) ? list : [rule.file]) {
        if (!names.has(name)) continue
        const common = captured(rule.file, name)
        if (common === undefined || holderOf.has(name)) continue
        for (const each of namesUnder(rule, common, names)) {
          if (each === name || holderOf.has(each) || holders.has(each)) continue
          holderOf.set(each, name)
          holders.add(name)
        }
      }
    }
    return holderOf
  }
}
