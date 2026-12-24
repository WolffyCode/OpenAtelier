// @vitest-environment jsdom
/** The parts of a settings page: rows that open, restore and hold a note, the controls, and the question. */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  SettingsFailure, SettingsGroup, SettingsNumber, SettingsQuestion, SettingsRow, SettingsSelect, SettingsSwitch, SettingsValue,
} from '../src/client/parts.tsx'

afterEach(cleanup)

const LANGUAGES = [
  { value: 'system', label: 'Follow the system', note: 'English' },
  { value: 'zh', label: '中文', startsGroup: true },
  { value: 'en', label: 'English' },
] as const

it('goes on from a row whose value is only read', () => {
  const open = vi.fn()
  render(<SettingsGroup><SettingsRow name="Code font" onOpen={open}><SettingsValue>Menlo</SettingsValue></SettingsRow></SettingsGroup>)
  expect(screen.queryByRole('heading')).toBeNull()
  expect(screen.getByRole('listitem').textContent).toBe('Code fontMenlo')
  fireEvent.click(screen.getByRole('button', { name: 'Code font' }))
  expect(open).toHaveBeenCalledOnce()
})

it('gives a default back from the mark after the name and from the menu of the row, only while it differs', async () => {
  const run = vi.fn()
  const { rerender } = render(<SettingsRow name="Size" restore={{ label: 'Restore default: 13', run }} />)
  fireEvent.click(screen.getByRole('button', { name: 'Restore default: 13' }))
  expect(run).toHaveBeenCalledTimes(1)
  fireEvent.contextMenu(screen.getByRole('listitem'))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Restore default: 13' }))
  expect(run).toHaveBeenCalledTimes(2)
  await waitFor(() => { expect(screen.queryByRole('menuitem')).toBeNull() })
  rerender(<SettingsRow name="Size" />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(fireEvent.contextMenu(screen.getByRole('listitem'))).toBe(true)
})

it('picks from the list, and says nothing when the same value is picked again', async () => {
  const pick = vi.fn()
  render(<SettingsSelect label="Language" value="system" options={LANGUAGES} onPick={pick} />)
  const field = screen.getByRole('button', { name: 'Language: Follow the system' })
  fireEvent.click(field)
  expect((await screen.findByRole('menuitemradio', { name: /Follow the system/ })).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Follow the system/ }))
  expect(pick).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'English' }))
  expect(pick).toHaveBeenCalledExactlyOnceWith('en')
})

it('asks for the other state of a switch', () => {
  const change = vi.fn()
  render(<SettingsSwitch label="Keep awake" isOn onChange={change} />)
  const control = screen.getByRole('switch', { name: 'Keep awake' })
  expect(control.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(control)
  expect(change).toHaveBeenCalledExactlyOnceWith(false)
})

it('sets a number only when the field is left or Enter is pressed, within its bounds', () => {
  const set = vi.fn()
  function Field() {
    const [value, setValue] = useState(13)
    return <SettingsNumber label="Size" value={value} min={10} max={20} unit="px" onSet={(next) => {
      set(next)
      setValue(next)
    }} />
  }
  render(<Field />)
  const field = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Size' })
  fireEvent.keyDown(field, { key: 'ArrowUp' })
  fireEvent.keyDown(field, { key: 'ArrowUp' })
  expect(field.value).toBe('15')
  expect(set).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(set).toHaveBeenLastCalledWith(15)
  fireEvent.change(field, { target: { value: '9 9' } })
  fireEvent.blur(field)
  expect(set).toHaveBeenLastCalledWith(20)
  expect(field.value).toBe('20')
  fireEvent.change(field, { target: { value: '' } })
  fireEvent.blur(field)
  fireEvent.change(field, { target: { value: '12' } })
  expect(fireEvent.keyDown(field, { key: 'Escape' })).toBe(false)
  fireEvent.blur(field)
  expect(field.value).toBe('20')
  expect(set).toHaveBeenCalledTimes(2)
})

it('asks over the settings: Escape and a press outside cancel, and the asked answer has the keyboard', () => {
  const cancel = vi.fn()
  const confirm = vi.fn()
  const question = (startsOn?: 'confirm') => <SettingsQuestion title="Restart?" cancelLabel="Cancel" confirmLabel="Restart"
    {...startsOn === undefined ? {} : { startsOn }} onCancel={cancel} onConfirm={confirm}><p>Two chats stop.</p></SettingsQuestion>
  const { unmount } = render(question())
  const box = screen.getByRole('alertdialog', { name: 'Restart?' })
  expect(document.activeElement).toBe(within(box).getByRole('button', { name: 'Cancel' }))
  fireEvent.keyDown(box, { key: 'Escape' })
  const shade = box.previousElementSibling
  if (shade === null) throw new Error('no shade')
  fireEvent.click(shade)
  expect(cancel).toHaveBeenCalledTimes(2)
  unmount()
  render(question('confirm'))
  const answer = screen.getByRole('button', { name: 'Restart' })
  expect(document.activeElement).toBe(answer)
  fireEvent.click(answer)
  expect(confirm).toHaveBeenCalledOnce()
})

it('says what was not saved and tries again', () => {
  const retry = vi.fn()
  render(<SettingsFailure text="Not saved." retryLabel="Try again" onRetry={retry} />)
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }))
  expect(retry).toHaveBeenCalledOnce()
})
