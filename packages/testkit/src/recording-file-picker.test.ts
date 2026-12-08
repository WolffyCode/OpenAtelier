import { hostIdSchema, type PickOptions } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { createRecordingFilePicker } from './recording-file-picker.ts';

const HOST = hostIdSchema.parse('host-1');
const PICKED = { hostId: HOST, paths: ['/data/tester/repo'] };

function optionsFor(mode: PickOptions['mode']): PickOptions {
  return { hostId: HOST, mode, title: '选一个', confirmLabel: '好' };
}

test('每次弹出都记下给的选项，交回定好的结果；各份记录互不串', async () => {
  const recording = createRecordingFilePicker(PICKED);
  const cancelled = createRecordingFilePicker(null);
  await expect(recording.filePicker.pick(optionsFor('directory'))).resolves.toBe(PICKED);
  await expect(cancelled.filePicker.pick(optionsFor('file'))).resolves.toBeNull();
  expect(recording.picks).toEqual([optionsFor('directory')]);
  expect(cancelled.picks).toEqual([optionsFor('file')]);
});
