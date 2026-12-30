/** Real folders and links in a throwaway home. The files with secrets hold made-up ones. */
import assert from 'node:assert/strict'
import {
  linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { attachmentField, draftFields, transfer } from '@openatelier/contracts-backend'
import { readAllowed, readDraftImage, type Places } from '../src/readable.ts'

const picture = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

function fixture(t: TestContext) {
  const home = realpathSync(mkdtempSync('/tmp/oa-readable-'))
  t.after(() => rmSync(home, { recursive: true }))
  const data = join(home, '.oa/alpha')
  const work = join(home, 'work')
  function put(path: string, bytes: string | Buffer = 'x') {
    const file = join(home, path)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, bytes)
    return file
  }
  const folders: string[] = []
  const directories = ['.paseo', '.claude', '.codex', '.rec', '.oa/alpha/home/.codex'].map(name => join(home, name))
  const drawings = ['.codex', '.oa/alpha/home/.codex'].map(name => join(home, name, 'generated_images'))
  async function read(cwd: string, path: string, more: Partial<Places> = {}, meanwhile = () => {}) {
    const places = {
      dataRoot: data, files: more.files ?? [],
      directories: [...directories, ...more.directories ?? []], pictures: [...drawings, ...more.pictures ?? []],
    }
    let found = ''
    await readAllowed(cwd, path, places, async (folder, file) => {
      meanwhile()
      folders.push(folder)
      found = file
      return { bytes: new Uint8Array(readFileSync(file)) } as never
    })
    return found
  }
  return { home, data, work, put, read, folders }
}
const refused = { code: 'oa:error.forbidden' }

test('the folder of the conversation and the uploads are readable, whatever spelling leads there', async (t) => {
  const { data, work, put, read, home, folders } = fixture(t)
  const image = put('work/images/a.png')
  const upload = put('.oa/alpha/paseo/uploads/upload_1/图.png')
  const own = put('.oa/alpha/paseo/workspaces/w1/plot.png')
  const project = put('work/.claude/note.png')
  symlinkSync(work, join(home, 'alias'))
  assert.equal(await read(work, 'images/a.png'), image)
  assert.equal(await read(work, image), image)
  assert.equal(await read(join(home, 'alias'), './images/../images/a.png'), image)
  assert.deepEqual(folders.splice(0), [work, work, work], 'the reader checks against the folder that permits it')
  assert.equal(await read(work, project), project)
  assert.equal(await read(work, upload), upload)
  assert.deepEqual(folders.slice(-1), [join(data, 'paseo/uploads')])
  assert.equal(await read(join(data, 'paseo/workspaces/w1'), 'plot.png'), own)
})

test('outside, links out, other spellings and places with credentials are refused, even inside the folder', async (t) => {
  const { home, data, work, put, read } = fixture(t)
  put('work/a.png')
  const outside = put('other/b.png')
  const config = put('.oa/alpha/paseo/config.json')
  const secrets = [config, put('.oa/alpha/login.json'), put('.paseo/config.json'), put('.claude/settings.json'), put('.codex/auth.json'), put('.rec/accounts/a.json')]
  symlinkSync(config, join(work, 'picture.png'))
  symlinkSync(join(data, 'paseo'), join(work, 'folder'))
  symlinkSync(join(home, 'other'), join(work, 'out'))
  for (const path of [outside, '../other/b.png', 'out/b.png', 'picture.png', 'folder/config.json', ...secrets]) {
    await assert.rejects(read(work, path), refused, path)
  }
  for (const secret of secrets) {
    await assert.rejects(read(home, secret), refused, secret)
    await assert.rejects(read(join(secret, '..'), secret), refused, secret)
    await assert.rejects(read(home, secret.toUpperCase().replace(home.toUpperCase(), home)), (error: { code: string }) =>
      ['oa:error.forbidden', 'oa:error.not-found'].includes(error.code))
  }
  await assert.rejects(read(join(data, 'paseo/uploads/..'), 'config.json'), refused)
  await assert.rejects(read(work, 'absent.png'), { code: 'oa:error.not-found' })
})

