import { expect, test } from 'vitest';
import { createLatestLookup, type Lookup } from './composer-lookups.ts';

test('查的时候留着上一次的结果；先查的后回来不算，只认最后一次', async () => {
  let shown: Lookup<string> | null = null;
  const lookUp = createLatestLookup<string>((change) => {
    shown = change(shown);
  });
  const first = Promise.withResolvers<readonly string[]>();
  const second = Promise.withResolvers<readonly string[]>();
  lookUp(() => Promise.resolve(['旧的']));
  await expect.poll(() => shown?.status).toBe('ready');

  lookUp(() => first.promise);
  expect(shown).toEqual({ items: ['旧的'], status: 'loading', error: null });
  lookUp(() => second.promise);
  second.resolve(['后查的']);
  await expect.poll(() => shown?.items).toEqual(['后查的']);
  first.resolve(['先查的']);
  await Promise.resolve();
  expect(shown).toEqual({ items: ['后查的'], status: 'ready', error: null });
});

test('没查成写原因，列表清空', async () => {
  let shown: Lookup<string> | null = null;
  const lookUp = createLatestLookup<string>((change) => {
    shown = change(shown);
  });
  lookUp(() => Promise.reject(new Error('目录不在了')));
  await expect.poll(() => shown?.status).toBe('failed');
  expect(shown).toEqual({ items: [], status: 'failed', error: '目录不在了' });
});
