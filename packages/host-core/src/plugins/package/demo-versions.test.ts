import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  DEMO_CARD_V2,
  DEMO_CARD_V3,
  DEMO_SERVICE_V2,
  DEMO_SERVICE_V3,
  overlaidPluginCopy,
  PLUGIN_SOURCES,
  RECORDING_VERSION,
  type PluginOverlay,
  TEST_SIGNING_KEY_PEM,
} from '@openatelier/testkit/node';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { PACKING_TIMEOUT_MS, packAndVerify } from './package-testing.ts';

const runFile = promisify(execFile);
const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const TSC = join(REPOSITORY_ROOT, 'node_modules/typescript/bin/tsc');
// 类型检查要从仓库里找 vite/client 这些类型，盖好的源码拷进仓库里不入库的 out/ 下
const CHECK_ROOT = join(REPOSITORY_ROOT, 'out');
// 三次 tsc 一个接一个跑（单测并行 4 个，不再在一条用例里叠三个 tsc 进程），每次要读整个 sdk、ui 和 react 的类型，
// 负载高时一次要几十秒，所以时限放宽到 5 分钟
const TYPECHECK_TIMEOUT_MS = 300_000;

interface TypecheckPart {
  readonly config: 'tsconfig.client.json' | 'tsconfig.host.json';
  readonly include: readonly string[];
}

/** 在盖好的拷贝上照仓库的 tsconfig 跑一遍 tsc，回报错（没错是空串）。 */
async function typecheckErrors(copy: string, part: TypecheckPart): Promise<string> {
  const config = join(copy, `typecheck-${part.config}`);
  await writeFile(
    config,
    JSON.stringify({
      extends: join(REPOSITORY_ROOT, part.config),
      include: part.include,
      compilerOptions: { noEmit: true },
    }),
  );
  try {
    await runFile(process.execPath, [TSC, '-p', config], { cwd: copy });
    return '';
  } catch (error) {
    // 没过就一定回非空的说明：tsc 崩了、只往 stderr 写的时候 stdout 是空的，不能当成过了（0246 一审必须改 1）
    const output = (field: string): string =>
      error instanceof Error && field in error ? String(Reflect.get(error, field)) : '';
    const code = error instanceof Error && 'code' in error ? String(error.code) : '不知道';
    return output('stdout') || output('stderr') || `tsc 没过，退出码 ${code}：${String(error)}`;
  }
}

