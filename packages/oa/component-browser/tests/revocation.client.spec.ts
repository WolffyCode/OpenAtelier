// @vitest-environment jsdom
/** What a tab says when the warnings the user asked back could not be saved. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CardId, ComponentId } from '@openatelier/canvas/client/contract'
import { ValueSource } from '@openatelier/canvas/client/observable'
import { expect, it, onTestFinished, vi } from 'vitest'
import { BrowserNavigation } from '../src/client/kernel/BrowserNavigation.ts'
import { createBrowserSessions } from '../src/client/sessions.ts'
import { electronFixture } from './kernel/electron-harness.client.ts'

const TAB = brandString<ComponentId>('tab')

it('says so until the next address or command', async () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const fixture = electronFixture()
  const sessions = createBrowserSessions({
    tabs: new ValueSource([{ id: TAB, cardId: brandString<CardId>('card'), state: new BrowserNavigation().snapshot }]),
    createPage: () => () => fixture, applicationOrigin: () => undefined, openRequested: vi.fn(),
  })
  onTestFinished(async () => {
    sessions.dispose()
    await fixture.dispose()
    report.mockRestore()
  })
  sessions.attach(TAB, { viewportId: fixture.host.id, signal: new AbortController().signal, setState: async () => ({ status: 'written' }) })
  const session = sessions.sessionOf(TAB)!
  session.navigate('https://dev.example/')
  const guest = await fixture.guest()
  guest.emit('dom-ready')

  session.revokeCertificates()
  await vi.waitFor(() => { expect(fixture.bridge.revokeCertificates).toHaveBeenCalledOnce() })
  expect(session.getSnapshot().isRevocationUnsaved).toBe(false)

  fixture.bridge.revokeCertificates.mockRejectedValue(new Error('disk full'))
  session.revokeCertificates()
  await vi.waitFor(() => { expect(session.getSnapshot().isRevocationUnsaved).toBe(true) })
  // The main process loads the page again by itself: that takes nothing away.
  guest.emit('did-start-navigation', { isMainFrame: true, isInPlace: false })
  expect(session.getSnapshot().isRevocationUnsaved).toBe(true)
  session.navigate('https://dev.example/')
  expect(session.getSnapshot().isRevocationUnsaved).toBe(false)
})
