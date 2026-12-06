// 选择器动盘上东西的命令（需求 0047）：新建、改名、剪贴板和粘贴、制作副本、移到废纸篓、立即删除、在访达中显示
import type { FakeEntrySpec } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { createPickerMemory } from './picker-memory.ts';
import { DEV, HOME, names, openPicker, selected, settled } from './picker-testing.ts';

const COPY_WORD = '副本';
const LIWA = `${DEV}/liwa`;
const NOTES = `${DEV}/notes.md`;
const ENTRIES: Readonly<Record<string, FakeEntrySpec>> = {
  [`${LIWA}/README.md`]: 'file',
  [`${LIWA}/notes.md`]: 'file',
  [`${DEV}/codex`]: 'dir',
  [NOTES]: 'file',
  [`${HOME}/Desktop/todo.txt`]: 'file',
  [`${HOME}/Documents`]: 'dir',
};

async function openAt(
  path: string,
  setup: { memory?: ReturnType<typeof createPickerMemory> } = {},
) {
  const opened = await openPicker(
    { startPath: path, mode: 'files' },
    { entries: ENTRIES, ...setup },
  );
  await settled(opened.model, path);
  return opened;
}

describe('新建', () => {
  test('新建文件夹、新建文件：建在当前目录里、选中它', async () => {
    const { model } = await openAt(DEV);
    expect(await model.dispatch('createItem', { kind: 'folder', name: ' quartz ' })).toEqual({
      status: 'done',
      path: `${DEV}/quartz`,
    });
    expect(await model.dispatch('createItem', { kind: 'file', name: '未命名.md' })).toEqual({
      status: 'done',
      path: `${DEV}/未命名.md`,
    });
    expect(names(model)).toEqual(['codex', 'liwa', 'quartz', 'notes.md', '未命名.md']);
    expect(selected(model)).toEqual([`${DEV}/未命名.md`]);
    expect(model.getState().rows.find((row) => row.entry.name === '未命名.md')?.entry.kind).toBe(
      'file',
    );
  });

  test('名字不能用、重名都不建，说明原因', async () => {
    const { model, files } = await openAt(DEV);
    expect(await model.dispatch('createItem', { kind: 'file', name: '  ' })).toEqual({
      status: 'rejected',
      reason: 'empty',
    });
    expect(await model.dispatch('createItem', { kind: 'file', name: 'a/b.md' })).toEqual({
      status: 'rejected',
      reason: 'invalid-character',
    });
    expect(await model.dispatch('createItem', { kind: 'folder', name: 'liwa' })).toEqual({
      status: 'rejected',
      reason: 'taken',
    });
    expect(
      files.calls.filter((call) => call.method !== 'list' && call.method !== 'places'),
    ).toEqual([]);
  });
});

describe('重命名', () => {
  test('改好后目录里是新名字、还选着它', async () => {
    const { model } = await openAt(DEV);
    expect(await model.dispatch('rename', { path: NOTES, name: 'ideas.md' })).toEqual({
      status: 'done',
      path: `${DEV}/ideas.md`,
    });
    expect(names(model)).toEqual(['codex', 'liwa', 'ideas.md']);
    expect(selected(model)).toEqual([`${DEV}/ideas.md`]);
  });

  test('没变、空的不发请求；重名、带 / 的不改', async () => {
    const { model, files } = await openAt(DEV);
    expect(await model.dispatch('rename', { path: NOTES, name: 'notes.md' })).toEqual({
      status: 'unchanged',
    });
    expect(await model.dispatch('rename', { path: NOTES, name: '   ' })).toEqual({
      status: 'unchanged',
    });
    expect(await model.dispatch('rename', { path: NOTES, name: 'liwa' })).toEqual({
      status: 'rejected',
      reason: 'taken',
    });
    expect(await model.dispatch('rename', { path: NOTES, name: 'a:b' })).toEqual({
      status: 'rejected',
      reason: 'invalid-character',
    });
    expect(files.calls.filter((call) => call.method === 'move')).toEqual([]);
  });
});

