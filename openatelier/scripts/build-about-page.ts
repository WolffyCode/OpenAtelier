/**
 * Make what the About page of the settings shows out of the files that own it: the works in packages/oa/NOTICE with
 * the license texts, the product's version and address in packages/oa/identity, and the application's icons. Run it after changing one of them:
 * `npx tsx openatelier/scripts/build-about-page.ts`
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { desktopIdentity, REPOSITORY_URL } from '../../packages/oa/identity/index.mjs'

const PAGE = 'packages/oa/settings-about/src/client'
const LICENSED = 'packages/oa'
const FONT_LICENSES = 'packages/oa/shell/src/client/assets/fonts'
const ICONS = 'apps/desktop/oa-icons'
const CHANNELS = ['alpha', 'beta', 'dev', 'release'] as const
/** A heading of the NOTICE: the work and its SPDX license id, underlined. */
const HEADING = /^(?<name>.+) \((?<license>[\w.-]+)\)\n-+$/gmu

function filesWith(root: string, directory: string, pattern: RegExp): readonly string[] {
  return readdirSync(join(root, directory)).filter(name => pattern.test(name)).sort().map(name => `${directory}/${name}`)
}

/**
 * The generated files as they should be.
 * @param root - the repository.
 * @returns each file's content by its path in the repository.
 */
export function aboutPageFiles(root: string): ReadonlyMap<string, string> {
  const read = (path: string): string => readFileSync(join(root, path), 'utf8')
  const notice = read(`${LICENSED}/NOTICE`)
  const works = [...notice.matchAll(HEADING)].map(({ groups }) => ({ name: groups?.name ?? '', license: groups?.license ?? '' }))
  const licenses = ['LICENSE', ...filesWith(root, LICENSED, /^LICENSE-/u), ...filesWith(root, FONT_LICENSES, /-OFL\.txt$/u)]
  const text = [notice, ...licenses.map(path => `${path.slice(path.lastIndexOf('/') + 1)}\n\n${read(path)}`)]
    .map(part => part.trim()).join(`\n\n${'='.repeat(80)}\n\n`)
  const quoted = JSON.stringify(text).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")
  const listed = works.map(({ name, license }) => `  { name: '${name}', license: '${license}' },\n`).join('')
  const worksModule = `/** The works in packages/oa/NOTICE and the license texts. Built by openatelier/scripts/build-about-page.ts. */
export const WORKS = [
${listed}] as const

/** The NOTICE and every license it names, whole. */
export const LICENSES = '${quoted}'
`
  // The workspace carries the version of the DeepSeek Harness it was merged from; the product has its own.
  const { license, version: baseVersion } = JSON.parse(read('package.json')) as { license: string; version: string }
  const productModule = `/** What this product is. Built by openatelier/scripts/build-about-page.ts. */
export const PRODUCT = {
  version: '${desktopIdentity().productVersion}',
  base: 'DeepSeek Harness ${baseVersion}',
  license: '${license}',
  repository: '${REPOSITORY_URL}',
} as const
`
  return new Map([
    [`${PAGE}/product.ts`, productModule],
    [`${PAGE}/works.ts`, worksModule],
    ...CHANNELS.map((channel): [string, string] => [`${PAGE}/assets/icon-${channel}.svg`, read(`${ICONS}/${channel}/icon.svg`)]),
  ])
}

const isRunDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isRunDirectly) {
  for (const [path, content] of aboutPageFiles(process.cwd())) writeFileSync(path, content)
}
