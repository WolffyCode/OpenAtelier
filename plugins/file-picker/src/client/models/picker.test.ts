import { hostIdSchema, type OverlayService, type PickOptions } from '@openatelier/sdk';
import { createFakeFileService, createTestModel, manyFiles } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { createPickerMemory, type PickerMemory } from './picker-memory.ts';
import { createPickerModel } from './picker.ts';

const hostId = hostIdSchema.parse('host-a');
const otherHostId = hostIdSchema.parse('host-b');
const HOME = '/data/tester';
const DEV = `${HOME}/Developer`;
const ALREADY_ADDED = { 'zh-CN': '已在这棵树里', en: 'Already in this tree' };

const ENTRIES = {
  [`${DEV}/quartz/README.md`]: 'file',
  [`${DEV}/liwa`]: 'dir',
  [`${DEV}/codex`]: 'dir',
  [`${DEV}/notes.md`]: 'file',
  [`${DEV}/todo.txt`]: 'file',
  [`${DEV}/.cache`]: 'dir',
  [`${DEV}/Locked`]: { kind: 'dir', isReadable: false },
  [`${HOME}/Library`]: { kind: 'dir', listError: 'TIMEOUT' },
} as const;

/** 假的弹层服务：记下模型交回的结果和取消。 */
function recordOverlays() {
  const resolved: unknown[] = [];
  const cancels: string[] = [];
  const overlays: OverlayService = {
    register: () => () => Promise.resolve(),
    open: () => Promise.resolve(null),
    resolve: (result) => {
      resolved.push(result);
    },
    cancel: () => {
      cancels.push('cancel');
    },
  };
  return { overlays, resolved, cancels };
}

async function openPicker(
  options: Partial<PickOptions> = {},
  setup: { readonly memory?: PickerMemory; readonly delayMs?: number } = {},
) {
  const files = createFakeFileService({
    hostId,
    home: HOME,
    entries: { ...ENTRIES, ...manyFiles('/big', 5000) },
    delayMs: setup.delayMs ?? 0,
  });
  const recorded = recordOverlays();
  const memory = setup.memory ?? createPickerMemory();
  const params: PickOptions = {
    hostId,
    mode: 'directory',
    title: '添加项目',
    confirmLabel: '添加',
    ...options,
  };
  const model = await createTestModel(createPickerModel(memory), params, {
    fs: files.proxy,
    overlays: recorded.overlays,
  });
  return { model, files, memory, ...recorded };
}

type Picker = Awaited<ReturnType<typeof openPicker>>['model'];

async function settled(model: Picker, path?: string) {
  await vi.waitFor(() => {
    const { listing } = model.getState();
    expect(['complete', 'failed']).toContain(listing.status);
    expect(listing.path).toBe(path ?? listing.path);
  });
  return model.getState();
}

function names(model: Picker): string[] {
  return model.getState().rows.map((row) => row.entry.name);
}

describe('打开时从哪开始', () => {
  test('给了 startPath 就进它', async () => {
    const { model } = await openPicker({ startPath: DEV });
    const state = await settled(model, DEV);
    expect(names(model)).toEqual(['codex', 'liwa', 'Locked', 'quartz', 'notes.md', 'todo.txt']);
    expect(state.listing.parent).toBe(HOME);
  });

  test('都没给时进主目录（常用位置里的个人目录）', async () => {
    const { model } = await openPicker();
    expect(model.getState().listing.status).not.toBe('complete');
    await settled(model, HOME);
    expect(names(model)).toEqual(['Developer', 'Library']);
  });

  test('同一个 rememberKey、同一台电脑上次停在哪就从哪开始；换个 key 或电脑不算', async () => {
    const memory = createPickerMemory();
    const first = await openPicker({ rememberKey: 'tree', startPath: HOME }, { memory });
    await settled(first.model, HOME);
    await first.model.dispatch('enter', { path: `${DEV}/liwa` });
    await settled(first.model, `${DEV}/liwa`);
    await first.model.dispatch('confirm', {});

    const again = await openPicker({ rememberKey: 'tree', startPath: HOME }, { memory });
    await settled(again.model, `${DEV}/liwa`);
    const otherKey = await openPicker({ rememberKey: 'skills', startPath: HOME }, { memory });
    await settled(otherKey.model, HOME);
    expect(memory.lastDirectory({ hostId: otherHostId, rememberKey: 'tree' })).toBeUndefined();
  });
});

