import { describe, expect, test } from 'vitest';
import { parseSecretRef, secretNameSchema, secretRefOf } from './secrets.ts';

const LONGEST_NAME = 'a'.repeat(64);
const TOO_LONG_NAME = 'a'.repeat(65);

describe('密钥的名字（需求 0238 设计第 7 条、0248 A4）', () => {
  test.each(['anthropic', 'a', '0', 'api.key', 'git_token', 'v-2', LONGEST_NAME])(
    '%s 合规',
    (name) => {
      expect(secretNameSchema.safeParse(name).success).toBe(true);
    },
  );

  test.each(['', 'Upper', '.hidden', '-dash', '_under', 'a/b', '中文', 'a b', TOO_LONG_NAME])(
    '「%s」不合规',
    (name) => {
      expect(secretNameSchema.safeParse(name).success).toBe(false);
    },
  );
});

describe('拼和拆密钥的引用（需求 0248 A4）', () => {
  test('拼出 secret:<插件 id>/<名字>，拆回去一样', () => {
    const ref = secretRefOf('openatelier.engine', 'anthropic');
    expect(ref).toBe('secret:openatelier.engine/anthropic');
    expect(parseSecretRef(ref)).toEqual({ pluginId: 'openatelier.engine', name: 'anthropic' });
  });

  test('插件 id 或名字不合规：拼不出', () => {
    expect(() => secretRefOf('../engine', 'anthropic')).toThrow('不合规');
    expect(() => secretRefOf('openatelier.engine', 'a/b')).toThrow('不合规');
    // 把值当名字传进来：报错里不带它
    expect(() => secretRefOf('openatelier.engine', 'sk-ant 明文')).not.toThrow('sk-ant');
    expect(() => secretRefOf('openatelier.engine', 'sk-ant 明文')).toThrow('不合规');
  });

  test.each([
    'openatelier.engine/anthropic',
    'secret:',
    'secret:openatelier.engine',
    'secret:openatelier.engine/',
    'secret:/anthropic',
    'secret:openatelier.engine/a/b',
    'secret:../x/anthropic',
    'secret:OpenAtelier.engine/anthropic',
    'SECRET:openatelier.engine/anthropic',
  ])('%s 拆不开', (ref) => {
    expect(parseSecretRef(ref)).toBeUndefined();
  });
});
