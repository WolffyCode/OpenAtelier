import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { productManifestSchema } from '@openatelier/protocol';
import { PLUGIN_API_LEVELS } from '@openatelier/sdk';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readPackageFiles } from './testing/read-package.ts';
import { packagePlugin, type PackageRequest } from './packaging.ts';
import { PackagingError } from './self-check.ts';
import type { PluginRelease } from './plugin-units.ts';
import {
  fixtureRoot,
  MINIMAL_FILES,
  MINIMAL_MANIFEST,
  removeFixtureRoot,
  writeFixturePlugin,
} from './testing/fixture-plugin.ts';

const RELEASE: PluginRelease = {
  version: '0.1.0-beta',
  build: { commit: 'abcd1234', committedAt: '2026-12-11T00:00:00+00:00' },
  changes: [{ version: '0.1.0-beta', title: 'feat: 最小插件', commit: 'abcd1234' }],
};
/** 记录超时那条要等满 5 秒。 */
const SLOW_TEST_MS = 60_000;
const BUILD_TEST_MS = 30_000;
const REPOSITORY_PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));

// 仓库里担界面角色的系统插件（清单写了 uiRole）：页面一起来就起，打不出包整个界面就起不来
function uiSystemPluginDirectories(): string[] {
  return readdirSync(REPOSITORY_PLUGINS)
    .map((name) => join(REPOSITORY_PLUGINS, name))
    .filter((directory) => {
      const manifestFile = join(directory, 'plugin.json');
      if (!existsSync(manifestFile)) {
        return false;
      }
      const manifest: unknown = JSON.parse(readFileSync(manifestFile, 'utf8'));
      return typeof manifest === 'object' && manifest !== null && 'uiRole' in manifest;
    });
}

let root: string;

beforeAll(() => {
  root = fixtureRoot();
});

afterAll(() => {
  removeFixtureRoot(root);
});

let pluginCount = 0;

function plugin(spec: Parameters<typeof writeFixturePlugin>[2] = {}): string {
  pluginCount += 1;
  return writeFixturePlugin(root, `插件 ${String(pluginCount)}`, spec);
}

function request(directory: string, overrides: Partial<PackageRequest> = {}): PackageRequest {
  return {
    directory,
    outDirectory: mkdtempSync(join(root, '输出 ')),
    releaseOf: () => RELEASE,
    ...overrides,
  };
}

async function problemsOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PackagingError) {
      return error.problems.join('\n');
    }
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('应该失败却成了');
}

function withFile(path: string, content: string) {
  return { files: { ...MINIMAL_FILES, [path]: content } };
}

