// @vitest-environment jsdom
/** The page a tab shows when another did not load: what it says of each failure, and which ways on it offers. */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrowserLoadError } from '../src/contract.ts'
import { dictionaries, zh, type BrowserLocaleKey } from '../src/client/locales.ts'
import { LoadFailure, type LoadFailureProps } from '../src/client/view/LoadFailure.tsx'
import { refusalWith, type RefusalChanges } from './support/refusals.client.ts'

afterEach(cleanup)

const DAY_MS = 24 * 60 * 60 * 1000
const URL = 'https://dev.example:8443/a'
const messages: Readonly<Record<string, string>> = zh
const t: LoadFailureProps['t'] = (key, params = {}) =>
  (messages[key] ?? key).replace(/\{(\w+)\}/gu, (place, name: string) => name in params ? String(params[name]) : place)

/** A sentence of the dictionary as it is read on the page. */
function said(key: BrowserLocaleKey, values: Readonly<Record<string, string>> = {}): string {
  return t(key, values).replaceAll(/[[\]]/gu, '')
}

function draw(error: BrowserLoadError) {
  const acts = { onLeave: vi.fn(), onReload: vi.fn(), onProceed: vi.fn(), onOpen: vi.fn() }
  const pageOf = (each: BrowserLoadError) => <LoadFailure error={each} address='https://asked.example/' language='zh' t={t} {...acts} />
  const view = render(pageOf(error))
  const button = (name: string): HTMLElement | null => view.queryByRole('button', { name })
  return { ...acts, text: () => view.container.textContent, button, press: (name: string) => { fireEvent.click(button(name)!) },
    title: () => view.getByRole('heading', { level: 1 }).textContent, show: (each: BrowserLoadError) => { view.rerender(pageOf(each)) }, view }
}

const network = (code: number, name = 'ERR_NAME'): BrowserLoadError => ({ kind: 'network', code, name, url: URL })
const http = (status: number): BrowserLoadError => ({ kind: 'http', status, url: URL })
const certificate = (changes?: RefusalChanges): BrowserLoadError => ({ kind: 'certificate', url: URL, refusal: refusalWith(changes) })

/** As Chrome has them: title, reason, whether it can be loaded again, and whether there are details. */
it.each([
  [network(-105), 'title.unreachable', 'reason.unknown', true, true],
  [network(-102), 'title.unreachable', 'reason.refused', true, true],
  [network(-118), 'title.unreachable', 'reason.timeout', true, true],
  [network(-7), 'title.unreachable', 'reason.timeout', true, true],
  [network(-101), 'title.unreachable', 'reason.reset', true, true],
  [network(-100), 'title.unreachable', 'reason.closed', true, true],
  [network(-104), 'title.unreachable', 'reason.failed', true, false],
  [network(-109), 'title.unreachable', 'reason.unreachable', true, false],
  [network(-2), 'title.unreachable', 'reason.unavailable', false, false],
  [network(-21), 'title.interrupted', 'reason.changed', true, false],
  [network(-324), 'title.broken', 'reason.empty', true, false],
  [network(-310), 'title.broken', 'reason.redirects', true, false],
  [network(-107), 'title.insecure', 'reason.response', true, false],
  [network(-113), 'title.insecure', 'reason.protocol', false, true],
  [network(-130), 'title.offline', 'reason.proxy', false, true],
  [network(-138), 'title.blocked', 'reason.firewall', false, true],
  [http(403), 'title.denied', 'reason.denied', true, false],
  [http(404), 'title.missing', 'reason.missing', true, false],
  [http(410), 'title.missing', 'reason.gone', false, false],
  [http(418), 'title.broken', 'reason.owner', true, false],
  [http(500), 'title.broken', 'reason.server', true, false],
  [http(501), 'title.broken', 'reason.server', false, false],
  [http(504), 'title.broken', 'reason.timeout', true, false],
  [{ kind: 'crashed', exitCode: 5 }, 'title.crashed', 'reason.crashed', true, false],
] as const)('says of %o what Chrome says', (error, title, reason, canReload, hasDetails) => {
  const { text, button, title: titleShown, onReload } = draw(error)
  const values = { host: 'dev.example', url: URL }
  expect(titleShown()).toBe(said(`failure.${title}`, values))
  expect(text()).toContain(said(`failure.${reason}`, values))
  expect(button(zh['failure.details']) !== null).toBe(hasDetails)
  expect(button(zh['failure.reload']) !== null).toBe(canReload)
  if (!canReload) return
  fireEvent.click(button(zh['failure.reload'])!)
  expect(onReload).toHaveBeenCalledOnce()
})

