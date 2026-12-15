import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { describe, expect, it } from 'vitest'
import { toDshSessionId, toOaSessionId } from '../src/session-ids.ts'

const oaPackages = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SOURCE_FILE = /\.(?:ts|tsx|mts)$/
const BRAND_ASSERTION = /\bas\s+(?:OaSessionId|SessionId)\b/

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === 'lib') return []
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return SOURCE_FILE.test(entry.name) ? [path] : []
  })
}

describe('Session id conversion', () => {
  it('keeps the value when a DSH Session id becomes an OA Session id', () => {
    const dshId = brandString<SessionId>('session-1')
    expect(toOaSessionId(dshId)).toBe('session-1')
  })

  it('round-trips an id in both directions', () => {
    const dshId = brandString<SessionId>('session-2')
    expect(toDshSessionId(toOaSessionId(dshId))).toBe(dshId)
  })

  it('leaves no brand assertion between the two id types in the OpenAtelier packages', () => {
    const offenders = sourceFiles(oaPackages)
      .filter(path => path !== fileURLToPath(import.meta.url))
      .filter(path => BRAND_ASSERTION.test(readFileSync(path, 'utf8')))
      .map(path => relative(oaPackages, path))
    expect(offenders).toEqual([])
  })
})
