import { FS_ICONS_MAX, fsContract } from '@openatelier/sdk';
import { FAKE_ICONS, type FakeFileService } from '@openatelier/testkit';
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { DEV, HOME } from '../models/picker-testing.ts';
import { HUGE, LIWA, option, showAt, showPicker } from './picker-view-testing.tsx';

// 需求 0070：每一项用系统里的真实图标；假后台打开图标时按种类给固定的图
const PNG_URL = 'data:image/png;base64,';
const TAGS = [{ name: '红色', color: 'red', paths: [`${DEV}/notes.md`, LIWA] }] as const;
// 换看法以后要的大图标让它一直在路上，看那一格还空着
const NEVER_ARRIVES_MS = 60_000;
// 一屏 560 高的列表看得见二十来行，上下多画 8 行；远远少于 2 万项
const MAX_SHOWN_ROWS = 80;
// 2 万项要拉 20 页，比 settled 默认等的 1 秒久
const HUGE_LOAD_TIMEOUT_MS = 15_000;

/** 一行（或一格）里真实图标的地址；没有真实图标时是 `null`。 */
function imageOf(name: string): string | null {
  return option(name).element().querySelector('img')?.getAttribute('src') ?? null;
}

/** 一行（或一格）的图标那一块：第一个子元素里装着图标（列表、分栏的行前面有展开的小三角，要跳过它）。 */
function iconBoxOf(name: string): Element {
  const row = option(name).element();
  const image = row.querySelector('img');
  if (image?.parentElement !== null && image?.parentElement !== undefined) {
    return image.parentElement;
  }
  throw new Error(`「${name}」这一行没有真实图标`);
}

function askedSizes(files: FakeFileService): string[] {
  return files.calls
    .filter((call) => call.method === 'icons')
    .map((call) => fsContract.methods.icons.input.parse(call.input).size);
}

describe('真实图标（需求 0070）', () => {
  test('列表每一行前面是系统给的图标，同一种文件同一张图；文件夹是文件夹的图', async () => {
    await showAt(DEV, {}, { hasIcons: true });
    await vi.waitFor(() => expect(imageOf('notes.md')).toBe(PNG_URL + FAKE_ICONS.document));
    expect(imageOf('logo.png')).toBe(PNG_URL + FAKE_ICONS.document);
    expect(imageOf('codex')).toBe(PNG_URL + FAKE_ICONS.folder);
  });

  test('符号链接用系统的图（自带小箭头），不再叠我们的链接角标；没权限的照旧带锁', async () => {
    const entries = {
      [`${DEV}/shortcut`]: { kind: 'symlink', linkTarget: 'file' },
      [`${DEV}/Locked`]: { kind: 'dir', isReadable: false },
    } as const;
    await showAt(DEV, { mode: 'file' }, { entries, hasIcons: true });
    await vi.waitFor(() => expect(imageOf('shortcut')).toBe(PNG_URL + FAKE_ICONS.link));
    expect(iconBoxOf('shortcut').querySelectorAll('svg')).toHaveLength(0);
    expect(iconBoxOf('Locked').querySelectorAll('svg')).toHaveLength(1);
  });

  test('后台给不了图标（不是 Mac）：都用线条图标', async () => {
    const { model } = await showAt(DEV);
    await vi.waitFor(() => expect(model.getState().icons.isAvailable).toBe(false));
    expect(imageOf('notes.md')).toBeNull();
    expect(option('notes.md').element().querySelector('svg')).not.toBeNull();
  });

  test('图标视图要大图标；还在路上时那一格空着，不先出线条图标', async () => {
    const { files } = await showAt(DEV, {}, { hasIcons: true });
    await vi.waitFor(() => expect(imageOf('notes.md')).not.toBeNull());
    files.setDelay(NEVER_ARRIVES_MS);
    await userEvent.keyboard('{Meta>}1{/Meta}');
    await vi.waitFor(() => expect(askedSizes(files)).toContain('large'));
    const tile = option('notes.md').element();
    expect(tile.querySelector('img')).toBeNull();
    expect(tile.querySelector('svg')).toBeNull();
  });

  test('图标视图、分栏的预览：大图标到了就画出来', async () => {
    const { files } = await showAt(DEV, { mode: 'file' }, { hasIcons: true });
    await userEvent.keyboard('{Meta>}1{/Meta}');
    await vi.waitFor(() => expect(imageOf('notes.md')).toBe(PNG_URL + FAKE_ICONS.document));
    await userEvent.keyboard('{Meta>}3{/Meta}');
    await userEvent.click(option('notes.md'));
    await vi.waitFor(() => {
      const images = [...document.querySelectorAll('img')].filter(
        (image) => image.closest('[role="option"]') === null,
      );
      expect(images.map((image) => image.getAttribute('src'))).toEqual([
        PNG_URL + FAKE_ICONS.document,
      ]);
    });
    expect(askedSizes(files)).toContain('large');
  });

  test('搜索结果：这个目录里的、别处的目录都是真实图标', async () => {
    await showAt(DEV, {}, { hasIcons: true });
    await userEvent.fill(page.getByRole('searchbox'), 'code');
    const results = page.getByRole('listbox', { name: '搜索结果' });
    await expect.element(results.getByRole('option', { name: 'vscode' })).toBeVisible();
    await vi.waitFor(() => {
      const images = results
        .getByRole('option')
        .elements()
        .map((row) => row.querySelector('img')?.getAttribute('src'));
      expect(images).toEqual([PNG_URL + FAKE_ICONS.folder, PNG_URL + FAKE_ICONS.folder]);
    });
  });

  test('标签的列表也是真实图标', async () => {
    await showAt(HOME, {}, { tags: TAGS, hasIcons: true });
    await userEvent.click(page.getByRole('button', { name: '红色' }));
    await vi.waitFor(() => expect(imageOf('notes.md')).toBe(PNG_URL + FAKE_ICONS.document));
    expect(imageOf('liwa')).toBe(PNG_URL + FAKE_ICONS.folder);
  });

  test('2 万项的目录只问看得见的那几十行，一批不超过 200 项', async () => {
    const { model, files } = await showPicker(
      { startPath: HUGE, mode: 'files' },
      { hasIcons: true },
    );
    await vi.waitFor(
      () => expect(model.getState().listing.status).toBe('complete'),
      HUGE_LOAD_TIMEOUT_MS,
    );
    await vi.waitFor(() => expect(imageOf('file-1.txt')).not.toBeNull());
    const batches = files.calls
      .filter((call) => call.method === 'icons')
      .map((call) => fsContract.methods.icons.input.parse(call.input).paths.length);
    expect(Math.max(...batches)).toBeLessThanOrEqual(FS_ICONS_MAX);
    expect(batches.reduce((total, count) => total + count, 0)).toBeLessThan(MAX_SHOWN_ROWS);
  });
});
