import { describe, expect, test } from 'vitest';
import { pluginOfTag, pluginTagOf } from './release-tags.ts';

describe('插件的 tag（需求 0247）', () => {
  test('写成 plugin-<id>-v<完整版本号>，拆得回来', () => {
    const tag = pluginTagOf('openatelier.test-echo-card', '0.2.0-beta');
    expect(tag).toBe('plugin-openatelier.test-echo-card-v0.2.0-beta');
    expect(pluginOfTag(tag)).toEqual({ id: 'openatelier.test-echo-card', version: '0.2.0-beta' });
  });

  test('id 里带 -v：按最后一个「-v 加数字」切', () => {
    const tag = pluginTagOf('alice.x-v2', '1.0.0-beta');
    expect(tag).toBe('plugin-alice.x-v2-v1.0.0-beta');
    expect(pluginOfTag(tag)).toEqual({ id: 'alice.x-v2', version: '1.0.0-beta' });
  });

  test('不是插件 tag、没有 id、版本号不完整：undefined', () => {
    for (const tag of ['app-v0.1.0-beta', 'plugin--v1.0.0-beta', 'plugin-x-v', 'plugin-x-v1.0']) {
      expect(pluginOfTag(tag)).toBeUndefined();
    }
  });
});
