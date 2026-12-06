import type { FakeFileService } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { createPickerMemory } from './picker-memory.ts';
import {
  DEV,
  fakeHosts,
  HOME,
  hostId,
  names,
  openPicker as openWith,
  otherHostId,
  selected,
  settled,
  type Picker,
  type PickerSetup,
} from './picker-testing.ts';
import type { PickOptions } from '@openatelier/sdk';

const LIWA = `${DEV}/liwa`;
const ENTRIES = {
  [`${HOME}/Desktop`]: 'dir',
  [`${HOME}/Downloads`]: 'dir',
  [`${LIWA}/src/main.ts`]: 'file',
  [`${LIWA}/README.md`]: 'file',
  [`${DEV}/codex/AGENTS.md`]: 'file',
  [`${DEV}/GlassBar`]: 'dir',
  [`${DEV}/notes.md`]: 'file',
  [`${DEV}/todo.txt`]: 'file',
  [`${DEV}/Locked`]: { kind: 'dir', isReadable: false },
} as const;
const DEV_NAMES = ['codex', 'GlassBar', 'liwa', 'Locked', 'notes.md', 'todo.txt'];
const MARKDOWN = [{ label: 'Markdown', extensions: ['md'] }];

function openPicker(options: Partial<PickOptions> = {}, setup: Omit<PickerSetup, 'entries'> = {}) {
  return openWith(options, { ...setup, entries: ENTRIES });
}

async function openAt(path: string, options: Partial<PickOptions> = {}) {
  const opened = await openPicker({ startPath: path, ...options });
  await settled(opened.model, path);
  return opened;
}

function listCalls(files: FakeFileService, path: string): number {
  const marker = `"path":${JSON.stringify(path)}`;
  return files.calls.filter(
    (call) => call.method === 'list' && JSON.stringify(call.input).includes(marker),
  ).length;
}

function columnsOf(model: Picker): [string, string][] {
  return model.getState().columns.map((column) => [column.path, column.status]);
}

function columnNames(model: Picker, index: number): string[] | undefined {
  return model.getState().columns[index]?.rows.map((row) => row.entry.name);
}

describe('左栏：常用位置、最近使用、电脑', () => {
  test('打开后带着后台给的个人收藏和位置', async () => {
    const { model } = await openAt(DEV);
    await vi.waitFor(() => expect(model.getState().places).not.toBeNull());
    const places = model.getState().places;
    expect(places?.favorites.map((place) => place.kind)).toEqual(['home', 'desktop', 'downloads']);
    expect(places?.locations.map((place) => place.path)).toEqual(['/']);
  });

  test('确认后这台电脑的最近使用多一个目录：最近的在前，重复的挪到前面，最多 5 个', async () => {
    const memory = createPickerMemory();
    const picks = [HOME, DEV, LIWA, `${DEV}/codex`, `${DEV}/GlassBar`, `${LIWA}/src`, DEV];
    for (const path of picks) {
      const { model } = await openPicker({ startPath: path }, { memory });
      await settled(model, path);
      await model.dispatch('confirm', {});
    }
    const { model } = await openPicker({ startPath: DEV }, { memory });
    expect(model.getState().recents).toEqual([
      { path: DEV, name: 'Developer' },
      { path: `${LIWA}/src`, name: 'src' },
      { path: `${DEV}/GlassBar`, name: 'GlassBar' },
      { path: `${DEV}/codex`, name: 'codex' },
      { path: LIWA, name: 'liwa' },
    ]);
  });

  test('选中一项确认时记的是它；选文件时记的是文件所在的目录；换一台电脑是那台的', async () => {
    const memory = createPickerMemory();
    const directory = await openPicker({ startPath: DEV }, { memory });
    await settled(directory.model, DEV);
    await directory.model.dispatch('click', { path: LIWA, gesture: 'single' });
    await directory.model.dispatch('confirm', {});
    const file = await openPicker({ startPath: DEV, mode: 'file' }, { memory });
    await settled(file.model, DEV);
    await file.model.dispatch('click', { path: `${DEV}/notes.md`, gesture: 'single' });
    await file.model.dispatch('confirm', {});

    const { model } = await openPicker({ startPath: DEV }, { memory });
    expect(model.getState().recents.map((recent) => recent.path)).toEqual([DEV, LIWA]);
    await model.dispatch('switchHost', { hostId: otherHostId });
    expect(model.getState().recents).toEqual([]);
  });

  test('电脑：没有到 host 的连接时是空的；连着两台时都列出来，本机在前', async () => {
    const lone = await openAt(DEV);
    expect(lone.model.getState().hosts).toEqual([]);
    const { model } = await openPicker(
      { startPath: DEV },
      { hosts: fakeHosts([hostId, otherHostId]) },
    );
    expect(model.getState().hosts).toEqual([
      { hostId, isLocal: true, isReachable: true },
      { hostId: otherHostId, isLocal: false, isReachable: true },
    ]);
  });
});

