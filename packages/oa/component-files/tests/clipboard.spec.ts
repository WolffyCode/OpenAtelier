/** Files on a clipboard of the test's own, which nobody else reads; the user's is never touched. */
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { noClipboard, systemClipboard } from '../src/host/clipboard.ts'
import { runMacScript, type RunScript } from '../src/host/mac-script.ts'

/** Reads it as the Finder does, and lets go of it. */
const READ_SCRIPT = `
ObjC.import('AppKit');
function run([name]) {
  const board = $.NSPasteboard.pasteboardWithName(name);
  const urls = board.readObjectsForClassesOptions($([$.NSURL.class]), $());
  const files = [];
  for (let at = 0; at < urls.count; at += 1) files.push(urls.objectAtIndex(at).path.js);
  const text = board.stringForType('public.utf8-plain-text').js;
  board.releaseGlobally;
  return JSON.stringify({ files, text });
}`

/** How many files are there, and the last of them; all of them are more than a script's output is read of. */
const COUNT_SCRIPT = `
ObjC.import('AppKit');
function run([name]) {
  const board = $.NSPasteboard.pasteboardWithName(name);
  const urls = board.readObjectsForClassesOptions($([$.NSURL.class]), $());
  const last = urls.objectAtIndex(urls.count - 1).path.js;
  board.releaseGlobally;
  return urls.count + ' ' + last;
}`

it.runIf(process.platform === 'darwin')('puts the files there as the Finder reads them, and their paths as text', async () => {
  const name = `openatelier-test-${randomUUID()}`
  const paths = ['/tmp/工作 目录', '/etc/hosts']
  await systemClipboard('darwin', name)(paths)
  const { printed } = await runMacScript(READ_SCRIPT, [name])
  expect(JSON.parse(printed)).toEqual({ files: paths, text: paths.join('\n') })
})

it.runIf(process.platform === 'darwin')('takes more paths than a command line holds', { timeout: 30_000 }, async () => {
  const name = `openatelier-test-${randomUUID()}`
  const paths = Array.from({ length: 1200 }, (_, index) => `/tmp/${'a long folder name '.repeat(55)}/${String(index)}`)
  await systemClipboard('darwin', name)(paths)
  const { printed } = await runMacScript(COUNT_SCRIPT, [name])
  expect(printed.trim()).toBe(`1200 ${paths.at(-1) ?? ''}`)
})

it.runIf(process.platform === 'darwin')('says that they were there when somebody else put something in their place, and not when they never came', async () => {
  const name = `openatelier-test-${randomUUID()}`
  const meanwhile = (what: string): RunScript => (script, args, input) =>
    runMacScript(script.replace('const items =', `${what}\n  const items =`), args, input)
  const theirs = "const theirs = $.NSPasteboard.pasteboardWithName(name); theirs.clearContents; theirs.setStringForType('theirs', 'public.utf8-plain-text');"
  await expect(systemClipboard('darwin', name, meanwhile(theirs))(['/tmp/a', '/tmp/b'])).resolves.toBeUndefined()
  await expect(systemClipboard('darwin', name, meanwhile("paths.push('/tmp/never');"))(['/tmp/a'])).rejects.toMatchObject({ code: 'file-change/clipboard-unavailable' })
  await runMacScript(COUNT_SCRIPT, [name])
})

it('says so when there is no such clipboard, or it does not take them', async () => {
  const refused = { code: 'file-change/clipboard-unavailable' }
  await expect(noClipboard(['/a'])).rejects.toMatchObject(refused)
  expect(systemClipboard('linux')).toBe(noClipboard)
  await expect(systemClipboard('darwin', 'x', () => Promise.resolve({ printed: '', failure: new Error('no') }))(['/a'])).rejects.toMatchObject(refused)
})
