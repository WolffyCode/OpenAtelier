import { expect, test } from 'vitest';
import { siteOf } from './site.ts';

test('域名去掉 www，同一个网站颜色不变；不是网址的用原文', () => {
  const docs = siteOf('https://www.example.com:8080/a?b#c');
  expect(docs).toMatchObject({ host: 'example.com', letter: 'E' });
  expect(siteOf('http://example.com/other').color).toBe(docs.color);
  expect(siteOf('https://me@example.com/').host).toBe('example.com');
  expect(siteOf('随便')).toMatchObject({ host: '随便', letter: '随' });
  expect(siteOf('').letter).toBe('?');
});
