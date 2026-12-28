/** No real user skill directories or commands participate in these tests. */
import { setImmediate as nextTurn } from 'node:timers/promises'
import { createBackendError, createFakeBackend } from '@openatelier/backend-client/testing'
import { expect, it } from 'vitest'
import { DaemonSkills, skillRows, type SkillsStatus } from '../src/client/daemon/skills.ts'
import { skillWords, skillCopy } from '../src/client/daemon/skill-words.ts'

const available = ['other', 'paseo-plugin', 'paseo-committee', 'paseo', 'paseo-help', 'paseo-advisor', 'paseo-handoff']
const all: SkillsStatus = {
  state: 'up-to-date', available, installed: available, ops: [], selection: { mode: 'all' },
}
const empty: SkillsStatus = { ...all, state: 'not-installed', installed: [] }
const two = ['paseo', 'paseo-advisor']
const selected: SkillsStatus = { ...all, installed: two, selection: { mode: 'custom', skills: two } }

async function setup(status: SkillsStatus) {
  const fake = createFakeBackend()
  fake.answer('skills.status', () => status)
  const skills = new DaemonSkills(fake.backend.host(fake.hostId).skills)
  await skills.refresh()
  return { fake, skills, state: () => skills.view.getSnapshot() }
}

it('orders all six known skills before unknown directories and names only additions and updates', () => {
  const drift: SkillsStatus = {
    ...all, state: 'drift', ops: [
      { kind: 'delete', name: 'paseo-loop' }, { kind: 'add', name: 'paseo-handoff' }, { kind: 'update', name: 'paseo-advisor' },
    ],
  }
  const rows = skillRows(drift)
  expect(rows.entries.map(entry => entry.name)).toEqual([
    'paseo', 'paseo-advisor', 'paseo-committee', 'paseo-handoff', 'paseo-help', 'paseo-plugin', 'other',
  ])
  expect(rows.entries.every(entry => entry.checked && entry.disabled)).toBe(true)
  expect(rows.updates).toEqual(['paseo-handoff', 'paseo-advisor'])
  expect(skillRows({ ...drift, ops: [{ kind: 'delete', name: 'paseo-loop' }] }).updates).toEqual([])
  expect(skillRows(selected).entries.filter(item => item.checked).map(item => item.name)).toEqual(two)
  expect(skillWords('paseo-advisor', key => skillCopy.zh[key]).name).toBe('请一个顾问')
  expect(skillWords('paseo-loop', key => skillCopy.en[key])).toEqual({ name: 'paseo-loop' })
})

it('installs and updates without deleting anything; disabling all selects every available name', async () => {
  const { fake, skills, state } = await setup(empty)
  expect(skillRows(empty).installed).toBe(false)
  fake.answer('skills.reconcile', () => all)
  fake.answer('skills.select', selection => ({ ...all, selection, confirmationRequired: null }))
  await skills.install(true)
  expect(state().status).toEqual(all)
  await skills.update()
  expect(fake.requests('skills.reconcile')).toHaveLength(2)
  await skills.selectAll(false)
  await skills.selectAll(true)
  expect(fake.requests('skills.select').map(call => call.args)).toEqual([
    [{ mode: 'custom', skills: available }], [{ mode: 'all' }],
  ])
})

it('enabling after an empty custom selection selects all rather than reconciling nothing', async () => {
  const { fake, skills } = await setup({ ...empty, selection: { mode: 'custom', skills: [] } })
  fake.answer('skills.select', () => ({ ...all, confirmationRequired: null }))
  await skills.install(true)
  expect(fake.requests('skills.select')[0]?.args).toEqual([{ mode: 'all' }])
  expect(fake.requests('skills.reconcile')).toHaveLength(0)
})

it('uninstall asks for every installed skill, supports cancellation and preserves the selection for reinstall', async () => {
  const { fake, skills, state } = await setup(selected)
  fake.answer('skills.uninstall', () => ({ ...empty, selection: selected.selection }))
  fake.answer('skills.reconcile', () => selected)
  await skills.install(false)
  expect(state().confirmation?.removals).toEqual(two)
  skills.cancel()
  expect(fake.requests('skills.uninstall')).toHaveLength(0)
  expect(state().status).toEqual(selected)
  await skills.install(false)
  await skills.confirm()
  expect(fake.requests('skills.uninstall')).toHaveLength(1)
  expect(state().status?.selection).toEqual(selected.selection)
  await skills.install(true)
  expect(state().status).toEqual(selected)
})