describe('读目录', () => {
  test('先出第一页再拉完剩下的', async () => {
    const { model, files } = await openPicker({ startPath: '/big' }, { delayMs: 5 });
    const seen: number[] = [];
    model.subscribe(() => {
      const { listing } = model.getState();
      if (listing.status === 'partial' || listing.status === 'complete') {
        seen.push(listing.entries.length);
      }
    });
    await settled(model, '/big');
    expect(seen[0]).toBe(200);
    expect(seen.at(-1)).toBe(5000);
    expect(model.getState().rows).toHaveLength(5000);
    const lists = files.calls.filter((call) => call.method === 'list');
    expect(lists).toHaveLength(6);
  });

  test('换目录时取消上一次还没读完的：读请求带着取消信号停下', async () => {
    const { model, files } = await openPicker({ startPath: HOME }, { delayMs: 30 });
    await settled(model, HOME);
    await model.dispatch('enter', { path: '/big' });
    await model.dispatch('enter', { path: DEV });
    await settled(model, DEV);
    const bigCalls = files.calls.filter(
      (call) => call.method === 'list' && JSON.stringify(call.input).includes('"/big"'),
    );
    expect(bigCalls.map((call) => call.outcome)).toEqual(['canceled']);
    expect(names(model)).toContain('liwa');
  });

  test('读失败时写明是哪种，弹层不关，主按钮不可点', async () => {
    const { model, resolved, cancels } = await openPicker({ startPath: '/nowhere' });
    expect((await settled(model)).listing.failure).toBe('not-found');
    await model.dispatch('enter', { path: `${DEV}/Locked` });
    expect((await settled(model, `${DEV}/Locked`)).listing.failure).toBe('permission-denied');
    await model.dispatch('enter', { path: `${HOME}/Library` });
    const timedOut = await settled(model, `${HOME}/Library`);
    expect(timedOut.listing.failure).toBe('timeout');
    expect(timedOut.target.blocker?.kind).toBe('unreadable');
    expect(await model.dispatch('confirm', {})).toEqual({ status: 'blocked' });
    expect(resolved).toEqual([]);
    expect(cancels).toEqual([]);
  });
});

describe('导航', () => {
  test('进入、上一级、返回、前进', async () => {
    const { model } = await openPicker({ startPath: HOME });
    await settled(model, HOME);
    await model.dispatch('enter', { path: DEV });
    await settled(model, DEV);
    await model.dispatch('enter', { path: `${DEV}/quartz` });
    await settled(model, `${DEV}/quartz`);
    await model.dispatch('goUp', {});
    await settled(model, DEV);
    expect(model.getState().back).toEqual([HOME, DEV, `${DEV}/quartz`]);
    await model.dispatch('goBack', {});
    await settled(model, `${DEV}/quartz`);
    await model.dispatch('goBack', {});
    await settled(model, DEV);
    expect(model.getState().forward).toEqual([`${DEV}/quartz`, DEV]);
    await model.dispatch('goForward', {});
    await settled(model, `${DEV}/quartz`);
    expect(model.getState().forward).toEqual([DEV]);
  });

  test('换目录时清掉选中和过滤词；根目录没有上一级', async () => {
    const { model } = await openPicker({ startPath: DEV });
    await settled(model, DEV);
    await model.dispatch('click', { path: `${DEV}/liwa`, gesture: 'single' });
    await model.dispatch('setQuery', { query: 'li' });
    await model.dispatch('enter', { path: '/' });
    const root = await settled(model, '/');
    expect(root.selection.selected.size).toBe(0);
    expect(root.query).toBe('');
    await model.dispatch('goUp', {});
    expect(model.getState().listing.path).toBe('/');
  });
});

