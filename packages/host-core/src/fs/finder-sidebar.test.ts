import { describe, expect, test } from 'vitest';
import { parseFinderSidebar, readFinderSidebar } from './finder-sidebar.ts';

// 系统接口回的那段：编出来的，不用维护者机器上的真东西
const REPLY = {
  favorites: [
    { name: 'Developer', path: '/data/someone/Developer' },
    { name: '应用程序', path: '/Applications' },
    { name: '下载', path: '/data/someone/Downloads' },
  ],
  specials: ['IsRemoteDisc', 'IsICloudDrive', 'IsTrash'],
  tags: [
    { name: '红色', labelIndex: 6 },
    { name: '工作', labelIndex: null },
  ],
};

describe('读访达侧栏', () => {
  test('系统接口回的那段照原样留下：个人收藏的顺序、位置里的特殊项、标签和它的颜色编号', () => {
    expect(parseFinderSidebar(JSON.stringify(REPLY))).toEqual(REPLY);
  });

  test('回的不是那个形状：读不到', () => {
    expect(parseFinderSidebar('not json')).toBeUndefined();
    expect(parseFinderSidebar(JSON.stringify({ favorites: 'x' }))).toBeUndefined();
  });

  test('跑 osascript 的 JavaScript，限 5 秒；命令失败时读不到、不抛错', async () => {
    const runs: { file: string; args: readonly string[]; timeout: number | undefined }[] = [];
    const sidebar = await readFinderSidebar(async (file, args, options) => {
      runs.push({ file, args, timeout: options?.timeout });
      return { stdout: JSON.stringify(REPLY) };
    });
    expect(sidebar).toEqual(REPLY);
    expect(runs[0]).toMatchObject({ file: '/usr/bin/osascript', timeout: 5000 });
    expect(runs[0]?.args.slice(0, 2)).toEqual(['-l', 'JavaScript']);
    const failed = await readFinderSidebar(async () => {
      throw new Error('osascript 不在了');
    });
    expect(failed).toBeUndefined();
  });

  test.runIf(process.platform === 'darwin')(
    'Mac 上真跑一次系统接口：回得来，形状对（只看形状，不看内容）',
    async () => {
      const { runSystemCommand } = await import('./system-command.ts');
      const sidebar = await readFinderSidebar(runSystemCommand);
      expect(sidebar).toEqual({
        favorites: expect.any(Array),
        specials: expect.any(Array),
        tags: expect.any(Array),
      });
    },
  );
});
