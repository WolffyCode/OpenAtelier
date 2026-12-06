import type { OpenRequest, OpenService } from '@openatelier/sdk';
import { createTestModel } from '@openatelier/testkit';
import { describe, expect, test } from 'vitest';
import { counterModel } from './counter.ts';
import { brokenModel, faultyModel } from './faulty.ts';
import { KINDS, linksModel } from './links.ts';
import { noteModel } from './note.ts';
import { textPageModel, webPageModel } from './page.ts';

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

  test('链接卡：点一条链接经 ctx.open 打开它，交回打开的结果', async () => {
    const requests: OpenRequest[] = [];
    const open: OpenService = {
      request: (request) => {
        requests.push(request);
        return Promise.resolve({ status: 'rejected', reason: 'no-acceptor' });
      },
      locate: () => [],
      focus: () => Promise.resolve({ status: 'rejected', reason: 'not-found' }),
    };
    const links = await createTestModel(linksModel, {}, { open });
    const result = await links.dispatch('open', { kind: KINDS.video, title: 'demo.mp4' });
    expect(requests).toEqual([{ kind: KINDS.video, target: { title: 'demo.mp4' } }]);
    expect(result).toEqual({ status: 'rejected', reason: 'no-acceptor' });
  });

  test('文本页、网页：显示收到的标题，identity 就是它；每次按规则打开到它记一次', async () => {
    const page = await createTestModel(textPageModel, { title: 'a.md' });
    expect(textPageModel.identity?.(page.getState())).toEqual({ title: 'a.md' });
    await page.dispatch('reveal', { target: { title: 'a.md' }, hints: null });
    expect(page.getState()).toEqual({ title: 'a.md', revealCount: 1 });
    const blank = await createTestModel(webPageModel);
    expect(blank.getState().title).toBe('');
  });
});
