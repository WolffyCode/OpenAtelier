import { createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { counterModel } from './counter.ts';
import { brokenModel, faultyModel } from './faulty.ts';
import { noteModel } from './note.ts';

describe('示例卡片的模型', () => {
  test('便签：写了没保存时正在写的和已保存的不一样，保存后一样', async () => {
    const note = await createTestModel(noteModel);
    await note.dispatch('write', { text: '第一行' });
    expect(note.getState()).toEqual({ draft: '第一行', saved: '' });
    await note.dispatch('save', {});
    expect(note.getState()).toEqual({ draft: '第一行', saved: '第一行' });
  });

  test('计数器：加一、减一、清零', async () => {
    const counter = await createTestModel(counterModel);
    await counter.dispatch('increment', {});
    await counter.dispatch('increment', {});
    await counter.dispatch('decrement', {});
    expect(counter.getState().count).toBe(1);
    await counter.dispatch('reset', {});
    expect(counter.getState().count).toBe(0);
  });

  test('出错卡：弄坏暂停和恢复后，activate、deactivate 抛的错只记日志，实例照常', async () => {
    const faulty = await createTestModel(faultyModel);
    await faulty.dispatch('breakPart', { part: 'activate' });
    expect(faulty.getState().brokenParts).toEqual(['activate']);
    faulty.activate();
    faulty.deactivate();
    expect(faulty.isActive).toBe(false);
  });

  test('建不起来的卡：模型建不起来', async () => {
    await expect(createTestModel(brokenModel)).rejects.toThrow('建不起来');
  });
});