test('configuration that was moved elsewhere is protected there', async (t) => {
  const { home, put, read } = fixture(t)
  const claude = put('work/private/claude/settings.json')
  const codex = put('work/private/codex/auth.json')
  const moved = { directories: [join(home, 'work/private/claude'), join(home, 'work/private/codex')] }
  for (const secret of [claude, codex]) {
    assert.equal(await read(join(home, 'work'), secret), secret)
    await assert.rejects(read(join(home, 'work'), secret, moved), refused)
  }
  for (const folder of ['uploads', 'workspaces/w1', 'worktrees/w1']) {
    const secret = put(`.oa/alpha/paseo/${folder}/claude/settings.json`)
    const place = join(secret, '..')
    assert.equal(await read(place, secret), secret)
    await assert.rejects(read(place, secret, { directories: [place] }), refused)
  }
})

test('a file with credentials is refused in the folder of the conversation too, under every name', async (t) => {
  const { home, data, work, put, read } = fixture(t)
  const source = put('work/providers.json', picture)
  const upload = put('.oa/alpha/paseo/uploads/u/providers.json', picture)
  const neighbour = put('work/other.json')
  symlinkSync(source, join(work, 'link.png'))
  linkSync(source, join(work, 'second.png'))
  const more = { files: [source, upload, join(home, 'absent.json')] }
  assert.equal(await read(work, source), source)
  assert.equal(await read(work, neighbour, more), neighbour)
  for (const path of [source, 'link.png', 'second.png', upload]) await assert.rejects(read(work, path, more), refused, path)
  await assert.rejects(read(join(data, 'paseo/uploads/u'), upload, more), refused)
})

test('pictures that Paseo and Codex store are readable, their neighbours are not', async (t) => {
  const { home, data, work, put, read, folders } = fixture(t)
  put('work/a.png')
  const moved = { directories: [join(home, 'work/codex')], pictures: [join(home, 'work/codex/generated_images')] }
  for (const [folder, more] of [
    ['.oa/alpha/paseo/paseo-attachments', {}], ['.oa/alpha/home/.codex/generated_images', {}],
    ['.codex/generated_images', {}], ['work/codex/generated_images', moved],
  ] as const) {
    const drawing = put(folder + '/s1/a.png', picture)
    assert.equal(await read(work, drawing, more), drawing)
    assert.deepEqual(folders.slice(-1), [join(home, folder)])
  }
  for (const folder of ['.oa/alpha/home/.codex', '.codex', 'work/codex']) {
    const secret = put(folder + '/auth.json')
    const link = join(home, folder, 'generated_images/link.png')
    symlinkSync(secret, link)
    for (const path of [secret, link]) await assert.rejects(read(work, path, moved), refused, path)
  }
  await assert.rejects(read(work, join(data, 'home/.codex/generated_images/../auth.json')), refused)
})

test('elsewhere only what is a picture by its content is readable, and never from a place with credentials', async (t) => {
  const { data, work, put, read } = fixture(t)
  put('work/a.png')
  const kinds = {
    png: picture, jpg: Buffer.from('ffd8ffe000104a464946', 'hex'), gif: 'GIF89a......', webp: 'RIFF....WEBPVP8 ',
    bmp: Buffer.from('424d3600000000000000360000', 'hex'), tif: 'II*\0....', heic: '\0\0\0\x18ftypheic', avif: '\0\0\0\x1cftypavif',
  }
  for (const [name, bytes] of Object.entries(kinds)) {
    const shot = put('shots/shot.' + name, bytes)
    assert.equal(await read(work, shot), shot)
  }
  const unnamed = put('shots/shot', picture)
  assert.equal(await read(work, unnamed), unnamed)
  for (const text of ['', 'x', 'BMW 3, 5 and 7', '{"token":"x"}', '\0\0\0\x18ftypmp42', '<svg/>']) {
    await assert.rejects(read(work, put('shots/fake.png', text)), refused, text)
  }
  for (const folder of ['.oa/alpha', '.oa/alpha/paseo', '.oa/alpha/home/.codex', '.paseo', '.claude', '.codex', '.rec']) {
    await assert.rejects(read(work, put(folder + '/a.png', picture)), refused, folder)
  }
  const shot = put('shots/exchanged/config.json', picture)
  put('.oa/alpha/paseo/config.json')
  await assert.rejects(read(work, shot, {}, () => {
    renameSync(join(shot, '..'), join(shot, '../../before'))
    symlinkSync(join(data, 'paseo'), join(shot, '..'))
  }), refused)
})

