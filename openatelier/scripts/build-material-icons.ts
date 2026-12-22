/**
 * Turn the published Material Icon Theme into the one module the interface loads when it first draws a file icon.
 * Run it by hand to take another version of the theme:
 * `npx tsx openatelier/scripts/build-material-icons.ts <unpacked material-icon-theme package>`
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const OUTPUT = 'packages/oa/ui-brand/src/client/file-icons/material-icons.ts'

/** The parts read from the theme's `dist/material-icons.json`, a VS Code icon theme. */
interface Manifest {
  readonly iconDefinitions: Readonly<Record<string, { readonly iconPath: string }>>
  readonly file: string
  readonly folder: string
  readonly folderExpanded: string
  readonly fileNames: Readonly<Record<string, string>>
  readonly fileExtensions: Readonly<Record<string, string>>
  readonly folderNames: Readonly<Record<string, string>>
  readonly folderNamesExpanded: Readonly<Record<string, string>>
}

/**
 * Apple's own document formats, which the theme does not know, and what the theme leaves to VS Code: it gives those an
 * icon by the language VS Code takes them for, and nothing here tells a file's language.
 */
const ADDED_EXTENSIONS: Readonly<Record<string, string>> = {
  pages: 'word', numbers: 'table',
  service: 'systemd', socket: 'systemd', timer: 'systemd', mount: 'systemd', automount: 'systemd', target: 'systemd',
  slice: 'systemd', swap: 'systemd', path: 'systemd',
  ahk2: 'ahk2', apex: 'salesforce', trigger: 'salesforce',
  mpp: 'cpp', mxx: 'cpp', brs: 'visualstudio', jslintrc: 'json', jsfmtrc: 'json',
}

function withLowerCaseNames(table: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(table).map(([name, icon]) => [name.toLowerCase(), icon]))
}

const [packageDirectory] = process.argv.slice(2)
if (packageDirectory === undefined) {
  console.error('Give the directory of the unpacked material-icon-theme package.')
  process.exit(1)
}
const root = resolve(packageDirectory)
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { readonly version: string }
const manifest = JSON.parse(readFileSync(join(root, 'dist/material-icons.json'), 'utf8')) as Manifest
const tables = {
  file: manifest.file,
  folder: manifest.folder,
  folderOpen: manifest.folderExpanded,
  fileNames: withLowerCaseNames(manifest.fileNames),
  fileExtensions: { ...withLowerCaseNames(manifest.fileExtensions), ...ADDED_EXTENSIONS },
  folderNames: withLowerCaseNames(manifest.folderNames),
  folderNamesOpen: withLowerCaseNames(manifest.folderNamesExpanded),
}
const used = new Set([
  tables.file, tables.folder, tables.folderOpen,
  ...[tables.fileNames, tables.fileExtensions, tables.folderNames, tables.folderNamesOpen].flatMap(table => Object.values(table)),
])
const icons = Object.fromEntries([...used].sort().map((icon) => {
  const definition = manifest.iconDefinitions[icon]
  if (definition === undefined) throw new Error(`The theme names an icon it does not have: ${icon}`)
  return [icon, readFileSync(join(root, 'icons', basename(definition.iconPath)), 'utf8').trim()]
}))
const json = JSON.stringify({ ...tables, icons })
const literal = json.replaceAll('\\', '\\\\').replaceAll('\'', '\\\'')
writeFileSync(OUTPUT, `/**
 * Material Icon Theme ${version}: its lookup tables and images, as JSON. Built by openatelier/scripts/build-material-icons.ts.
 * Copyright (c) 2025 Material Extensions, MIT License (packages/oa/LICENSE-material-icon-theme-MIT.txt).
 */
export const MATERIAL_ICONS = '${literal}'
`)
console.log(`${Object.keys(icons).length} icons, ${Math.round(literal.length / 1024)} KB`)