describe('按字母跳', () => {
  test('0.8 秒内连着打的拼起来找，隔久了重新开始；找不到时不动', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('typeAhead', { key: 'l', at: 1000 });
    expect(selected(model)).toEqual([LIWA]);
    await model.dispatch('typeAhead', { key: 'O', at: 1500 });
    expect(selected(model)).toEqual([`${DEV}/Locked`]);
    await model.dispatch('typeAhead', { key: 'g', at: 3000 });
    expect(selected(model)).toEqual([`${DEV}/GlassBar`]);
    await model.dispatch('typeAhead', { key: 'z', at: 3100 });
    expect(selected(model)).toEqual([`${DEV}/GlassBar`]);
  });

  test('只跳到点得中的项：选目录时打 n 不会选中 notes.md', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('typeAhead', { key: 'n', at: 1000 });
    expect(selected(model)).toEqual([]);
  });
});

function clickableFiles(model: Picker): string[] {
  return model
    .getState()
    .rows.filter((row) => row.canClick && row.entry.kind === 'file')
    .map((row) => row.entry.name);
}

describe('换筛选', () => {
  test('默认用第一个筛选；换成所有文件后都点得中，再换回来', async () => {
    const { model } = await openAt(DEV, { mode: 'file', filters: MARKDOWN });
    expect(model.getState().filterIndex).toBe(0);
    expect(clickableFiles(model)).toEqual(['notes.md']);
    await model.dispatch('setFilter', { index: null });
    expect(clickableFiles(model)).toEqual(['notes.md', 'todo.txt']);
    await model.dispatch('setFilter', { index: 0 });
    expect(clickableFiles(model)).toEqual(['notes.md']);
  });

  test('没给筛选时是所有文件', async () => {
    const { model } = await openAt(DEV, { mode: 'file' });
    expect(model.getState().filterIndex).toBeNull();
    expect(clickableFiles(model)).toEqual(['notes.md', 'todo.txt']);
  });
});

describe('导航的补充', () => {
  test('回主目录', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('goToPlace', { kind: 'home' });
    await settled(model, HOME);
    expect(model.getState().back).toEqual([DEV]);
  });

  test('上一级以后选中刚才那个目录', async () => {
    const { model } = await openAt(LIWA);
    await model.dispatch('goUp', {});
    await settled(model, DEV);
    expect(selected(model)).toEqual([LIWA]);
  });

  test('进目录时可以顺带选中里面的一项', async () => {
    const { model } = await openAt(HOME);
    await model.dispatch('enter', { path: DEV, select: `${DEV}/codex` });
    await settled(model, DEV);
    expect(selected(model)).toEqual([`${DEV}/codex`]);
  });

  test('重读当前目录', async () => {
    const { model, files } = await openAt(DEV);
    await model.dispatch('reload', {});
    await settled(model, DEV);
    expect(listCalls(files, DEV)).toBe(2);
    expect(names(model)).toEqual(DEV_NAMES);
  });

  test('从当前目录点进去的读失败了，照样知道上一级是哪个', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('enter', { path: `${DEV}/Locked` });
    const failed = await settled(model, `${DEV}/Locked`);
    expect(failed.listing).toMatchObject({ failure: 'permission-denied', parent: DEV });
  });

  test('打开选中的：目录进去；选文件时能选的文件交出去', async () => {
    const directory = await openAt(DEV);
    await directory.model.dispatch('click', { path: LIWA, gesture: 'single' });
    await directory.model.dispatch('open', {});
    await settled(directory.model, LIWA);

    const file = await openAt(DEV, { mode: 'file' });
    await file.model.dispatch('click', { path: `${DEV}/notes.md`, gesture: 'single' });
    await file.model.dispatch('open', {});
    expect(file.resolved).toEqual([{ hostId, paths: [`${DEV}/notes.md`] }]);
  });

  test('清掉选中', async () => {
    const { model } = await openAt(DEV, { mode: 'files' });
    await model.dispatch('click', { path: `${DEV}/notes.md`, gesture: 'single' });
    await model.dispatch('click', { path: `${DEV}/todo.txt`, gesture: 'toggle' });
    await model.dispatch('clearSelection', {});
    expect(selected(model)).toEqual([]);
  });
});