it.each([
  [network(-105, 'ERR_NAME_NOT_RESOLVED'), 'ERR_NAME_NOT_RESOLVED'], [http(404), 'HTTP ERROR 404'],
  [{ kind: 'crashed', exitCode: 5 }, said('failure.crashCode', { code: '5' })],
] as const)('gives the code of %o', (error, code) => {
  expect(draw(error).text()).toContain(code)
})

it('tells an offline computer what to do, and has no button', () => {
  const { text, title, view } = draw(network(-106, 'ERR_INTERNET_DISCONNECTED'))
  expect(title()).toBe(zh['failure.title.offline'])
  expect(text()).toContain(zh['failure.try.cables'])
  expect(view.queryAllByRole('button')).toHaveLength(0)
})

it('lets a failure without a reason be tried again, under the address asked for', () => {
  const { text, button } = draw({ kind: 'unknown' })
  expect(text()).toContain('https://asked.example/')
  expect(button(zh['failure.reload'])).not.toBeNull()
})

it('advises on cookies in words alone: Chrome\'s link explains Chrome\'s own settings', () => {
  const { text, view } = draw(network(-310))
  expect(text()).toContain(zh['failure.try.cookies'])
  expect(view.queryAllByRole('button')).toHaveLength(1)
})

it('unfolds what to do from the button and from the suggestion', () => {
  const { text, press } = draw(network(-105))
  expect(text()).not.toContain(zh['failure.fix.dns.how'])
  press(zh['failure.details'])
  expect(text()).toContain(zh['failure.fix.dns.how'])
  press(zh['failure.hideDetails'])
  expect(text()).not.toContain(zh['failure.fix.dns.how'])
  press(said('failure.try.proxyFirewallDns'))
  expect(text()).toContain(zh['failure.fix.dns.how'])
})