describe('打插件包（需求 0241）', () => {
  test.each(uiSystemPluginDirectories())(
    '仓库里的界面系统插件打得出包：apply 在打包的替身 ctx 里只做登记，不读门面（0270 设置的登记表一建就读插件表门面，打包挂了）：%s',
    async (directory) => {
      const result = await packagePlugin(request(directory));
      expect(result.publish).toBe(true);
    },
    BUILD_TEST_MS,
  );

  test('package.json 带 scripts：拒（装依赖时会执行，需求 0247）', async () => {
    const directory = plugin();
    const packageFile = join(directory, 'package.json');
    const packageJson: unknown = JSON.parse(readFileSync(packageFile, 'utf8'));
    writeFileSync(
      packageFile,
      JSON.stringify({ ...Object(packageJson), scripts: { postinstall: 'node steal.js' } }),
    );
    expect(await problemsOf(packagePlugin(request(directory)))).toContain('不许有 scripts');
  });

  test(
    '最小插件：出包和产物清单，产物清单合 schema，登记、导入、触发条件、部分都记下了',
    async () => {
      const result = await packagePlugin(request(plugin()));
      if (!result.publish) {
        throw new Error('应该出包');
      }
      expect(result.file.endsWith('tester.minimal-0.1.0-beta.oaplugin')).toBe(true);
      const manifest = productManifestSchema.parse(
        JSON.parse(readFileSync(result.manifestFile, 'utf8')),
      );
      expect(manifest.parts).toEqual(['page', 'style', 'host', 'shared']);
      expect(manifest.pluginApi).toEqual({
        page: PLUGIN_API_LEVELS.page.level,
        host: PLUGIN_API_LEVELS.host.level,
      });
      expect(manifest.registrations.components).toEqual([{ type: 'tester.minimal/board' }]);
      expect(manifest.registrations.services[0]?.contract).toEqual({
        name: 'tester.minimal/echo',
        version: '1.0',
        methods: { echo: { risk: 'read' } },
        topics: {},
      });
      expect(manifest.activation).toEqual(['component:tester.minimal/board']);
      expect(manifest.imports.page['@openatelier/sdk']).toEqual(['isFullVersion']);
      expect(manifest.imports.host['@openatelier/sdk']).toEqual([
        'defineRpc',
        'defineService',
        'z',
      ]);
      expect(Object.keys(manifest.files).toSorted()).toEqual([
        'host.js',
        'page.css',
        'page.js',
        'shared.js',
      ]);
      expect(manifest.version).toBe(RELEASE.version);
    },
    BUILD_TEST_MS,
  );

  test(
    '界面系统插件在页面侧 provide：自己 side: page 的服务记进产物清单（契约描述照页面侧的规则），角色契约不记（需求 0265，一审 S9）',
    async () => {
      const id = 'openatelier.test-page-provide';
      const pageCode = [
        'const RULES = {',
        "  version: '1.0',",
        "  side: 'page',",
        "  allow: ['system'],",
        "  methods: { count: { risk: 'read' } },",
        '  topics: {},',
        '};',
        'export function apply(ctx: any): void {',
        `  ctx.services.provide({ ...RULES, name: '${id}/canvases', title: '画布' }, { count: () => 1 });`,
        "  ctx.services.provide({ ...RULES, name: 'openatelier.shell/settings-entry', title: '设置入口' }, { count: () => 1 });",
        '}',
        '',
      ].join('\n');
      const manifest = {
        formatVersion: 2,
        id,
        kind: 'system',
        uiRole: 'settings',
        name: { 'zh-CN': '页面侧提供', en: 'Page provide' },
        categories: ['dev'],
        provides: {
          services: [
            {
              name: `${id}/canvases`,
              version: '1.0',
              side: 'page',
              title: { 'zh-CN': '画布', en: 'Canvases' },
            },
          ],
        },
      };
      const result = await packagePlugin(
        request(
          plugin({
            manifest,
            files: { 'src/page/index.ts': pageCode },
            exports: { '.': './src/page/index.ts' },
          }),
        ),
      );
      if (!result.publish) {
        throw new Error('应该出包');
      }
      const product = productManifestSchema.parse(
        JSON.parse(readFileSync(result.manifestFile, 'utf8')),
      );
      expect(product.uiRole).toBe('settings');
      expect(product.registrations.services).toEqual([
        expect.objectContaining({
          name: `${id}/canvases`,
          side: 'page',
          contract: {
            name: `${id}/canvases`,
            version: '1.0',
            allow: ['system'],
            methods: { count: { risk: 'read' } },
            topics: {},
          },
        }),
      ]);
    },
    BUILD_TEST_MS,
  );

  test(
    '包里没有注释、没有 sourcemap，共享模块没打进去',
    async () => {
      const result = await packagePlugin(request(plugin()));
      if (!result.publish) {
        throw new Error('应该出包');
      }
      const contents = await readPackageFiles(result.file);
      const code = ['page.js', 'host.js', 'shared.js']
        .map((file) => contents.get(file) ?? '')
        .join('\n');
      expect(code).not.toContain('页面这一侧');
      expect(code).not.toContain('共享的契约');
      expect(code).not.toContain('sourceMappingURL');
      expect(code).not.toContain('function defineService');
      expect(contents.get('page.css')).not.toContain('/*');
    },
    BUILD_TEST_MS,
  );

  test(
    '同一份源码打两次指纹一样；只改注释、只加测试文件指纹不变，--previous 给它就不出包；改代码指纹变',
    async () => {
      const first = await packagePlugin(request(plugin()));
      const again = await packagePlugin(request(plugin()));
      expect(again.fingerprint).toBe(first.fingerprint);
      const commentOnly = plugin(
        withFile('src/page/index.ts', `// 只改了注释\n${MINIMAL_FILES['src/page/index.ts'] ?? ''}`),
      );
      const outDirectory = mkdtempSync(join(root, '输出 '));
      const unchanged = await packagePlugin(
        request(commentOnly, { previousFingerprint: first.fingerprint, outDirectory }),
      );
      expect(unchanged).toEqual({
        id: 'tester.minimal',
        fingerprint: first.fingerprint,
        publish: false,
      });
      expect(existsSync(join(outDirectory, 'tester.minimal-0.1.0-beta.oaplugin'))).toBe(false);
      const withTest = await packagePlugin(
        request(plugin(withFile('src/page/index.test.ts', 'export {};\n'))),
      );
      expect(withTest.fingerprint).toBe(first.fingerprint);
      const changed = await packagePlugin(
        request(
          plugin(
            withFile(
              'src/shared/index.ts',
              `${MINIMAL_FILES['src/shared/index.ts'] ?? ''}export const extra = 1;\n`,
            ),
          ),
        ),
      );
      expect(changed.fingerprint).not.toBe(first.fingerprint);
    },
    SLOW_TEST_MS,
  );
});