const image = (id: string, path: string, more = {}) => ({ type: 'uploaded_file', id, path, role: 'image', mimeType: 'image/png', size: 16, fileName: 'a.png', ...more })

const input = (...attachments: Parameters<typeof draftFields>[1]) => draftFields({ id: 'now', text: '看图' }, attachments)

test('a draft gives its own uploaded images, from the input and from every message that is not settled', async (t) => {
  const { data, put } = fixture(t)
  const path = put('.oa/alpha/paseo/uploads/upload_1/图.png', picture)
  const state = { ...input(image('a', path)),
    'message:m1': { text: '', attachments: [image('b', path)], step: 'unsent' }, 'message:m2': '坏的' }
  for (const id of ['a', 'b']) {
    const { bytes, modifiedAt, ...file } = await readDraftImage(state, id, data)
    assert.deepEqual(Buffer.from(bytes), picture)
    assert.ok(Date.parse(modifiedAt))
    assert.deepEqual(file, { mime: 'image/png', size: picture.length, path, kind: 'image' })
  }
})

test('an image that this draft does not keep, or that is none of its uploads, is refused', async (t) => {
  const { data, home, put } = fixture(t)
  const upload = put('.oa/alpha/paseo/uploads/upload_1/a.png', picture)
  const outside = put('other/b.png', picture)
  const attachment = put('.oa/alpha/paseo/paseo-attachments/c.png', picture)
  const text = put('.oa/alpha/paseo/uploads/upload_2/secret.png', 'only text here')
  const beside = put('.oa/alpha/paseo/uploads-evil/d.png', picture)
  const large = put('.oa/alpha/paseo/uploads/upload_3/large.png', picture)
  truncateSync(large, transfer.maxBytes + 1)
  const link = join(data, 'paseo/uploads/link.png')
  symlinkSync(outside, link)
  symlinkSync(join(home, 'other'), join(data, 'paseo/uploads/folder'))
  const read = (id: string, path: string, more = {}) => readDraftImage(input(image('a', path, more)), id, data)
  await assert.rejects(readDraftImage(undefined, 'a', data), refused)
  await assert.rejects(readDraftImage({}, 'a', data), refused)
  await assert.rejects(read('other', upload), refused, 'an attachment of another draft')
  const replaced = { ...input(), [attachmentField('before', 'a')]: image('a', upload) }
  await assert.rejects(readDraftImage(replaced, 'a', data), refused, 'a list of an input that was replaced')
  for (const more of [{ role: '' }, { mimeType: 'text/html' }, { path: 7 }]) await assert.rejects(read('a', upload, more), refused)
  for (const path of [outside, attachment, beside, large, link, join(data, 'paseo/uploads/folder/b.png'), join(data, 'paseo/uploads/../../../../other/b.png'),
    text, join(data, 'paseo/uploads'), join(data, 'paseo/uploads/upload_1')]) {
    await assert.rejects(read('a', path), refused, path)
  }
  unlinkSync(upload)
  await assert.rejects(read('a', upload), { code: 'oa:error.not-found', message: '图片不在了' })
})

test('a folder exchanged for a link while an image is read never gives what lies outside', async (t) => {
  const { data, home, put } = fixture(t)
  const path = put('.oa/alpha/paseo/uploads/swap/a.png', picture)
  put('other/a.png', Buffer.concat([picture, Buffer.from('outside')]))
  const [inside, kept] = [join(data, 'paseo/uploads/swap'), join(data, 'paseo/uploads/kept')]
  let isDone = false
  async function exchange() {
    while (!isDone) {
      renameSync(inside, kept)
      symlinkSync(join(home, 'other'), inside)
      await new Promise(resolve => setImmediate(resolve))
      unlinkSync(inside)
      renameSync(kept, inside)
      await new Promise(resolve => setImmediate(resolve))
    }
  }
  const exchanging = exchange()
  let count = 0
  for (let i = 0; i < 1500; i++) {
    const found = await readDraftImage(input(image('a', path)), 'a', data).catch(() => undefined)
    if (!found) continue
    count++
    assert.equal(found.bytes.length, picture.length)
  }
  isDone = true
  await exchanging
  assert.ok(count > 0)
})