describe('a certificate the system does not trust', () => {
  const advanced = zh['failure.certificate.advanced']
  const proceed = said('failure.certificate.proceed', { host: 'dev.example' })

  it('offers to go back to where it was safe, and, unfolded, to go on', () => {
    const { text, button, press, onLeave, onProceed } = draw(certificate())
    expect(text()).toContain(said('failure.certificate.message', { host: 'dev.example' }))
    expect(button(zh['failure.reload'])).toBeNull()
    expect(button(proceed)).toBeNull()
    press(zh['failure.certificate.back'])
    expect(onLeave).toHaveBeenCalledOnce()
    press(advanced)
    expect(text()).toContain('net::ERR_CERT_AUTHORITY_INVALID')
    expect(text()).toContain(said('failure.certificate.authority', { host: 'dev.example' }))
    press(proceed)
    expect(onProceed).toHaveBeenCalledExactlyOnceWith('refusal-1')
  })

  it('goes on with the keyboard too', () => {
    const { button, press, onProceed } = draw(certificate())
    press(advanced)
    fireEvent.keyDown(button(proceed)!, { key: 'a' })
    expect(onProceed).not.toHaveBeenCalled()
    fireEvent.keyDown(button(proceed)!, { key: 'Enter' })
    expect(onProceed).toHaveBeenCalledOnce()
  })

  it.each([
    [{ isStrictHost: true }, 'failure.certificate.strict'],
    [{ error: 'ERR_CERT_REVOKED' }, 'failure.certificate.revoked'],
    [{ error: 'ERR_CERT_INVALID' }, 'failure.certificate.unreadable'],
  ] as const)('offers no way on where there is none, and says why: %o', (changes, reason) => {
    const { text, button, press, onReload } = draw(certificate({ ...changes, canAccept: false }))
    expect(button(zh['failure.certificate.back'])).toBeNull()
    press(advanced)
    expect(text()).toContain(said('failure.certificate.strange', { host: 'dev.example' }))
    expect(text()).toContain(said(reason, { host: 'dev.example' }))
    expect(button(proceed)).toBeNull()
    press(zh['failure.reload'])
    expect(onReload).toHaveBeenCalledOnce()
  })

  it.each([
    ['ERR_CERT_COMMON_NAME_INVALID', {}, 'failure.certificate.name', { name: 'first.example' }],
    ['ERR_CERT_COMMON_NAME_INVALID', { firstHostName: undefined }, 'failure.certificate.noName', {}],
    ['ERR_CERT_DATE_INVALID', {}, 'failure.certificate.dates', {}],
    ['ERR_CERT_DATE_INVALID', { validUntil: Date.now() - DAY_MS / 2 }, 'failure.certificate.expired.yesterday', {}],
    ['ERR_CERT_DATE_INVALID', { validUntil: Date.now() - 40.5 * DAY_MS }, 'failure.certificate.expired.other', { days: '40' }],
    ['ERR_CERT_DATE_INVALID', { validFrom: Date.now() + DAY_MS / 2 }, 'failure.certificate.early.tomorrow', {}],
    ['ERR_CERT_DATE_INVALID', { validFrom: Date.now() + 3.5 * DAY_MS }, 'failure.certificate.early.other', { days: '3' }],
  ] as const)('says what is wrong with it: %s %o', (error, about, reason, values) => {
    const { text, press } = draw(certificate({ error, certificate: about }))
    press(advanced)
    const today = new Intl.DateTimeFormat('zh', { dateStyle: 'full' }).format(Date.now())
    expect(text()).toContain(said(reason, { host: 'dev.example', today, ...values }))
  })

  it('is folded again each time it comes up, also for the same site', () => {
    const { button, press, show } = draw(certificate())
    press(advanced)
    expect(button(proceed)).not.toBeNull()
    show(certificate({ id: 'refusal-2' }))
    expect(button(proceed)).toBeNull()
    expect(button(advanced)).not.toBeNull()
  })

  it('shows the certificate, and marks what does not fit', () => {
    const { press, view } = draw(certificate({ certificate: { isForHost: false, validUntil: Date.now() - DAY_MS, issuedTo: '<b>[bank]{host}</b>' } }))
    press(advanced)
    press('查看证书')
    const panel = view.getByRole('dialog', { name: zh.certificate })
    expect(panel.textContent).toContain(`<b>[bank]{host}</b>${zh['certificate.wrongName']}`)
    expect(panel.textContent).toContain(zh['certificate.expired'])
    expect(panel.textContent).not.toContain(zh['certificate.early'])
    expect(panel.textContent).toContain('00:AB:FF')
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(view.queryByRole('dialog')).toBeNull()
  })

  it('tells what a developer asks for under the code, and where to read more', () => {
    const { text, press, onOpen } = draw(certificate())
    press(advanced)
    press('net::ERR_CERT_AUTHORITY_INVALID')
    expect(text()).toContain('Subject: maker.example')
    expect(text()).toContain('-----BEGIN CERTIFICATE-----')
    press('详细了解此警告')
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('https://support.google.com/'))
  })
})

it('has the same places and links in every language', () => {
  // How to go about something names menus in brackets in some languages, and is drawn without links.
  const hasLinks = (key: string): boolean => !key.startsWith('failure.fix.')
  const marksOf = (key: string, text = ''): readonly string[] =>
    [...new Set([...text.matchAll(hasLinks(key) ? /\{\w+\}|\[/gu : /\{\w+\}/gu)].map(([mark]) => mark))].sort()
  for (const [language, dictionary] of Object.entries(dictionaries)) {
    const others: Readonly<Record<string, string>> = dictionary
    for (const [key, text] of Object.entries(zh)) {
      expect(marksOf(key, others[key]), `${language} ${key}`).toEqual(marksOf(key, text))
    }
  }
})
