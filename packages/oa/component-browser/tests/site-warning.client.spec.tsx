// @vitest-environment jsdom
/** The red word before the address of a site whose certificate is not to be trusted, and the panel behind it. */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { zh } from '../src/client/locales.ts'
import { SiteWarning, type SiteWarningProps } from '../src/client/view/SiteWarning.tsx'

afterEach(cleanup)

const messages: Readonly<Record<string, string>> = zh
const t: SiteWarningProps['t'] = key => messages[key] ?? key

function draw(isAccepted: boolean) {
  const onWarnAgain = vi.fn()
  const view = render(<SiteWarning isAccepted={isAccepted} onWarnAgain={onWarnAgain} t={t} />)
  fireEvent.click(view.getByRole('button', { name: zh.insecure }))
  return { onWarnAgain, view, panel: () => view.queryByRole('dialog', { name: zh['insecure.title'] }) }
}

it('has the user warned of the site again, and closes', () => {
  const { view, panel, onWarnAgain } = draw(true)
  expect(panel()?.textContent).toContain(zh['insecure.accepted'])
  fireEvent.click(view.getByRole('button', { name: zh['insecure.warnAgain'] }))
  expect(onWarnAgain).toHaveBeenCalledOnce()
  expect(panel()).toBeNull()
})

it('has nothing to take back while the site is still refused', () => {
  const { view, panel } = draw(false)
  expect(panel()).not.toBeNull()
  expect(view.queryByRole('button', { name: zh['insecure.warnAgain'] })).toBeNull()
})

it.each([
  ['Escape', () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }) }],
  ['a press beside it', () => { fireEvent.pointerDown(document.body) }],
  ['a press in the page', () => { fireEvent.blur(window) }],
])('closes on %s', (_what, act) => {
  const { view, panel } = draw(true)
  view.getByRole('button', { name: zh.insecure }).focus()
  act()
  expect(panel()).toBeNull()
})
