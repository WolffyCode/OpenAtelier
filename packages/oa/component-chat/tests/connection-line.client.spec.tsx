// @vitest-environment jsdom
/** What stands above the input while the window has lost its host. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector } from '@deepseek-ai/dsh-client-test-runtime'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostLinkStatus } from '@openatelier/hosts/client/contract'
import { ConnectionLine, type ConnectionLineProps } from '../src/client/connection-line.tsx'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

it('says that it tries again, takes a press to try now, and tells for a moment that the host is back', () => {
  const link = createSnapshotStore<HostLinkStatus>({ state: 'connected', since: 0 })
  const reconnect = vi.fn()
  const props: Pick<ConnectionLineProps, 'useLink' | 'reconnect' | 't'> = { useLink: bindSnapshotSelector(link), reconnect, t: key => key }
  render(<ConnectionLine {...props as ConnectionLineProps} />)
  expect(screen.queryByRole('button')).toBeNull()
  act(() => { link.set({ state: 'reconnecting', since: 1, attempt: 1 }) })
  fireEvent.click(screen.getByRole('button', { name: 'connection.restart' }))
  expect(reconnect).toHaveBeenCalledOnce()
  act(() => { link.set({ state: 'failed', since: 2, atStart: false }) })
  expect(screen.getByRole('button', { name: 'connection.reconnect' })).toBeTruthy()
  act(() => { link.set({ state: 'connected', since: 3 }) })
  expect(screen.getByRole('status', { name: 'connection.connected' })).toBeTruthy()
  act(() => { vi.advanceTimersByTime(2000) })
  // It fades out before it goes.
  act(() => { vi.advanceTimersByTime(150) })
  expect(screen.queryByRole('status')).toBeNull()
})
