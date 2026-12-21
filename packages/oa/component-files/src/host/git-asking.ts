/**
 * Asking Git about a directory nobody vouches for: opening a folder that was unpacked or copied from elsewhere must not
 * run a program its repository names. Git itself runs some for `git status`: the filters of a repository's own
 * configuration, its file monitor, and what fetches objects a partial clone lacks.
 * @module
 */
import type { GitRunner, GitRunResult } from '@deepseek-ai/dsh-workspace-changes/git'

/** Where a directory is in its repository. */
export interface Repository {
  readonly directory: string
  /** The folder Git keeps the repository in. */
  readonly gitFolder: string
  /** The way from the repository's top to the directory, empty or ending with `/`. */
  readonly prefix: string
}

/** Which command to run where. */
interface Asking {
  readonly cwd: string
  readonly signal: AbortSignal
  /** Configuration besides {@link ALWAYS}, by its keys. */
  readonly settings?: readonly (readonly [string, string])[]
}

const MONITOR_KEY = 'core.fsmonitor'
/** What no repository chooses here. */
const ALWAYS: readonly (readonly [string, string])[] = [
  [MONITOR_KEY, 'false'],
  ['core.hooksPath', '/dev/null'],
  // A folder that only looks like what Git keeps a repository in can come with any clone, and has a configuration too.
  ['safe.bareRepository', 'explicit'],
]
/** Nothing is fetched. A Git older than 2.45 knows only the second: the protocols it may use, none of them. */
const NO_FETCHING = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' }

/** What may be told to run for a file whose content is compared. */
const PROGRAM_KEYS = String.raw`^(core\.fsmonitor|filter\..*\.(clean|process))$`
/** Whose word counts: the repository's own files are not the user's. */
const REPOSITORY_SCOPES: ReadonlySet<string> = new Set(['local', 'worktree'])
const OWN_SCOPE = 'command'
/** What Git says when an object a partial clone lacks would have to be fetched. */
const LACKS_OBJECT = /promisor|lazy fetch|missing/iu

/** The first line `rev-parse` prints for a directory whose files Git looks after. */
const INSIDE = 'true\n'

function ask(git: GitRunner, args: readonly string[], { cwd, signal, settings = [] }: Asking): Promise<GitRunResult> {
  // Unlike `-c`, these keep a key whose name has a `=` in it whole.
  const all = [...ALWAYS, ...settings]
  const entries = all.flatMap(([key, value], at): [string, string][] => [[`GIT_CONFIG_KEY_${String(at)}`, key], [`GIT_CONFIG_VALUE_${String(at)}`, value]])
  return git.run(args, { cwd, signal, env: { ...NO_FETCHING, GIT_CONFIG_COUNT: String(all.length), ...Object.fromEntries(entries) } })
}

/**
 * The settings that keep Git from running the filters a repository brings; those of the user's own configuration stay.
 * @throws when they cannot be told for sure.
 */
async function withoutFilters(git: GitRunner, cwd: string, signal: AbortSignal): Promise<readonly (readonly [string, string])[]> {
  const { exitCode, stdout, truncated } = await ask(git, ['config', '--show-scope', '--includes', '--name-only', '-z', '--get-regexp', PROGRAM_KEYS], { cwd, signal })
  const words = stdout.split('\0')
  const found = words.flatMap((scope, at) => at % 2 === 0 ? [{ scope, key: words[at + 1] ?? '' }] : [])
  // A Git before 2.31 takes no settings from the environment, and would run them all.
  const isHeard = found.some(({ scope, key }) => scope === OWN_SCOPE && key === MONITOR_KEY)
  if (exitCode !== 0 || truncated || !isHeard) throw /* plain-error: Told to the Host's log alone. */ new Error(`files: the filters in ${cwd} could not be listed`)
  const filters = new Set(found.filter(({ scope, key }) => REPOSITORY_SCOPES.has(scope) && key !== MONITOR_KEY)
    .map(({ key }) => key.slice(0, key.lastIndexOf('.'))))
  return [...filters].flatMap(filter => [[`${filter}.clean`, ''], [`${filter}.process`, ''], [`${filter}.required`, 'false']] as const)
}

/**
 * Find the repository a directory is in.
 * @param git - runs Git.
 * @param directory - the directory's real path.
 * @param signal - cancellation.
 * @returns the repository; undefined outside of one, and in what Git keeps for itself or in a bare one, which have no files to tell of.
 */
export async function repositoryOf(git: GitRunner, directory: string, signal: AbortSignal): Promise<Repository | undefined> {
  const place = { cwd: directory, signal }
  // Asked apart, as the name of a folder can have a line break in it.
  const [folder, top] = await Promise.all([
    ask(git, ['rev-parse', '--is-inside-work-tree', '--absolute-git-dir'], place), ask(git, ['rev-parse', '--show-prefix'], place),
  ])
  if (folder.exitCode !== 0 || top.exitCode !== 0 || !folder.stdout.startsWith(INSIDE)) return undefined
  return { directory, gitFolder: withoutLineEnd(folder.stdout.slice(INSIDE.length)), prefix: withoutLineEnd(top.stdout) }
}

function withoutLineEnd(printed: string): string {
  return printed.replace(/\r?\n$/u, '')
}

/** Asks for the states of what is in one repository. */
export class StatusAsker {
  /** A partial clone may lack what tells a renamed item from a new one, which is not fetched. */
  private canTellRenames = true

  constructor(private readonly git: GitRunner, private readonly repository: Repository) {}

  /**
   * Run `git status`.
   * @param paths - below the directory; `.` for everything.
   * @param signal - cancellation.
   * @returns what it printed, as `git-output.ts` reads it.
   * @throws when Git fails, or cannot be asked safely.
   */
  async ask(paths: readonly string[], signal: AbortSignal): Promise<GitRunResult> {
    const { directory: cwd } = this.repository
    // Anew each time: what a configuration includes can change anywhere.
    const settings = await withoutFilters(this.git, cwd, signal)
    const run = (isTellingRenames: boolean): Promise<GitRunResult> => ask(this.git, [
      // Names are names, not patterns.
      '--literal-pathspecs', 'status', '--porcelain=v2', '-z', '--ignored=matching', '--untracked-files=normal',
      '--ignore-submodules=dirty', ...isTellingRenames ? [] : ['--no-renames'], '--', ...paths,
    ], { cwd, signal, settings })
    let ran = await run(this.canTellRenames)
    const lacksObject = ran.exitCode !== 0 && this.canTellRenames && LACKS_OBJECT.test(ran.stderr)
    if (lacksObject) {
      ran = await run(false)
      this.canTellRenames = ran.exitCode !== 0
    }
    if (ran.exitCode !== 0) throw /* plain-error: Told to the Host's log alone. */ new Error(`files: git status in ${cwd} failed: ${ran.stderr.trim()}`)
    return ran
  }
}
