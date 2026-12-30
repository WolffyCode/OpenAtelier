// Adapted from OpenAtelier 7875abbc, apps/desktop/tests/update-http-executor.spec.ts (MIT).
// Copyright (c) 2026 DeepSeek and WolffyCode. MIT, see LICENSE.
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientRequest } from 'electron'
import { allowedRedirect, DesktopUpdateHttpExecutor, updateRequest } from '../src/updates/electron-updater/http-executor.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function fixture() {
  const request = Object.assign(new EventEmitter(), { abort: vi.fn(() => { request.emit('abort') }) })
  const reject = vi.fn()
  new DesktopUpdateHttpExecutor(1000).addErrorAndTimeoutHandlers(request as unknown as ClientRequest, reject)
  return { request, reject }
}

describe('Electron updater inactivity deadline', () => {
  it('aborts a request that never receives headers without waiting for a Node socket event', async () => {
    const { request, reject } = fixture()
    await vi.advanceTimersByTimeAsync(1000)
    expect(reject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'ETIMEDOUT' }))
    expect(request.abort).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('refreshes the deadline on actual response bytes rather than timing out a long active download', async () => {
    const { request, reject } = fixture()
    const response = new EventEmitter()
    request.emit('response', response)
    for (let index = 0; index < 4; index++) {
      await vi.advanceTimersByTimeAsync(900)
      response.emit('data', Buffer.from('data'))
    }
    expect(reject).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(reject).toHaveBeenCalledOnce()
    expect(response.listenerCount('data')).toBe(0)
  })

  it.each(['abort', 'error'])('removes the deadline on request %s', async (event) => {
    const { request, reject } = fixture()
    request.emit(event, new Error('transport failure'))
    const count = reject.mock.calls.length
    await vi.advanceTimersByTimeAsync(10_000)
    expect(request.abort).not.toHaveBeenCalled()
    expect(reject).toHaveBeenCalledTimes(count)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps waiting for headers after Electron closes the request writable stream', async () => {
    const { request, reject } = fixture()
    request.emit('finish')
    request.emit('close')
    await vi.advanceTimersByTimeAsync(1000)
    expect(reject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 'ETIMEDOUT' }))
  })

  it('does not leave a deadline running while completed bytes undergo verification', async () => {
    const { request, reject } = fixture()
    const response = new EventEmitter()
    request.emit('response', response)
    response.emit('end')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reject).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([0, 999, 1.5, NaN, 2_147_483_648])('rejects invalid inactivity configuration: %s', (value) => {
    expect(() => new DesktopUpdateHttpExecutor(value)).toThrow('idle timeout')
  })
})


const feed = 'https://raw.githubusercontent.com/WolffyCode/OpenAtelier/refs/heads/oa-v3-beta-feed/'

it('only starts under the configured release, without cookies or origin credentials', () => {
  const url = new URL('stable-mac.yml?noCache=1', feed)
  const options = {
    protocol: url.protocol, hostname: url.hostname, path: url.pathname + url.search,
    auth: 'test', headers: { Authorization: 'private', Cookie: 'private', 'x-user-staging-id': 'private' },
  }
  const request = updateRequest(options, feed)
  expect(request).toMatchObject({ credentials: 'omit', useSessionCookies: false, redirect: 'manual' })
  expect(JSON.stringify(request)).not.toContain('private')
  expect(() => updateRequest({ ...options, hostname: 'another.invalid' }, feed)).toThrow()
  expect(() => updateRequest({ ...options, path: '/other' }, feed)).toThrow()
})

it('accepts changing secure destinations and rejects credentials and protocol downgrades', () => {
  expect(allowedRedirect(feed, 'https://assets.example/test')).toBe(true)
  for (const to of [
    'http://assets.example/test', 'http://127.0.0.1:8080/test', 'https://name:secret@example.com/a', 'file:///tmp/test', 'invalid',
  ]) {
    expect(allowedRedirect(feed, to)).toBe(false)
  }
  expect(allowedRedirect('http://127.0.0.1:9090/', 'http://127.0.0.1:8080/test')).toBe(true)
  expect(allowedRedirect('http://127.0.0.1:9090/', 'http://example.com/test')).toBe(false)
})

it('limits both YAML and ZIP redirects on the Electron request itself', () => {
  class TestExecutor extends DesktopUpdateHttpExecutor {
    attach(request: ClientRequest, fail: (error: Error) => void) {
      this.addRedirectHandlers(request, {}, fail)
    }
  }
  const executor = new TestExecutor(1000, feed)
  for (const file of ['stable-mac.yml', 'app.zip']) {
    const request = Object.assign(new EventEmitter(), { abort: vi.fn(), followRedirect: vi.fn() })
    const fail = vi.fn()
    executor.attach(request as unknown as ClientRequest, fail)
    for (let i = 0; i < 11; i++) request.emit('redirect', 302, 'GET', 'https://next.example/' + file)
    expect(request.followRedirect).toHaveBeenCalledTimes(10)
    expect(fail).toHaveBeenCalledOnce()
    expect(request.abort).toHaveBeenCalledOnce()
  }
})

it('allows only a matching public Beta archive, and keeps local tests off GitHub', () => {
  const options = { protocol: 'https:', hostname: 'github.com', path: '/WolffyCode/OpenAtelier/releases/download/oa-v3-beta-0.1.1/OpenAtelier-v3-beta-0.1.1-mac-arm64.zip' }
  expect(updateRequest(options, feed).path).toBe(options.path)
  for (const path of [options.path.replace('0.1.1', '0.1.2'), options.path.replace('WolffyCode', 'other'), options.path + '?file', options.path.replace('arm64', 'x64')]) {
    expect(() => updateRequest({ ...options, path }, feed)).toThrow()
  }
  expect(() => updateRequest(options, 'http://127.0.0.1:7890/')).toThrow()
})
