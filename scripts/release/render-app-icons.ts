/**
 * `pnpm release:app-icons`：从矢量母版重新生成软件图标的成品（需求 0234），只在 macOS 上跑。改了
 * `apps/desktop/icons/` 下的 SVG 以后跑一次，把生成的文件一起提交；打包只用提交了的成品，不现生成。
 * 每个发布通道出一份 .icns、开发版出一张 1024 的 PNG、浏览器页面出网站图标。
 * 用无头 Chromium 按每个尺寸原像素、透明底画 SVG：16、32 点（含 @2x）用简化版，其中 48 像素以下用不带投影和玻璃边的
 * 那份；128 点起用大图。.icns 用系统的 iconutil 打。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { RELEASE_CHANNELS } from '@openatelier/sdk';
import {
  appIconDirectoryOf,
  type AppIconSet,
  devIconFile,
  LARGE_SOURCE_FILE,
  releaseIconOf,
  SMALL_FLAT_SOURCE_FILE,
  SMALL_SOURCE_FILE,
} from '@openatelier/desktop/app-icons';

const REPOSITORY = resolve(import.meta.dirname, '..', '..');
const FAVICON_FILE = join(REPOSITORY, 'apps', 'web', 'public', 'favicon.png');
/** 网站图标用正式版的简化版：浏览器标签页上是 16 点，视网膜屏上是 32 像素，跟 iconset 里 16 点 @2x 那张一样画。 */
const FAVICON_PIXELS = 32;
const DEV_ICON_PIXELS = 1024;

/** macOS 的 iconset 要的十个文件：名字是点数，@2x 的像素翻倍。 */
const ICONSET_ENTRIES = [
  { file: 'icon_16x16.png', pixels: 16, source: SMALL_FLAT_SOURCE_FILE },
  { file: 'icon_16x16@2x.png', pixels: 32, source: SMALL_FLAT_SOURCE_FILE },
  { file: 'icon_32x32.png', pixels: 32, source: SMALL_FLAT_SOURCE_FILE },
  { file: 'icon_32x32@2x.png', pixels: 64, source: SMALL_SOURCE_FILE },
  { file: 'icon_128x128.png', pixels: 128, source: LARGE_SOURCE_FILE },
  { file: 'icon_128x128@2x.png', pixels: 256, source: LARGE_SOURCE_FILE },
  { file: 'icon_256x256.png', pixels: 256, source: LARGE_SOURCE_FILE },
  { file: 'icon_256x256@2x.png', pixels: 512, source: LARGE_SOURCE_FILE },
  { file: 'icon_512x512.png', pixels: 512, source: LARGE_SOURCE_FILE },
  { file: 'icon_512x512@2x.png', pixels: 1024, source: LARGE_SOURCE_FILE },
] as const;

async function render(page: Page, svgFile: string, pixels: number): Promise<Buffer> {
  const svg = await readFile(svgFile, 'utf8');
  await page.setViewportSize({ width: pixels, height: pixels });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${svg}`,
  );
  return page.screenshot({ omitBackground: true });
}

async function writeIcns(page: Page, set: AppIconSet, icnsFile: string): Promise<void> {
  const directory = appIconDirectoryOf(set);
  const workDirectory = mkdtempSync(join(tmpdir(), 'openatelier-app-icons-'));
  // iconutil 认目录的扩展名
  const iconset = join(workDirectory, 'icon.iconset');
  try {
    mkdirSync(iconset);
    for (const entry of ICONSET_ENTRIES) {
      const source = join(directory, entry.source);
      writeFileSync(join(iconset, entry.file), await render(page, source, entry.pixels));
    }
    execFileSync('iconutil', ['-c', 'icns', iconset, '-o', icnsFile]);
  } finally {
    // 只是现画的中间文件，不进废纸篓
    rmSync(workDirectory, { recursive: true, force: true });
  }
}

async function renderAppIcons(): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const channel of RELEASE_CHANNELS) {
      const icnsFile = releaseIconOf(channel);
      await writeIcns(page, channel, icnsFile);
      console.log(`  ${icnsFile}`);
    }
    const devLarge = join(appIconDirectoryOf('dev'), LARGE_SOURCE_FILE);
    writeFileSync(devIconFile(), await render(page, devLarge, DEV_ICON_PIXELS));
    console.log(`  ${devIconFile()}`);
    const releaseSmall = join(appIconDirectoryOf('release'), SMALL_FLAT_SOURCE_FILE);
    mkdirSync(dirname(FAVICON_FILE), { recursive: true });
    writeFileSync(FAVICON_FILE, await render(page, releaseSmall, FAVICON_PIXELS));
    console.log(`  ${FAVICON_FILE}`);
  } finally {
    await browser.close();
  }
}

await renderAppIcons();
