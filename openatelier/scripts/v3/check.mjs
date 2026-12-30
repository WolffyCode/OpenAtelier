/** Check the enabled workspace, source and test imports, and the entire frozen dependency graph. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { browserEntries, checkWebOutput, fonts, webDir } from './web.mjs'
import { checkWorks } from './works.mjs'

const root = fileURLToPath(new URL('../../../packages/oa/', import.meta.url))
const load = createRequire(join(root, 'package.json'))
const ts = load('typescript')
const yaml = load('yaml')
const read = file => readFileSync(join(root, file), 'utf8')
const workspace = yaml.parse(read('pnpm-workspace.yaml'))
const lock = yaml.parse(read('pnpm-lock.yaml'))
const legacy = /@deepseek-ai\/|(?:^|["/@\s])(?:dsh|cordis)(?:[-/:@."\s]|$)/i
/** Variables, classes, attributes, storage keys and events of DeepSeek Harness. Its name may be told, as its licence asks. */
const legacyNames = /--ds[hw]?-|\bdata-ds[hw]-|(?<![\w@/-])ds[hw][-.:_][a-z]|\bdataset\.ds[hw]/i
const official = { '@getpaseo/client': '0.22.4', '@getpaseo/protocol': '0.22.4' }
const clientTypes = '@getpaseo/client/internal/daemon-client'
const providerConfig = '@getpaseo/protocol/provider-config'
const daemonControl = '@getpaseo/server/daemon-control'
const client = '@getpaseo/client/node'
const nodeTests = ['node:test', 'node:assert/strict']
const files = ['node:crypto', 'node:fs', 'node:path']
const contract = '@openatelier/contracts-backend'
const runtime = '@openatelier/paseo-service-runtime'
const configuration = '@openatelier/backend-core-configuration'
const backendClient = '@openatelier/frontend-backend-client'
const test = 'node --test --test-concurrency=2 tests/*.test.ts'
/** Views are tested in the headless Chromium of playwright-core. */
const browserTests = { esbuild: '0.25.12', 'playwright-core': '1.65.2' }
const browserHarness = '@openatelier/frontend-browser-test'
const viewTest = 'node --test --test-concurrency=1 tests/views/*.test.ts'
const chat = '@openatelier/plugin-chat'
const model = chat + '/model'
const views = chat + '/views'
const bridge = '@openatelier/backend-core-paseo-bridge'
const gateway = '@openatelier/backend-service-gateway'
const records = '@openatelier/backend-core-records'
const layout = '@openatelier/backend-core-layout'
const preferences = '@openatelier/backend-core-preferences'
const ui = '@openatelier/frontend-ui-base'
const uiReact = '@openatelier/frontend-ui-react'
const react = { react: '19.3.1' }
/** Stylesheets become modules after the compiler has run. */
const styledBuild = 'tsc -p tsconfig.json && node ../../frontend/ui-react/styles.mjs'
const card = '@openatelier/frontend-card'
const canvas = '@openatelier/frontend-canvas'
const shell = '@openatelier/frontend-shell'
const plugin = '@openatelier/contracts-plugin'
const manager = '@openatelier/backend-core-plugin-manager'
const pluginRuntime = '@openatelier/backend-service-plugin-runtime'
const kernel = '@openatelier/frontend-plugin-kernel'
const guard = '@openatelier/backend-core-guard'
const terminal = '@openatelier/backend-core-terminal'
const terminalPlugin = '@openatelier/plugin-terminal'
const settingsPlugin = '@openatelier/plugin-settings'
const managerPlugin = '@openatelier/plugin-manager'
const cliDir = '../../openatelier/apps/cli'
const cli = '@openatelier/cli'
const pluginTests = [...nodeTests, ...files, 'node:os', 'node:net', 'node:url', 'node:events', 'node:timers/promises', contract, plugin]

function frontend(name, local, vitest = false, external = {}) {
  const imports = [...local, ...Object.keys(external)]
  return {
    name,
    dependencies: { ...Object.fromEntries(local.map(key => [key, 'workspace:*'])), ...external },
    imports,
    tests: [...imports, ...nodeTests, ...(vitest ? ['vitest'] : [])],
    test: vitest ? 'vitest run --maxWorkers=2' : test,
  }
}

