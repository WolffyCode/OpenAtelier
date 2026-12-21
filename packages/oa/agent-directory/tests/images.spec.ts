import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { Cursor, ItemId, LinkBlock, MessageId, PublicUpdate, Row, TurnId } from '@openatelier/agent-contracts/public'
import { readImage, ShownImages } from '../src/images.ts'

const { signal } = new AbortController()

it('gives out images by their content and nothing else', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'oa-images-'))
  onTestFinished(() => { rmSync(root, { recursive: true }) })
  const place = (name: string, content: Buffer) => {
    writeFileSync(join(root, name), content)
    return pathToFileURL(join(root, name)).href
  }
  const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('rest of it')])
  expect(await readImage(place('图 1.txt', png), signal)).toEqual({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' })
  const key = place('key.png', Buffer.from('-----BEGIN PRIVATE KEY-----'))
  symlinkSync(join(root, 'key.png'), join(root, 'link.png'))
  const refused = [key, pathToFileURL(join(root, 'link.png')).href, pathToFileURL(root).href, 'https://example.com/a.png', 'file://server/a.png', 'a.png']
  refused.push(pathToFileURL(join(root, 'gone.png')).href)
  for (const uri of refused) await expect(readImage(uri, signal)).rejects.toMatchObject({ details: { code: 'not-found' } })
})

it('knows the images a conversation showed, in messages, replies and the queue, and sends one of them again', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'oa-images-'))
  onTestFinished(() => { rmSync(root, { recursive: true }) })
  const png = Buffer.from('\x89PNG\r\n\x1a\nrest', 'latin1')
  const kept = join(root, 'a (1).png')
  writeFileSync(kept, png)
  const { href } = pathToFileURL(kept)
  const id = brandString<OaSessionId>('one')
  const link = (uri: string): LinkBlock => ({ type: 'resource_link', uri, name: 'a.png', mimeType: 'image/png' })
  const row = (update: PublicUpdate): Row => ({
    id: brandString<ItemId>('1'), turn: brandString<TurnId>('1'), order: 1, item: { kind: 'update', update },
  })
  const messageId = brandString<MessageId>('m')
  const cursor = brandString<Cursor>('c')
  const images = new ShownImages()
  images.frame(id, { cursor, kind: 'state', state: { queue: [{ messageId, prompt: [link(href)], queuedAt: 0 }] } })
  images.frame(id, { cursor, kind: 'upsert', row: row({
    sessionUpdate: 'user_message_chunk', messageId, content: { type: 'text', text: 'see' },
    attachments: [link('file:///sent.png'), { type: 'resource_link', uri: 'file:///notes.txt', name: 'notes.txt' }],
  }) })
  images.rows(id, [row({
    sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text: 'Here: ![Image](file:///made%20(1\\).png) and [text](file:///key)' },
  })])
  const asked = [href, 'file:///sent.png', 'file:///made%20(1).png', 'file:///notes.txt', 'file:///key']
  expect(asked.map(uri => images.has(id, uri))).toEqual([true, true, true, false, false])
  expect(images.has(brandString<OaSessionId>('two'), href)).toBe(false)
  const text = { type: 'text', text: 'again' } as const
  expect(await images.resolve(id, [text, link(href)], signal)).toEqual([text, { type: 'image', data: png.toString('base64'), mimeType: 'image/png' }])
  await expect(images.resolve(id, [link('file:///other.png')], signal)).rejects.toMatchObject({ details: { code: 'invalid' } })
})
