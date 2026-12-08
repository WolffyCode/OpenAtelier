import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, describe, expect, test } from 'vitest';
import { APPEARANCE_STYLE_ATTRIBUTE, APPEARANCE_STYLE_KEY } from './src/boot/appearance-boot.ts';

const WEB_ROOT = fileURLToPath(new URL('.', import.meta.url));
// 卡片夹具包的插件 id 和测试钩子在全局上的名字：出现在产物里就说明它们被打进去了
const CARD_FIXTURE_MARKER = 'alice.test-cards';
const TEST_SETTINGS_MARKER = 'alice.test-settings/single-tab';
const TEST_HOOK_MARKER = 'openatelierTest';
// 对话插件（对话树、对话卡）、目录树、系统的设置页签是产品本身，正式构建里也要装
const PRODUCT_MARKERS = [
  'openatelier.agents',
  'openatelier.files',
  'openatelier.settings/shortcuts-tab',
];
// 出厂表内联了 plugin.json；版本号是根 package.json 的三段加通道，在 Git 仓库里还带 8 位提交号
// （压缩以后对象的键不带引号，字符串可能换成模板字面量）
const INLINED_MANIFEST_PATTERN = /formatVersion:1,id:["'`]openatelier\.settings["'`]/;
const FULL_VERSION_PATTERN = /["'`]\d+\.\d+\.\d+-(alpha|beta|release)(\+[0-9a-f]{8})?["'`]/;
// 测试用的 ctx.app 不该打进正式构建
const TEST_APP_MARKER = '0.0.0-alpha+test';
const outDirs: string[] = [];

interface BuiltPage {
  /** 打包出来的脚本和样式连在一起。 */
  readonly bundle: string;
  readonly html: string;
}

async function buildPage(mode: 'production' | 'test' | 'development'): Promise<BuiltPage> {
  const outDir = await mkdtemp(join(tmpdir(), `openatelier-web-${mode}-`));
  outDirs.push(outDir);
  await build({
    root: WEB_ROOT,
    configFile: join(WEB_ROOT, 'vite.config.ts'),
    mode,
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true },
  });
  const assetsDir = join(outDir, 'assets');
  const files = await readdir(assetsDir);
  const contents = await Promise.all(files.map((file) => readFile(join(assetsDir, file), 'utf8')));
  const html = await readFile(join(outDir, 'index.html'), 'utf8');
  return { bundle: contents.join('\n'), html };
}

afterAll(async () => {
  await Promise.all(outDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('浏览器端页面的构建', () => {
  test('正式构建的产物里有对话插件、目录树和系统的设置页签，没有卡片夹具、设置夹具页签和测试钩子的代码', async () => {
    const { bundle, html } = await buildPage('production');
    for (const marker of PRODUCT_MARKERS) {
      expect(bundle).toContain(marker);
    }
    expect(bundle).not.toContain(CARD_FIXTURE_MARKER);
    expect(bundle).not.toContain(TEST_HOOK_MARKER);
    // 首屏脚本（需求 0103）：<head> 里头一个，在样式和主脚本之前；里面带着贴样式的函数，不引用打包出来的模块
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    const firstTag = head.slice('<head>'.length).trim();
    expect(firstTag.startsWith('<script>')).toBe(true);
    expect(firstTag).toContain(APPEARANCE_STYLE_KEY);
    expect(firstTag).toContain(APPEARANCE_STYLE_ATTRIBUTE);
    expect(firstTag.indexOf('</script>')).toBeLessThan(firstTag.indexOf('<link'));
  });

  test('插件按出厂清单装：产物里内联着各插件的清单，软件版本号带通道和提交号（需求 0106）', async () => {
    const { bundle } = await buildPage('production');
    expect(bundle).toMatch(INLINED_MANIFEST_PATTERN);
    expect(bundle).toMatch(FULL_VERSION_PATTERN);
    expect(bundle).not.toContain(TEST_APP_MARKER);
  });

  // 反过来守住上面那条：测试构建里找得到，说明这两个标记确实能认出它们
  test('测试构建的产物里有卡片夹具、设置夹具页签和测试钩子的代码', async () => {
    const { bundle } = await buildPage('test');
    expect(bundle).toContain(CARD_FIXTURE_MARKER);
    expect(bundle).toContain(TEST_SETTINGS_MARKER);
    expect(bundle).toContain(TEST_HOOK_MARKER);
  });
});

// 开发构建同样不能带只为验收公共机制存在的夹具。
test('开发构建没有卡片和设置夹具，正式构建也没有', async () => {
  for (const mode of ['development', 'production'] as const) {
    const { bundle } = await buildPage(mode);
    expect(bundle).not.toContain('alice.test-cards');
    expect(bundle).not.toContain('alice.test-settings');
  }
});
