import type { Clipboard } from '@openatelier/sdk';
import { createRecordingClipboard } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { pickerCommands } from './picker.ts';
import { DEV, openPicker, settled } from './picker-testing.ts';

const ENTRIES = { [`${DEV}/liwa`]: 'dir' } as const;
const LIWA = `${DEV}/liwa`;

describe('拷贝路径（需求 0116）', () => {
  test('把这一项的路径原样写进系统剪贴板，回 copied', async () => {
    const systemClipboard = createRecordingClipboard();
    const { model } = await openPicker({ startPath: DEV }, { entries: ENTRIES, systemClipboard });
    await settled(model, DEV);
    expect(await model.dispatch('copyPath', { path: LIWA })).toEqual({ status: 'copied' });
    expect(systemClipboard.writes).toEqual([LIWA]);
  });

  test('只改系统剪贴板、不改应用里的东西：风险是 read，只读窗口里也能拷', () => {
    expect(pickerCommands.copyPath.risk).toBe('read');
  });

  test.each(['UNAVAILABLE', 'PERMISSION_DENIED', 'INTERNAL'] as const)(
    '平台不让写（%s）回 failed，下一次照常能拷',
    async (code) => {
      const systemClipboard = createRecordingClipboard();
      const { model } = await openPicker({ startPath: DEV }, { entries: ENTRIES, systemClipboard });
      await settled(model, DEV);
      systemClipboard.failNext(code);
      expect(await model.dispatch('copyPath', { path: LIWA })).toEqual({ status: 'failed' });
      expect(await model.dispatch('copyPath', { path: LIWA })).toEqual({ status: 'copied' });
      expect(systemClipboard.writes).toEqual([LIWA, LIWA]);
    },
  );

  test('不是平台的错（写错了代码）照常抛出，不当成「没拷上」', async () => {
    const bug = new TypeError('剪贴板的实现写错了');
    const broken: Clipboard = { writeText: () => Promise.reject(bug) };
    const { model } = await openPicker(
      { startPath: DEV },
      { entries: ENTRIES, systemClipboard: { clipboard: broken } },
    );
    await settled(model, DEV);
    await expect(model.dispatch('copyPath', { path: LIWA })).rejects.toBe(bug);
  });
});
