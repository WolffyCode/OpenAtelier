import { expect, test } from 'vitest';
import { assertConfigAccess } from './config-access.ts';
import { PLUGIN_KINDS } from '@openatelier/protocol';

test.each(PLUGIN_KINDS)('%s 只读写自己的插件分类，并能读核心分类', (kind) => {
  const owner = { id: 'alice.board', kind };
  for (const operation of ['read', 'write'] as const) {
    expect(() => assertConfigAccess('alice.board', operation, owner)).not.toThrow();
    expect(() => assertConfigAccess('bob.notes', operation, owner)).toThrow(
      expect.objectContaining({ code: 'PERMISSION_DENIED' }),
    );
  }
  expect(() => assertConfigAccess('general', 'read', owner)).not.toThrow();
});

test('没有插件身份的核心调用不受限制', () => {
  for (const category of ['general', 'alice.board']) {
    for (const operation of ['read', 'write'] as const) {
      expect(() => assertConfigAccess(category, operation, undefined)).not.toThrow();
    }
  }
});

test('system 能写核心配置', () => {
  expect(() =>
    assertConfigAccess('general', 'write', { id: 'alice.board', kind: 'system' }),
  ).not.toThrow();
});

test.each(['official', 'personal'] as const)('%s 不能写核心配置', (kind) => {
  expect(() => assertConfigAccess('general', 'write', { id: 'alice.board', kind })).toThrow(
    expect.objectContaining({ code: 'PERMISSION_DENIED' }),
  );
});