describe('打包检查和记录登记拦下的（需求 0241）', () => {
  test.each([
    ['不认识的字段', { ...MINIMAL_MANIFEST, colour: 'red' }, '不认识的字段 colour'],
    ['保留字段', { ...MINIMAL_MANIFEST, permissions: [] }, 'permissions 是保留字段'],
    ['保留 id', { ...MINIMAL_MANIFEST, id: 'openatelier.shell' }, '保留的插件 id'],
    ['有后台部分没写能力', { ...MINIMAL_MANIFEST, capabilities: [] }, '要写 capabilities'],
    [
      '服务版本跟契约不一样',
      {
        ...MINIMAL_MANIFEST,
        provides: { services: [{ ...MINIMAL_MANIFEST.provides.services[0], version: '1.1' }] },
      },
      '代码里是 host 一侧 1.0',
    ],
    [
      '代码提供了源清单没声明的服务',
      { ...MINIMAL_MANIFEST, provides: {} },
      '源清单 provides.services 没声明',
    ],
  ])(
    '源清单：%s',
    async (_label, manifest, message) => {
      expect(await problemsOf(packagePlugin(request(plugin({ manifest }))))).toContain(message);
    },
    BUILD_TEST_MS,
  );

  test.each([
    [
      'apply 是 async',
      "export async function apply(ctx: any) { ctx.components.register({ id: 'tester.minimal/board' }); }\n",
      'apply 要同步做完登记',
    ],
    ['模块顶层碰 window', 'window.title = 1;\nexport function apply() {}\n', '模块顶层出错'],
    [
      '用了替身没有的成员',
      'export function apply(ctx: any) { ctx.overlays.register({}); }\n',
      '打包时没有 ctx.overlays',
    ],
    [
      'use 了 requires 里没写的服务',
      "export function apply(ctx: any) { ctx.services.use('alice.other/thing'); }\n",
      'use 了 alice.other/thing',
    ],
    [
      '深路径 import 共享模块',
      "import { x } from '@openatelier/sdk/src/plugin-api.ts';\nexport function apply() { return x; }\n",
      '共享模块的深路径',
    ],
  ])(
    '记录登记：%s',
    async (_label, pageSource, message) => {
      const directory = plugin(withFile('src/page/index.ts', pageSource));
      expect(await problemsOf(packagePlugin(request(directory)))).toContain(message);
    },
    BUILD_TEST_MS,
  );

  test(
    '记录登记：后台部分 apply 里就读配置，打包时没有（需求 0252：后台 ctx 有 config，触发以后才能读）',
    async () => {
      const hostSource = 'export function apply(ctx: any) { ctx.config.get({}); }\n';
      const directory = plugin(withFile('src/host/index.ts', hostSource));
      expect(await problemsOf(packagePlugin(request(directory)))).toContain(
        '打包时没有 ctx.config.get',
      );
    },
    BUILD_TEST_MS,
  );

  test(
    '装了 SIGTERM 监听再死循环：照样 5 秒杀掉',
    async () => {
      const directory = plugin(
        withFile(
          'src/page/index.ts',
          "process.on('SIGTERM', () => {});\nexport function apply() { for (;;) {} }\n",
        ),
      );
      expect(await problemsOf(packagePlugin(request(directory)))).toContain('超过 5 秒');
    },
    SLOW_TEST_MS,
  );

  test(
    '记录子进程拿不到打包进程的环境变量（私钥这类），顶层留下的计时器不让记录变成超时',
    async () => {
      process.env['OA_RECORD_LEAK_PROBE'] = 'secret';
      try {
        const directory = plugin(
          withFile(
            'src/host/index.ts',
            [
              "import { echoContract } from '../shared/index.ts';",
              'setInterval(() => {}, 1000);',
              "if (process.env.OA_RECORD_LEAK_PROBE !== undefined) { throw new Error('看得到秘密'); }",
              'export function apply(ctx: any): void {',
              '  ctx.services.provide(echoContract, { echo: async ({ text }: { text: string }) => ({ text }) });',
              '}',
              '',
            ].join('\n'),
          ),
        );
        const result = await packagePlugin(request(directory));
        expect(result.publish).toBe(true);
      } finally {
        delete process.env['OA_RECORD_LEAK_PROBE'];
      }
    },
    BUILD_TEST_MS,
  );

  test(
    '提供的服务契约写错（风险不是那四种）：记录这一步就报，不等合产物清单（需求 0262）',
    async () => {
      const directory = plugin(
        withFile(
          'src/host/index.ts',
          [
            'export function apply(ctx: any): void {',
            "  const contract = { name: 'tester.minimal/echo', version: '1.0', methods: { echo: { risk: 'risky' } }, topics: {} };",
            '  ctx.services.provide(contract, { echo: async () => ({}) });',
            '}',
            '',
          ].join('\n'),
        ),
      );
      const problems = await problemsOf(packagePlugin(request(directory)));
      expect(problems).toContain('记录登记');
      expect(problems).toContain('risk');
    },
    BUILD_TEST_MS,
  );

  test(
    '插件目录里的 postcss 配置不执行',
    async () => {
      const marker = join(root, 'postcss 跑过了');
      const directory = plugin({
        files: {
          ...MINIMAL_FILES,
          'postcss.config.mjs': `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'x');\nexport default {};\n`,
        },
      });
      await packagePlugin(request(directory));
      expect(existsSync(marker)).toBe(false);
    },
    BUILD_TEST_MS,
  );

  test(
    '插件起了自成一组、占着 stderr 的孙进程：记录照常收尾，打包进程不崩',
    async () => {
      const pidFile = join(root, '孙进程 pid');
      const directory = plugin(
        withFile(
          'src/host/index.ts',
          [
            "import { spawn } from 'node:child_process';",
            "import { writeFileSync } from 'node:fs';",
            "import { echoContract } from '../shared/index.ts';",
            "const grandchild = spawn('sleep', ['30'], { detached: true, stdio: ['ignore', 'ignore', 'inherit'] });",
            'grandchild.unref();',
            `writeFileSync(${JSON.stringify(pidFile)}, String(grandchild.pid));`,
            'export function apply(ctx: any): void {',
            '  ctx.services.provide(echoContract, { echo: async ({ text }: { text: string }) => ({ text }) });',
            '}',
            '',
          ].join('\n'),
        ),
      );
      try {
        const result = await packagePlugin(request(directory));
        expect(result.publish).toBe(true);
      } finally {
        // 只停这条测试自己起的那个孙进程
        if (existsSync(pidFile)) {
          process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL');
        }
      }
    },
    SLOW_TEST_MS,
  );

  test(
    '记录超过 5 秒（apply 里死循环）：杀掉、打包失败',
    async () => {
      const directory = plugin(
        withFile('src/page/index.ts', 'export function apply() { for (;;) {} }\n'),
      );
      expect(await problemsOf(packagePlugin(request(directory)))).toContain('超过 5 秒');
    },
    SLOW_TEST_MS,
  );
});

