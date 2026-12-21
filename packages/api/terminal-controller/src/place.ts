/** Where terminals that belong to no Session are kept: a directory. */
import type { SessionId } from '@deepseek-ai/dsh-session'

/** The directory that stands for the user's home directory; the Host resolves it. */
export const HOME_DIRECTORY = '~'
const DIRECTORY_PLACE_PREFIX = 'directory:'

/**
 * The key terminals that belong to no Session are kept under, wherever a Session identity names an owner.
 * @param directory - an absolute directory, or {@link HOME_DIRECTORY}.
 * @returns the key; `list`, `watch` and `retain` take it in place of a Session identity.
 */
export function directoryPlace(directory: string): SessionId {
  return `${DIRECTORY_PLACE_PREFIX}${directory}` as SessionId
}

/**
 * The directory a {@link directoryPlace} key names.
 * @param place - a Session identity or a directory place.
 * @returns the directory as it was given, or undefined for a Session.
 */
export function directoryOfPlace(place: SessionId): string | undefined {
  return place.startsWith(DIRECTORY_PLACE_PREFIX) ? place.slice(DIRECTORY_PLACE_PREFIX.length) : undefined
}
