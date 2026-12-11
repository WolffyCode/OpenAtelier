import { createMemoryState } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { DEV, HOME, openPicker, selected, settled } from './picker-testing.ts';

// 需求 0060：左栏跟访达一样（个人收藏、标签），常用目录的快捷键不靠个人收藏，弹框的大小记下来
const ENTRIES = {
  [`${HOME}/Desktop`]: 'dir',
  [`${HOME}/Documents/plan.md`]: 'file',
  [`${DEV}/liwa`]: 'dir',
  [`${DEV}/notes.md`]: 'file',
} as const;
const TAGS = [
  { name: '红色', color: 'red', paths: [`${DEV}/notes.md`, `${DEV}/liwa`] },
  { name: '工作', color: 'none', paths: [] },
] as const;
// 用户在访达里把主目录、桌面都从个人收藏里拿掉了，只留了 Developer
const FINDER_FAVORITES = [{ label: 'Developer', path: DEV, kind: 'folder' }] as const;

function taggedNames(tagged: unknown): string[] | undefined {
  const isDone =
    typeof tagged === 'object' && tagged !== null && Reflect.get(tagged, 'status') === 'done';
  if (!isDone) {
    return undefined;
  }
  const entries: readonly { readonly name: string }[] = Reflect.get(tagged, 'entries');
  return entries.map((entry) => entry.name);
}

describe('常用目录的快捷键不靠个人收藏', () => {
  test('个人收藏里没有主目录、桌面：⇧⌘H、⇧⌘D 照样去，路径框里的 ~ 照样认', async () => {
    const { model } = await openPicker(
      { startPath: DEV },
      { entries: ENTRIES, favorites: FINDER_FAVORITES },
    );
    await settled(model, DEV);
    await vi.waitFor(() => expect(model.getState().places).not.toBeNull());
    expect(model.getState().places?.favorites.map((place) => place.path)).toEqual([DEV]);
    await model.dispatch('goToPlace', { kind: 'home' });
    await settled(model, HOME);
    await model.dispatch('goToPlace', { kind: 'desktop' });
    await settled(model, `${HOME}/Desktop`);
    await model.dispatch('goToPath', { input: '~/Documents/plan.md' });
    await settled(model, `${HOME}/Documents`);
    expect(selected(model)).toEqual([`${HOME}/Documents/plan.md`]);
  });

  test('这台电脑上没有的（下载）不动', async () => {
    const { model } = await openPicker({ startPath: DEV }, { entries: ENTRIES });
    await settled(model, DEV);
    await vi.waitFor(() => expect(model.getState().places?.known.downloads).toBeNull());
    await model.dispatch('goToPlace', { kind: 'downloads' });
    expect(model.getState().listing.path).toBe(DEV);
  });

  test('没给起点时从后台给的主目录开始', async () => {
    const { model } = await openPicker({}, { entries: ENTRIES, favorites: FINDER_FAVORITES });
    const { listing } = await settled(model, HOME);
    expect([listing.status, listing.path]).toEqual(['complete', HOME]);
  });
});

describe('标签', () => {
  test('点标签：内容区换成带它的项，文件夹在前，清掉过滤词；前往一个文件就进它的目录选中它，回到目录', async () => {
    const { model } = await openPicker({ startPath: HOME }, { entries: ENTRIES, tags: TAGS });
    await settled(model, HOME);
    await vi.waitFor(() => expect(model.getState().places?.tags).toHaveLength(2));
    await model.dispatch('setQuery', { query: 'Desk' });
    await model.dispatch('showTag', { tag: '红色' });
    expect(model.getState().query).toBe('');
    await vi.waitFor(() =>
      expect(taggedNames(model.getState().tagged)).toEqual(['liwa', 'notes.md']),
    );
    await model.dispatch('goToPath', { input: `${DEV}/notes.md` });
    await settled(model, DEV);
    expect(model.getState().tagged).toBeNull();
    expect(selected(model)).toEqual([`${DEV}/notes.md`]);
  });

  test('没有带它的：列表是空的；回到目录就不看标签了', async () => {
    const { model } = await openPicker({ startPath: HOME }, { entries: ENTRIES, tags: TAGS });
    await settled(model, HOME);
    await model.dispatch('showTag', { tag: '工作' });
    await vi.waitFor(() => expect(taggedNames(model.getState().tagged)).toEqual([]));
    await model.dispatch('leaveTag', {});
    expect(model.getState().tagged).toBeNull();
    expect(model.getState().listing.path).toBe(HOME);
  });

  test('后点的取消先点的：慢的那次回来也不改状态；回到目录后在读的那次也不改', async () => {
    const { model, files } = await openPicker(
      { startPath: HOME },
      { entries: ENTRIES, tags: TAGS },
    );
    await settled(model, HOME);
    files.setDelay(50);
    await model.dispatch('showTag', { tag: '红色' });
    await model.dispatch('showTag', { tag: '工作' });
    await vi.waitFor(() => expect(taggedNames(model.getState().tagged)).toEqual([]));
    expect(model.getState().tagged?.tag).toBe('工作');
    await model.dispatch('showTag', { tag: '红色' });
    await model.dispatch('leaveTag', {});
    await vi.waitFor(() =>
      expect(files.calls.filter((call) => call.method === 'tagged').at(-1)?.outcome).toBe(
        'canceled',
      ),
    );
    expect(model.getState().tagged).toBeNull();
  });

  test('读不到带标签的项：写明读不到，再点一次重试', async () => {
    const { model, files } = await openPicker(
      { startPath: HOME },
      { entries: ENTRIES, tags: TAGS },
    );
    await settled(model, HOME);
    files.failWith('tagged', 'UNAVAILABLE');
    await model.dispatch('showTag', { tag: '红色' });
    await vi.waitFor(() =>
      expect(model.getState().tagged).toEqual({ tag: '红色', status: 'failed' }),
    );
    files.failWith('tagged', null);
    await model.dispatch('showTag', { tag: '红色' });
    await vi.waitFor(() =>
      expect(taggedNames(model.getState().tagged)).toEqual(['liwa', 'notes.md']),
    );
  });

  test('换电脑时不再看标签', async () => {
    const { model } = await openPicker({ startPath: HOME }, { entries: ENTRIES, tags: TAGS });
    await settled(model, HOME);
    await model.dispatch('showTag', { tag: '红色' });
    await model.dispatch('switchHost', { hostId: model.getState().hostId });
    expect(model.getState().tagged).toBeNull();
  });
});

describe('弹框的大小', () => {
  test('拖出来的大小（占窗口的比例）记在选择器的记忆里，下次打开照这个大小；null 回到默认', async () => {
    const state = createMemoryState();
    const first = await openPicker({}, { state });
    expect(first.model.getState().size).toBeNull();
    await first.model.dispatch('setSize', { size: { width: 0.8, height: 0.75 } });
    expect(first.model.getState().size).toEqual({ width: 0.8, height: 0.75 });
    const second = await openPicker({}, { state });
    expect(second.model.getState().size).toEqual({ width: 0.8, height: 0.75 });
    await second.model.dispatch('setSize', { size: null });
    const third = await openPicker({}, { state });
    expect(third.model.getState().size).toBeNull();
  });
});
