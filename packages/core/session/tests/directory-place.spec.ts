import { describe, expect, it } from 'vitest'
import { directoryOfPlace, directoryPlace, expandHomeDirectory, HOME_DIRECTORY } from '../src/directory-place.ts'
import { SessionId } from '../src/types.ts'

describe('directory places', () => {
  it('names the directory it was made from, exactly as given', () => {
    for (const directory of [HOME_DIRECTORY, '/users/me/a b', 'C:\\work', '/odd/directory:/x']) {
      expect(directoryOfPlace(directoryPlace(directory))).toBe(directory)
    }
  })

  it('takes no Session identity for a directory', () => {
    expect(directoryOfPlace(SessionId('session-1'))).toBeUndefined()
    expect(directoryOfPlace(SessionId('~'))).toBeUndefined()
  })

  it('spells out the home directory only', () => {
    expect(expandHomeDirectory(HOME_DIRECTORY, '/users/me')).toBe('/users/me')
    expect(expandHomeDirectory('/etc', '/users/me')).toBe('/etc')
    expect(expandHomeDirectory('~/notes', '/users/me')).toBe('~/notes')
  })
})