/**
 * A part of the window with nothing of its own in the backend. Its views are of React.
 * @param later - The modules that bring React, by the one file that loads each when it is wanted.
 */
function interfacePlugin(name, scripts, later, devDependencies = {}) {
  return {
    name,
    dependencies: { ...Object.fromEntries([contract, plugin, kernel, ui, uiReact].map(key => [key, 'workspace:*'])), ...react },
    devDependencies: { ...devDependencies, '@types/react': '19.3.2' },
    build: styledBuild,
    imports: [contract, plugin, ui],
    viewImports: [uiReact, 'react'],
    later,
    types: [kernel],
    // Its page is made of what was built, as the stylesheets are modules only there.
    tests: [name + '/plugin', name + '/manifest', ...nodeTests, contract, plugin, ui, uiReact, 'react', kernel, ...Object.keys(devDependencies)],
    test: scripts,
    exports: {
      './manifest': { types: './lib/manifest.d.ts', default: './lib/manifest.js' },
      './plugin': { types: './lib/client/plugin/index.d.ts', default: './lib/client/plugin/index.js' },
    },
  }
}

const entry = { '.': { types: './lib/index.d.ts', default: './lib/index.js' } }
const packages = {
  'contracts/plugin': frontend(plugin, []),
  'contracts/backend': {
    name: contract,
    exports: { ...entry, './arguments': { types: './lib/arguments/index.d.ts', default: './lib/arguments/index.js' } },
    dependencies: { zod: '4.6.7', [plugin]: 'workspace:*', '@getpaseo/protocol': official['@getpaseo/protocol'] },
    devDependencies: { '@getpaseo/client': official['@getpaseo/client'] },
    fileImports: { 'src/index.ts': ['@getpaseo/protocol/agent-labels', '@getpaseo/protocol/timeline-turn'] },
    imports: ['zod',plugin],
    types: [clientTypes, '@getpaseo/protocol/messages', '@getpaseo/protocol/agent-types'],
    tests: [...nodeTests,plugin],
    test,
  },
  'paseo-service/runtime': {
    name: runtime,
    devDependencies: { [guard]: 'workspace:*' },
    dependencies: { ...official, '@getpaseo/server': '0.22.4' },
    imports: [...files, 'node:url', 'node:timers/promises', client, providerConfig, daemonControl],
    types: [clientTypes, '@getpaseo/server'],
    tests: [...files, 'node:readline', 'vitest', clientTypes, daemonControl, guard],
    resolvers: [client, providerConfig, daemonControl],
    fixtures: ['tests/provider.mjs', 'tests/derived.mjs'],
    fileImports: {
      'src/distribution.ts': ['node:child_process', 'node:fs/promises'],
      'src/index.ts': [clientTypes, '@getpaseo/protocol/agent-state-bucket'],
      'src/providers.ts': ['@getpaseo/protocol/provider-manifest'],
      'src/worker.ts': ['@getpaseo/server', 'node:os'],
      'tests/derived.spec.ts': ['node:child_process'],
      'tests/runtime.spec.ts': ['node:child_process', 'node:net'],
    },
    test: 'vitest run --maxWorkers=2',
  },
  'backend-core/configuration': {
    fileImports: {
      'src/root.ts': ['node:os', 'node:crypto', records],
      'src/environment.ts': ['node:child_process', 'node:os'], 'src/session.ts': ['node:child_process'],
      'tests/login-output.test.ts': ['node:child_process'],
      'tests/root.test.ts': ['node:child_process', 'node:module'],
    },
    name: configuration,
    exports: { ...entry, './root': { types: './lib/root.d.ts', default: './lib/root.js' } },
    dependencies: { [records]: 'workspace:*', [contract]: 'workspace:*', zod: '4.6.7' },
    imports: ['node:fs', 'node:path', contract, 'zod'],
    tests: [...nodeTests, 'node:fs', 'node:path', contract],
    test,
  },
  'backend-core/records': {
    name: records,
    dependencies: { [contract]: 'workspace:*' },
    imports: [...files, contract],
    tests: [...nodeTests, ...files, contract],
    test,
  },
  'backend-core/layout': {
    name: layout,
    dependencies: { [configuration]: 'workspace:*', [records]: 'workspace:*', [contract]: 'workspace:*' },
    imports: [...files, records, configuration + '/root', contract],
    tests: [...nodeTests, ...files, configuration + '/root', contract],
    test,
  },
  'backend-core/preferences': {
    name: preferences,
    dependencies: { [records]: 'workspace:*', [contract]: 'workspace:*', zod: '4.6.7' },
    imports: [...files, 'node:os', records, contract, 'zod'],
    tests: [...nodeTests, ...files, 'node:module', contract],
    test,
  },
  'backend-core/paseo-bridge': {
    name: bridge,
    dependencies: { [contract]: 'workspace:*', [guard]: 'workspace:*', [configuration]: 'workspace:*', [runtime]: 'workspace:*' },
    devDependencies: { [layout]: 'workspace:*' },
    imports: [contract, runtime, configuration, guard],
    fileImports: { 'src/readable.ts': ['node:fs/promises', 'node:path'] },
    tests: [...nodeTests, ...files, 'node:readline', contract, runtime, configuration, layout, guard],
    fixtures: ['tests/provider.mjs'],
    test,
  },
  'backend-core/plugin-manager': {
    name: manager,
    dependencies: { [records]: 'workspace:*', [contract]: 'workspace:*', [plugin]: 'workspace:*' },
    imports: [...files, records, contract, plugin],
    tests: pluginTests,
    test,
  },
  'backend-service/plugin-runtime': {
    name: pluginRuntime,
    dependencies: { [contract]: 'workspace:*', [plugin]: 'workspace:*' },
    imports: [],
    fileImports: {
      'src/index.ts': ['node:child_process', 'node:url', contract, plugin],
      'src/worker.ts': ['node:vm', 'node:readline'],
    },
    tests: pluginTests,
    test,
  },
  'backend-service/gateway': {
    name: gateway,
    dependencies: {
      [records]: 'workspace:*', [contract]: 'workspace:*', [plugin]: 'workspace:*', [manager]: 'workspace:*', [pluginRuntime]: 'workspace:*', ws: '8.23.2',
    },
    devDependencies: { [backendClient]: 'workspace:*', '@types/ws': '8.18.1' },
    imports: [...files, records, 'node:http', 'node:net', 'node:os', 'ws', contract, contract + '/arguments', plugin, manager, pluginRuntime],
    tests: [...pluginTests, 'node:http', 'node:module', 'ws', backendClient],
    test,
  },
  'frontend/backend-client': {
    name: backendClient,
    dependencies: { [contract]: 'workspace:*', [plugin]: 'workspace:*' },
    imports: [contract, plugin],
    tests: [...nodeTests, contract, plugin],
    test,
  },
  'frontend/browser-test': {
    name: browserHarness,
    devDependencies: browserTests,
    imports: ['node:test', ...Object.keys(browserTests)],
    tests: nodeTests,
    test,
  },
  'frontend/ui-base': {
    // Version 10, which the Paseo App parses replies with, needs a module of Node.
    ...frontend(ui, [plugin], false, { 'markdown-it': '14.4.1', fuzzysort: '4.0.2', 'pinyin-pro': '3.29.5' }),
    devDependencies: { [browserHarness]: 'workspace:*', '@types/markdown-it': '14.1.2' },
    tests: [plugin, ...nodeTests, browserHarness],
  },
  'frontend/ui-react': {
    ...frontend(uiReact, [ui], false, { ...react, 'react-dom': '19.3.1' }),
    exports: { ...entry, './styles': { types: './styles.d.ts' } },
    devDependencies: { [browserHarness]: 'workspace:*', '@types/react': '19.3.2', '@types/react-dom': '19.3.0', esbuild: '0.25.12' },
    fileImports: { 'src/mount.tsx': ['react-dom/client'] },
    tests: [uiReact, ui, 'react', ...nodeTests, browserHarness],
    build: 'tsc -p tsconfig.json && node styles.mjs',
    test: 'node --test --test-concurrency=1 tests/*.test.ts',
  },
  'frontend/card': frontend(card, [contract, ui], true),
  'frontend/canvas': {
    ...frontend(canvas, [contract, ui, card], true),
    devDependencies: { [browserHarness]: 'workspace:*' },
    tests: [contract, ui, card, ...nodeTests, 'vitest', browserHarness],
    test: 'vitest run --maxWorkers=2 && ' + viewTest,
  },
  'frontend/plugin-kernel': {
    ...frontend(kernel, [contract, plugin, ui, canvas]),
    imports: [contract, plugin, ui],
    types: [canvas],
  },
  'frontend/shell': {
    ...frontend(shell, [contract, plugin, ui, canvas, kernel, uiReact], false, react),
    imports: [contract, plugin, ui, canvas, kernel],
    viewImports: [uiReact, 'react'],
    build: styledBuild,
    later: { 'src/canvas-plugin.ts': './design/CanvasDesignPage.tsx' },
    devDependencies: { [browserHarness]: 'workspace:*', '@types/react': '19.3.2' },
    tests: [shell, contract, plugin, ui, canvas, kernel, ...nodeTests, browserHarness],
    test: test + ' && ' + viewTest,
  },
  'plugins/chat': {
    name: chat,
    dependencies: { [contract]: 'workspace:*', [plugin]: 'workspace:*', [kernel]: 'workspace:*', [canvas]: 'workspace:*', [ui]: 'workspace:*' },
    devDependencies: { [browserHarness]: 'workspace:*' },
    imports: [contract, plugin, ui],
    types: [kernel,canvas],
    tests: [...nodeTests, contract, plugin, ui, browserHarness],
    testTypes: [kernel,canvas],
    test: 'node --test --test-concurrency=2 tests/model/*.test.ts tests/views/*.test.ts tests/plugin/*.test.ts',
    exports: {
      './manifest': { types: './lib/manifest.d.ts', default: './lib/manifest.js' },
      './plugin': { types: './lib/client/plugin/index.d.ts', default: './lib/client/plugin/index.js' },
      './model': { types: './lib/client/model/index.d.ts', default: './lib/client/model/index.js' },
      './views': { types: './lib/client/views/index.d.ts', default: './lib/client/views/index.js' },
    },
    areas: ['src/client/plugin/', 'tests/plugin/', 'src/manifest.ts', 'src/client/model/', 'tests/model/', 'src/client/views/', 'tests/views/'],
    assets: [
      'README.md', 'NOTICE', 'LICENSE-Apache-2.0.txt', 'LICENSE-lucide-ISC.txt',
      ...fonts.map(name => 'fonts/' + name),
    ].map(name => 'src/client/views/' + name),
  },
  'backend-core/guard': {
    name: guard,
    imports: [...files, 'node:child_process', 'node:events', 'node:net', 'node:stream', 'node:timers/promises', 'node:url'],
    tests: [...nodeTests, ...files, 'node:async_hooks', 'node:child_process', 'node:diagnostics_channel', 'node:events',
      'node:stream', 'node:timers/promises'],
    // The trusted launcher names this program over a private pipe.
    programs: { 'src/worker.ts': 'pathToFileURL(program).href' },
    test,
  },
  'backend-core/terminal': {
    name: terminal,
    dependencies: { [contract]: 'workspace:*', [guard]: 'workspace:*', '@xterm/headless': '6.0.0', '@xterm/addon-serialize': '0.14.0', 'node-pty': '1.2.0-beta.15' },
    devDependencies: { [configuration]: 'workspace:*', esbuild: '0.25.12' },
    build: 'tsc -p tsconfig.json && node build.mjs',
    imports: [...files, 'node:child_process', 'node:events', 'node:fs/promises', 'node:net', 'node:timers/promises', 'node:util',
      'node:os', 'node:url', contract, guard, '@xterm/headless', '@xterm/addon-serialize', 'node-pty'],
    tests: [...nodeTests, ...files, 'node:child_process', 'node:events', 'node:module', 'node:net', 'node:os',
      'node:timers/promises', 'node:url', contract, guard, configuration, '@xterm/headless'],
    resolvers: [guard],
    test,
  },
  'plugins/terminal': {
    name: terminalPlugin,
    dependencies: {
      ...Object.fromEntries([contract, plugin, kernel, canvas, ui].map(name => [name, 'workspace:*'])),
      '@xterm/addon-web-links': '0.12.0', '@xterm/addon-webgl': '0.19.0', '@xterm/xterm': '6.0.0',
    },
    devDependencies: { ...browserTests, '@types/pngjs': '6.0.5', pngjs: '7.0.0' },
    imports: [contract, plugin, ui, '@xterm/addon-web-links', '@xterm/addon-webgl', '@xterm/xterm', '@xterm/xterm/css/xterm.css'],
    types: [kernel, canvas],
    tests: [...nodeTests, 'node:fs', 'node:http', 'node:module', 'node:os', 'node:path', 'node:url',
      contract, plugin, ui, '@xterm/xterm', 'esbuild', 'playwright-core', 'pngjs'],
    testTypes: [kernel, canvas],
    // Tests serve the bundle through the web application's own static routes.
    programs: { 'tests/browser.ts': 'pathToFileURL(entry).href' },
    fixtures: ['claude-ask', 'claude-done', 'claude-work', 'dev', 'shell'].map(name => 'tests/fixtures/' + name + '.json'),
    build: 'tsc -p tsconfig.json && node build.mjs',
    test: 'node --test --test-concurrency=1 tests/model/*.test.ts tests/plugin/*.test.ts tests/views/*.test.ts',
    exports: {
      './manifest': { types: './lib/manifest.d.ts', default: './lib/manifest.js' },
      './plugin': { types: './lib/client/plugin/index.d.ts', default: './lib/client/plugin/index.js' },
    },
  },
  'plugins/settings': interfacePlugin(settingsPlugin,
    'node --test --test-concurrency=1 tests/model/*.test.ts tests/views/*.test.ts',
    {
      'src/client/plugin/index.ts': '../views/panel/SettingsPanel.tsx', 'src/client/plugin/core.ts': '../views/about/AboutPages.tsx',
    }, { [browserHarness]: 'workspace:*' }),
  'plugins/manager': interfacePlugin(managerPlugin,
    'node --test --test-concurrency=1 tests/model/*.test.ts tests/views/*.test.ts',
    { 'src/client/plugin/index.ts': '../views/PluginsPage.tsx' }, { [browserHarness]: 'workspace:*' }),
  [webDir]: {
    name: '@openatelier/web',
    dependencies: Object.fromEntries([bridge, layout, preferences, gateway, contract, plugin, backendClient, ui, canvas, kernel, shell, chat,
      configuration, guard, terminal, terminalPlugin, settingsPlugin, managerPlugin].map(name => [name, 'workspace:*'])),
    devDependencies: { [browserHarness]: 'workspace:*', '@types/node': '24.13.3', esbuild: '0.25.12', typescript: '6.0.3' },
    build: 'tsc -p tsconfig.json && node lib/build.js',
    test,
    imports: [],
    tests: [browserHarness, ...nodeTests, 'node:events', 'node:fs', 'node:http', 'node:stream', 'node:module', 'node:path', 'node:child_process', 'node:timers/promises', contract, model, shell, canvas, ui, guard, backendClient],
    testTypes: [bridge, kernel],
    fileImports: {
      'tests/capabilities.test.ts': [configuration, layout],
      'tests/deployment.ts': ['node:url'],
      'tests/windows/disk.ts': ['node:module'],
      'src/start.ts': ['node:child_process', contract, './application.ts'],
      'src/application.ts': ['node:url', configuration + '/root', guard, './version.ts'],
      'src/reports.ts': ['node:util', guard],
      'src/backend.ts': [guard, './reports.ts', './server.ts', './replace.ts'],
      'src/replace.ts': [contract],
      'src/version.ts': ['node:fs', 'node:url'],
      'src/server.ts': ['node:fs', 'node:path', bridge, gateway, contract, plugin, './official/backend.ts', './capabilities.ts', './static.ts'],
      'src/official/backend.ts': [chat, terminalPlugin, settingsPlugin, managerPlugin].map(name => name + '/manifest'),
      'src/capabilities.ts': [contract, plugin, bridge, layout, preferences, gateway, configuration, guard, terminal, './version.ts', './replace.ts'],
      'src/static.ts': ['node:fs', './assets.ts'],
      'src/assets.ts': [],
      'src/build.ts': ['node:fs', 'node:url', 'esbuild', './assets.ts'],
      'src/official/frontend.ts': [chat, terminalPlugin, settingsPlugin, managerPlugin].map(name => name + '/plugin'),
      ...Object.fromEntries(browserEntries.filter(name => name !== 'official/frontend').map(name => [
        'src/' + name + '.ts',
        [contract, backendClient, ...(name === 'connection' ? [kernel] : []), ...(name === 'navigation' ? [model] : []),
          ...(name === 'page' ? [shell, canvas, ui, kernel, plugin, './official/frontend.ts'] : []),
          ...browserEntries.filter(entry => entry !== 'official/frontend').map(entry => './' + entry + '.ts')],
      ])),
    },
  },
  [cliDir]: {
    name: cli, dependencies: { [plugin]: 'workspace:*', [configuration]: 'workspace:*' },
    devDependencies: { '@types/node': '24.13.3', typescript: '6.0.3' },
    imports: [plugin, 'node:fs', 'node:path', 'node:net', 'node:os'],
    fileImports: { 'src/main.ts': [configuration + '/root'], 'tests/cli.test.ts': ['node:child_process'] },
    tests: [...nodeTests, plugin, 'node:fs', 'node:path', 'node:net', 'node:os', 'node:events'],
    test,
  },
}

