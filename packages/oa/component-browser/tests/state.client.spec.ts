import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { BrowserNavigation } from '../src/client/kernel/BrowserNavigation.ts'
import { browserAddressCheckpoint } from '../src/client/kernel/BrowserPersistence.ts'
import { MAX_BROWSER_URL_LENGTH } from '../src/client/kernel/url.ts'
import { browserStateSchema } from '../src/client/state.ts'

const target = { kind: 'https' as const, url: 'https://example.test/one', title: 'example.test' }
const blank = new BrowserNavigation().snapshot
const navigation = { status: 'empty' as const }

describe('the state of a browser tab', () => {
  it('takes the records the kernel writes: a blank tab, a request, and an address checkpoint', () => {
    expect(browserStateSchema.parse(blank)).toEqual(blank)

    const history = new BrowserNavigation()
    history.navigate(target)
    expect(browserStateSchema.parse(history.snapshot)).toEqual(history.snapshot)
    history.frameLoaded(history.snapshot.request!.revision)
    expect(browserStateSchema.parse(history.snapshot).navigation).toEqual({ status: 'known', revision: 1 })

    const checkpoint = browserAddressCheckpoint(target, 4)
    expect(browserStateSchema.parse(checkpoint)).toEqual(checkpoint)
  })

  it('is JSON through and through, as the canvas keeps it: nothing is lost or added on the way there and back', () => {
    const history = new BrowserNavigation()
    history.navigate(target)
    for (const record of [blank, history.snapshot, browserAddressCheckpoint(target, 2)]) {
      // The canvas's own rule before it stores a record (canvas-model.ts, jsonOf).
      expect(z.json().safeParse(record).success).toBe(true)
      const through: unknown = JSON.parse(JSON.stringify(record))
      // Strict: a key present with no value is not the same as no key.
      expect(browserStateSchema.parse(through)).toStrictEqual(record)
    }
  })
})

it.each([
  ['nothing', undefined],
  ['a string', 'https://example.test/'],
  ['an array', []],
  ['an empty object', {}],
  ['a record with a key of another shape', { ...blank, other: true }],
  ['an index below the first entry', { ...blank, index: -2 }],
  ['a fractional index', { entries: [target], index: 0.5, navigation }],
  ['a request without its revision', { ...blank, navigation: { status: 'loading' } }],
  ['a request that is there but holds nothing', { ...blank, request: undefined }],
  ['a status the kernel never writes', { ...blank, navigation: { status: 'finished', revision: 1 } }],
  ['an address of a protocol the browser does not take', { entries: [{ ...target, kind: 'ftp' }], index: 0, navigation }],
  ['an empty address', { entries: [{ ...target, url: '' }], index: 0, navigation }],
  ['an address past the length the browser takes', {
    entries: [{ ...target, url: `https://example.test/${'a'.repeat(MAX_BROWSER_URL_LENGTH)}` }], index: 0, navigation,
  }],
  ['a request without its address', { entries: [target], index: 0, request: { revision: 1 }, navigation }],
  ['a request with a negative revision', { entries: [target], index: 0, request: { revision: -1, target }, navigation }],
])('refuses %s: a broken tab, not an older record to read', (_name, value) => {
  expect(browserStateSchema.safeParse(value).success).toBe(false)
})
