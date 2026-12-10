import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RELEASE_CHANNELS } from '@openatelier/sdk';
import { afterAll, describe, expect, test } from 'vitest';
import { devIconFile, releaseIconOf } from './app-icons.ts';

// PNG 文件头之后紧跟 IHDR 块：宽、高各 4 字节，从第 16 字节起
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;
const DEV_ICON_PIXELS = 1024;
// macOS 的 iconset 要的十个尺寸，少一个系统就拿别的缩放凑，16、32 点会糊
const ICONSET_FILES = [
  'icon_128x128.png',
  'icon_128x128@2x.png',
  'icon_16x16.png',
  'icon_16x16@2x.png',
  'icon_256x256.png',
  'icon_256x256@2x.png',
  'icon_32x32.png',
  'icon_32x32@2x.png',
  'icon_512x512.png',
  'icon_512x512@2x.png',
];

const directories: string[] = [];

afterAll(() => {
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('软件图标的成品（需求 0234）', () => {
  test.each(RELEASE_CHANNELS)('%s 通道的 .icns 十个尺寸都在', (channel) => {
    const directory = mkdtempSync(join(tmpdir(), 'openatelier-app-icons-'));
    directories.push(directory);
    const iconset = join(directory, 'icon.iconset');
    execFileSync('iconutil', ['-c', 'iconset', releaseIconOf(channel), '-o', iconset]);
    expect(readdirSync(iconset).toSorted()).toEqual(ICONSET_FILES);
  });

  test('每个通道一份，互不相同', () => {
    const contents = new Set(
      RELEASE_CHANNELS.map((channel) => readFileSync(releaseIconOf(channel)).toString('base64')),
    );
    expect(contents.size).toBe(RELEASE_CHANNELS.length);
  });

  test('开发版的程序坞图标是 1024 见方的 PNG', () => {
    const png = readFileSync(devIconFile());
    expect([png.readUInt32BE(PNG_WIDTH_OFFSET), png.readUInt32BE(PNG_HEIGHT_OFFSET)]).toEqual([
      DEV_ICON_PIXELS,
      DEV_ICON_PIXELS,
    ]);
  });
});