describe('demo 的 v2 和坏的 v3（需求 0246）', () => {
  let root: string;
  let checkDirectory: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), '插件 版本 夹具-'));
    await mkdir(CHECK_ROOT, { recursive: true });
    checkDirectory = await mkdtemp(join(CHECK_ROOT, 'demo-versions-'));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(checkDirectory, { recursive: true, force: true });
  });

  test(
    '盖好的 v3（含 v2 的全部改动）过类型检查（A5）',
    async () => {
      const service = await overlaidPluginCopy(
        PLUGIN_SOURCES.demoService,
        DEMO_SERVICE_V3,
        join(checkDirectory, 'service'),
      );
      const card = await overlaidPluginCopy(
        PLUGIN_SOURCES.demoCard,
        DEMO_CARD_V3,
        join(checkDirectory, 'card'),
      );
      // 演示卡 v2 要的是演示服务 v2 的契约（回声 1.1 有 reverse）：拷贝里指到演示服务的链接换成盖好的那份
      const serviceLink = join(card, 'node_modules/@openatelier/plugin-demo-service');
      await rm(serviceLink);
      await symlink(service, serviceLink);
      const parts: [string, TypecheckPart][] = [
        [service, { config: 'tsconfig.host.json', include: ['src/host', 'src/shared'] }],
        [card, { config: 'tsconfig.client.json', include: ['src/client', 'src/shared', 'i18n'] }],
        [card, { config: 'tsconfig.host.json', include: ['src/host'] }],
      ];
      const errors: string[] = [];
      for (const [copy, part] of parts) {
        errors.push(await typecheckErrors(copy, part));
      }
      expect(errors).toEqual(['', '', '']);
    },
    TYPECHECK_TIMEOUT_MS,
  );

  test('记录器替身 ctx 的版本号还是 v3 认的那个：那边一改这边马上红（A3）', async () => {
    const recorder = await readFile(
      join(REPOSITORY_ROOT, 'scripts/plugins/record-runtime.ts'),
      'utf8',
    );
    expect(recorder).toContain(`const PACKAGING_VERSION = '${RECORDING_VERSION}';`);
  });

  // 不给覆盖就原地打仓库里的源码（v1）
  async function verifiedManifest(source: string, version: string, overlay?: PluginOverlay) {
    const result = await packAndVerify(root, {
      source,
      version,
      ...(overlay === undefined ? {} : { overlay }),
      signingKeyPem: TEST_SIGNING_KEY_PEM,
    });
    if (!result.verified.ok) {
      throw new Error(`没过五关：${JSON.stringify(result.verified.problem)}`);
    }
    return { directory: result.unpacked.directory, manifest: result.verified.manifest };
  }

  test(
    'v2 签得上、过五关；回声 1.1，演示卡要 1.1、插口子 greeters、有能力和后台部分、多了星（A1、A2、A5）',
    async () => {
      const service = await verifiedManifest(
        PLUGIN_SOURCES.demoService,
        '0.2.0-beta',
        DEMO_SERVICE_V2,
      );
      expect(service.manifest.registrations.services).toEqual([
        expect.objectContaining({ name: 'openatelier.demo-service/echo', version: '1.1' }),
      ]);
      const { manifest } = await verifiedManifest(
        PLUGIN_SOURCES.demoCard,
        '0.2.0-beta',
        DEMO_CARD_V2,
      );
      expect(manifest.name).toEqual({ 'zh-CN': '演示卡 v2', en: 'Demo card v2' });
      expect(manifest.parts).toEqual(expect.arrayContaining(['page', 'host']));
      expect(manifest.requires).toMatchObject({
        services: { 'openatelier.demo-service/echo': '1.1' },
        extensionPoints: { 'openatelier.demo-service/greeters': '1.0' },
      });
      expect(manifest.capabilities).toHaveLength(1);
      expect(manifest.activation).toEqual(
        expect.arrayContaining(['extension:openatelier.demo-service/greeters']),
      );
      expect(manifest.registrations.extensions).toMatchObject({
        'openatelier.demo-card/badges': [
          { id: 'dot', label: '点' },
          { id: 'star', label: '星' },
        ],
        'openatelier.demo-service/greeters': [{ id: 'loud' }],
      });
    },
    PACKING_TIMEOUT_MS,
  );

  test(
    '仓库源码打的 v1 包里没有 v2 的任何东西：没有 testing/、演示卡没有后台部分（A4）',
    async () => {
      const { directory, manifest } = await verifiedManifest(PLUGIN_SOURCES.demoCard, '0.1.0-beta');
      const packaged = await readdir(directory, { recursive: true });
      expect(packaged.filter((path) => path.includes('testing'))).toEqual([]);
      expect(packaged).not.toContain('host.js');
      expect(Object.keys(manifest.files).filter((path) => path.includes('testing'))).toEqual([]);
      expect(manifest.parts).not.toContain('host');
      expect(manifest.registrations.extensions['openatelier.demo-card/badges']).toEqual([
        { id: 'dot', label: '点' },
      ]);
    },
    PACKING_TIMEOUT_MS,
  );

  test(
    '坏的 v3 打得出（记录器跑 apply 不抛）、签得上、过五关，起来的那一侧代码里带着「不是记录器就抛」（A3）',
    async () => {
      const cases = [
        { source: PLUGIN_SOURCES.demoService, overlay: DEMO_SERVICE_V3, entry: 'host.js' },
        { source: PLUGIN_SOURCES.demoCard, overlay: DEMO_CARD_V3, entry: 'page.js' },
      ];
      for (const { source, overlay, entry } of cases) {
        const { directory, manifest } = await verifiedManifest(source, '0.2.1-beta', overlay);
        expect(manifest.version).toBe('0.2.1-beta');
        expect(await readFile(join(directory, entry), 'utf8')).toContain('故意起不来');
      }
    },
    PACKING_TIMEOUT_MS,
  );

  test(
    '坏的演示服务 v3 真跑起来（版本号不是记录器的）就抛（A3；演示卡那侧要 import map，留给 K9）',
    async () => {
      const { directory } = await verifiedManifest(
        PLUGIN_SOURCES.demoService,
        '0.2.1-beta',
        DEMO_SERVICE_V3,
      );
      // 拷进仓库的 out/ 下，host.js 里的 @openatelier/sdk 才找得到（真 host 由共享模块的钩子指过去）
      const loadable = join(checkDirectory, 'service-v3');
      await cp(directory, loadable, { recursive: true });
      const hostPart: unknown = await import(pathToFileURL(join(loadable, 'host.js')).href);
      const apply = isRecord(hostPart) ? hostPart['apply'] : undefined;
      if (typeof apply !== 'function') {
        throw new Error('host.js 没有导出 apply');
      }
      expect(() => Reflect.apply(apply, undefined, [{ self: { version: '0.2.1-beta' } }])).toThrow(
        '演示服务 v3 故意起不来',
      );
    },
    PACKING_TIMEOUT_MS,
  );
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