it('resubmits exactly the intended selection and asks again when new removals appear', async () => {
  const { fake, skills, state } = await setup(selected)
  const choice = { mode: 'custom', skills: ['paseo'] }
  const first = ['paseo-advisor']
  const more = [...first, 'paseo-loop']
  fake.answer('skills.select', (selection, approved) => {
    if (approved?.includes('paseo-loop')) return { ...selected, installed: ['paseo'], selection, confirmationRequired: null }
    return { ...selected, confirmationRequired: { removals: approved ? more : first } }
  })
  await skills.toggle('paseo-advisor', false)
  expect(state().status?.selection).toEqual(selected.selection)
  expect(state().confirmation?.removals).toEqual(first)
  await skills.confirm()
  expect(state().confirmation?.removals).toEqual(more)
  expect(fake.requests('skills.select')).toHaveLength(2)
  await skills.confirm()
  expect(fake.requests('skills.select').map(call => call.args)).toEqual([[choice], [choice, first], [choice, more]])
  expect(state().confirmation).toBeUndefined()
  expect(state().status?.selection).toEqual(choice)
})

it('blocks overlapping operations and rereads status after a failure without losing its reason', async () => {
  const { fake, skills, state } = await setup(selected)
  const pending = Promise.withResolvers<SkillsStatus>()
  fake.answer('skills.reconcile', () => pending.promise)
  fake.answer('skills.status', () => empty)
  const work = skills.update()
  expect(state().busy).toBe(true)
  await skills.toggle('other', true)
  expect(fake.requests('skills.select')).toHaveLength(0)
  pending.reject(createBackendError({ message: 'write failed' }))
  await work
  expect(state()).toMatchObject({ busy: false, error: 'write failed', status: empty })
  expect(fake.requests('skills.status')).toHaveLength(2)
})

it('reads on open and window focus, then stops following', async () => {
  const target = new EventTarget()
  const fake = createFakeBackend()
  fake.answer('skills.status', () => empty)
  const skills = new DaemonSkills(fake.backend.host(fake.hostId).skills)
  const close = skills.follow(target)
  await nextTurn()
  fake.answer('skills.status', () => all)
  target.dispatchEvent(new Event('focus'))
  await nextTurn()
  expect(skills.view.getSnapshot().status).toEqual(all)
  close()
  target.dispatchEvent(new Event('focus'))
  expect(fake.requests('skills.status')).toHaveLength(2)
})

it('cancels a pending removal without changing the selection or approving any other action', async () => {
  const { fake, skills, state } = await setup(selected)
  fake.answer('skills.select', () => ({ ...selected, confirmationRequired: { removals: ['paseo-advisor'] } }))
  await skills.toggle('paseo-advisor', false)
  await skills.toggle('other', true)
  skills.cancel()
  await skills.confirm()
  expect(fake.requests('skills.select')).toHaveLength(1)
  expect(state()).toEqual({ status: selected, busy: false })
})

it('keeps the last status and both masked messages if the action and the new scan fail', async () => {
  const { fake, skills, state } = await setup(selected)
  fake.answer('skills.select', () => { throw createBackendError({ message: 'internal', userMessage: 'save sk-TEST-NOT-A-KEY-123456' }) })
  fake.answer('skills.status', () => { throw createBackendError({ message: 'read sk-TEST-NOT-A-KEY-123456' }) })
  await skills.toggle('other', true)
  expect(state()).toEqual({ status: selected, busy: false, error: 'save ••••\nread ••••' })
})

it('accepts the click that restored focus and ignores the status scan it overtook', async () => {
  const { fake, skills, state } = await setup(all)
  const slow = Promise.withResolvers<SkillsStatus>()
  fake.answer('skills.status', () => slow.promise)
  fake.answer('skills.select', selection => ({ ...all, selection, confirmationRequired: null }))
  const reading = skills.refresh()
  expect(state().busy).toBe(false)
  await skills.selectAll(false)
  slow.resolve(all)
  await reading
  expect(fake.requests('skills.select')).toHaveLength(1)
  expect(state().status?.selection).toEqual({ mode: 'custom', skills: available })
})

it('does not restore an obsolete scan after cancelling an uninstall confirmation', async () => {
  const { fake, skills, state } = await setup(selected)
  const slow = Promise.withResolvers<SkillsStatus>()
  fake.answer('skills.status', () => slow.promise)
  const reading = skills.refresh()
  await skills.install(false)
  skills.cancel()
  slow.resolve(all)
  await reading
  expect(state().status).toEqual(selected)
})
