/**
 * 打包测试用的插件目录（需求 0241）：在临时目录里现搭，路径带中文和空格；`node_modules/@openatelier/sdk` 链到仓库的 sdk，
 * 构建和记录登记才找得到它（它再按自己的位置找 zod）。不进仓库，不用 demo（K13a 才有）。
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SDK_DIRECTORY = fileURLToPath(new URL('../../../packages/sdk', import.meta.url));
const JSON_INDENT = 2;
const MINIMAL_ID = 'tester.minimal';

/** 最小的插件：前端部分登记一个组件，后台部分提供一个服务（契约在 shared 里）。 */
export const MINIMAL_FILES: Readonly<Record<string, string>> = {
  'src/shared/index.ts': [
    "import { defineRpc, defineService, z } from '@openatelier/sdk';",
    '// 共享的契约',
    "export const echoContract = defineService('tester.minimal/echo', {",
    "  version: '1.0',",
    '  methods: {',
    '    echo: defineRpc({',
    '      input: z.object({ text: z.string() }),',
    '      output: z.object({ text: z.string() }),',
    "      risk: 'read',",
    "      describe: '把字还回去',",
    '    }),',
    '  },',
    '  topics: {},',
    '});',
    '',
  ].join('\n'),
  'src/host/index.ts': [
    "import { echoContract } from '../shared/index.ts';",
    'export function apply(ctx: any): void {',
    '  ctx.services.provide(echoContract, { echo: async ({ text }: { text: string }) => ({ text }) });',
    '}',
    '',
  ].join('\n'),
  'src/page/board.module.css': '.board { color: red; }\n',
  'src/page/index.ts': [
    "import styles from './board.module.css';",
    "import { isFullVersion } from '@openatelier/sdk';",
    '/* 页面这一侧 */',
    'export function apply(ctx: any): void {',
    "  ctx.components.register({ id: 'tester.minimal/board', className: styles['board'], ok: isFullVersion('1.0.0-beta') });",
    '}',
    '',
  ].join('\n'),
};

/** 最小插件的源清单。 */
export const MINIMAL_MANIFEST = {
  formatVersion: 2,
  id: 'tester.minimal',
  name: { 'zh-CN': '最小插件', en: 'Minimal' },
  categories: ['dev'],
  capabilities: [{ text: { 'zh-CN': '把字还回去', en: 'Echo' }, risk: 'low' }],
  provides: {
    services: [
      {
        name: 'tester.minimal/echo',
        version: '1.0',
        side: 'host',
        title: { 'zh-CN': '回声', en: 'Echo' },
      },
    ],
  },
} as const;

const MINIMAL_EXPORTS = {
  '.': './src/page/index.ts',
  './host': './src/host/index.ts',
  './shared': './src/shared/index.ts',
} as const;

/** 搭插件目录要的东西：源清单、文件、`package.json` 的 exports；都不给就是最小插件。 */
export interface FixtureSpec {
  /** 换掉最小插件的 id（文件和源清单里的 `tester.minimal` 一起换）。 */
  readonly id?: string;
  readonly manifest?: unknown;
  readonly files?: Readonly<Record<string, string>>;
  readonly exports?: Readonly<Record<string, string>>;
}

/** 临时的根目录（路径带中文和空格），测试完 {@link removeFixtureRoot}。 */
export function fixtureRoot(): string {
  return mkdtempSync(join(tmpdir(), '插件 打包 测试-'));
}

export function removeFixtureRoot(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

/** 在 `root` 下搭一个插件目录 `name`，回它的路径。 */
export function writeFixturePlugin(root: string, name: string, spec: FixtureSpec = {}): string {
  const directory = join(root, name);
  const renamed = (text: string) =>
    spec.id === undefined ? text : text.replaceAll(MINIMAL_ID, spec.id);
  for (const [path, content] of Object.entries(spec.files ?? MINIMAL_FILES)) {
    const target = join(directory, ...path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, renamed(content));
  }
  const packageJson = {
    name: `fixture-${name}`,
    private: true,
    type: 'module',
    exports: spec.exports ?? MINIMAL_EXPORTS,
  };
  writeFileSync(join(directory, 'package.json'), JSON.stringify(packageJson, null, JSON_INDENT));
  writeFileSync(
    join(directory, 'plugin.json'),
    renamed(JSON.stringify(spec.manifest ?? MINIMAL_MANIFEST, null, JSON_INDENT)),
  );
  const scope = join(directory, 'node_modules', '@openatelier');
  mkdirSync(scope, { recursive: true });
  symlinkSync(SDK_DIRECTORY, join(scope, 'sdk'), 'dir');
  return directory;
}