describe('选中', () => {
  test('选目录：点目录选中它，点文件不做事；方向键移动', async () => {
    const { model } = await openPicker({ startPath: DEV });
    await settled(model, DEV);
    await model.dispatch('click', { path: `${DEV}/notes.md`, gesture: 'single' });
    expect(model.getState().selection.selected.size).toBe(0);
    await model.dispatch('click', { path: `${DEV}/liwa`, gesture: 'single' });
    expect([...model.getState().selection.selected]).toEqual([`${DEV}/liwa`]);
    await model.dispatch('moveFocus', { delta: 1, isExtending: false });
    expect([...model.getState().selection.selected]).toEqual([`${DEV}/Locked`]);
    // 选目录不能多选：⌘ 点当普通的点
    await model.dispatch('click', { path: `${DEV}/codex`, gesture: 'toggle' });
    expect([...model.getState().selection.selected]).toEqual([`${DEV}/codex`]);
  });

  test('选多个文件：⌘ 点加上去掉、⇧ 点连选只选得上文件、⇧ 方向键扩选', async () => {
    const { model } = await openPicker({ startPath: DEV, mode: 'files' });
    await settled(model, DEV);
    await model.dispatch('click', { path: `${DEV}/notes.md`, gesture: 'single' });
    await model.dispatch('click', { path: `${DEV}/todo.txt`, gesture: 'toggle' });
    expect([...model.getState().selection.selected]).toEqual([
      `${DEV}/notes.md`,
      `${DEV}/todo.txt`,
    ]);
    await model.dispatch('click', { path: `${DEV}/codex`, gesture: 'single' });
    await model.dispatch('click', { path: `${DEV}/todo.txt`, gesture: 'range' });
    expect([...model.getState().selection.selected]).toEqual([
      `${DEV}/notes.md`,
      `${DEV}/todo.txt`,
    ]);
    await model.dispatch('click', { path: `${DEV}/notes.md`, gesture: 'single' });
    await model.dispatch('moveFocus', { delta: 1, isExtending: true });
    expect(model.getState().target.paths).toEqual([`${DEV}/notes.md`, `${DEV}/todo.txt`]);
  });
});

describe('列表：排序、过滤、看法', () => {
  test('按过滤词筛当前目录，给出命中的那一段；同一份目录、同样的设置只排一次', async () => {
    const { model } = await openPicker({ startPath: DEV });
    await settled(model, DEV);
    const sorted = model.getState().rows;
    await model.dispatch('setQuery', { query: 'LI' });
    expect(model.getState().rows.map((row) => [row.entry.name, row.hit])).toEqual([
      ['liwa', { start: 0, end: 2 }],
    ]);
    await model.dispatch('setQuery', { query: '' });
    expect(model.getState().rows).toBe(sorted);
  });

  test('改排序、显示隐藏文件、换看法；全局记住，下次打开照这个来', async () => {
    const memory = createPickerMemory();
    const { model } = await openPicker({ startPath: DEV }, { memory });
    await settled(model, DEV);
    await model.dispatch('setOrder', { order: { by: 'name', dir: 'desc' } });
    expect(names(model)).toEqual(['quartz', 'Locked', 'liwa', 'codex', 'todo.txt', 'notes.md']);
    await model.dispatch('setShowHidden', { shouldShowHidden: true });
    expect(names(model)).toContain('.cache');
    await model.dispatch('setView', { view: 'icons' });

    const next = await openPicker({ startPath: DEV }, { memory });
    await settled(next.model, DEV);
    expect(next.model.getState()).toMatchObject({
      view: 'icons',
      order: { by: 'name', dir: 'desc' },
      shouldShowHidden: true,
    });
  });

  test('按 filters 筛扩展名：不合的文件看得见、点不中；选目录时不看筛选', async () => {
    const { model } = await openPicker({
      startPath: DEV,
      mode: 'file',
      filters: [{ label: 'Markdown', extensions: ['md'] }],
    });
    await settled(model, DEV);
    const clickable = model.getState().rows.filter((row) => row.canClick);
    expect(clickable.map((row) => row.entry.name)).toEqual([
      'codex',
      'liwa',
      'Locked',
      'quartz',
      'notes.md',
    ]);
    expect(names(model)).toContain('todo.txt');
  });
});

