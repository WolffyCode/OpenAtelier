/** Local subprocess fixture with private Git configuration, without mutating process.env, and a search read to its end. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import type { WorkspaceFileSearchFrame, WorkspaceFileSearchMatch } from '../src/index.ts'
import { pagesOf, type Harness } from './harness.ts'

/** Mount rg's real process provider with a per-test home for native global ignore rules. */
export async function mountSearchSubprocess(harness: Harness): Promise<string> {
  const home = join(harness.outside, 'home')
  await mkdir(home)
  await harness.ctx.plugin(LocalSubprocessRuntime)
  const spawn = harness.ctx.subprocess.spawn.bind(harness.ctx.subprocess)
  harness.ctx.subprocess.spawn = spec => spawn({
    ...spec,
    env: { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, ...spec.env },
  })
  return home
}

/** What a whole search came to. */
export interface Found extends Pick<WorkspaceFileSearchFrame, 'best' | 'total' | 'truncated' | 'isCut' | 'incomplete'> {
  /** The shallowest first, then by path. */
  readonly matches: readonly WorkspaceFileSearchMatch[]
}

const depthOf = ({ path }: WorkspaceFileSearchMatch): number => path.split('/').length

/**
 * Read a search to its end.
 * @param frames - its pages.
 * @returns the matches they leave, and what the last one says of them.
 */
export async function wholeSearch(frames: AsyncIterable<WorkspaceFileSearchFrame>): Promise<Found> {
  const pages = await pagesOf(frames)
  const last = pages.at(-1)
  if (last?.isLast !== true) throw new Error('a search ends with its last page')
  const from = Math.max(0, pages.findIndex(page => page.startsOver === true))
  const matches = pages.slice(from).flatMap(page => page.matches)
    .sort((first, second) => depthOf(first) - depthOf(second) || (first.path < second.path ? -1 : 1))
  const { best, total, truncated, isCut, incomplete } = last
  return { matches, ...best === undefined ? {} : { best }, total, truncated, isCut, incomplete }
}
