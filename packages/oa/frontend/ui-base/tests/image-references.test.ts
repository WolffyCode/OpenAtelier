import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imageReferences, parseMarkdown } from '../src/image-references.ts'

const fence = '`'.repeat(3)

test('every way to write an image is found, in order, with its address as written', () => {
  assert.deepEqual(imageReferences([
    '# 标题 ![一](a.png)', '',
    '- 列表 ![二](./图/结果 图.png "空格不成图") ![三](<./图/结果 图.png> "标题")', '',
    '> 引用 [![四](../b.png)](https://site.test)', '',
    '| 表格 |', '|---|', '| ![五](c.png) |', '',
    '![六][later] ![七][] **![八](a.png)**', '',
    '[later]: /abs/%E5%9B%BE.png', '[七]: d.png',
  ].join('\n')), ['a.png', './图/结果 图.png', '../b.png', 'c.png', '/abs/%E5%9B%BE.png', 'd.png', 'a.png'])
})

test('no address is turned down or rewritten, whoever asks decides what to read', () => {
  const addresses = ['file:///Users/me/a.png', 'https://site.test/图.png?a=1&b=2', 'data:image/png;base64,AAAA', 'javascript:alert(1)', 'C:/x.png', '~/a.png', 'a%20b.png']
  assert.deepEqual(imageReferences(addresses.map(address => `![图](${address})`).join('\n\n')), addresses)
  assert.deepEqual(imageReferences('![图](a\\(1\\).png) ![图](a&amp;b.png) ![图](a(1).png)'), ['a(1).png', 'a&b.png', 'a(1).png'])
})

test('text that only looks like an image is none', () => {
  assert.deepEqual(imageReferences([
    '`![码](a.png)`', '', fence, '![块](b.png)', fence, '', '    ![缩进](c.png)', '',
    '\\![转义](d.png)', '', '<img src="e.png">', '', '![没写完](f.png', '', '![没有定义][nowhere]', '', '[链接](g.png)',
  ].join('\n')), [])
  assert.deepEqual(imageReferences(''), [])
})

test('an open fence hides what follows until it is closed, and a late definition makes an image of earlier text', () => {
  const open = '![前](a.png)\n\n' + fence + '\n![里](b.png)\n'
  assert.deepEqual(imageReferences(open), ['a.png'])
  assert.deepEqual(imageReferences(open + fence + '\n![后](c.png)'), ['a.png', 'c.png'])
  assert.deepEqual(imageReferences('![晚][x] ![早](a.png)'), ['a.png'])
  assert.deepEqual(imageReferences('![晚][x] ![早](a.png)\n\n[x]: b.png'), ['b.png', 'a.png'])
})

test('only an address with a scheme becomes a link by itself, and none is changed or turned down', () => {
  const links = (text: string) => parseMarkdown(text).flatMap(({ children }) => children ?? [])
    .filter(token => token.type === 'link_open').map(token => token.attrGet('href'))
  assert.deepEqual(links('见 README.md 和 site.test/a，发信 a@b.test'), [])
  assert.deepEqual(links('看 https://site.test/图?a=1 和 [文件](src/a.ts:12) [坏](javascript:alert(1))'),
    ['https://site.test/图?a=1', 'src/a.ts:12', 'javascript:alert(1)'])
  assert.equal(parseMarkdown('<b>粗</b>')[1]!.children!.every(token => token.type === 'text'), true)
})