describe('能不能选、交出去什么', () => {
  test('什么都没选时交出去的是当前目录；确认时交回结果、记下停在哪', async () => {
    const memory = createPickerMemory();
    const { model, resolved } = await openPicker(
      { startPath: DEV, rememberKey: 'tree' },
      { memory },
    );
    await settled(model, DEV);
    expect(model.getState().target).toEqual({ paths: [DEV], isCurrentDirectory: true });
    expect(await model.dispatch('confirm', {})).toEqual({ status: 'confirmed' });
    expect(resolved).toEqual([{ hostId, paths: [DEV] }]);
    expect(memory.lastDirectory({ hostId, rememberKey: 'tree' })).toBe(DEV);
  });

  test('disabled 里的路径看得见、点得开、不能选：主按钮不可点，写明原因，确认不做事', async () => {
    const { model, resolved } = await openPicker({
      startPath: DEV,
      disabled: [{ hostId, path: `${DEV}/liwa`, reason: ALREADY_ADDED }],
    });
    await settled(model, DEV);
    const liwa = model.getState().rows.find((row) => row.entry.name === 'liwa');
    expect(liwa).toMatchObject({ canClick: true, disabledReason: ALREADY_ADDED });
    await model.dispatch('click', { path: `${DEV}/liwa`, gesture: 'single' });
    expect(model.getState().target.blocker).toEqual({
      kind: 'disabled',
      name: 'liwa',
      reason: ALREADY_ADDED,
    });
    expect(await model.dispatch('confirm', {})).toEqual({ status: 'blocked' });
    expect(resolved).toEqual([]);
    await model.dispatch('enter', { path: `${DEV}/liwa` });
    await settled(model, `${DEV}/liwa`);
  });

  test('没权限的目录能选中，主按钮不可点；别台电脑上的同一路径不算标过的', async () => {
    const { model } = await openPicker({
      startPath: DEV,
      disabled: [{ hostId: otherHostId, path: `${DEV}/codex`, reason: ALREADY_ADDED }],
    });
    await settled(model, DEV);
    await model.dispatch('click', { path: `${DEV}/Locked`, gesture: 'single' });
    expect(model.getState().target.blocker).toEqual({ kind: 'unreadable', name: 'Locked' });
    await model.dispatch('click', { path: `${DEV}/codex`, gesture: 'single' });
    expect(model.getState().target).toEqual({ paths: [`${DEV}/codex`], isCurrentDirectory: false });
  });

  test('取消交给弹层服务', async () => {
    const { model, cancels } = await openPicker({ startPath: DEV });
    await model.dispatch('cancel', {});
    expect(cancels).toEqual(['cancel']);
  });
});

describe('新建文件夹、换电脑', () => {
  test('允许时建在当前目录并选中它；名字不能用、重名都不建；不允许时不建', async () => {
    const { model } = await openPicker({ startPath: DEV, allowCreateFolder: true });
    await settled(model, DEV);
    expect(await model.dispatch('createFolder', { name: ' 新项目 ' })).toEqual({
      status: 'created',
      path: `${DEV}/新项目`,
    });
    expect(names(model)).toContain('新项目');
    expect(model.getState().target.paths).toEqual([`${DEV}/新项目`]);
    expect(await model.dispatch('createFolder', { name: '新项目' })).toEqual({
      status: 'rejected',
      reason: 'taken',
    });
    expect(await model.dispatch('createFolder', { name: 'a/b' })).toEqual({
      status: 'rejected',
      reason: 'invalid-character',
    });

    const locked = await openPicker({ startPath: DEV });
    await settled(locked.model, DEV);
    expect(await locked.model.dispatch('createFolder', { name: '新项目' })).toEqual({
      status: 'rejected',
      reason: 'not-allowed',
    });
  });

  test('lockHost 时换电脑不做事；不锁时换过去、从那台的起点读', async () => {
    const locked = await openPicker({ startPath: DEV, lockHost: true });
    expect(await locked.model.dispatch('switchHost', { hostId: otherHostId })).toEqual({
      status: 'locked',
    });
    expect(locked.model.getState().hostId).toBe(hostId);

    const free = await openPicker({ startPath: DEV });
    await settled(free.model, DEV);
    expect(await free.model.dispatch('switchHost', { hostId: otherHostId })).toEqual({
      status: 'switched',
    });
    // 假服务只认 host-a：换到 host-b 读不到，写明连不上
    const state = await settled(free.model);
    expect(state.hostId).toBe(otherHostId);
    expect(state.listing.failure).toBe('unavailable');
  });
});
