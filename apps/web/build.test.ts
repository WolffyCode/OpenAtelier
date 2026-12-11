import { once } from 'node:events';
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer, type Plugin } from 'vite';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { APPEARANCE_STYLE_ATTRIBUTE, APPEARANCE_STYLE_KEY } from './src/boot/appearance-boot.ts';
import { APP_INFO_FILE, RELEASE_KEYS_VARIABLE } from './src/desktop-bridge.ts';
import { PAGE_SHARED_MODULES, SHARED_DIRECTORY } from './src/boot/import-map.ts';

const WEB_ROOT = fileURLToPath(new URL('.', import.meta.url));
// 卡片夹具包的插件 id 和测试钩子在全局上的名字：出现在产物里就说明它们被打进去了
const CARD_FIXTURE_MARKER = 'alice.test-cards';
const TEST_SETTINGS_MARKER = 'alice.test-settings/single-tab';
// 后台示例也只经测试构建的插件表装：开发页面不再带它
const DEMO_BACKEND_MARKER = 'alice.demo-backend';
const TEST_HOOK_MARKER = 'openatelierTest';
// 插件不编进页面（需求 0242）：原来编进来的几个插件，正式构建里一个都不该有
const PLUGIN_MARKERS = ['openatelier.agent-tree', 'openatelier.chat/chat', 'openatelier.files'];
// 版本号是按 Git 历史算的三段加通道，alpha 还带 8 位提交号（字符串压缩后可能换成模板字面量）
// 设置的四个系统页签在壳子里（需求 0235）
const SYSTEM_SETTINGS_MARKERS = [
  'openatelier.settings/general-tab',
  'openatelier.settings/appearance-tab',
  'openatelier.settings/shortcuts-tab',
  'openatelier.settings/plugins-tab',
];
const FULL_VERSION_PATTERN = /["'`]\d+\.\d+\.\d+-(alpha|beta|release)(\+[0-9a-f]{8})?["'`]/;
// 测试用的 ctx.app 不该打进正式构建
const TEST_APP_MARKER = '0.0.0-alpha+test';
// 一个在里面 require('react') 的 CommonJS 模块：页面里 import 它，就等于页面里的 CommonJS 代码 require 了共享模块
const COMMON_JS_REQUIRING_REACT = 'react/compiler-runtime';
const MAIN_ENTRY = join('src', 'main.tsx');

// 往页面入口头上加一行 import，模拟有人往页面或编进页面的插件里加了这样一个包
function importAtPageEntry(specifier: string): Plugin {
  return {
    name: 'test-import-at-page-entry',
    enforce: 'pre',
    transform: (code, id) =>
      id.endsWith(MAIN_ENTRY)
        ? `import * as injected from ${JSON.stringify(specifier)};\nvoid injected;\n${code}`
        : undefined,
  };
}

// React 运行时里的一个字符串：在页面自己的脚本里出现，就说明 React 被打进了页面，没走共享模块
const REACT_RUNTIME_MARKER = 'react.transitional.element';
const outDirs: string[] = [];

function addressOf(server: { address(): AddressInfo | string | null } | null): AddressInfo {
  const address = server?.address();
  if (address === null || address === undefined || typeof address === 'string') {
    throw new Error('服务器没在 TCP 端口上监听');
  }
  return address;
}

interface BuiltPage {
  /** 打包出来的脚本和样式连在一起。 */
  readonly bundle: string;
  readonly html: string;
  /** 产物里的 app.json，原样解析。 */
  readonly appInfo: unknown;
  readonly outDir: string;
}

async function buildPage(
  mode: 'production' | 'test' | 'development',
  extraPlugins: readonly Plugin[] = [],
): Promise<BuiltPage> {
  const outDir = await mkdtemp(join(tmpdir(), `openatelier-web-${mode}-`));
  outDirs.push(outDir);
  await build({
    root: WEB_ROOT,
    configFile: join(WEB_ROOT, 'vite.config.ts'),
    mode,
    logLevel: 'silent',
    plugins: [...extraPlugins],
    build: { outDir, emptyOutDir: true },
  });
  const assetsDir = join(outDir, 'assets');
  const files = await readdir(assetsDir);
  const contents = await Promise.all(files.map((file) => readFile(join(assetsDir, file), 'utf8')));
  const html = await readFile(join(outDir, 'index.html'), 'utf8');
  const appInfo: unknown = JSON.parse(await readFile(join(outDir, APP_INFO_FILE), 'utf8'));
  return { bundle: contents.join('\n'), html, appInfo, outDir };
}

afterAll(async () => {
  await Promise.all(outDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('浏览器端页面的构建', () => {
  test('正式构建的产物里一个插件都不编进来、设置的系统页签在，没有卡片夹具、设置夹具页签和测试钩子的代码（需求 0242）', async () => {
    const { bundle, html } = await buildPage('production');
    for (const marker of SYSTEM_SETTINGS_MARKERS) {
      expect(bundle).toContain(marker);
    }
    for (const marker of PLUGIN_MARKERS) {
      expect(bundle).not.toContain(marker);
    }
    expect(bundle).not.toContain(CARD_FIXTURE_MARKER);
    expect(bundle).not.toContain(TEST_SETTINGS_MARKER);
    expect(bundle).not.toContain(TEST_HOOK_MARKER);
    // 首屏脚本（需求 0103）：<head> 里头一个，在样式和主脚本之前；里面带着贴样式的函数，不引用打包出来的模块
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    const firstTag = head.slice('<head>'.length).trim();
    expect(firstTag.startsWith('<script>')).toBe(true);
    expect(firstTag).toContain(APPEARANCE_STYLE_KEY);
    expect(firstTag).toContain(APPEARANCE_STYLE_ATTRIBUTE);
    expect(firstTag.indexOf('</script>')).toBeLessThan(firstTag.indexOf('<link'));
  });

  test('网站图标随产物带上，页面头里指着它（需求 0234）', async () => {
    const { html, outDir } = await buildPage('production');
    // 产物按相对路径引用（vite.config.ts 的 base），Mac 客户端从 openatelier://app/ 打开时也找得到
    expect(html).toContain('<link rel="icon" type="image/png" href="./favicon.png" />');
    const favicon = await readFile(join(outDir, 'favicon.png'));
    expect(favicon).toEqual(await readFile(join(WEB_ROOT, 'public', 'favicon.png')));
  });

  test('共享模块单独构建进 shared/，页面经 <head> 里的 import map 取，自己的脚本里不带它们（需求 0237）', async () => {
    const { bundle, html, outDir } = await buildPage('production');
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    const importMapText = /<script type="importmap">(.*?)<\/script>/s.exec(head)?.[1];
    expect(importMapText).toBeDefined();
    // import map 要在任何模块脚本之前，浏览器才按它解析
    expect(head.indexOf('type="importmap"')).toBeLessThan(head.indexOf('type="module"'));
    const imports: unknown = Reflect.get(Object(JSON.parse(importMapText ?? '{}')), 'imports');
    expect(Object.keys(Object(imports))).toEqual([...PAGE_SHARED_MODULES]);
    for (const url of Object.values(Object(imports))) {
      expect(url).toMatch(new RegExp(`^\\./${SHARED_DIRECTORY}/`));
      await access(join(outDir, String(url)));
    }
    // 共享构建出的 ui 样式挂在页面上
    expect(head).toMatch(
      new RegExp(`<link rel="stylesheet" href="\\./${SHARED_DIRECTORY}/[^"]+\\.css">`),
    );
    expect(bundle).not.toContain(REACT_RUNTIME_MARKER);
    const reactFile = await readFile(join(outDir, SHARED_DIRECTORY, 'react.js'), 'utf8');
    const sharedChunks = await readdir(join(outDir, SHARED_DIRECTORY, 'chunks'));
    const sharedCode = await Promise.all(
      sharedChunks.map((file) => readFile(join(outDir, SHARED_DIRECTORY, 'chunks', file), 'utf8')),
    );
    expect([reactFile, ...sharedCode].join('\n')).toContain(REACT_RUNTIME_MARKER);
  });

  test('页面里的 CommonJS 代码 require 共享模块就构建失败，报错里写着是哪个模块（需求 0237）', async () => {
    await expect(
      buildPage('production', [importAtPageEntry(COMMON_JS_REQUIRING_REACT)]),
    ).rejects.toThrow(/用 require 引了共享模块 react/);
  });

  test('软件版本号带通道和提交号，测试用的 ctx.app 不打进去（需求 0106）', async () => {
    const { bundle } = await buildPage('production');
    expect(bundle).toMatch(FULL_VERSION_PATTERN);
    expect(bundle).not.toContain(TEST_APP_MARKER);
  });

  test('产物旁边写着 app.json：版本号跟页面里的一样，按通道定应用身份，正式构建不认测试变量（需求 0182）', async () => {
    const { bundle, appInfo } = await buildPage('production');
    expect(appInfo).toMatchObject({
      format: 2,
      channel: 'alpha',
      identity: { appName: 'OpenAtelier Alpha', bundleId: 'com.wolffycode.openatelier.alpha' },
      pluginApi: { level: expect.any(Number), minLevel: expect.any(Number) },
      dataFormats: { canvas: expect.any(Number) },
      hasTestHooks: false,
      releaseKeys: null,
    });
    const version: unknown = Reflect.get(Object(appInfo), 'version');
    expect(version).toMatch(/^\d+\.\d+\.\d+-alpha\+[0-9a-f]{8}$/);
    expect(bundle).toContain(String(version));
  });

  test('测试构建的 app.json 认测试变量', async () => {
    const { appInfo } = await buildPage('test');
    expect(appInfo).toMatchObject({ hasTestHooks: true });
  });

  test('打包时给的版本号和发版钥匙写进 app.json：beta 叫 OpenAtelier Beta，数据放 .openatelier-beta', async () => {
    const releaseKeys = {
      certificateSha1: '00112233445566778899AABBCCDDEEFF00112233',
      indexPublicKey: 'cHVibGljLWtleQ==',
    };
    vi.stubEnv('OPENATELIER_APP_VERSION', '0.3.1-beta');
    vi.stubEnv(RELEASE_KEYS_VARIABLE, JSON.stringify(releaseKeys));
    try {
      const { appInfo } = await buildPage('production');
      expect(appInfo).toMatchObject({
        version: '0.3.1-beta',
        channel: 'beta',
        identity: {
          appName: 'OpenAtelier Beta',
          bundleId: 'com.wolffycode.openatelier.beta',
          hostHomeName: '.openatelier-beta',
        },
        releaseKeys,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // 反过来守住上面那条：测试构建里找得到，说明这两个标记确实能认出它们
  test('测试构建的产物里有卡片夹具、设置夹具页签和测试钩子的代码', async () => {
    const { bundle } = await buildPage('test');
    expect(bundle).toContain(CARD_FIXTURE_MARKER);
    expect(bundle).toContain(TEST_SETTINGS_MARKER);
    expect(bundle).toContain(TEST_HOOK_MARKER);
    expect(bundle).toContain(DEMO_BACKEND_MARKER);
  });

  // 测试构建的插件表只为验收公共机制存在（需求 0114），开发页面只显示产品
  test('开发构建不装测试构建的插件表：没有卡片夹具、设置夹具和后台示例', async () => {
    const { bundle } = await buildPage('development');
    expect(bundle).not.toContain(CARD_FIXTURE_MARKER);
    expect(bundle).not.toContain(TEST_SETTINGS_MARKER);
    expect(bundle).not.toContain(DEMO_BACKEND_MARKER);
  });

  test('开发服务器把 /plugins/ 原样转给开发 host：地址里的中文、空格、+ 不被改写（需求 0242）', async () => {
    const requested: string[] = [];
    const fakeHost = createHttpServer((request, response) => {
      requested.push(request.url ?? '');
      response.setHeader('content-type', 'text/javascript');
      response.end('export const fromHost = true;\n');
    });
    fakeHost.listen(0, '127.0.0.1');
    await once(fakeHost, 'listening');
    const { port: hostPort } = addressOf(fakeHost);
    vi.stubEnv(
      'VITE_OPENATELIER_LOCAL_HOST',
      JSON.stringify({ address: `ws://127.0.0.1:${String(hostPort)}/ws`, credential: 'x' }),
    );
    const devServer = await createServer({
      root: WEB_ROOT,
      configFile: join(WEB_ROOT, 'vite.config.ts'),
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1' },
    });
    try {
      await devServer.listen();
      const { port } = addressOf(devServer.httpServer);
      const path = '/plugins/alice.%E6%BC%94%E7%A4%BA/1.0.0%2Bbuild/~3/page.js';
      const response = await fetch(`http://127.0.0.1:${String(port)}${path}`);
      expect(await response.text()).toBe('export const fromHost = true;\n');
      expect(requested).toEqual([path]);
    } finally {
      vi.unstubAllEnvs();
      await devServer.close();
      fakeHost.close();
    }
  });
});
