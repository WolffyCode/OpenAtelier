/** The generated files of the about page are those the NOTICE, the licenses, the identity and the icons make. */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { aboutPageFiles } from '../../../../openatelier/scripts/build-about-page.ts'

const root = resolve(import.meta.dirname, '../../../..')

it('is up to date; otherwise run openatelier/scripts/build-about-page.ts', () => {
  const outdated = [...aboutPageFiles(root)].filter(([path, content]) => readFileSync(join(root, path), 'utf8') !== content)
  expect(outdated.map(([path]) => path)).toEqual([])
})