function checkImports(dir, file, policy) {
  const path = join(root, dir, file)
  assert.equal(realpathSync(path), path)
  const source = ts.createSourceFile(file, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const test = file.startsWith('tests/')
  const webSource = dir === webDir && !test
  const sourcePath = file.replace(/^lib\/(.*)\.js$/, 'src/$1.ts')
  const specific = policy.fileImports?.[sourcePath]
  if (webSource) assert(specific, 'Unknown web entry: ' + file)
  /** Views of React, and the hooks beside them. */
  const isView = !!policy.later && (file.endsWith('.tsx') || /\/use-[\w-]+\.ts$/.test(file))
  const allowed = [...(test ? policy.tests : policy.imports), ...(isView ? policy.viewImports ?? [] : []), ...(specific ?? [])]
  const types = test && policy.testTypes ? policy.testTypes : policy.types
  const resolvers = webSource && sourcePath === 'src/build.ts' ? [views] : policy.resolvers
  if (!test) checkNames(file, source.text)
  assert(!source.referencedFiles.length && !source.typeReferenceDirectives.length, 'Unexpected reference in ' + file)
  function checkSpecifier(specifier, typeOnly) {
    if (specifier.startsWith('.')) {
      const target = realpathSync(resolve(root, dir, dirname(file), specifier))
      const inside = area => target.startsWith(resolve(root, dir, area) + sep)
      if (webSource) {
        const local = file.startsWith('lib/') ? specifier.replace(/\.js$/, '.ts') : specifier
        assert(allowed.includes(local), 'Unexpected web import: ' + specifier)
      } else {
        assert(inside('src') || (test && inside('tests')), 'Import outside package: ' + specifier)
        if (dir === 'plugins/chat' && file === 'src/manifest.ts') assert.fail('Chat manifest can only import the shared plugin contract')
        // The plugin itself would bring React with the page. It loads such a view when it is wanted.
        if (policy.later && target.endsWith('.tsx')) assert(test || file.endsWith('.tsx'), 'View of React loaded with the page: ' + specifier)
        if (file.startsWith('src/client/model/')) assert(inside('src/client/model'), 'Model cannot import views')
      }
      return
    }
    if (dir === 'plugins/chat' && file === 'src/manifest.ts') assert.equal(specifier, plugin)
    const httpType = webSource && sourcePath === 'src/static.ts' && specifier === 'node:http'
    const guardType = webSource && sourcePath === 'src/server.ts' && specifier === guard
    assert(allowed.includes(specifier) || (typeOnly && (httpType || guardType || types?.includes(specifier))),
      'Unexpected import: ' + specifier)
  }
  function checkDynamicImport(node) {
    const [target] = node.arguments
    const program = policy.programs?.[sourcePath]
    if (program) return assert.equal(target.getText(source), program, 'Unexpected program in ' + file)
    if (policy.later?.[sourcePath]) {
      assert(ts.isStringLiteral(target) && target.text === policy.later[sourcePath], 'Unexpected late module in ' + file)
      return
    }
    // A test can load a module late, after installing its hooks. The same import rules apply.
    if (test && ts.isStringLiteral(target)) return checkSpecifier(target.text)
    assert(policy.name === kernel && sourcePath === 'src/module.ts' && !test && node.arguments.length === 1,
      'Dynamic module loading in ' + file)
    assert.equal(target.getText(source), "'/oa:wire/' + location.port + '/plugins/' + record.digest + '.mjs'")
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const specifier = node.moduleSpecifier?.text
      if (specifier) checkSpecifier(specifier, node.isTypeOnly || node.importClause?.isTypeOnly)
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) checkDynamicImport(node)
      assert(node.expression.text !== 'require', 'Dynamic module loading in ' + file)
    }
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) {
      const access = node.parent
      assert(ts.isPropertyAccessExpression(access), 'Indirect import.meta access in ' + file)
      if (access.name.text === 'resolve') {
        const call = access.parent
        const direct = ts.isCallExpression(call) && call.expression === access && call.arguments.length === 1
        assert(direct && ts.isStringLiteral(call.arguments[0]) && resolvers?.includes(call.arguments[0].text),
          'Unexpected module resolution in ' + file)
      }
    }
    if (ts.isImportEqualsDeclaration(node) || ts.isImportTypeNode(node)) {
      assert.fail('Use static ESM imports in ' + file)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

function checkNames(file, text) {
  const [name] = legacyNames.exec(text) ?? []
  assert(!name, 'Name of DeepSeek Harness in ' + file + ': ' + name)
}

/** A stylesheet takes nothing from another file. */
function checkStylesheet(dir, file) {
  const text = read(join(dir, file))
  checkNames(file, text)
  assert(!/@import\b|\bcomposes\s*:[^;]*\bfrom\b|\burl\(/.test(text), 'Unexpected reference in ' + file)
}

function checkSources(dir, policy) {
  const assets = new Set(policy.assets)
  for (const area of ['src', 'tests']) {
    const base = join(root, dir, area)
    assert.equal(realpathSync(base), base)
    for (const entry of readdirSync(base, { recursive: true, withFileTypes: true })) {
      assert(!entry.isSymbolicLink(), 'Unexpected symlink: ' + entry.name)
      if (entry.isDirectory()) continue
      const file = relative(join(root, dir), join(entry.parentPath, entry.name))
      if (policy.areas) assert(policy.areas.some(prefix => file.startsWith(prefix)), 'Unexpected package path: ' + file)
      if (assets.delete(file)) continue
      if (policy.build?.endsWith('styles.mjs') && file.startsWith('src/') && file.endsWith('.module.css')) {
        checkStylesheet(dir, file)
        continue
      }
      const isCode = file.endsWith('.ts') || (policy.build?.endsWith('styles.mjs') && file.endsWith('.tsx'))
      assert(isCode || policy.fixtures?.includes(file), 'Unexpected source: ' + file)
      checkImports(dir, file, policy)
    }
  }
  assert.equal(assets.size, 0, 'Missing chat resources: ' + [...assets].join(', '))
}

function checkPackage(dir, policy) {
  const pkg = JSON.parse(read(join(dir, 'package.json')))
  const importer = lock.importers[dir]
  assert(!legacy.test(JSON.stringify(pkg)), 'Unexpected package metadata')
  assert(!pkg.optionalDependencies && !pkg.peerDependencies, 'Unexpected dependency section')
  assert(!pkg.imports && !pkg.pnpm, 'Dependency resolution must stay in the workspace')
  assert.equal(pkg.name, policy.name)
  assert.equal(pkg.private, true)
  assert.equal(pkg.type, 'module')
  for (const section of ['dependencies', 'devDependencies']) {
    const declared = pkg[section] ?? {}
    assert.deepEqual(declared, policy[section] ?? {}, dir + ' ' + section)
    const locked = Object.entries(importer[section] ?? {}).map(([name, ref]) => {
      if (ref.specifier === 'workspace:*') {
        const target = Object.keys(packages).find(key => packages[key].name === name)
        assert(target, 'Unknown local package: ' + name)
        assert.equal(ref.version, 'link:' + relative(resolve(root, dir), resolve(root, target)), 'Unexpected local resolution: ' + name)
        assert.equal(realpathSync(join(root, dir, 'node_modules', name)), join(root, target))
      } else {
        assert.equal(ref.version.split('(')[0], ref.specifier, 'Unexpected resolution: ' + name)
      }
      return [name, ref.specifier]
    })
    assert.deepEqual(declared, Object.fromEntries(locked), dir + ' ' + section)
  }
  if (dir === '.') return
  assert.deepEqual(pkg.bin, dir === cliDir ? { oa: './lib/main.js' } : undefined)
  assert.equal(pkg.license, 'MIT')
  if (policy.empty) {
    assert.deepEqual(pkg.exports, { '.': './src/index.ts' })
    assert.equal(pkg.scripts, undefined)
    assert.deepEqual(readdirSync(join(root, dir, 'src')), ['index.ts'])
    assert.equal(read(join(dir, 'src/index.ts')), 'export {}\n')
    return
  }
  assert.equal(pkg.scripts.build, policy.build ?? 'tsc -p tsconfig.json')
  assert.equal(pkg.scripts.test, policy.test)
  assert.equal(pkg.scripts.typecheck, policy.name === runtime ? 'tsc -p tsconfig.tests.json --noEmit' : 'tsc -p tsconfig.test.json')
  if (dir === webDir) {
    assert.equal(pkg.exports, undefined)
    assert.equal(pkg.scripts.start, 'node lib/start.js')
  } else {
    assert.deepEqual(pkg.exports, policy.exports ?? { '.': { types: './lib/index.d.ts', default: './lib/index.js' } })
  }
  checkSources(dir, policy)
}

function checkLock() {
  const reachable = new Set()
  function visit(entry) {
    for (const group of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      for (const [name, ref] of Object.entries(entry[group] ?? {})) {
        if (ref.specifier === 'workspace:*') continue
        const key = name + '@' + (ref.version ?? ref)
        if (reachable.has(key)) continue
        assert(Object.hasOwn(lock.snapshots, key), 'Missing dependency: ' + key)
        reachable.add(key)
        visit(lock.snapshots[key])
      }
    }
  }
  for (const importer of Object.values(lock.importers)) visit(importer)
  assert.deepEqual(new Set(Object.keys(lock.snapshots)), reachable, 'Unreachable lock snapshots')
  const registry = new Set([...reachable].map(key => key.split('(')[0]))
  assert.deepEqual(new Set(Object.keys(lock.packages)), registry, 'Unreachable registry packages')
  for (const [key, entry] of Object.entries(lock.packages)) {
    assert(!legacy.test(key) && !key.startsWith('@openatelier/'), 'Unexpected dependency: ' + key)
    assert(entry.resolution.integrity && !entry.resolution.tarball, 'Expected registry integrity: ' + key)
    if (key.startsWith('@getpaseo/')) assert(key.endsWith('@0.22.4'), 'Unexpected Paseo release: ' + key)
  }
}

function check() {
  assert.equal(realpathSync(join(root, 'vitest.config.mjs')), join(root, 'vitest.config.mjs'))
  assert.deepEqual(workspace, {
    packages: Object.keys(packages),
    allowBuilds: { esbuild: false, 'msgpackr-extract': false, 'node-pty': false },
  })
  assert.deepEqual(Object.keys(lock.importers).sort(), ['.', ...workspace.packages].sort())
  for (const name of ['shell/NOTICE', 'ui-base/NOTICE', 'ui-base/LICENSE-Apache-2.0.txt', 'ui-base/LICENSE-lucide-ISC.txt', 'ui-base/LICENSE-one-dark-pro-MIT.txt', 'ui-react/NOTICE']) {
    const path = join(root, 'frontend', name)
    assert.equal(realpathSync(path), path)
    assert(readFileSync(path).length > 0, 'Missing UI attribution: ' + name)
  }
  checkPackage('.', {
    name: '@openatelier/workspace',
    devDependencies: { '@types/node': '24.13.3', typescript: '6.0.3', vitest: '4.1.11', yaml: '2.9.1' },
  })
  for (const dir of workspace.packages) checkPackage(dir, packages[dir])
  checkLock()
  console.log('Checked OpenAtelier packages:', workspace.packages.join(', '))
}

check()
if (process.argv[2] === '--web-output') {
  const policy = packages[webDir]
  for (const file of Object.keys(policy.fileImports)) {
    if (file.startsWith('tests/')) continue
    checkImports(webDir, file.replace('src/', 'lib/').replace(/\.ts$/, '.js'), policy)
  }
  checkWebOutput(root, checkWorks)
}
