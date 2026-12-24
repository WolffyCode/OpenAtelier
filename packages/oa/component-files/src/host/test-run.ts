/**
 * Whether a test runs the application, where the user's trash and clipboard are out of reach.
 * @module
 */
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isWithin } from './places.ts'

/**
 * Whether these variables are those of a test: the test runner's, or data kept among the system's temporary files.
 * @param variables - the environment.
 * @returns true for a test.
 */
export function isTestRun(variables: NodeJS.ProcessEnv): boolean {
  const { VITEST, OA_DATA_ROOT } = variables
  if (VITEST !== undefined) return true
  if (OA_DATA_ROOT === undefined) return false
  // On a Mac the folder is reached through a link, and a test may give either path.
  return [tmpdir(), realpathSync(tmpdir())].some(folder => isWithin(OA_DATA_ROOT, folder))
}
