import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime, { APP_IDENTITY, attributionHeaders, userAgent } from '@deepseek-ai/dsh-llm'
import type { AppIdentity } from '@deepseek-ai/dsh-llm'

beforeEach(() => {
  for (const field of ['PRODUCT', 'VERSION', 'URL', 'SUFFIX']) vi.stubEnv(`DSH_USER_AGENT_${field}`, undefined)
})
afterEach(() => { vi.unstubAllEnvs() })

const manifest = createRequire(import.meta.url)('../package.json') as { version: string }

/** A white-label identity exercising every override hook. */
const forkIdentity: AppIdentity = {
  product: 'fork-agent',
  version: '9.9.9',
  url: 'https://example.com/fork-agent',
}

describe('APP_IDENTITY', () => {
  it('sources the version from the package manifest, never a hand-copied constant', () => {
    expect(APP_IDENTITY.version).toBe(manifest.version)
  })

  it('carries only static public product facts', () => {
    expect(APP_IDENTITY).toEqual({
      product: 'deepseek-harness',
      version: manifest.version,
      url: 'https://github.com/deepseek-ai/deepseek-harness',
    })
  })
})

describe('userAgent', () => {
  it('rejects invalid deployment tokens when the model runtime mounts', async () => {
    vi.stubEnv('DSH_USER_AGENT_PRODUCT', 'invalid product')
    const ctx = new Context()
    try {
      expect(() => new LlmRuntime(ctx)).toThrow('DSH_USER_AGENT_PRODUCT')
    } finally { await ctx.fiber.dispose() }
  })

  it('renders product/version with the +url comment', () => {
    expect(userAgent()).toBe(
      `deepseek-harness/${manifest.version} (+https://github.com/deepseek-ai/deepseek-harness)`,
    )
  })

  it('renders a custom identity', () => {
    expect(userAgent(forkIdentity)).toBe('fork-agent/9.9.9 (+https://example.com/fork-agent)')
  })

  it('appends the identity suffix after the comment', () => {
    expect(userAgent({ ...forkIdentity, suffix: 'dsh-profile/web' })).toBe('fork-agent/9.9.9 (+https://example.com/fork-agent) dsh-profile/web')
  })
})

describe('DSH_USER_AGENT_SUFFIX', () => {
  it('appends the launch suffix to the default User-Agent when read', () => {
    vi.stubEnv('DSH_USER_AGENT_SUFFIX', 'dsh-profile/my%20web')
    expect(APP_IDENTITY.suffix).toBe('dsh-profile/my%20web')
    expect(userAgent()).toBe(`deepseek-harness/${manifest.version} (+https://github.com/deepseek-ai/deepseek-harness) dsh-profile/my%20web`)
  })

  it.each(['', undefined])('omits the suffix when it is %j', (value) => {
    vi.stubEnv('DSH_USER_AGENT_SUFFIX', value)
    expect(APP_IDENTITY.suffix).toBeUndefined()
    expect(userAgent()).toBe(`deepseek-harness/${manifest.version} (+https://github.com/deepseek-ai/deepseek-harness)`)
  })

  it.each(['dsh-profile/my web', 'dsh-profile/web\r\nx-injected: 1', 'dsh-profile/(web)', 'dsh-profile/a/b'])('rejects %j', (value) => {
    vi.stubEnv('DSH_USER_AGENT_SUFFIX', value)
    expect(() => userAgent()).toThrow('DSH_USER_AGENT_SUFFIX must be an RFC 9110 product token')
  })
})

describe('attributionHeaders', () => {
  it('uses public launch values only in the default request header', () => {
    vi.stubEnv('DSH_USER_AGENT_PRODUCT', 'desktop')
    expect(userAgent()).toBe(`desktop/${manifest.version} (+${APP_IDENTITY.url})`)
    vi.stubEnv('DSH_USER_AGENT_VERSION', '2.0.0-alpha.1')
    vi.stubEnv('DSH_USER_AGENT_URL', 'https://example.org/products/desktop')
    vi.stubEnv('DSH_USER_AGENT_SUFFIX', 'channel/alpha')
    expect(attributionHeaders()).toEqual({
      'user-agent': 'desktop/2.0.0-alpha.1 (+https://example.org/products/desktop) channel/alpha',
    })
    expect(APP_IDENTITY.product).toBe('deepseek-harness')
    expect(APP_IDENTITY.version).toBe(manifest.version)
    expect(userAgent(forkIdentity)).toBe('fork-agent/9.9.9 (+https://example.com/fork-agent)')
  })

  it.each([
    ['PRODUCT', ''], ['PRODUCT', 'bad name'], ['PRODUCT', 'client/1'], ['VERSION', '1/2'], ['VERSION', '1\r\ninvalid'],
    ['URL', 'invalid'], ['URL', 'file:///tmp/local'], ['URL', 'http://'], ['URL', 'https://user@example.org'],
    ['URL', 'https://example.org/\r\nother'], ['URL', 'https://example.org/)'], ['URL', 'https://example.org/\\'],
  ])('rejects an invalid %s override %j', (field, value) => {
    const key = `DSH_USER_AGENT_${field}`
    vi.stubEnv(key, value)
    expect(() => attributionHeaders()).toThrow(key)
  })

  it('defaults to the provider-neutral baseline: User-Agent and nothing else', () => {
    expect(attributionHeaders()).toEqual({ 'user-agent': userAgent() })
  })

  it('maps a custom identity onto the User-Agent header only', () => {
    expect(attributionHeaders(forkIdentity)).toEqual({
      'user-agent': 'fork-agent/9.9.9 (+https://example.com/fork-agent)',
    })
  })
})
