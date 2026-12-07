import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, describe, expect, test } from 'vitest';
import { APPEARANCE_STYLE_ATTRIBUTE, APPEARANCE_STYLE_KEY } from './src/boot/appearance-boot.ts';

const WEB_ROOT = fileURLToPath(new URL('.', import.meta.url));
// 示例卡片包的插件 id 和测试钩子在全局上的名字：出现在产物里就说明它们被打进去了
const DEMO_MARKER = 'openatelier.demo';
const DEMO_SETTINGS_MARKER = 'openatelier.demo-settings/single-tab';
const TEST_HOOK_MARKER = 'openatelierTest';
// 对话插件（对话树、对话卡）、目录树、系统的设置页签是产品本身，正式构建里也要装
const PRODUCT_MARKERS = [
  'openatelier.agents',
  'openatelier.files',
  'openatelier.settings/shortcuts-tab',
];
const outDirs: string[] = [];

interface BuiltPage {
  /** 打包出来的脚本和样式连在一起。 */
  readonly bundle: string;
  readonly html: string;
}

async function buildPage(mode: 'production' | 'test'): Promise<BuiltPage> {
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
  test('正式构建的产物里有对话插件、目录树和系统的设置页签，没有示例卡片、示例设置页签和测试钩子的代码', async () => {
    const { bundle, html } = await buildPage('production');
    for (const marker of PRODUCT_MARKERS) {
      expect(bundle).toContain(marker);
    }
    expect(bundle).not.toContain(DEMO_MARKER);
    expect(bundle).not.toContain(TEST_HOOK_MARKER);
    // 首屏脚本（需求 0103）：<head> 里头一个，在样式和主脚本之前；里面带着贴样式的函数，不引用打包出来的模块
    const head = html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    const firstTag = head.slice('<head>'.length).trim();
    expect(firstTag.startsWith('<script>')).toBe(true);
    expect(firstTag).toContain(APPEARANCE_STYLE_KEY);
    expect(firstTag).toContain(APPEARANCE_STYLE_ATTRIBUTE);
    expect(firstTag.indexOf('</script>')).toBeLessThan(firstTag.indexOf('<link'));
  });

  // 反过来守住上面那条：测试构建里找得到，说明这两个标记确实能认出它们
  test('测试构建的产物里有示例卡片、示例设置页签和测试钩子的代码', async () => {
    const { bundle } = await buildPage('test');
    expect(bundle).toContain(DEMO_MARKER);
    expect(bundle).toContain(DEMO_SETTINGS_MARKER);
    expect(bundle).toContain(TEST_HOOK_MARKER);
  });
});
