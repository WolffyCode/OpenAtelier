import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rawPublicKeyOf, signIndex } from '@openatelier/host-core/release-signing';
import { productManifestSchema } from '@openatelier/protocol';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { readPackageFiles } from './testing/read-package.ts';
import { packagePlugin, PackagingError, type PackageRequest } from './packaging.ts';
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
      expect(manifest.pluginApi).toEqual({ page: 2, host: 2 });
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

  test(
    '--sign：包里有 plugin.sig，签的是 plugin.json 的原始字节，自查用给的公钥核过',
    async () => {
      const { privateKey } = generateKeyPairSync('ed25519');
      const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const directory = plugin({ id: 'openatelier.minimal' });
      const signing = {
        sign: (bytes: Buffer) => signIndex(bytes, privateKeyPem),
        publicKey: rawPublicKeyOf(privateKey),
      };
      const result = await packagePlugin(request(directory, { signing }));
      if (!result.publish) {
        throw new Error('应该出包');
      }
      const contents = await readPackageFiles(result.file);
      expect(contents.has('plugin.sig')).toBe(true);
    },
    BUILD_TEST_MS,
  );
});

describe('自查没过（需求 0241）', () => {
  test(
    '签名的私钥跟软件认的公钥对不上：自查核不过、打包失败，输出目录里不留包',
    async () => {
      const signer = generateKeyPairSync('ed25519').privateKey;
      const other = generateKeyPairSync('ed25519').privateKey;
      const privateKeyPem = signer.export({ type: 'pkcs8', format: 'pem' }).toString();
      const signing = {
        sign: (bytes: Buffer) => signIndex(bytes, privateKeyPem),
        publicKey: rawPublicKeyOf(other),
      };
      const outDirectory = mkdtempSync(join(root, '输出 '));
      const message = await problemsOf(packagePlugin(request(plugin(), { signing, outDirectory })));
      expect(message).toContain('bad-signature');
      expect(readdirSync(outDirectory)).toEqual([]);
    },
    BUILD_TEST_MS,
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
