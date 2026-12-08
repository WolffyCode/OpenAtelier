import { RemoteError } from '@openatelier/sdk';
import { afterEach, expect, test, vi } from 'vitest';
import { createBrowserClipboard, hasBrowserClipboard, browserPlatform } from './clipboard.ts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('调用时立即发起原生写入，原文不变，系统完成后才完成', async () => {
  const complete = Promise.withResolvers<void>();
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockReturnValue(complete.promise);
  const clipboard = createBrowserClipboard();
  let isDone = false;
  const pending = clipboard.writeText('中文\n第二行').then(() => {
    isDone = true;
  });
  expect(write).toHaveBeenCalledExactlyOnceWith('中文\n第二行');
  await Promise.resolve();
  expect(isDone).toBe(false);
  complete.resolve();
  await pending;
  expect(isDone).toBe(true);
  write.mockResolvedValue(undefined);
  await clipboard.writeText('');
  expect(write).toHaveBeenLastCalledWith('');
});

test('缺少 API 时能力为假，写入明确拒绝；能力不缓存', async () => {
  const clipboard = createBrowserClipboard();
  vi.stubGlobal('navigator', { clipboard: undefined });
  expect(hasBrowserClipboard()).toBe(false);
  await expect(clipboard.writeText('文字')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  vi.unstubAllGlobals();
  expect(hasBrowserClipboard()).toBe(true);
});

test.each([false, true])(
  '原生拒绝（同步抛出：%s）转成 PERMISSION_DENIED，不重试',
  async (isSynchronous) => {
    const failure = new DOMException('Document is not focused', 'NotAllowedError');
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(() => {
      if (isSynchronous) {
        throw failure;
      }
      return Promise.reject(failure);
    });
    const pending = createBrowserClipboard().writeText('文字');
    await expect(pending).rejects.toBeInstanceOf(RemoteError);
    await expect(pending).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(write).toHaveBeenCalledTimes(1);
    expect(hasBrowserClipboard()).toBe(true);
  },
);

test.each([new TypeError('写入失败'), '写入失败'])(
  '其他原生错误统一转成 INTERNAL：%s',
  async (failure) => {
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(failure);
    const pending = createBrowserClipboard().writeText('文字');
    await expect(pending).rejects.toBeInstanceOf(RemoteError);
    await expect(pending).rejects.toMatchObject({
      code: 'INTERNAL',
      message: String(failure),
      cause: failure,
    });
  },
);

test('平台能力只在 writeText 是函数时可用，随 API 变化且不承诺其他能力', async () => {
  const clipboard = createBrowserClipboard();
  for (const exposed of [undefined, {}, { writeText: undefined }, { writeText: '不是函数' }]) {
    vi.stubGlobal('navigator', { clipboard: exposed });
    expect(browserPlatform.has('clipboard')).toBe(false);
    await expect(clipboard.writeText('文字')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  }
  vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.resolve() } });
  expect(browserPlatform.has('clipboard')).toBe(true);
  expect(browserPlatform.has('browserSurface')).toBe(false);
  await expect(clipboard.writeText('文字')).resolves.toBeUndefined();
});
