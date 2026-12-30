/**
 * The works this product contains, for the about page. What was adapted is named here. What was bundled is read from the
 * browser build, so run it after a build that brings another package:
 * `node openatelier/scripts/v3/works.mjs`
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packageDirs, webDir } from './web.mjs'

const list = 'plugins/settings/src/client/views/about/works-list.ts'
const files = {
  mit: '../../LICENSE', apache: 'frontend/ui-base/LICENSE-Apache-2.0.txt', lucide: 'frontend/ui-base/LICENSE-lucide-ISC.txt',
  oneDark: 'frontend/ui-base/LICENSE-one-dark-pro-MIT.txt', inter: 'plugins/chat/src/client/views/fonts/Inter-OFL.txt',
  jetBrains: 'plugins/chat/src/client/views/fonts/JetBrainsMono-OFL.txt',
}
const adapted = [
  { name: 'DeepSeek Harness', license: 'MIT', file: files.mit, text: `Parts of OpenAtelier are adapted from DeepSeek Harness (https://github.com/deepseek-ai/deepseek-harness).
Copyright (c) 2026 DeepSeek.` },
  { name: 'Paseo', license: 'Apache-2.0', file: files.apache, text: `Conversations run on packages of Paseo (https://github.com/getpaseo/paseo), and parts of the conversation view are
adapted from it. Copyright (c) 2025-present Mohamed Boudra.` },
  { name: 'IntelliJ Platform', license: 'Apache-2.0', file: files.apache, text: `This product includes icons developed by JetBrains s.r.o. and contributors as part of the IntelliJ Platform
(https://github.com/JetBrains/intellij-community), adapted for sizing and theme colors.
Copyright 2000-2026 JetBrains s.r.o. and contributors.
OpenAtelier is not affiliated with JetBrains s.r.o. IntelliJ and IntelliJ IDEA are trademarks of JetBrains s.r.o.` },
  { name: 'OpenIDEA', license: 'Apache-2.0', file: files.apache, text: `The icons of the IntelliJ Platform were adapted from OpenIDEA (https://github.com/l0ng-ai/openidea), some of them its
own, and the canvas uses its design token values. Copyright 2026 OpenIDEA contributors.` },
  { name: 'Lucide', license: 'ISC', file: files.lucide, text: `Some icons are those of Lucide (https://lucide.dev), adapted for a fixed line width.
Copyright (c) 2026 Lucide Icons and Contributors.` },
  { name: 'Feather', license: 'MIT', file: files.lucide, text: `Some of the Lucide icons are derived from Feather (https://github.com/feathericons/feather).
Copyright (c) 2013-present Cole Bemis.` },
  { name: 'Simple Icons', license: 'CC0-1.0', text: `The GitHub mark is drawn from Simple Icons (https://simpleicons.org), which is in the public domain under CC0 1.0.
The mark itself is a trademark of GitHub, Inc.` },
  { name: 'Inter', license: 'OFL-1.1', file: files.inter, text: 'Inter is distributed under the SIL Open Font License 1.1.' },
  { name: 'JetBrains Mono', license: 'OFL-1.1', file: files.jetBrains, text: 'JetBrains Mono is distributed under the SIL Open Font License 1.1.' },
  { name: 'One Dark Pro', license: 'MIT', file: files.oneDark, text: `The dark colors of the interface, the code highlighting and the terminal are One Dark Pro's
(https://github.com/Binaryify/OneDark-Pro), some of them lightened or darkened for contrast.
Copyright (c) 2013-2022 Binaryify.` },
]
/** Programs of the backend beside the packages of Paseo, which bring their own licenses with them. */
const backend = [
  'backend-core/terminal/node_modules/@xterm/addon-serialize', 'backend-core/terminal/node_modules/@xterm/headless',
  'backend-core/terminal/node_modules/node-pty', 'backend-service/gateway/node_modules/ws',
]

/** Published without the license of their project, which another package of it carries. */
const licensedBy = { '@xterm/addon-serialize': 'plugins/terminal/node_modules/@xterm/xterm', '@xterm/headless': 'plugins/terminal/node_modules/@xterm/xterm' }

function packaged(root, dir) {
  const { name, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const home = licensedBy[name] ? join(root, licensedBy[name]) : dir
  const file = readdirSync(home).find(entry => /^licen[cs]e/i.test(entry))
  assert(typeof license === 'string' && file, 'No license to show: ' + name)
  return { name, license, content: readFileSync(join(home, file), 'utf8') }
}

/** @param inputs - Every file of the browser bundle, relative to the web application. */
export function worksList(root, inputs) {
  const read = file => readFileSync(join(root, file), 'utf8')
  const packages = [...packageDirs(inputs).map(dir => resolve(root, webDir, dir)), ...backend.map(dir => join(root, dir))]
    .map(dir => packaged(root, dir)).filter(({ name }) => !name.startsWith('@getpaseo/'))
    .toSorted((left, right) => left.name.localeCompare(right.name, 'en'))
  const works = [...adapted, ...packages]
  const title = ({ name, license }) => name + ' (' + license + ')\n' + '-'.repeat(name.length + license.length + 3)
  const texts = new Map(adapted.filter(({ file }) => file).map(({ file, name }) => [file, name]))
  const parts = [
    ...adapted.map(work => title(work) + '\n\n' + work.text), ...[...texts.keys()].map(read),
    ...packages.map(work => title(work) + '\n\n' + work.content),
  ]
  const text = parts.map(part => part.trim()).join('\n\n' + '='.repeat(80) + '\n\n')
  const quoted = JSON.stringify(text).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")
  return `/** The works this product contains and their licenses. Made by openatelier/scripts/v3/works.mjs. */
export const WORKS = [
${works.map(({ name, license }) => `  { name: '${name}', license: '${license}' },\n`).join('')}] as const

/** Every notice and license, whole. */
export const LICENSES = '${quoted}'
`
}

export function checkWorks(root, inputs) {
  assert.equal(readFileSync(join(root, list), 'utf8'), worksList(root, inputs), 'The list of works is not what was bundled. Run works.mjs')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../../../packages/oa/', import.meta.url))
  const { inputs } = JSON.parse(readFileSync(join(root, webDir, 'lib/browser-meta.json'), 'utf8'))
  writeFileSync(join(root, list), worksList(root, Object.keys(inputs)))
}
