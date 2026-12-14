import { RELEASE_SITE_URL } from '@openatelier/protocol';
import { expect, test } from 'vitest';
import { releaseSourceOf } from './release-http.ts';

// 插件从哪来，写给人看（需求 0300）
test('写站点和仓库、不带协议；测试的假服务写它自己的地址和端口', () => {
  expect(releaseSourceOf(RELEASE_SITE_URL)).toBe('github.com/WolffyCode/OpenAtelier');
  expect(releaseSourceOf('http://127.0.0.1:4321')).toBe('127.0.0.1:4321/WolffyCode/OpenAtelier');
});
