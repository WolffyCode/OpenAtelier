import { defineModel, z, type Context } from '@openatelier/sdk';
import { expect, test } from 'vitest';
import { createRecordingClipboard } from './recording-clipboard.ts';
import { createTestModel } from './test-model.ts';

const copyModel = defineModel({
  type: 'test.clipboard/copy',
  params: z.object({}),
  commands: {
    copy: {
      input: z.string(),
      output: z.void(),
      visibility: 'internal',
      risk: 'safe',
      describe: '拷贝文字',
    },
  },
  create(ctx: Context, _params: Record<string, never>) {
    return { state: {}, commands: { copy: (text) => ctx.clipboard.writeText(text) } };
  },
});

test('模型注入假剪贴板，逐次记录原文；各份记录互不串', async () => {
  const recording = createRecordingClipboard();
  const other = createRecordingClipboard();
  const model = await createTestModel(copyModel, {}, { clipboard: recording.clipboard });
  try {
    await model.dispatch('copy', '中文\n第二行');
    await model.dispatch('copy', '');
    expect(recording.writes).toEqual(['中文\n第二行', '']);
    expect(other.writes).toEqual([]);
  } finally {
    await model.dispose();
  }
});

test.each(['UNAVAILABLE', 'PERMISSION_DENIED', 'INTERNAL'] as const)(
  '下一次写入失败 %s，只失败一次且记录尝试',
  async (code) => {
    const recording = createRecordingClipboard();
    const model = await createTestModel(copyModel, {}, { clipboard: recording.clipboard });
    try {
      recording.failNext(code);
      await expect(model.dispatch('copy', '失败的')).rejects.toMatchObject({ code });
      await expect(model.dispatch('copy', '成功的')).resolves.toBeUndefined();
      expect(recording.writes).toEqual(['失败的', '成功的']);
    } finally {
      await model.dispose();
    }
  },
);
