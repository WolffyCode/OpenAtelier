/** What the list to take a Session over from is told of the transcripts in a configuration directory. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test } from 'vitest'
import { keptSessions } from '../src/kept-sessions.ts'

const idOf = (digit: number) => `${String(digit).repeat(8)}-aaaa-4aaa-8aaa-${'b'.repeat(12)}`

/** Projects with transcripts, written as Claude Code 2.1.354 writes them, the later the larger their digit. */
function projects() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-kept-')))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const write = (digit: number, records: readonly unknown[], name = `${idOf(digit)}.jsonl`) => {
    const folder = join(root, `project-${String(digit % 2)}`)
    mkdirSync(folder, { recursive: true })
    const path = join(folder, name)
    writeFileSync(path, `${records.map(record => (typeof record === 'string' ? record : JSON.stringify(record))).join('\n')}\n`)
    utimesSync(path, digit, digit)
  }
  return { root, write }
}
const said = (cwd: string, content: string) => ({ parentUuid: null, cwd, type: 'user', message: { role: 'user', content } })
const title = (aiTitle: string) => ({ type: 'ai-title', aiTitle, sessionId: 's' })

test('Sessions are listed by id, title, directory and time, the latest first', async () => {
  const { root, write } = projects()
  write(1, [said('/work/a', 'hello'), title('Old name'), title('New name')])
  write(2, [said('/work/"b"', 'hello'), { type: 'custom-title', customTitle: 'Mine', sessionId: 's' }, title('Given')])
  write(3, [said('/work/a', 'my secret words')])
  const listed = await keptSessions(root, { limit: 9 })
  assert.deepEqual(listed, [
    { key: idOf(3), title: '', cwd: '/work/a', updatedAt: 3000 }, { key: idOf(2), title: 'Mine', cwd: '/work/"b"', updatedAt: 2000 },
    { key: idOf(1), title: 'New name', cwd: '/work/a', updatedAt: 1000 },
  ])
  assert.deepEqual((await keptSessions(root, { cwd: '/work/a', limit: 1 })).map(({ key }) => key), [idOf(3)])
  assert.deepEqual(await keptSessions(join(root, 'none'), { limit: 9 }), [])
})

test('what was said is not taken for a title, and what is no transcript is left out', async () => {
  const { root, write } = projects()
  const quoted = JSON.stringify({ type: 'ai-title', aiTitle: 'Quoted' })
  write(4, [said('/work', `look: ${quoted}`), title('Real'), said('/work', quoted), '{"type":"ai-title","aiTi'])
  write(5, [{ type: 'summary' }])
  write(6, [said('/work', 'x')], 'agent-1.jsonl')
  assert.deepEqual((await keptSessions(root, { limit: 9 })).map(session => session.title), ['Real'])
})

test('the title of a long Session is found at its end', async () => {
  const { root, write } = projects()
  const long = said('/work', 'x'.repeat(300 * 1024))
  write(7, [said('/work', 'start'), title('Early'), long, long, title('Late')])
  assert.deepEqual((await keptSessions(root, { limit: 9 })).map(session => session.title), ['Late'])
})

test('a Session that begins with a long text or an image is listed, with the directory it was made in', async () => {
  const { root, write } = projects()
  const first = (content: unknown) => ({ parentUuid: null, type: 'user', message: { role: 'user', content }, cwd: '/work/first' })
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(3 * 1024 * 1024) } }
  const later = said('/work/later', 'x'.repeat(600 * 1024))
  write(1, [first('字'.repeat(70_000)), title('Long')])
  write(2, [first([image, { type: 'text', text: 'see' }]), title('Image'), later, title('Image')])
  // Wherever the first part ends, the name of the directory is found whole.
  for (const [index, length] of [65_440, 65_460, 65_480].entries()) write(3 + index, [first('x'.repeat(length)), title('Cut')])
  const listed = await keptSessions(root, { limit: 9 })
  assert.deepEqual(listed.map(session => [session.title, session.cwd]), [
    ...Array.from({ length: 3 }, () => ['Cut', '/work/first']), ['Image', '/work/first'], ['Long', '/work/first'],
  ])
})

test('a title with braces is taken, and a broken one costs only its own line', async () => {
  const { root, write } = projects()
  write(1, [said('/work', 'x'), title('Old'), title('Fix {id} "route"')])
  write(2, [said('/work', 'x'), title('Kept'), '{"type":"ai-title","aiTitle":"bad \\x"}'])
  // A record with something inside another is no title, whatever it says.
  write(3, [said('/work', 'x'), title('Real'), { type: 'user', message: { type: 'ai-title', aiTitle: 'Inside' } }])
  assert.deepEqual((await keptSessions(root, { limit: 9 })).map(session => session.title), ['Real', 'Kept', 'Fix {id} "route"'])
})

test('only files are read: no pipe is waited for, and no link leads elsewhere', { timeout: 5000 }, async () => {
  const { root, write } = projects()
  write(1, [said('/work', 'x'), title('File')])
  write(3, [said('/elsewhere', 'x')], 'other.jsonl')
  const folder = join(root, 'project-1')
  symlinkSync(join(folder, 'other.jsonl'), join(folder, `${idOf(5)}.jsonl`))
  execFileSync('/usr/bin/mkfifo', [join(folder, `${idOf(7)}.jsonl`)])
  assert.deepEqual((await keptSessions(root, { limit: 9 })).map(session => session.title), ['File'])
})