describe('列表就地展开', () => {
  test('展开一个目录：它里面的项紧跟在它后面、缩进一层；收起就没了', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('setExpanded', { path: LIWA, isExpanded: true });
    await vi.waitFor(() =>
      expect(names(model)).toEqual([
        'codex',
        'GlassBar',
        'liwa',
        'src',
        'README.md',
        'Locked',
        'notes.md',
        'todo.txt',
      ]),
    );
    const src = model.getState().rows.find((row) => row.entry.name === 'src');
    expect(src).toMatchObject({ depth: 1, container: LIWA });
    await model.dispatch('setExpanded', { path: LIWA, isExpanded: false });
    expect(names(model)).toEqual(DEV_NAMES);
  });

  test('键盘：展开选中的目录；在展开出来的项上收起是回到它的上一层那一行，再收起才收', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('click', { path: LIWA, gesture: 'single' });
    await model.dispatch('expand', {});
    await vi.waitFor(() => expect(names(model)).toContain('src'));
    await model.dispatch('moveFocus', { delta: 1, isExtending: false });
    expect(selected(model)).toEqual([`${LIWA}/src`]);
    await model.dispatch('collapse', {});
    expect(selected(model)).toEqual([LIWA]);
    expect(names(model)).toContain('src');
    await model.dispatch('collapse', {});
    expect(names(model)).toEqual(DEV_NAMES);
  });

  test('有过滤词时只筛当前目录这一层；换目录时都收起', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('setExpanded', { path: LIWA, isExpanded: true });
    await vi.waitFor(() => expect(names(model)).toContain('src'));
    await model.dispatch('setQuery', { query: 'li' });
    expect(names(model)).toEqual(['liwa']);
    await model.dispatch('enter', { path: HOME });
    await settled(model, HOME);
    expect(model.getState().expanded).toEqual([]);
  });

  test('选中展开出来的目录，交出去的就是它', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('setExpanded', { path: LIWA, isExpanded: true });
    await vi.waitFor(() => expect(names(model)).toContain('src'));
    await model.dispatch('click', { path: `${LIWA}/src`, gesture: 'single' });
    expect(model.getState().target).toEqual({ paths: [`${LIWA}/src`], isCurrentDirectory: false });
  });
});

describe('分栏', () => {
  test('从当前目录的上一级开始一列一列往右；左边那列标着通向下一列的那一项', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('setView', { view: 'columns' });
    await vi.waitFor(() =>
      expect(columnsOf(model)).toEqual([
        [HOME, 'complete'],
        [DEV, 'complete'],
      ]),
    );
    expect(model.getState().columns[0]?.chosen).toBe(DEV);
    expect(columnNames(model, 0)).toEqual(['Desktop', 'Developer', 'Downloads']);
    expect(columnNames(model, 1)).toEqual(DEV_NAMES);
  });

  test('选中一个目录时右边多一列看它里面；换选文件夹跟着换', async () => {
    const { model } = await openAt(DEV, { mode: 'file' });
    await model.dispatch('setView', { view: 'columns' });
    await model.dispatch('click', { path: LIWA, gesture: 'single' });
    await vi.waitFor(() => expect(columnNames(model, 2)).toEqual(['src', 'README.md']));
    await model.dispatch('click', { path: `${DEV}/codex`, gesture: 'single' });
    await vi.waitFor(() => expect(columnNames(model, 2)).toEqual(['AGENTS.md']));
    await model.dispatch('click', { path: `${DEV}/notes.md`, gesture: 'single' });
    expect(model.getState().columns).toHaveLength(2);
  });

  test('进下一列、选中它的第一项；回上一列、选中刚才那个目录；左边的列都留着', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('setView', { view: 'columns' });
    await model.dispatch('click', { path: LIWA, gesture: 'single' });
    await vi.waitFor(() => expect(columnNames(model, 2)).toEqual(['src', 'README.md']));
    await model.dispatch('enterColumn', {});
    expect(model.getState().listing.path).toBe(LIWA);
    expect(selected(model)).toEqual([`${LIWA}/src`]);
    await vi.waitFor(() =>
      expect(columnsOf(model).map(([path]) => path)).toEqual([HOME, DEV, LIWA, `${LIWA}/src`]),
    );
    await model.dispatch('leaveColumn', {});
    expect(model.getState().listing.path).toBe(DEV);
    expect(selected(model)).toEqual([LIWA]);
    expect(columnsOf(model).map(([path]) => path)).toEqual([HOME, DEV, LIWA]);
  });

  test('右边那一列还没读完就进去：读到了再选中第一项', async () => {
    const { model, files } = await openAt(DEV);
    await model.dispatch('setView', { view: 'columns' });
    await vi.waitFor(() => expect(columnsOf(model)).toHaveLength(2));
    files.setDelay(50);
    await model.dispatch('click', { path: LIWA, gesture: 'single' });
    await model.dispatch('enterColumn', {});
    expect(model.getState().listing.path).toBe(LIWA);
    await settled(model, LIWA);
    expect(selected(model)).toEqual([`${LIWA}/src`]);
  });

  test('进、回已经读过的列不再读一遍', async () => {
    const { model, files } = await openAt(DEV);
    await model.dispatch('setView', { view: 'columns' });
    await model.dispatch('click', { path: LIWA, gesture: 'single' });
    await vi.waitFor(() => expect(columnNames(model, 2)).toEqual(['src', 'README.md']));
    await model.dispatch('enterColumn', {});
    await model.dispatch('leaveColumn', {});
    expect(listCalls(files, LIWA)).toBe(1);
    expect(listCalls(files, DEV)).toBe(1);
  });

  test('点左边一列里的项：换到那一列的目录、选中它', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('setView', { view: 'columns' });
    await vi.waitFor(() =>
      expect(columnsOf(model)).toEqual([
        [HOME, 'complete'],
        [DEV, 'complete'],
      ]),
    );
    await model.dispatch('enter', { path: HOME, select: `${HOME}/Downloads` });
    expect(model.getState().listing).toMatchObject({ path: HOME, status: 'complete' });
    expect(selected(model)).toEqual([`${HOME}/Downloads`]);
  });
});
