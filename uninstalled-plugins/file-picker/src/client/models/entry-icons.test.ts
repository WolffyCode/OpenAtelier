import { FS_ICONS_MAX, fsContract } from '@openatelier/sdk';
import { FAKE_ICONS, manyFiles, type FakeFileService } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { DEV, openPicker, otherHostId, settled, type Picker } from './picker-testing.ts';

const NOTES = `${DEV}/notes.md`;
const README = `${DEV}/README.md`;
const LIWA = `${DEV}/liwa`;
const ENTRIES = { [NOTES]: 'file', [README]: 'file', [LIWA]: 'dir' } as const;
const PNG_URL = 'data:image/png;base64,';
// 慢一点的假后台：一批还在路上时，视图又报了别的
const SLOW_MS = 30;

async function openWithIcons(setup: { readonly delayMs?: number } = {}) {
  const opened = await openPicker(
    { startPath: DEV },
    { entries: ENTRIES, hasIcons: true, ...setup },
  );
  await settled(opened.model, DEV);
  return opened;
}

/** 问过的每一批：哪一档、哪些路径。 */
function iconCalls(files: FakeFileService) {
  return files.calls
    .filter((call) => call.method === 'icons')
    .map((call) => fsContract.methods.icons.input.parse(call.input));
}

async function iconsSettled(model: Picker, files: FakeFileService) {
  await vi.waitFor(() => {
    expect(files.calls.filter((call) => call.outcome === 'pending')).toEqual([]);
  });
  return model.getState().icons;
}

describe('真实图标（需求 0070）', () => {
  test('视图报上画着的项，一批问齐；每一项记成图的地址，同一种文件用同一张图', async () => {
    const { model, files } = await openWithIcons();
    await model.dispatch('showIcons', {
      slot: 'list',
      size: 'small',
      paths: [NOTES, LIWA, README],
    });
    const icons = await iconsSettled(model, files);
    expect(iconCalls(files)).toEqual([{ paths: [NOTES, LIWA, README], size: 'small' }]);
    expect(icons.small.get(NOTES)).toBe(PNG_URL + FAKE_ICONS.document);
    expect(icons.small.get(README)).toBe(PNG_URL + FAKE_ICONS.document);
    expect(icons.small.get(LIWA)).toBe(PNG_URL + FAKE_ICONS.folder);
    expect(icons.large.size).toBe(0);
  });

  test('问过的不再问，只问缺的；两档分开记', async () => {
    const { model, files } = await openWithIcons();
    await model.dispatch('showIcons', { slot: 'list', size: 'small', paths: [NOTES] });
    await iconsSettled(model, files);
    await model.dispatch('showIcons', { slot: 'list', size: 'small', paths: [NOTES, README] });
    await model.dispatch('showIcons', { slot: 'preview', size: 'large', paths: [NOTES] });
    await iconsSettled(model, files);
    expect(iconCalls(files)).toEqual([
      { paths: [NOTES], size: 'small' },
      { paths: [README], size: 'small' },
      { paths: [NOTES], size: 'large' },
    ]);
  });

  test('一次最多问 200 项，同一档同时只有一批；问完再问还缺的', async () => {
    const entries = manyFiles(DEV, FS_ICONS_MAX * 2 + 1);
    const { model, files } = await openPicker({ startPath: DEV }, { entries, hasIcons: true });
    await settled(model, DEV);
    const paths = Object.keys(entries);
    await model.dispatch('showIcons', { slot: 'list', size: 'small', paths });
    const icons = await iconsSettled(model, files);
    expect(iconCalls(files).map((call) => call.paths.length)).toEqual([
      FS_ICONS_MAX,
      FS_ICONS_MAX,
      1,
    ]);
    expect(icons.small.size).toBe(paths.length);
  });

  test('几处视图的合起来问；一处报空（不画了）以后，它还没问到的不再问', async () => {
    const { model, files } = await openWithIcons({ delayMs: SLOW_MS });
    await model.dispatch('showIcons', { slot: 'list', size: 'small', paths: [NOTES] });
    await model.dispatch('showIcons', { slot: 'column', size: 'small', paths: [README] });
    await model.dispatch('showIcons', { slot: 'search', size: 'small', paths: [LIWA] });
    await model.dispatch('showIcons', { slot: 'search', size: 'small', paths: [] });
    await iconsSettled(model, files);
    expect(iconCalls(files)).toEqual([
      { paths: [NOTES], size: 'small' },
      { paths: [README], size: 'small' },
    ]);
  });

  test('后台给不了图标（不是 Mac）：标明，之后不再问，界面都用线条图标', async () => {
    const { model, files } = await openPicker({ startPath: DEV }, { entries: ENTRIES });
    await settled(model, DEV);
    await model.dispatch('showIcons', { slot: 'list', size: 'small', paths: [NOTES] });
    const icons = await iconsSettled(model, files);
    expect(icons.isAvailable).toBe(false);
    await model.dispatch('showIcons', { slot: 'list', size: 'large', paths: [README] });
    await iconsSettled(model, files);
    expect(iconCalls(files)).toHaveLength(1);
  });

  test('一批没拿到：这一批记成没有图（用线条图标），不重试，别的照常', async () => {
    const { model, files } = await openWithIcons();
    files.failWith('icons', 'TIMEOUT');
    await model.dispatch('showIcons', { slot: 'list', size: 'small', paths: [NOTES] });
    await iconsSettled(model, files);
    files.failWith('icons', null);
    await model.dispatch('showIcons', { slot: 'list', size: 'small', paths: [NOTES, README] });
    const icons = await iconsSettled(model, files);
    expect(icons.isAvailable).toBe(true);
    expect(icons.small.get(NOTES)).toBeNull();
    expect(icons.small.get(README)).toBe(PNG_URL + FAKE_ICONS.document);
    expect(iconCalls(files).map((call) => call.paths)).toEqual([[NOTES], [README]]);
  });

  test('换一台电脑：记下的图标清掉，在路上的那一批不再记', async () => {
    const { model, files } = await openWithIcons({ delayMs: SLOW_MS });
    await model.dispatch('showIcons', { slot: 'list', size: 'small', paths: [NOTES] });
    await model.dispatch('switchHost', { hostId: otherHostId });
    await iconsSettled(model, files);
    const icons = model.getState().icons;
    expect([icons.isAvailable, icons.small.size, icons.large.size]).toEqual([true, 0, 0]);
  });
});
