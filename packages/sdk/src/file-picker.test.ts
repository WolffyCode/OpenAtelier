import { describe, expect, test } from 'vitest';
import { pickOptionsSchema, pickResultSchema } from './index.ts';

describe('文件选择的入参', () => {
  test('最少给 hostId、mode、title、confirmLabel；文字可以是字符串，也可以是待翻译的文字', () => {
    const options = pickOptionsSchema.parse({
      hostId: 'host-a',
      mode: 'directory',
      title: { 'zh-CN': '添加项目', en: 'Add project' },
      confirmLabel: '添加',
    });
    expect(options.mode).toBe('directory');
    expect(options.title).toEqual({ 'zh-CN': '添加项目', en: 'Add project' });
  });

  test('可选项都认：换不换电脑、从哪开始、记在哪、筛哪些扩展名、哪些不能选、能不能新建文件夹', () => {
    const options = pickOptionsSchema.parse({
      hostId: 'host-a',
      lockHost: true,
      mode: 'files',
      title: '选图片',
      subtitle: '可以选多张',
      confirmLabel: '添加图片',
      startPath: '/data/tester/Pictures',
      rememberKey: 'composer-images',
      filters: [{ label: '图片', extensions: ['png', 'jpg'] }],
      disabled: [{ hostId: 'host-a', path: '/data/tester/Pictures/a.png', reason: '已经加过了' }],
      allowCreateFolder: false,
    });
    expect(options.filters?.[0]?.extensions).toEqual(['png', 'jpg']);
    expect(options.disabled?.[0]?.reason).toBe('已经加过了');
  });

  test('用法不认识、缺了主按钮的名字、空的路径都不合', () => {
    const base = { hostId: 'host-a', mode: 'directory', title: '选', confirmLabel: '好' };
    expect(pickOptionsSchema.safeParse({ ...base, mode: 'folder' }).success).toBe(false);
    expect(pickOptionsSchema.safeParse({ ...base, confirmLabel: undefined }).success).toBe(false);
    expect(pickOptionsSchema.safeParse({ ...base, startPath: '' }).success).toBe(false);
    expect(pickOptionsSchema.safeParse({ ...base, title: { 'zh-CN': '选' } }).success).toBe(false);
  });
});

describe('文件选择的结果', () => {
  test('是哪台电脑上的哪些路径，至少一个', () => {
    expect(pickResultSchema.parse({ hostId: 'host-a', paths: ['/tmp'] }).paths).toEqual(['/tmp']);
    expect(pickResultSchema.safeParse({ hostId: 'host-a', paths: [] }).success).toBe(false);
  });
});
