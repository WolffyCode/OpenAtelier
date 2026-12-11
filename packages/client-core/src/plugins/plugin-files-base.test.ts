import { describe, expect, test } from 'vitest';
import { hostIdSchema } from '@openatelier/protocol';
import { TEST_HOST_ID } from '../hosts/testing.ts';
import { pluginFileUrl, pluginFilesBase } from './plugin-files-base.ts';

const ORIGIN = 'openatelier://app';
const ADDRESS = { id: 'tester.中 文+插件', version: '1.0.0-beta+abc', generation: 3 };

describe('插件文件从哪取（需求 0242）', () => {
  test('本机 host：页面的源下的 /plugins/；Mac 客户端、调试页、端到端都是同源', () => {
    expect(pluginFilesBase(TEST_HOST_ID, { origin: ORIGIN, localHostId: TEST_HOST_ID })).toBe(
      'openatelier://app/plugins/',
    );
    expect(
      pluginFilesBase(TEST_HOST_ID, { origin: 'http://127.0.0.1:5173', localHostId: TEST_HOST_ID }),
    ).toBe('http://127.0.0.1:5173/plugins/');
  });

  test('别的 host、还没连上本机 host：这一版取不了', () => {
    expect(
      pluginFilesBase(hostIdSchema.parse('another-host'), {
        origin: ORIGIN,
        localHostId: TEST_HOST_ID,
      }),
    ).toBeUndefined();
    expect(pluginFilesBase(TEST_HOST_ID, { origin: ORIGIN, localHostId: null })).toBeUndefined();
  });

  test('id、版本、文件名每一段各自编码：中文、空格、+ 都编码，子目录的 / 不编码', () => {
    const base = 'http://127.0.0.1:5173/plugins/';
    expect(pluginFileUrl(base, ADDRESS, 'page.js')).toBe(
      'http://127.0.0.1:5173/plugins/tester.%E4%B8%AD%20%E6%96%87%2B%E6%8F%92%E4%BB%B6/1.0.0-beta%2Babc/~3/page.js',
    );
    expect(pluginFileUrl(base, ADDRESS, 'assets/图 标.svg')).toBe(
      'http://127.0.0.1:5173/plugins/tester.%E4%B8%AD%20%E6%96%87%2B%E6%8F%92%E4%BB%B6/1.0.0-beta%2Babc/~3/assets/%E5%9B%BE%20%E6%A0%87.svg',
    );
  });
});
