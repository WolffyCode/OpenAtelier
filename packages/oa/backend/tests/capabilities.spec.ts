import { expect, it } from 'vitest'
import { DEFAULT_CLIENT_CAPABILITIES } from '../node_modules/@getpaseo/client/dist/connection/index.js'
import { interfaceCapabilities } from '../src/kernel/capabilities.ts'

it('adds only what the official client leaves out by default', () => {
  expect(Object.keys(interfaceCapabilities)).toHaveLength(3)
  for (const name of Object.keys(interfaceCapabilities)) {
    expect(DEFAULT_CLIENT_CAPABILITIES).not.toHaveProperty(name)
  }
})
