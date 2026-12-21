/** Files on a clipboard of the test's own, which nobody else reads; the user's is never touched. */
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { noClipboard, systemClipboard } from '../src/host/clipboard.ts'
import { runMacScript } from '../src/host/mac-script.ts'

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

it.runIf(process.platform === 'darwin')('puts the files there as the Finder reads them, and their paths as text', async () => {
  const name = `openatelier-test-${randomUUID()}`
  const paths = ['/tmp/工作 目录', '/etc/hosts']
  await systemClipboard('darwin', name)(paths)
  const { printed } = await runMacScript(READ_SCRIPT, [name])
  expect(JSON.parse(printed)).toEqual({ files: paths, text: paths.join('\n') })
})

it('says so when there is no such clipboard, or it does not take them', async () => {
  const refused = { code: 'file-change/clipboard-unavailable' }
  await expect(noClipboard(['/a'])).rejects.toMatchObject(refused)
  expect(systemClipboard('linux')).toBe(noClipboard)
  await expect(systemClipboard('darwin', 'x', () => Promise.resolve({ printed: '', failure: new Error('no') }))(['/a'])).rejects.toMatchObject(refused)
})
