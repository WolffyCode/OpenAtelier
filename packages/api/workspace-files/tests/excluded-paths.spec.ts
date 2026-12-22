/** Rule paths with stars, in one line of text, and put to files. */
import { expect, it } from 'vitest'
import { PathExclusions, rulePathsIn } from '../src/excluded-paths.ts'

it('reads the paths between commas, and leaves out what is not one yet', () => {
  expect(rulePathsIn(' dist, *.log ,src/gen/，dist,, ../up, a[1]')).toEqual(['dist', '*.log', 'src/gen'])
  expect(rulePathsIn('')).toEqual([])
})

it.each([
  ['dist', ['dist', 'a/dist/b.js'], ['dist2', 'a/my-dist']],
  ['*.log', ['a.log', 'x/b.log', 'logs.log/a'], ['a.log.txt', 'log']],
  ['src/*/gen', ['src/a/gen', 'src/a/gen/x.ts'], ['src/gen', 'src/a/b/gen', 'x/src/a/gen']],
  ['**/gen', ['gen', 'a/gen', 'a/b/gen/c.ts'], ['agen', 'a/gens']],
  ['src/**/x.ts', ['src/x.ts', 'src/a/b/x.ts'], ['x.ts', 'src/a/yx.ts']],
  ['a.b+(c)', ['a.b+(c)'], ['aXb+(c)', 'a.bb(c)']],
])('%s leaves out what it names and all in it', (rule, out, kept) => {
  const exclusions = new PathExclusions([rule])
  expect(out.filter(path => !exclusions.excludesWithin(path))).toEqual([])
  expect(kept.filter(path => exclusions.excludesWithin(path))).toEqual([])
})