/** 前端入口 import `specifier`，再加几个文件。 */
function pageImporting(specifier: string, extraFiles: Readonly<Record<string, string>> = {}) {
  return {
    files: {
      ...MINIMAL_FILES,
      ...extraFiles,
      'src/page/index.ts': [
        `import { marker } from ${JSON.stringify(specifier)};`,
        "import styles from './board.module.css';",
        'export function apply(ctx: any): void {',
        "  ctx.components.register({ id: 'tester.minimal/board', className: styles['board'], marker });",
        '}',
        '',
      ].join('\n'),
    },
  };
}

describe('入口引的源文件都要会进包（需求 0241 一审 M3，设计第 8.5 节）', () => {
  test(
    '引了测试帮手（src/ 下的 testing/）：打包失败，说清是哪个文件',
    async () => {
      const directory = plugin(
        pageImporting('./testing/fake.ts', {
          'src/page/testing/fake.ts': "export const marker = 'fake';\n",
        }),
      );
      expect(await problemsOf(packagePlugin(request(directory)))).toContain(
        'src/page/testing/fake.ts 不算插件会进包的文件',
      );
    },
    BUILD_TEST_MS,
  );

  test(
    '引了插件目录里 src/ 以外的代码：打包失败',
    async () => {
      const directory = plugin(
        pageImporting('../../contract/marker.ts', {
          'contract/marker.ts': "export const marker = 'contract';\n",
        }),
      );
      expect(await problemsOf(packagePlugin(request(directory)))).toContain(
        'contract/marker.ts 不算插件会进包的文件',
      );
    },
    BUILD_TEST_MS,
  );

  test(
    '引了工作区里别的包（链进 node_modules、真路径在插件目录外）：打包失败',
    async () => {
      const workspacePackage = mkdtempSync(join(root, '工作区包 '));
      writeFileSync(
        join(workspacePackage, 'package.json'),
        JSON.stringify({ name: 'tester-workspace', type: 'module', exports: './index.js' }),
      );
      writeFileSync(join(workspacePackage, 'index.js'), "export const marker = 'workspace';\n");
      const directory = plugin(pageImporting('tester-workspace'));
      symlinkSync(workspacePackage, join(directory, 'node_modules', 'tester-workspace'), 'dir');
      expect(await problemsOf(packagePlugin(request(directory)))).toContain(
        '在插件目录外、又不是第三方依赖',
      );
    },
    BUILD_TEST_MS,
  );

  test(
    '第三方依赖（node_modules 里的真目录）照常打进包',
    async () => {
      const directory = plugin(pageImporting('tester-third-party'));
      const library = join(directory, 'node_modules', 'tester-third-party');
      mkdirSync(library, { recursive: true });
      writeFileSync(
        join(library, 'package.json'),
        JSON.stringify({ name: 'tester-third-party', type: 'module', exports: './index.js' }),
      );
      writeFileSync(join(library, 'index.js'), "export const marker = 'third-party-marker';\n");
      const result = await packagePlugin(request(directory));
      if (!result.publish) {
        throw new Error('应该出包');
      }
      expect((await readPackageFiles(result.file)).get('page.js')).toContain('third-party-marker');
    },
    BUILD_TEST_MS,
  );
});
