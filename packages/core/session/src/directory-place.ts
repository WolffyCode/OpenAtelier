/**
 * Keys for what belongs to a directory and to no Session. A canvas tab holds a terminal, a file or a file tree without
 * any conversation around it; the services behind them name their owner by Session identity, and take one of these keys
 * in its place.
 * @module @deepseek-ai/dsh-session/directory-place
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from './types.ts'

/** The directory that stands for the user's home directory; the Host resolves it. */
export const HOME_DIRECTORY = '~'
const DIRECTORY_PLACE_PREFIX = 'directory:'

/**
 * The key of a directory, for an operation that names its owner by Session identity.
 * @param directory - an absolute directory, or {@link HOME_DIRECTORY}.
 * @returns the key.
 */
export function directoryPlace(directory: string): SessionId {
  return brandString<SessionId>(`${DIRECTORY_PLACE_PREFIX}${directory}`)
}

/**
 * The directory a {@link directoryPlace} key names.
 * @param place - a Session identity or a directory's key.
 * @returns the directory as it was given, or undefined for a Session.
 */
export function directoryOfPlace(place: SessionId): string | undefined {
  return place.startsWith(DIRECTORY_PLACE_PREFIX) ? place.slice(DIRECTORY_PLACE_PREFIX.length) : undefined
}

/**
 * Spell out a directory a key may name.
 * @param directory - a directory as it was given, or {@link HOME_DIRECTORY}.
 * @param home - the user's home directory on the machine that holds the directory.
 * @returns `home` for {@link HOME_DIRECTORY}, any other directory unchanged; the caller checks that it is absolute.
 */
export function expandHomeDirectory(directory: string, home: string): string {
  return directory === HOME_DIRECTORY ? home : directory
}
