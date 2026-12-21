import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import { expect, it } from 'vitest'
import { EarlierTexts } from '../src/earlier-texts.ts'

it('keeps each conversation in a private file until it is dropped', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'oa-earlier-'))
  onTestFinished(() => { rmSync(root, { recursive: true }) })
  const directory = join(root, 'earlier')
  const id = brandString<OaSessionId>('../one')
  const texts = new EarlierTexts(directory)
  expect(await texts.read(id)).toBeUndefined()
  await texts.clean(() => false)
  await texts.keep(id, '[User] hi')
  expect(await new EarlierTexts(directory).read(id)).toBe('[User] hi')
  const [file] = readdirSync(directory)
  expect([statSync(directory).mode & 0o777, statSync(join(directory, file!)).mode & 0o777, readdirSync(root)]).toEqual([0o700, 0o600, ['earlier']])
  await texts.clean(() => false).then(() => texts.keep(id, 'again'))
  const other = brandString<OaSessionId>('two')
  await texts.keep(other, 'hello')
  writeFileSync(join(directory, 'three.txt.0a1b.tmp'), 'cut off')
  writeFileSync(join(directory, '%zz.txt'), 'not ours')
  await texts.clean(name => name === id)
  expect([readdirSync(directory).length, await texts.read(id), await texts.read(other)]).toEqual([2, 'again', undefined])
  await texts.drop(id)
  await texts.drop(id)
  expect(readdirSync(directory)).toEqual(['%zz.txt'])
})
