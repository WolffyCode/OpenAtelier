import type { FsEntry } from '@openatelier/sdk';
import { describe, expect, test } from 'vitest';
import { messages } from '../../../i18n/messages.ts';
import { entryLook, formatModified, formatSize, kindLabel } from './entry-text.ts';

const zh = { text: messages.pick('zh-CN'), locale: 'zh-CN' } as const;
const en = { text: messages.pick('en'), locale: 'en' } as const;

function entry(name: string, extra: Partial<FsEntry> = {}): FsEntry {
  return { name, path: `/x/${name}`, kind: 'file', hidden: false, readable: true, ...extra };
}

describe('种类', () => {
  test('文件夹、应用包、图片、常见文稿按语言写；认不出的是「文稿」', () => {
    expect(kindLabel(entry('src', { kind: 'dir' }), zh)).toBe('文件夹');
    expect(kindLabel(entry('Safari.app', { kind: 'package' }), zh)).toBe('应用程序');
    expect(kindLabel(entry('a.PNG'), zh)).toBe('PNG 图像');
    expect(kindLabel(entry('a.png'), en)).toBe('PNG image');
    expect(kindLabel(entry('README.md'), zh)).toBe('Markdown 文本');
    expect(kindLabel(entry('a.zip'), zh)).toBe('ZIP 压缩包');
    expect(kindLabel(entry('notes.txt'), zh)).toBe('纯文本');
    expect(kindLabel(entry('Makefile'), zh)).toBe('文稿');
  });

  test('链接写指向什么；指向的不在了单独写', () => {
    const toFolder = entry('dev', { kind: 'symlink', linkTarget: { kind: 'dir' } });
    expect(kindLabel(toFolder, zh)).toBe('链接 → 文件夹');
    const broken = entry('old', { kind: 'symlink', linkTarget: { kind: 'missing' } });
    expect(kindLabel(broken, zh)).toBe('链接（目标不在了）');
  });

  test('图标的样子：文件夹、图片、Markdown、应用、压缩包、悬空的链接各有一种', () => {
    expect(entryLook(entry('src', { kind: 'dir' }))).toBe('dir');
    expect(entryLook(entry('dev', { kind: 'symlink', linkTarget: { kind: 'dir' } }))).toBe('dir');
    expect(entryLook(entry('a.jpg'))).toBe('img');
    expect(entryLook(entry('a.md'))).toBe('md');
    expect(entryLook(entry('A.app', { kind: 'package' }))).toBe('app');
    expect(entryLook(entry('a.dmg'))).toBe('arc');
    expect(entryLook(entry('a.pdf'))).toBe('doc');
    expect(entryLook(entry('x', { kind: 'symlink', linkTarget: { kind: 'loop' } }))).toBe('bad');
    expect(entryLook(entry('Makefile'))).toBe('file');
  });
});

describe('大小', () => {
  test('文件夹和不知道的写「—」；不到 1 KB 写字节，往上按 1024 进位、留一位小数', () => {
    expect(formatSize(entry('src', { kind: 'dir', size: 64 }), zh)).toBe('—');
    expect(formatSize(entry('a'), zh)).toBe('—');
    expect(formatSize(entry('a', { size: 512 }), zh)).toBe('512 字节');
    expect(formatSize(entry('a', { size: 2048 }), zh)).toBe('2.0 KB');
    expect(formatSize(entry('a', { size: 5 * 1024 * 1024 }), en)).toBe('5.0 MB');
    expect(formatSize(entry('a', { size: 3 * 1024 ** 3 }), en)).toBe('3.0 GB');
  });
});

describe('修改日期', () => {
  const now = new Date(2026, 11, 6, 15, 0).getTime();

  test('今天、昨天写时刻，更早的写日期；不知道的写「—」', () => {
    const today = new Date(2026, 11, 6, 9, 5).toISOString();
    const yesterday = new Date(2026, 11, 5, 21, 30).toISOString();
    const earlier = new Date(2026, 4, 20, 10, 0).toISOString();
    expect(formatModified(today, { ...zh, now })).toBe('今天 09:05');
    expect(formatModified(yesterday, { ...en, now })).toBe('Yesterday 21:30');
    expect(formatModified(earlier, { ...zh, now })).toBe('2026/5/20');
    expect(formatModified(undefined, { ...zh, now })).toBe('—');
  });
});