describe('拷贝、剪切、粘贴', () => {
  test('拷贝了贴到别的目录：那边多一份、选中它，原来的还在，剪贴板还留着', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('copyItems', { paths: [NOTES], mode: 'copy' });
    await model.dispatch('enter', { path: `${DEV}/codex` });
    await settled(model, `${DEV}/codex`);
    expect(await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD })).toEqual({
      status: 'done',
      count: 1,
    });
    expect(names(model)).toEqual(['notes.md']);
    expect(selected(model)).toEqual([`${DEV}/codex/notes.md`]);
    expect(model.getState().clipboard?.items.map((item) => item.path)).toEqual([NOTES]);
    await model.dispatch('goBack', {});
    await settled(model, DEV);
    expect(names(model)).toContain('notes.md');
  });

  test('剪切了贴到别的目录：挪过来，原来的地方没有了，剪贴板清空', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('copyItems', { paths: [NOTES], mode: 'cut' });
    expect(model.getState().clipboard?.mode).toBe('cut');
    await model.dispatch('enter', { path: `${DEV}/codex` });
    await settled(model, `${DEV}/codex`);
    await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD });
    expect(names(model)).toEqual(['notes.md']);
    expect(model.getState().clipboard).toBeNull();
    await model.dispatch('goUp', {});
    await settled(model, DEV);
    expect(names(model)).toEqual(['codex', 'liwa']);
  });

  test('分栏里挪走的那一项，它原来那一列里也没有了', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('setView', { view: 'columns' });
    await model.dispatch('copyItems', { paths: [NOTES], mode: 'cut' });
    await model.dispatch('enter', { path: `${DEV}/codex` });
    await settled(model, `${DEV}/codex`);
    await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD });
    await vi.waitFor(() => {
      const parentColumn = model.getState().columns.find((column) => column.path === DEV);
      expect(parentColumn?.status).toBe('complete');
      expect(parentColumn?.rows.map((row) => row.entry.name)).toEqual(['codex', 'liwa']);
    });
  });

  test('拷贝的 ⌥⌘V 也是挪过来', async () => {
    const { model, files } = await openAt(DEV);
    await model.dispatch('copyItems', { paths: [NOTES], mode: 'copy' });
    await model.dispatch('enter', { path: `${DEV}/codex` });
    await settled(model, `${DEV}/codex`);
    await model.dispatch('paste', { shouldMove: true, copyWord: COPY_WORD });
    expect(files.calls.filter((call) => call.method === 'move')).toHaveLength(1);
    expect(model.getState().clipboard).toBeNull();
  });

  test('拷贝的贴回原来的目录叫「名字 副本」；剪切的贴回原来的目录不动', async () => {
    const { model, files } = await openAt(DEV);
    await model.dispatch('copyItems', { paths: [NOTES], mode: 'copy' });
    await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD });
    await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD });
    expect(names(model)).toEqual(['codex', 'liwa', 'notes 副本 2.md', 'notes 副本.md', 'notes.md']);
    await model.dispatch('copyItems', { paths: [NOTES], mode: 'cut' });
    expect(await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD })).toEqual({
      status: 'done',
      count: 0,
    });
    expect(files.calls.filter((call) => call.method === 'move')).toEqual([]);
    expect(model.getState().clipboard?.mode).toBe('cut');
  });

  test('那边有同名的：先停下来问；保留两者叫「名字 2」，替换就换掉，停止就不贴', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('copyItems', { paths: [NOTES], mode: 'copy' });
    await model.dispatch('enter', { path: LIWA });
    await settled(model, LIWA);
    expect(await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD })).toEqual({
      status: 'conflict',
    });
    expect(model.getState().conflict).toEqual({ name: 'notes.md' });
    expect(await model.dispatch('resolveConflict', { choice: 'keepBoth' })).toEqual({
      status: 'done',
      count: 1,
    });
    expect(model.getState().conflict).toBeNull();
    expect(names(model)).toEqual(['notes 2.md', 'notes.md', 'README.md']);

    await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD });
    expect(await model.dispatch('resolveConflict', { choice: 'replace' })).toEqual({
      status: 'done',
      count: 1,
    });
    expect(names(model)).toEqual(['notes 2.md', 'notes.md', 'README.md']);

    await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD });
    expect(await model.dispatch('resolveConflict', { choice: 'stop' })).toEqual({
      status: 'done',
      count: 0,
    });
    expect(model.getState().conflict).toBeNull();
    expect(model.getState().busy).toBeNull();
  });

  test('几项一起贴：一项一项问，停止以后后面的都不贴', async () => {
    const { model, files } = await openAt(LIWA);
    await model.dispatch('copyItems', {
      paths: [`${LIWA}/notes.md`, `${LIWA}/README.md`],
      mode: 'copy',
    });
    await model.dispatch('goUp', {});
    await settled(model, DEV);
    expect(await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD })).toEqual({
      status: 'conflict',
    });
    await model.dispatch('resolveConflict', { choice: 'stop' });
    expect(names(model)).toEqual(['codex', 'liwa', 'notes.md']);
    expect(files.calls.filter((call) => call.method === 'copy')).toHaveLength(1);
  });

  test('剪贴板记在选择器的记忆里：关了再开还能贴；空着时粘贴不做事', async () => {
    const memory = createPickerMemory();
    const first = await openAt(DEV, { memory });
    expect(await first.model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD })).toEqual(
      { status: 'skipped' },
    );
    await first.model.dispatch('copyItems', { paths: [NOTES], mode: 'copy' });
    const second = await openAt(`${DEV}/codex`, { memory });
    expect(second.model.getState().clipboard?.items.map((item) => item.name)).toEqual(['notes.md']);
  });

  test('源头不在了：贴不了，说明是哪一项、为什么', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('copyItems', { paths: [NOTES], mode: 'copy' });
    await model.dispatch('remove', { paths: [NOTES] });
    await model.dispatch('enter', { path: `${DEV}/codex` });
    await settled(model, `${DEV}/codex`);
    expect(await model.dispatch('paste', { shouldMove: false, copyWord: COPY_WORD })).toEqual({
      status: 'failed',
      reason: 'not-found',
      name: 'notes.md',
    });
    expect(model.getState().busy).toBeNull();
  });
});

