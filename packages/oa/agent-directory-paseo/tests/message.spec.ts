import { expect, it } from 'vitest'
import type { PromptBlock } from '@openatelier/agent-contracts/public'
import { imageLimits, messageOf, outgoing as sent, queuedPrompt, received } from '../src/message.ts'

const png = { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' } as const
const file = { type: 'resource_link', uri: 'file:///work/src/a.ts', name: 'a.ts' } as const
const spaced = { type: 'resource_link', uri: 'file:///work/my%20notes/%E5%A4%87%E5%BF%98.md', name: '备忘.md' } as const
const excerpt = (text: string) => ({ type: 'resource', resource: { uri: 'file:///work/src/a.ts#L10-L20', text } }) as const

const outgoing = (prompt: readonly PromptBlock[], opensMentionsInLastTextOnly = false) => (
  sent(prompt, { opensMentionsInLastTextOnly })
)

it('names the files again after the images, for an agent that opens those in the last text only', () => {
  const text = { type: 'text', text: 'Compare @src/b.ts, not me@example.com' } as const
  expect(outgoing([text, spaced, png], true).attachments).toEqual([
    { type: 'text', mimeType: 'text/plain', text: '@src/b.ts, @"/work/my notes/备忘.md"' },
  ])
  for (const message of [outgoing([text, spaced], true), outgoing([text, png]), outgoing([png], true)]) {
    expect(message.attachments).toEqual([])
  }
})

it('sends the typed text first, then files and excerpts, and images on their own', () => {
  const { text, images } = outgoing([png, file, { type: 'text', text: '/review this' }, excerpt('const a = 1')])
  expect(text.split('\n\n')).toEqual([
    '/review this', '@/work/src/a.ts', '<excerpt source="file:///work/src/a.ts#L10-L20" length="11">\nconst a = 1\n</excerpt>',
  ])
  expect(images).toEqual([{ data: png.data, mimeType: 'image/png' }])
})

it.each<[string, PromptBlock[]]>([
  ['files, one with spaces in its path', [file, spaced]],
  ['an excerpt that holds the end of another', [excerpt('a\n</excerpt>\n\n<excerpt source="x" length="1">\nb')]],
  ['a file between excerpts', [excerpt('one\n\n@/not/a/link'), file, excerpt('')]],
])('reads back %s', (_what, references) => {
  const { text } = outgoing([{ type: 'text', text: 'Look here' }, ...references])
  expect(received(text)).toEqual({ typed: 'Look here', references })
  expect(received(outgoing(references).text)).toEqual({ typed: '', references })
})

it('leaves a message alone that only mentions a file', () => {
  for (const text of ['see @/work/a.ts please', 'mail me@example.com', '<excerpt source="x" length="9">\nshort\n</excerpt>']) {
    expect(received(text)).toEqual({ typed: text, references: [] })
  }
})

it('shows the images of a message and of one in the queue as links to the kept files', () => {
  const stored = { id: 'upload_1', fileName: 'image.png', mimeType: 'image/png', size: 8, path: '/home/uploads/upload_1/image.png' }
  const link = { type: 'resource_link', uri: 'file:///home/uploads/upload_1/image.png', name: 'image.png', mimeType: 'image/png' }
  expect(messageOf({ text: 'What is this?\n\n@/work/src/a.ts', images: [stored] })).toEqual({ typed: 'What is this?', attachments: [link, file] })
  expect(queuedPrompt({ text: '', attachments: [{ type: 'uploaded_file', role: 'image', ...stored }] })).toEqual([link])
})

it('refuses what the daemon would drop without a word', () => {
  const refused: PromptBlock[][] = [
    [{ ...png, mimeType: 'image/svg+xml' }],
    [{ ...png, data: '' }],
    [{ ...png, data: 'A'.repeat(imageLimits.maxBytes * 2) }],
    Array.from({ length: imageLimits.maxCount + 1 }, () => png),
    [{ ...file, uri: 'https://example.com/a.ts' }],
  ]
  for (const prompt of refused) expect(() => outgoing(prompt)).toThrow(expect.objectContaining({ code: 'invalid' }))
})
