/**
 * Turn the `*.module.css` of a package into modules beside its compiled code. Each installs its rules when it is first
 * loaded and exports the names of its classes, so nothing that bundles or tests the package needs to know of stylesheets.
 * Run it in the directory of the package, after the compiler.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { buildSync } from 'esbuild'

const STYLESHEET = '.module.css'
const files = readdirSync('src', { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => relative('src', join(entry.parentPath, entry.name)))

function compile(file) {
  const name = './' + basename(file)
  const { outputFiles, warnings } = buildSync({
    stdin: { contents: `export { default } from '${name}'`, resolveDir: join('src', dirname(file)) },
    bundle: true, write: false, format: 'esm', outdir: 'out', charset: 'utf8',
  })
  if (warnings.length) throw new Error(file + ': ' + warnings[0].text)
  const text = extension => outputFiles.find(output => output.path.endsWith(extension)).text
  const classes = text('.js')
  writeFileSync(join('lib', file + '.js'), [
    "import { installStyle } from '@openatelier/frontend-ui-base'", 'installStyle(' + JSON.stringify(text('.css')) + ')', classes,
  ].join('\n'))
  return classes
}

const compiled = new Map(files.filter(file => file.endsWith(STYLESHEET)).map(file => [file, compile(file)]))

for (const file of files.filter(name => /\.tsx?$/u.test(name))) {
  const output = join('lib', file.replace(/\.tsx?$/u, '.js'))
  const source = readFileSync(output, 'utf8')
  const code = source.replace(/from '(\.[^']+\.module\.css)'/gu, "from '$1.js'")
  if (code === source) continue
  writeFileSync(output, code)
  for (const [, variable, path] of source.matchAll(/import (\w+) from '(\.[^']+\.module\.css)'/gu)) {
    const classes = compiled.get(join(dirname(file), path))
    for (const [, name] of source.matchAll(new RegExp(`\\b${variable}\\.(\\w+)`, 'gu'))) {
      if (!new RegExp(`^\\s*"?${name}"?:`, 'mu').test(classes)) throw new Error(`${file}: no class "${name}" in ${path}`)
    }
  }
}