describe('制作副本', () => {
  test('在同一个目录里拷一份叫「名字 副本」，选中它', async () => {
    const { model } = await openAt(DEV);
    expect(
      await model.dispatch('duplicate', { paths: [NOTES, LIWA], copyWord: COPY_WORD }),
    ).toEqual({ status: 'done', count: 2 });
    expect(names(model)).toEqual(['codex', 'liwa', 'liwa 副本', 'notes 副本.md', 'notes.md']);
    expect(selected(model).toSorted()).toEqual([`${DEV}/liwa 副本`, `${DEV}/notes 副本.md`]);
  });
});

describe('删除', () => {
  test('移到废纸篓：目录里没有了，进了废纸篓，不再选着它', async () => {
    const { model, files } = await openAt(DEV);
    await model.dispatch('click', { path: NOTES, gesture: 'single' });
    expect(await model.dispatch('trash', { paths: [NOTES] })).toEqual({ status: 'done', count: 1 });
    expect(names(model)).toEqual(['codex', 'liwa']);
    expect(files.trashed).toEqual([NOTES]);
    expect(selected(model)).toEqual([]);
  });

  test('立即删除：目录里没有了，没进废纸篓', async () => {
    const { model, files } = await openAt(DEV);
    expect(await model.dispatch('remove', { paths: [NOTES, LIWA] })).toEqual({
      status: 'done',
      count: 2,
    });
    expect(names(model)).toEqual(['codex']);
    expect(files.trashed).toEqual([]);
  });

  test('主目录这样的地方删不了：东西不动，说明原因', async () => {
    const { model } = await openPicker({ startPath: '/data' }, { entries: ENTRIES });
    await settled(model, '/data');
    expect(await model.dispatch('trash', { paths: [HOME] })).toEqual({
      status: 'failed',
      reason: 'invalid',
      name: 'tester',
    });
    expect(names(model)).toEqual(['tester']);
    expect(model.getState().busy).toBeNull();
  });
});

describe('在访达中显示、去常用位置', () => {
  test('在访达中显示交给后台', async () => {
    const { model, files } = await openAt(DEV);
    expect(await model.dispatch('reveal', { path: NOTES })).toEqual({ status: 'done', count: 1 });
    expect(files.revealed).toEqual([NOTES]);
  });

  test('去桌面、文稿；这台电脑上没有的（下载）不动', async () => {
    const { model } = await openAt(DEV);
    await model.dispatch('goToPlace', { kind: 'desktop' });
    await settled(model, `${HOME}/Desktop`);
    await model.dispatch('goToPlace', { kind: 'documents' });
    await settled(model, `${HOME}/Documents`);
    await model.dispatch('goToPlace', { kind: 'downloads' });
    expect(model.getState().listing.path).toBe(`${HOME}/Documents`);
    await model.dispatch('goToPlace', { kind: 'home' });
    await settled(model, HOME);
  });
});
