/** Compare the complete installed trees, including signature bytes, modes and link destinations. */
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { execFileSync } from 'node:child_process'

function entries(input) {
  const root = realpathSync(input)
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--all-architectures', root])
  const files = new Map([['.', lstatSync(root).mode + ' directory']])
  for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    const file = join(root, name)
    const stat = lstatSync(file)
    let content
    if (stat.isSymbolicLink()) {
      const link = readlinkSync(file)
      if (isAbsolute(link) || relative(root, realpathSync(file)).startsWith('..')) throw new Error('External link: ' + name)
      content = 'link ' + link
    } else if (stat.isDirectory()) content = 'directory'
    else if (stat.isFile()) content = createHash('sha256').update(readFileSync(file)).digest('hex')
    else throw new Error('Unexpected file type: ' + name)
    files.set(name, stat.mode + ' ' + content)
  }
  return files
}

const [left, right] = process.argv.slice(2)
if (!left || !right) throw new Error('compare.mjs <first.app> <second.app>')
const a = entries(left)
const b = entries(right)
const differences = [...new Set([...a.keys(), ...b.keys()])].filter(name => a.get(name) !== b.get(name))
if (differences.length) throw new Error(`${differences.length} differences:\n${differences.slice(0, 12).join('\n')}`)
console.log(`Identical signed bundles (${a.size} entries)`)
