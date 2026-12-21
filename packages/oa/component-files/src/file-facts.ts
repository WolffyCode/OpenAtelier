/**
 * `ctx.fileFacts`: what a tree tells of its files besides their names, which DSH's listing has. Its endpoints name no
 * Session, so they are the owner's alone, as those of `ctx.fileChanges` are.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-subprocess'
import { GitRunner, resolveGit } from '@deepseek-ai/dsh-workspace-changes/git'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { followGit, watchFolder } from './host/git-states.ts'
import { factsOf, sizeOf } from './host/item-facts.ts'
import { directoryRequest, placeRequest, requestIn } from './host/requests.ts'
import type { FolderSize, GitFrame, ItemFacts, TreePlace } from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** What file trees tell of files, provided by `@openatelier/component-files`. */
    fileFacts: FileFactsService
  }
}

const GIT_LIMITS = { timeoutMs: 60_000, outputMaxBytes: 32 * 1024 * 1024 }

/** The facts as the browser asks for them. */
export class FileFactsService extends TypertRemoteService {
  static inject = ['subprocess']

  private runner: Promise<GitRunner | null> | undefined

  /** @param ctx - Host plugin context. */
  constructor(ctx: Context) {
    super(ctx, 'fileFacts')
  }

  /**
   * Tell of one item.
   * @param place - the item.
   * @returns what it is, how large, and when it was changed.
   */
  @Remote
  async describe(place: TreePlace): Promise<ItemFacts> {
    return factsOf(requestIn(placeRequest, place))
  }

  /**
   * Count what is in a folder.
   * @param place - the folder.
   * @param signal - ends the counting.
   * @returns how much there is so far, and at last in all.
   */
  @Remote({ mode: 'stream' })
  measure(place: TreePlace, signal: AbortSignal): AsyncIterable<FolderSize> {
    return sizeOf(requestIn(placeRequest, place), signal)
  }

  /**
   * Follow the Git states of what is in a directory.
   * @param directory - its absolute path.
   * @param signal - ends the following.
   * @returns all of them, and then what changed.
   */
  @Remote({ mode: 'stream' })
  followGit(directory: string, signal: AbortSignal): AsyncIterable<GitFrame> {
    return followGit(requestIn(directoryRequest, directory), {
      runner: () => this.gitRunner(),
      watchFolder,
      report: (error) => { console.error('files: Git could not be asked', error) },
    }, signal)
  }

  /** Looked for once; a Git installed later is found after the next start. */
  private gitRunner(): Promise<GitRunner | null> {
    this.runner ??= resolveGit(this.ctx.subprocess, new AbortController().signal)
      .then(executable => executable === null ? null : new GitRunner(this.ctx.subprocess, executable, GIT_LIMITS))
    return this.runner
  }
}
