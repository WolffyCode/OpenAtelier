import { describe, expect, test, vi } from 'vitest';
import { DEV, HOME, openPicker, selected, settled } from './picker-testing.ts';

const ENTRIES = {
  [`${HOME}/Desktop`]: 'dir',
  [`${HOME}/Downloads/open-data`]: 'dir',
  [`${DEV}/opencode`]: 'dir',
  [`${DEV}/openidea`]: 'dir',
  [`${DEV}/liwa`]: 'dir',
  [`${DEV}/notes.md`]: 'file',
  [`${DEV}/open-notes.md`]: 'file',
} as const;

async function openAt(path: string, delayMs = 0) {
  const opened = await openPicker({ startPath: path }, { entries: ENTRIES, delayMs });
  await settled(opened.model, path);
  // 主目录、分隔符从后台给的常用位置认，等它到了
  await vi.waitFor(() => expect(opened.model.getState().places).not.toBeNull());
  return opened;
}

describe('其他位置', () => {
  test('问后台模糊匹配的目录，只要目录', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('suggest', { input: 'open' });
    await vi.waitFor(() => expect(model.getState().suggestions?.status).toBe('done'));
    const paths = model.getState().suggestions?.items.map((item) => item.path);
    expect(paths).toEqual([`${DEV}/opencode`, `${DEV}/openidea`, `${HOME}/Downloads/open-data`]);
  });

  test('后发的取消先发的；空的、像路径的不问', async () => {
    const { model, files } = await openAt(DEV, 30);
    await model.dispatch('suggest', { input: 'op' });
    await model.dispatch('suggest', { input: 'ope' });
    await vi.waitFor(() =>
      expect(model.getState().suggestions).toMatchObject({ input: 'ope', status: 'done' }),
    );
    const outcomes = files.calls
      .filter((call) => call.method === 'suggest')
      .map((call) => call.outcome);
    expect(outcomes).toEqual(['canceled', 'done']);
    await model.dispatch('suggest', { input: '~/Dev' });
    expect(model.getState().suggestions).toBeNull();
    await model.dispatch('suggest', { input: '' });
    expect(model.getState().suggestions).toBeNull();
  });
});

describe('前往路径', () => {
  test('看一个打了一半的路径：它在不在，上一级里以最后一段开头的目录', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('lookUpPath', { input: '~/D' });
    await vi.waitFor(() => expect(model.getState().pathLookup?.status).toBe('done'));
    expect(model.getState().pathLookup).toMatchObject({
      input: '~/D',
      target: `${HOME}/D`,
      kind: 'missing',
      children: [
        { name: 'Desktop', path: `${HOME}/Desktop` },
        { name: 'Developer', path: DEV },
        { name: 'Downloads', path: `${HOME}/Downloads` },
      ],
    });
  });

  test('以分隔符结尾的是那个目录本身，下一级是它里面的目录', async () => {
    const { model } = await openAt(HOME);
    await model.dispatch('lookUpPath', { input: '~/Developer/' });
    await vi.waitFor(() => expect(model.getState().pathLookup?.status).toBe('done'));
    expect(model.getState().pathLookup).toMatchObject({ target: DEV, kind: 'dir' });
    expect(model.getState().pathLookup?.children.map((child) => child.name)).toEqual([
      'liwa',
      'opencode',
      'openidea',
    ]);
  });

  test('Tab 补全：只有一个时补成它加分隔符，有几个时补到共同的开头', async () => {
    const { model } = await openAt(HOME);
    expect(await model.dispatch('completePath', { input: '~/Deve' })).toEqual({
      text: '~/Developer/',
    });
    expect(model.getState().query).toBe('~/Developer/');
    expect(await model.dispatch('completePath', { input: '~/Developer/o' })).toEqual({
      text: '~/Developer/open',
    });
  });

  test('前往：目录就进去；文件就进它所在的目录、选中它；不存在时不动', async () => {
    const { model } = await openAt(HOME);
    await model.dispatch('setQuery', { query: '~/Developer/liwa' });
    expect(await model.dispatch('goToPath', { input: '~/Developer/liwa' })).toEqual({
      status: 'entered',
    });
    await settled(model, `${DEV}/liwa`);
    expect(model.getState().query).toBe('');

    expect(await model.dispatch('goToPath', { input: `${DEV}/notes.md` })).toEqual({
      status: 'entered',
    });
    await settled(model, DEV);
    expect(selected(model)).toEqual([`${DEV}/notes.md`]);

    expect(await model.dispatch('goToPath', { input: '~/nowhere' })).toEqual({
      status: 'not-found',
    });
    expect(model.getState().listing.path).toBe(DEV);
  });
});
